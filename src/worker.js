import {
  buildSetCookie,
  extractBearerToken,
  generateApiKey,
  parseCookie,
  randomId,
  sha256Hex,
  signSessionToken,
  verifySessionToken,
} from './auth.js';
import {
  dispatchAllSources,
  dispatchSource,
  extractBatchIdFromTitle,
  reconcileInflightBatches,
} from './dispatcher.js';
import {
  checkRepoMaintainPermission,
  exchangeOAuthCode,
  fetchOAuthUser,
  listRunJobs,
  verifyGitHubOidcToken,
  verifyWebhookSignature,
} from './github.js';
import { checkPackageUrgency, parseUrgentUrgencies } from './ref-resolver.js';
import {
  fetchSourceManifest,
  getSource,
  getSourceIds,
  getSources,
  isValidSourceParam,
  normalizeApiPackageUrl,
  normalizeRequestedArches,
  resolveTargetArches,
} from './sources.js';
import {
  claimProject,
  createApiKey,
  enqueueBuildRequest,
  getActiveRequest,
  getBuildsByIdOrIntent,
  getDiscardsForRun,
  getProjectByUrl,
  getProjectQuotaUsage,
  getQueuePosition,
  getUserById,
  listAdminData,
  listSourceOverview,
  listUserApiKeys,
  listUserBuilds,
  listUserProjects,
  lookupApiKeyByHash,
  parseBuildJobName,
  recordRejectedRequest,
  requestDiscardActiveBuild,
  revokeApiKey,
  stopWaitingRequest,
  touchApiKeyLastUsed,
  updateJobStateFromWebhook,
  updateProjectHourlyLimit,
  updateRequestJobStatus,
  updateRunStateFromWebhook,
  upsertUser,
  writeAudit,
} from './store.js';

const SESSION_COOKIE = 'pd_session';
const SESSION_TTL_SEC = 86400 * 7;

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function errorJson(status, code, message, extra = {}, extraHeaders = {}) {
  return json({ error: code, message, ...extra }, status, extraHeaders);
}

async function readJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function isAdminLogin(login, env) {
  const admins = String(env.ADMIN_LOGINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(String(login || '').toLowerCase());
}

async function authenticateRequest(request, env, nowSec) {
  const bearer = extractBearerToken(request);
  if (bearer && bearer.startsWith('pd_live_')) {
    const hash = await sha256Hex(bearer);
    const key = await lookupApiKeyByHash(env.DB, hash);
    if (!key) {
      return { ok: false, status: 401, code: 'invalid_key', message: 'Invalid API key' };
    }
    if (key.revoked_at) {
      return { ok: false, status: 403, code: 'key_revoked', message: 'API key has been revoked' };
    }
    if (key.expires_at <= nowSec) {
      return { ok: false, status: 403, code: 'key_expired', message: 'API key has expired' };
    }
    await touchApiKeyLastUsed(env.DB, key.id, nowSec);
    return {
      ok: true,
      kind: 'api_key',
      user: {
        id: key.user_id,
        login: key.user_login,
        is_admin: Boolean(key.user_is_admin),
      },
      apiKey: key,
    };
  }

  const cookieVal = parseCookie(request.headers.get('Cookie'), SESSION_COOKIE);
  if (cookieVal && env.SESSION_SECRET) {
    const payload = await verifySessionToken(cookieVal, env.SESSION_SECRET, nowSec);
    if (payload?.uid) {
      const user = await getUserById(env.DB, payload.uid);
      if (user) {
        return {
          ok: true,
          kind: 'session',
          sid: payload.sid,
          user: {
            id: user.id,
            login: user.login,
            avatar_url: user.avatar_url,
            is_admin: Boolean(user.is_admin),
          },
          apiKey: null,
        };
      }
    }
  }

  return { ok: false, status: 401, code: 'unauthorized', message: 'Authentication required' };
}

export function createWorker({ fetchImpl = fetch, now = () => Math.floor(Date.now() / 1000) } = {}) {
  async function handleFetch(request, env, ctx = { waitUntil: () => {} }) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const nowSec = now();
    const isHttps = url.protocol === 'https:';

    if (!path.startsWith('/api/')) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return errorJson(404, 'not_found', 'Not found');
    }

    // --- Auth routes ---------------------------------------------------------
    if (path === '/api/auth/login' && method === 'GET') {
      if (!env.GITHUB_OAUTH_CLIENT_ID) {
        return errorJson(503, 'oauth_not_configured', 'GitHub OAuth is not configured');
      }
      const state = randomId('st');
      if (env.KV) {
        await env.KV.put(`oauth_state:${state}`, '1', { expirationTtl: 600 });
      }
      const redirectUri = `${env.DASH_ORIGIN || url.origin}/api/auth/callback`;
      const params = new URLSearchParams({
        client_id: env.GITHUB_OAUTH_CLIENT_ID,
        redirect_uri: redirectUri,
        scope: 'read:user public_repo',
        state,
      });
      return Response.redirect(`https://github.com/login/oauth/authorize?${params}`, 302);
    }

    if (path === '/api/auth/callback' && method === 'GET') {
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code || !state) {
        return errorJson(400, 'invalid_oauth_callback', 'Missing code or state');
      }
      if (env.KV) {
        const validState = await env.KV.get(`oauth_state:${state}`);
        if (!validState) {
          return errorJson(400, 'invalid_oauth_state', 'OAuth state expired or invalid');
        }
        await env.KV.delete(`oauth_state:${state}`);
      }
      try {
        const accessToken = await exchangeOAuthCode(env, code, { fetchImpl });
        const ghUser = await fetchOAuthUser(accessToken, { fetchImpl });
        const user = await upsertUser(env.DB, {
          githubId: ghUser.id,
          login: ghUser.login,
          avatarUrl: ghUser.avatar_url,
          isAdmin: isAdminLogin(ghUser.login, env),
          nowSec,
        });
        const sid = randomId('sid');
        if (env.KV) {
          await env.KV.put(`sess:${sid}`, accessToken, { expirationTtl: SESSION_TTL_SEC });
        }
        const token = await signSessionToken(
          { sid, uid: user.id, login: user.login, exp: nowSec + SESSION_TTL_SEC },
          env.SESSION_SECRET,
        );
        await writeAudit(env.DB, {
          actor: user.login,
          action: 'auth.login',
          target: user.id,
          nowSec,
        });
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${env.DASH_ORIGIN || url.origin}/dashboard`,
            'Set-Cookie': buildSetCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SEC, secure: isHttps }),
          },
        });
      } catch (err) {
        return errorJson(502, 'oauth_failed', String(err?.message || err));
      }
    }

    if (path === '/api/auth/logout' && method === 'POST') {
      const auth = await authenticateRequest(request, env, nowSec);
      if (auth.ok && auth.kind === 'session' && auth.sid && env.KV) {
        await env.KV.delete(`sess:${auth.sid}`);
      }
      return json(
        { ok: true },
        200,
        { 'Set-Cookie': buildSetCookie(SESSION_COOKIE, '', { maxAge: 0, secure: isHttps }) },
      );
    }

    // --- Public read routes --------------------------------------------------
    if (path === '/api/v1/status' && method === 'GET') {
      const overview = await listSourceOverview(env.DB, getSourceIds());
      const enriched = overview.map((item) => {
        const src = getSource(item.source);
        return {
          ...item,
          label: src.label,
          apt_url: src.aptUrl,
          supported_arches: [...src.supportedArches],
        };
      });
      return json({ sources: enriched });
    }

    if (path === '/api/v1/packages' && method === 'GET') {
      const sourceParam = url.searchParams.get('source') || 'all';
      if (!isValidSourceParam(sourceParam)) {
        return errorJson(422, 'invalid_source', 'source must be one of zgs, zss, kss, all');
      }
      const targetIds = sourceParam === 'all' ? getSourceIds() : [sourceParam];
      const result = [];
      for (const sid of targetIds) {
        const src = getSource(sid);
        try {
          const entries = await fetchSourceManifest(sid, { fetchImpl, kv: env.KV });
          for (const entry of entries) {
            const active = await getActiveRequest(env.DB, sid, entry.url);
            const { arches: defaultArches } = resolveTargetArches(src, entry, null);
            result.push({
              source: sid,
              package: entry.url,
              ref: entry.ref,
              arm64: Boolean(entry.arm64),
              default_architectures: defaultArches,
              supported_arches: [...src.supportedArches],
              in_progress: Boolean(active),
              active_state: active?.state ?? null,
              run_url: active?.run_url ?? null,
            });
          }
        } catch (err) {
          return errorJson(503, 'manifest_unavailable', String(err?.message || err));
        }
      }
      return json({ packages: result });
    }

    // --- CI OIDC callback route ----------------------------------------------
    const ciDiscardMatch = /^\/api\/v1\/ci\/runs\/(\d+)\/discards$/.exec(path);
    if (ciDiscardMatch && method === 'GET') {
      const runId = Number(ciDiscardMatch[1]);
      const token = extractBearerToken(request);
      if (!token) {
        return errorJson(401, 'missing_oidc_token', 'Bearer OIDC token is required');
      }
      let claims;
      try {
        claims = await verifyGitHubOidcToken(token, env, { fetchImpl, nowSec });
      } catch (err) {
        return errorJson(401, 'invalid_oidc_token', String(err?.message || err));
      }
      if (String(claims.run_id) !== String(runId)) {
        return errorJson(403, 'run_id_mismatch', 'OIDC run_id does not match requested run');
      }
      const discards = await getDiscardsForRun(env.DB, runId);
      return json({ run_id: runId, discards });
    }

    // --- GitHub Webhook route ------------------------------------------------
    if (path === '/api/webhooks/github' && method === 'POST') {
      const rawBody = await request.text();
      const sig = request.headers.get('X-Hub-Signature-256');
      const okSig = await verifyWebhookSignature(rawBody, sig, env.GITHUB_WEBHOOK_SECRET);
      if (!okSig) {
        return errorJson(401, 'invalid_webhook_signature', 'Webhook signature verification failed');
      }
      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return errorJson(400, 'invalid_json', 'Malformed webhook JSON');
      }
      const expectedRepo = env.DASH_REPO || 'zitzhen/packages-dash';
      if (payload?.repository?.full_name !== expectedRepo) {
        return errorJson(403, 'unexpected_repository', 'Webhook repository not allowed');
      }

      const event = request.headers.get('X-GitHub-Event');
      if (event === 'workflow_job' && payload.workflow_job) {
        const job = payload.workflow_job;
        const updated = await updateJobStateFromWebhook(env.DB, {
          runId: job.run_id,
          jobId: job.id,
          jobName: job.name,
          status: job.status,
          nowSec,
        });
        return json({ ok: true, event, updated });
      }

      if (event === 'workflow_run' && payload.workflow_run) {
        const run = payload.workflow_run;
        const batchIdHint = extractBatchIdFromTitle(run.display_title);
        const batchId = await updateRunStateFromWebhook(env.DB, {
          runId: run.id,
          status: run.status,
          conclusion: run.conclusion ?? null,
          runUrl: run.html_url ?? null,
          batchIdHint,
          nowSec,
        });
        if (run.status === 'completed') {
          ctx.waitUntil(dispatchAllSources(env, { fetchImpl, nowSec }));
        }
        return json({ ok: true, event, batch_id: batchId });
      }

      return json({ ok: true, ignored: true, event });
    }

    // --- Authenticated routes ------------------------------------------------
    const auth = await authenticateRequest(request, env, nowSec);
    if (!auth.ok) {
      return errorJson(auth.status, auth.code, auth.message);
    }

    if (path === '/api/v1/me' && method === 'GET') {
      const projects = await listUserProjects(env.DB, auth.user.id);
      const enrichedProjects = [];
      for (const prj of projects) {
        const quota = await getProjectQuotaUsage(env.DB, prj.id, nowSec);
        enrichedProjects.push({
          ...prj,
          quota: {
            limit: prj.hourly_limit,
            used: quota.used,
            remaining: Math.max(0, prj.hourly_limit - quota.used),
            reset_at: quota.resetAt,
          },
        });
      }
      return json({
        user: auth.user,
        auth_kind: auth.kind,
        projects: enrichedProjects,
      });
    }

    // Claim a package project (session-only, verifies maintain/admin on upstream repo)
    if (path === '/api/v1/projects/claim' && method === 'POST') {
      if (auth.kind !== 'session') {
        return errorJson(403, 'session_required', 'Projects must be claimed via browser OAuth session');
      }
      const body = await readJsonBody(request);
      const normalized = normalizeApiPackageUrl(body?.package);
      if (!normalized.ok) {
        return errorJson(422, normalized.code, normalized.message);
      }

      // Must exist in at least one source manifest.
      let foundIn = [];
      for (const sid of getSourceIds()) {
        try {
          const manifest = await fetchSourceManifest(sid, { fetchImpl, kv: env.KV });
          if (manifest.some((m) => m.url === normalized.url)) {
            foundIn.push(sid);
          }
        } catch {
          // ignore transient error if found in another source
        }
      }
      if (foundIn.length === 0) {
        return errorJson(422, 'package_not_in_manifest', 'Package is not listed in any source Software.list');
      }

      const oauthToken = env.KV ? await env.KV.get(`sess:${auth.sid}`) : null;
      if (!oauthToken) {
        return errorJson(401, 'oauth_session_expired', 'Please sign in with GitHub again');
      }

      const hasPerm = await checkRepoMaintainPermission(normalized.url, oauthToken, { fetchImpl });
      if (!hasPerm && !auth.user.is_admin) {
        return errorJson(
          403,
          'not_project_maintainer',
          'You must have admin or maintain permission on the upstream repository',
        );
      }

      const defaultLimit = Math.max(1, Number(env.DEFAULT_HOURLY_LIMIT || 5));
      const project = await claimProject(env.DB, {
        ownerUserId: auth.user.id,
        packageUrl: normalized.url,
        hourlyLimit: defaultLimit,
        nowSec,
      });
      await writeAudit(env.DB, {
        actor: auth.user.login,
        action: 'project.claimed',
        target: project.id,
        detail: { package_url: normalized.url, sources: foundIn },
        nowSec,
      });
      return json({ project, sources: foundIn }, 201);
    }

    // API Keys management (session-only)
    if (path === '/api/v1/keys' && method === 'GET') {
      if (auth.kind !== 'session') {
        return errorJson(403, 'session_required', 'Key management requires an interactive session');
      }
      const keys = await listUserApiKeys(env.DB, auth.user.id);
      return json({ keys });
    }

    if (path === '/api/v1/keys' && method === 'POST') {
      if (auth.kind !== 'session') {
        return errorJson(403, 'session_required', 'Key creation requires an interactive session');
      }
      const body = await readJsonBody(request);
      const name = String(body?.name || '').trim();
      if (!name || name.length > 80) {
        return errorJson(422, 'invalid_key_name', 'name is required (1-80 characters)');
      }
      const scope = body?.scope === 'read' ? 'read' : 'build';
      let allowedPackages = null;
      if (Array.isArray(body?.allowed_packages) && body.allowed_packages.length > 0) {
        allowedPackages = [];
        for (const p of body.allowed_packages) {
          const norm = normalizeApiPackageUrl(p);
          if (!norm.ok) {
            return errorJson(422, norm.code, norm.message);
          }
          allowedPackages.push(norm.url);
        }
      }
      const defaultTtlDays = Math.max(1, Number(env.API_KEY_TTL_DAYS || 90));
      const ttlDays = Math.min(365, Math.max(1, Number(body?.ttl_days || defaultTtlDays)));
      const expiresAt = nowSec + ttlDays * 86400;

      const generated = await generateApiKey();
      const record = await createApiKey(env.DB, {
        userId: auth.user.id,
        name,
        prefix: generated.prefix,
        keyHash: generated.hash,
        scope,
        allowedPackages,
        expiresAt,
        nowSec,
      });
      await writeAudit(env.DB, {
        actor: auth.user.login,
        action: 'key.created',
        target: record.id,
        detail: { name, scope, prefix: generated.prefix, expires_at: expiresAt },
        nowSec,
      });
      return json({ key: record, secret: generated.plaintext }, 201);
    }

    const keyDeleteMatch = /^\/api\/v1\/keys\/([A-Za-z0-9_]+)$/.exec(path);
    if (keyDeleteMatch && method === 'DELETE') {
      if (auth.kind !== 'session') {
        return errorJson(403, 'session_required', 'Key revocation requires an interactive session');
      }
      const revoked = await revokeApiKey(env.DB, keyDeleteMatch[1], auth.user.id, nowSec);
      if (!revoked) {
        return errorJson(404, 'key_not_found', 'API key not found or already revoked');
      }
      await writeAudit(env.DB, {
        actor: auth.user.login,
        action: 'key.revoked',
        target: keyDeleteMatch[1],
        nowSec,
      });
      return json({ ok: true, id: keyDeleteMatch[1] });
    }

    // List builds
    if (path === '/api/v1/builds' && method === 'GET') {
      const source = url.searchParams.get('source');
      if (source && !getSource(source)) {
        return errorJson(422, 'invalid_source', 'source must be zgs, zss, or kss');
      }
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 30)));
      const builds = await listUserBuilds(env.DB, auth.user.id, { source, limit });
      return json({ builds });
    }

    // Create build request
    if (path === '/api/v1/builds' && method === 'POST') {
      if (auth.kind === 'api_key' && auth.apiKey.scope !== 'build') {
        return errorJson(403, 'insufficient_scope', 'API key is read-only');
      }
      const body = await readJsonBody(request);
      const sourceParam = body?.source;
      if (!sourceParam || !isValidSourceParam(sourceParam)) {
        return errorJson(422, 'invalid_source', 'source is required and must be one of zgs, zss, kss, all');
      }
      const normalized = normalizeApiPackageUrl(body?.package);
      if (!normalized.ok) {
        return errorJson(422, normalized.code, normalized.message);
      }
      const archSpec = normalizeRequestedArches(body?.architectures);
      if (!archSpec.ok) {
        return errorJson(422, archSpec.code, archSpec.message);
      }
      if (
        auth.kind === 'api_key' &&
        Array.isArray(auth.apiKey.allowed_packages) &&
        !auth.apiKey.allowed_packages.includes(normalized.url)
      ) {
        return errorJson(403, 'package_not_permitted', 'API key is not authorized for this package');
      }

      const project = await getProjectByUrl(env.DB, normalized.url);
      if (!project || (project.owner_user_id !== auth.user.id && !auth.user.is_admin)) {
        return errorJson(
          403,
          'not_project_owner',
          'You must claim this package in the dashboard before requesting builds',
        );
      }

      // Resolve target sources, manifest entries, and effective architectures.
      const candidateSources = sourceParam === 'all' ? getSourceIds() : [sourceParam];
      const targets = [];
      for (const sid of candidateSources) {
        let manifest;
        try {
          manifest = await fetchSourceManifest(sid, { fetchImpl, kv: env.KV });
        } catch (err) {
          return errorJson(503, 'manifest_unavailable', String(err?.message || err));
        }
        const entry = manifest.find((m) => m.url === normalized.url);
        if (entry) {
          const src = getSource(sid);
          const resolved = resolveTargetArches(src, entry, archSpec.arches);
          if (sourceParam !== 'all' && resolved.unsupported.length > 0) {
            return errorJson(
              422,
              'unsupported_architecture',
              `Source "${sid}" does not support architecture(s): ${resolved.unsupported.join(', ')}`,
              {
                source: sid,
                unsupported_arches: resolved.unsupported,
                supported_arches: [...src.supportedArches],
              },
            );
          }
          targets.push({
            source: sid,
            ref: entry.ref,
            architectures: resolved.arches,
            unsupportedArches: resolved.unsupported,
          });
        }
      }
      if (targets.length === 0) {
        return errorJson(
          422,
          'package_not_in_manifest',
          `Package ${normalized.url} is not listed in Software.list for source=${sourceParam}`,
        );
      }

      const intentId = randomId('int');
      const urgentSet = parseUrgentUrgencies(env.URGENT_URGENCIES || 'emergency,critical,high');
      const urgencyCache = new Map(); // refSpec -> checkPackageUrgency result
      const results = [];
      const sourcesToDispatch = new Set();

      for (const target of targets) {
        if (target.architectures.length === 0) {
          await recordRejectedRequest(env.DB, {
            intentId,
            keyId: auth.apiKey?.id ?? null,
            userId: auth.user.id,
            projectId: project.id,
            source: target.source,
            packageUrl: normalized.url,
            refSpec: target.ref,
            architectures: archSpec.arches ?? ['amd64'],
            errorCode: 'unsupported_architecture',
            nowSec,
          });
          results.push({
            source: target.source,
            status: 'rejected_unsupported_arch',
            error: 'unsupported_architecture',
            unsupported_arches: target.unsupportedArches,
          });
          continue;
        }

        // 1. Check active duplicate first (urgent does NOT override in-progress).
        const active = await getActiveRequest(env.DB, target.source, normalized.url);
        if (active) {
          await recordRejectedRequest(env.DB, {
            intentId,
            keyId: auth.apiKey?.id ?? null,
            userId: auth.user.id,
            projectId: project.id,
            source: target.source,
            packageUrl: normalized.url,
            refSpec: target.ref,
            architectures: target.architectures,
            errorCode: 'build_in_progress',
            nowSec,
          });
          results.push({
            source: target.source,
            status: 'rejected_in_progress',
            error: 'build_in_progress',
            active_request_id: active.id,
            active_state: active.state,
            run_url: active.run_url ?? null,
          });
          continue;
        }

        // 2. Check rolling 60-min quota; only fetch debian/changelog when exhausted.
        const quota = await getProjectQuotaUsage(env.DB, project.id, nowSec);
        let isUrgent = false;
        let urgency = null;
        let urgencyCommit = null;
        let urgencyCheckedAt = null;

        if (quota.used >= project.hourly_limit) {
          let check = urgencyCache.get(target.ref);
          if (!check) {
            check = await checkPackageUrgency(normalized.url, target.ref, { fetchImpl, urgentSet });
            urgencyCache.set(target.ref, check);
          }
          urgency = check.urgency;
          urgencyCommit = check.commit;
          urgencyCheckedAt = nowSec;
          if (!check.urgent) {
            await recordRejectedRequest(env.DB, {
              intentId,
              keyId: auth.apiKey?.id ?? null,
              userId: auth.user.id,
              projectId: project.id,
              source: target.source,
              packageUrl: normalized.url,
              refSpec: target.ref,
              architectures: target.architectures,
              urgency,
              urgencyCommit,
              urgencyCheckedAt,
              errorCode: 'quota_exceeded',
              nowSec,
            });
            results.push({
              source: target.source,
              status: 'rejected_quota',
              error: 'quota_exceeded',
              urgency,
              reset_at: quota.resetAt,
              retry_after: Math.max(1, quota.resetAt - nowSec),
            });
            continue;
          }
          isUrgent = true;
        }

        // 3. Atomic enqueue (protects against race conditions; 1 quota charge per request).
        const enq = await enqueueBuildRequest(env.DB, {
          intentId,
          keyId: auth.apiKey?.id ?? null,
          userId: auth.user.id,
          projectId: project.id,
          source: target.source,
          packageUrl: normalized.url,
          refSpec: target.ref,
          architectures: target.architectures,
          hourlyLimit: project.hourly_limit,
          isUrgent,
          urgency,
          urgencyCommit,
          urgencyCheckedAt,
          nowSec,
        });

        if (!enq.ok) {
          if (enq.reason === 'in_progress') {
            results.push({
              source: target.source,
              status: 'rejected_in_progress',
              error: 'build_in_progress',
              active_request_id: enq.active?.id ?? null,
              run_url: enq.active?.run_url ?? null,
            });
          } else {
            results.push({
              source: target.source,
              status: 'rejected_quota',
              error: 'quota_exceeded',
              reset_at: enq.quota?.resetAt ?? nowSec + 3600,
              retry_after: Math.max(1, (enq.quota?.resetAt ?? nowSec + 3600) - nowSec),
            });
          }
          continue;
        }

        const queuePos = await getQueuePosition(env.DB, target.source, enq.request.id);
        sourcesToDispatch.add(target.source);
        await writeAudit(env.DB, {
          actor: auth.user.login,
          action: 'build.enqueued',
          target: enq.request.id,
          detail: {
            source: target.source,
            package_url: normalized.url,
            architectures: target.architectures,
            is_urgent: isUrgent,
            urgency,
          },
          nowSec,
        });
        results.push({
          source: target.source,
          id: enq.request.id,
          status: 'waiting',
          architectures: target.architectures,
          is_urgent: isUrgent,
          urgency,
          urgency_commit: urgencyCommit,
          queue_position: queuePos,
        });
      }

      for (const sid of sourcesToDispatch) {
        ctx.waitUntil(dispatchSource(env, sid, { fetchImpl, nowSec }));
      }

      const accepted = results.filter((r) => r.status === 'waiting');
      if (accepted.length > 0) {
        return json({ intent_id: intentId, package: normalized.url, results }, 202);
      }

      const firstQuota = results.find((r) => r.status === 'rejected_quota');
      if (firstQuota) {
        return errorJson(
          429,
          'quota_exceeded',
          'Hourly build quota exceeded and debian/changelog urgency is not urgent',
          { intent_id: intentId, results, reset_at: firstQuota.reset_at },
          { 'Retry-After': String(firstQuota.retry_after) },
        );
      }

      const firstInProgress = results.find((r) => r.status === 'rejected_in_progress');
      if (firstInProgress) {
        return errorJson(409, 'build_in_progress', 'A build for this package is already active', {
          intent_id: intentId,
          results,
          run_url: firstInProgress.run_url ?? null,
        });
      }

      return errorJson(
        422,
        'unsupported_architecture',
        'Requested architecture is not supported by any target source',
        { intent_id: intentId, results },
      );
    }

    // Get build detail by request id or intent id
    const buildGetMatch = /^\/api\/v1\/builds\/([A-Za-z0-9_]+)$/.exec(path);
    if (buildGetMatch && method === 'GET') {
      const rows = await getBuildsByIdOrIntent(env.DB, buildGetMatch[1]);
      if (rows.length === 0) {
        return errorJson(404, 'build_not_found', 'Build request not found');
      }
      if (!auth.user.is_admin && rows.some((r) => r.user_id !== auth.user.id)) {
        return errorJson(403, 'forbidden', 'Cannot view another user build request');
      }
      return json({ id: buildGetMatch[1], builds: rows });
    }

    // Stop build request (idempotent)
    const buildStopMatch = /^\/api\/v1\/builds\/([A-Za-z0-9_]+)\/stop$/.exec(path);
    if (buildStopMatch && method === 'POST') {
      if (auth.kind === 'api_key' && auth.apiKey.scope !== 'build') {
        return errorJson(403, 'insufficient_scope', 'API key is read-only');
      }
      const rows = await getBuildsByIdOrIntent(env.DB, buildStopMatch[1]);
      if (rows.length === 0) {
        return errorJson(404, 'build_not_found', 'Build request not found');
      }
      if (!auth.user.is_admin && rows.some((r) => r.user_id !== auth.user.id)) {
        return errorJson(403, 'forbidden', 'Cannot stop another user build request');
      }

      const stopResults = [];
      let anyStopped = false;
      let anyTooLate = false;

      for (const row of rows) {
        if (['cancelled', 'discarded', 'succeeded', 'failed', 'rejected', 'dispatch_failed'].includes(row.state)) {
          stopResults.push({ id: row.id, source: row.source, state: row.state, idempotent: true });
          anyStopped = true;
          continue;
        }
        if (row.state === 'stop_requested') {
          stopResults.push({ id: row.id, source: row.source, state: 'stop_requested', idempotent: true });
          anyStopped = true;
          continue;
        }
        if (row.state === 'waiting') {
          const cancelled = await stopWaitingRequest(env.DB, row.id, nowSec);
          if (cancelled) {
            await writeAudit(env.DB, {
              actor: auth.user.login,
              action: 'build.cancelled_waiting',
              target: row.id,
              detail: { source: row.source, package_url: row.package_url },
              nowSec,
            });
            stopResults.push({ id: row.id, source: row.source, state: 'cancelled', quota_refunded: true });
            anyStopped = true;
            continue;
          }
        }

        // Dispatched or running: verify build job is not already completed.
        let jobStatus = row.github_job_status;
        if (jobStatus !== 'completed' && row.github_run_id) {
          try {
            const jobs = await listRunJobs(env, row.github_run_id, { fetchImpl, nowSec });
            const publishJob = jobs.find((j) => j.name === 'Sign and publish to R2');
            if (publishJob && (publishJob.status === 'in_progress' || publishJob.status === 'completed')) {
              jobStatus = 'completed';
              await updateRequestJobStatus(env.DB, row.id, { status: 'completed', nowSec });
            } else {
              const buildJobs = jobs.filter((j) => parseBuildJobName(j.name)?.packageUrl === row.package_url);
              if (buildJobs.length > 0) {
                const expectedCount = Math.max(
                  1,
                  Array.isArray(row.architectures) ? row.architectures.length : 1,
                );
                const allCompleted =
                  buildJobs.length >= expectedCount && buildJobs.every((j) => j.status === 'completed');
                const anyStarted = buildJobs.some((j) => j.status === 'in_progress' || j.status === 'completed');
                jobStatus = allCompleted ? 'completed' : anyStarted ? 'in_progress' : 'queued';
                await updateRequestJobStatus(env.DB, row.id, {
                  jobId: buildJobs[0].id,
                  status: jobStatus,
                  nowSec,
                });
              }
            }
          } catch {
            // Fall back to webhook-synced status if GitHub Jobs API is transiently unreachable.
          }
        }

        if (jobStatus === 'completed') {
          anyTooLate = true;
          stopResults.push({
            id: row.id,
            source: row.source,
            state: row.state,
            error: 'too_late_to_stop',
          });
          continue;
        }

        const marked = await requestDiscardActiveBuild(env.DB, row.id, nowSec);
        if (marked) {
          await writeAudit(env.DB, {
            actor: auth.user.login,
            action: 'build.stop_requested',
            target: row.id,
            detail: { source: row.source, package_url: row.package_url, run_id: row.github_run_id },
            nowSec,
          });
          stopResults.push({ id: row.id, source: row.source, state: 'stop_requested', quota_refunded: false });
          anyStopped = true;
        } else {
          anyTooLate = true;
          stopResults.push({ id: row.id, source: row.source, state: row.state, error: 'too_late_to_stop' });
        }
      }

      if (!anyStopped && anyTooLate) {
        return errorJson(409, 'too_late_to_stop', 'Build job has already completed or publishing has started', {
          results: stopResults,
        });
      }
      return json({ results: stopResults }, 200);
    }

    // --- Admin routes --------------------------------------------------------
    if (path === '/api/v1/admin/overview' && method === 'GET') {
      if (!auth.user.is_admin) {
        return errorJson(403, 'admin_required', 'Administrator privileges required');
      }
      const data = await listAdminData(env.DB);
      return json(data);
    }

    const adminPrjMatch = /^\/api\/v1\/admin\/projects\/([A-Za-z0-9_]+)$/.exec(path);
    if (adminPrjMatch && method === 'PATCH') {
      if (!auth.user.is_admin) {
        return errorJson(403, 'admin_required', 'Administrator privileges required');
      }
      const body = await readJsonBody(request);
      const hourlyLimit = Number(body?.hourly_limit);
      if (!Number.isInteger(hourlyLimit) || hourlyLimit < 1 || hourlyLimit > 100) {
        return errorJson(422, 'invalid_hourly_limit', 'hourly_limit must be an integer between 1 and 100');
      }
      const ok = await updateProjectHourlyLimit(env.DB, adminPrjMatch[1], hourlyLimit);
      if (!ok) {
        return errorJson(404, 'project_not_found', 'Project not found');
      }
      await writeAudit(env.DB, {
        actor: auth.user.login,
        action: 'admin.project_limit_updated',
        target: adminPrjMatch[1],
        detail: { hourly_limit: hourlyLimit },
        nowSec,
      });
      return json({ ok: true, id: adminPrjMatch[1], hourly_limit: hourlyLimit });
    }

    return errorJson(404, 'not_found', 'API endpoint not found');
  }

  async function handleScheduled(_event, env, _ctx) {
    const nowSec = now();
    await reconcileInflightBatches(env, { fetchImpl, nowSec });
    await dispatchAllSources(env, { fetchImpl, nowSec });
  }

  return {
    fetch: handleFetch,
    scheduled: handleScheduled,
  };
}

export default createWorker();
