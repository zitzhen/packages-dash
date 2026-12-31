import test from 'node:test';
import assert from 'node:assert/strict';

import { hmacSha256Hex } from '../src/auth.js';
import { dispatchSource } from '../src/dispatcher.js';
import { parseSoftwareList, resolveTargetArches } from '../src/sources.js';
import { createWorker } from '../src/worker.js';
import {
  createFakeD1,
  createFakeKV,
  createTestCtx,
  createTestRsaKeypair,
  signTestOidcJwt,
} from './fakes.js';

const SHARED_RSA = await createTestRsaKeypair('oidc-key-1');

function createHarness({ nowSec = 1797000000 } = {}) {
  let currentNow = nowSec;
  const db = createFakeD1();
  const kv = createFakeKV();

  const state = {
    manifests: {
      zgs: [
        'https://github.com/zitzhen/patchsplit',
        'https://github.com/zitzhen/GitTune',
      ].join('\n'),
      zss: 'https://github.com/zitzhen/patchsplit\n',
      kss: 'https://github.com/zitzhen/patchsplit\n',
    },
    repoPermissions: {
      'zitzhen/patchsplit': { admin: false, maintain: true },
      'zitzhen/GitTune': { admin: false, maintain: false },
    },
    changelogs: {
      'zitzhen/patchsplit': 'patchsplit (1.5.1-1) resolute; urgency=medium\n',
    },
    dispatches: [],
    nextRunId: 50001,
    activeRuns: [],
    runJobs: new Map(),
    oauthUsers: {
      'code-dev': { token: 'gho_dev', user: { id: 101, login: 'devuser', avatar_url: 'https://img/dev' } },
      'code-admin': { token: 'gho_admin', user: { id: 1, login: 'Iamliuxiaozhen', avatar_url: 'https://img/admin' } },
    },
  };

  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method || 'GET').toUpperCase();

    // OIDC JWKS
    if (u === 'https://token.actions.githubusercontent.com/.well-known/jwks') {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.publicJwk] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // Software.list manifests
    if (u.includes('/zitzhen/ZGS/main/Software.list')) {
      return new Response(state.manifests.zgs, { status: 200 });
    }
    if (u.includes('/zitzhen/zhento-Software-Source/main/Software.list')) {
      return new Response(state.manifests.zss, { status: 200 });
    }
    if (u.includes('/zitzhen/kzhento-Software-Source/main/Software.list')) {
      return new Response(state.manifests.kss, { status: 200 });
    }

    // Raw debian/changelog
    const rawMatch = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/[^/]+\/debian\/changelog$/.exec(u);
    if (rawMatch) {
      const text = state.changelogs[rawMatch[1]];
      if (text == null) return new Response('Not found', { status: 404 });
      return new Response(text, { status: 200 });
    }

    // OAuth token exchange
    if (u === 'https://github.com/login/oauth/access_token' && method === 'POST') {
      const body = JSON.parse(init.body);
      const entry = state.oauthUsers[body.code];
      if (!entry) return new Response(JSON.stringify({ error: 'bad_code' }), { status: 400 });
      return new Response(JSON.stringify({ access_token: entry.token }), { status: 200 });
    }

    // OAuth /user
    if (u === 'https://api.github.com/user') {
      const auth = init.headers?.Authorization || '';
      const found = Object.values(state.oauthUsers).find((e) => `Bearer ${e.token}` === auth);
      if (!found) return new Response('Unauthorized', { status: 401 });
      return new Response(JSON.stringify(found.user), { status: 200 });
    }

    // App installation token
    if (u.includes('/app/installations/') && u.endsWith('/access_tokens') && method === 'POST') {
      return new Response(JSON.stringify({ token: 'ghs_inst_token' }), { status: 201 });
    }

    // Workflow dispatch
    if (u.includes('/actions/workflows/publish-source.yml/dispatches') && method === 'POST') {
      const body = JSON.parse(init.body);
      const runId = state.nextRunId++;
      const runUrl = `https://github.com/zitzhen/packages-dash/actions/runs/${runId}`;
      state.dispatches.push({ runId, runUrl, body });
      return new Response(JSON.stringify({ workflow_run_id: runId, html_url: runUrl }), { status: 200 });
    }

    // List workflow runs
    if (u.includes('/actions/workflows/publish-source.yml/runs')) {
      return new Response(JSON.stringify({ workflow_runs: state.activeRuns }), { status: 200 });
    }

    // List run jobs
    const jobsMatch = /\/actions\/runs\/(\d+)\/jobs/.exec(u);
    if (jobsMatch) {
      const runId = Number(jobsMatch[1]);
      return new Response(JSON.stringify({ jobs: state.runJobs.get(runId) ?? [] }), { status: 200 });
    }

    // Repo metadata (default_branch + permissions)
    const repoMatch = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)$/.exec(u);
    if (repoMatch) {
      const slug = repoMatch[1];
      return new Response(
        JSON.stringify({
          default_branch: 'main',
          permissions: state.repoPermissions[slug] ?? { admin: false, maintain: false },
        }),
        { status: 200 },
      );
    }

    // Default branch ref SHA
    const headMatch = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/git\/ref\/heads\/main$/.exec(u);
    if (headMatch) {
      return new Response(JSON.stringify({ object: { type: 'commit', sha: 'deadbeef0001' } }), { status: 200 });
    }

    return new Response(`Unhandled mock URL: ${method} ${u}`, { status: 404 });
  };

  const env = {
    DB: db,
    KV: kv,
    DASH_ORIGIN: 'https://dash.zitzhen.cn',
    DASH_REPO: 'zitzhen/packages-dash',
    DASH_WORKFLOW_FILE: 'publish-source.yml',
    DASH_WORKFLOW_REF: 'main',
    DEFAULT_HOURLY_LIMIT: '5',
    MAX_BATCH_SIZE: '10',
    API_KEY_TTL_DAYS: '90',
    URGENT_URGENCIES: 'emergency,critical,high',
    ADMIN_LOGINS: 'Iamliuxiaozhen',
    GITHUB_OAUTH_CLIENT_ID: 'oauth_client_1',
    GITHUB_OAUTH_CLIENT_SECRET: 'oauth_secret_1',
    GITHUB_APP_ID: '99999',
    GITHUB_APP_INSTALLATION_ID: '88888',
    GITHUB_APP_PRIVATE_KEY: SHARED_RSA.privateKeyPem,
    GITHUB_WEBHOOK_SECRET: 'whsec_test_secret',
    SESSION_SECRET: 'session_hmac_secret',
  };

  const worker = createWorker({ fetchImpl, now: () => currentNow });

  async function req(path, { method = 'GET', body = null, headers = {}, cookie = null, bearer = null } = {}) {
    const h = { ...headers };
    if (cookie) h.Cookie = cookie;
    if (bearer) h.Authorization = `Bearer ${bearer}`;
    if (body !== null && typeof body !== 'string') {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const ctx = createTestCtx();
    const res = await worker.fetch(new Request(`https://dash.zitzhen.cn${path}`, { method, headers: h, body }), env, ctx);
    await ctx.drain();
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-json
    }
    return { status: res.status, headers: res.headers, json, text };
  }

  async function loginAs(code = 'code-dev') {
    await kv.put('oauth_state:st1', '1');
    const res = await req(`/api/auth/callback?code=${code}&state=st1`);
    assert.equal(res.status, 302);
    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.startsWith('pd_session='));
    return setCookie.split(';')[0];
  }

  return {
    db,
    kv,
    env,
    state,
    worker,
    fetchImpl,
    req,
    loginAs,
    advance(seconds) {
      currentNow += seconds;
    },
    getNow: () => currentNow,
  };
}

test('OAuth login, project claim permission check, and API key lifecycle', async () => {
  const h = createHarness();
  const cookie = await h.loginAs('code-dev');

  // Claiming a repo without maintain/admin permission is rejected
  const denied = await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/zitzhen/GitTune' },
  });
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error, 'not_project_maintainer');

  // Claiming a repo with maintain permission succeeds
  const claimed = await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(claimed.status, 201);
  assert.deepEqual(claimed.json.sources, ['zgs', 'zss', 'kss']);

  // Issue API key (plaintext returned once)
  const created = await h.req('/api/v1/keys', {
    method: 'POST',
    cookie,
    body: { name: 'ci-key', scope: 'build' },
  });
  assert.equal(created.status, 201);
  assert.ok(created.json.secret.startsWith('pd_live_'));
  const apiKey = created.json.secret;
  const keyId = created.json.key.id;

  // Fragment in package URL is rejected with 422 ref_not_allowed
  const badRef = await h.req('/api/v1/builds', {
    method: 'POST',
    bearer: apiKey,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit#branch=evil' },
  });
  assert.equal(badRef.status, 422);
  assert.equal(badRef.json.error, 'ref_not_allowed');

  // Revoking key blocks subsequent use
  const rev = await h.req(`/api/v1/keys/${keyId}`, { method: 'DELETE', cookie });
  assert.equal(rev.status, 200);
  const afterRev = await h.req('/api/v1/me', { bearer: apiKey });
  assert.equal(afterRev.status, 403);
  assert.equal(afterRev.json.error, 'key_revoked');
});

test('source=all fan-out, rolling 5/hour quota, urgent changelog bypass, and duplicate 409', async () => {
  const h = createHarness();
  const cookie = await h.loginAs('code-dev');
  await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/zitzhen/patchsplit' },
  });
  const { json: keyData } = await h.req('/api/v1/keys', {
    method: 'POST',
    cookie,
    body: { name: 'release-bot' },
  });
  const apiKey = keyData.secret;

  // 1. source=all fans out to zgs, zss, kss -> consumes 3 of 5 hourly slots
  const r1 = await h.req('/api/v1/builds', {
    method: 'POST',
    bearer: apiKey,
    body: { source: 'all', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(r1.status, 202);
  assert.equal(r1.json.results.length, 3);
  assert.equal(h.state.dispatches.length, 3);

  // 2. Duplicate while active -> 409 build_in_progress
  const dup = await h.req('/api/v1/builds', {
    method: 'POST',
    bearer: apiKey,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error, 'build_in_progress');

  // Complete all 3 runs via webhook so the package is no longer active
  for (const d of h.state.dispatches) {
    const payload = JSON.stringify({
      repository: { full_name: 'zitzhen/packages-dash' },
      workflow_run: {
        id: d.runId,
        status: 'completed',
        conclusion: 'success',
        html_url: d.runUrl,
        display_title: `[${d.body.inputs.source}] ${d.body.inputs.batch_id}`,
      },
    });
    const sig = `sha256=${await hmacSha256Hex(h.env.GITHUB_WEBHOOK_SECRET, payload)}`;
    const wh = await h.req('/api/webhooks/github', {
      method: 'POST',
      body: payload,
      headers: { 'X-GitHub-Event': 'workflow_run', 'X-Hub-Signature-256': sig },
    });
    assert.equal(wh.status, 200);
  }

  // 3. Consume remaining 2 slots (total 5/5) on zgs and zss
  for (const src of ['zgs', 'zss']) {
    const r = await h.req('/api/v1/builds', {
      method: 'POST',
      bearer: apiKey,
      body: { source: src, package: 'https://github.com/zitzhen/patchsplit' },
    });
    assert.equal(r.status, 202);
  }

  // 4. 6th request on kss: quota exhausted & changelog is urgency=medium -> 429
  const r6 = await h.req('/api/v1/builds', {
    method: 'POST',
    bearer: apiKey,
    body: { source: 'kss', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(r6.status, 429);
  assert.equal(r6.json.error, 'quota_exceeded');
  assert.ok(Number(r6.headers.get('retry-after')) > 0);

  // 5. Malformed `urgency = high` fails closed -> still 429
  h.state.changelogs['zitzhen/patchsplit'] = 'patchsplit (1.5.2-1) resolute; urgency = high\n';
  const r6Malformed = await h.req('/api/v1/builds', {
    method: 'POST',
    bearer: apiKey,
    body: { source: 'kss', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(r6Malformed.status, 429);

  // 6. Valid `urgency=emergency` bypasses quota and records commit evidence -> 202
  h.state.changelogs['zitzhen/patchsplit'] = 'patchsplit (1.5.2-1) resolute; urgency=emergency\n';
  const rUrgent = await h.req('/api/v1/builds', {
    method: 'POST',
    bearer: apiKey,
    body: { source: 'kss', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(rUrgent.status, 202);
  assert.equal(rUrgent.json.results[0].is_urgent, true);
  assert.equal(rUrgent.json.results[0].urgency, 'emergency');
  assert.equal(rUrgent.json.results[0].urgency_commit, 'deadbeef0001');
});

test('stop semantics: waiting refunds quota, in-progress marks discard for OIDC, completed returns 409', async () => {
  const h = createHarness();
  const cookie = await h.loginAs('code-dev');
  await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/zitzhen/patchsplit' },
  });

  // Trigger a build on zgs -> dispatched immediately as run 50001
  const r1 = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(r1.status, 202);
  const reqId = r1.json.results[0].id;
  const runId = h.state.dispatches[0].runId;

  // Webhook marks Build job in_progress
  const jobInProgress = JSON.stringify({
    repository: { full_name: 'zitzhen/packages-dash' },
    workflow_job: {
      id: 901,
      run_id: runId,
      name: 'Build https://github.com/zitzhen/patchsplit',
      status: 'in_progress',
    },
  });
  await h.req('/api/webhooks/github', {
    method: 'POST',
    body: jobInProgress,
    headers: {
      'X-GitHub-Event': 'workflow_job',
      'X-Hub-Signature-256': `sha256=${await hmacSha256Hex(h.env.GITHUB_WEBHOOK_SECRET, jobInProgress)}`,
    },
  });

  // Stop while build job is in_progress -> stop_requested, quota NOT refunded
  const stopRes = await h.req(`/api/v1/builds/${reqId}/stop`, { method: 'POST', cookie });
  assert.equal(stopRes.status, 200);
  assert.equal(stopRes.json.results[0].state, 'stop_requested');
  assert.equal(stopRes.json.results[0].quota_refunded, false);

  // CI OIDC callback fetches discard list for this run
  const oidcJwt = await signTestOidcJwt(
    {
      iss: 'https://token.actions.githubusercontent.com',
      aud: 'https://dash.zitzhen.cn',
      repository: 'zitzhen/packages-dash',
      run_id: String(runId),
      nbf: h.getNow() - 10,
      exp: h.getNow() + 300,
    },
    SHARED_RSA,
  );
  const discardRes = await h.req(`/api/v1/ci/runs/${runId}/discards`, { bearer: oidcJwt });
  assert.equal(discardRes.status, 200);
  assert.equal(discardRes.json.discards.length, 1);
  assert.equal(discardRes.json.discards[0].package_url, 'https://github.com/zitzhen/patchsplit');

  // OIDC token for wrong run_id is rejected with 403
  const wrongRun = await h.req(`/api/v1/ci/runs/${runId + 1}/discards`, { bearer: oidcJwt });
  assert.equal(wrongRun.status, 403);

  // Complete run 50001 -> stop_requested becomes discarded
  const runDone = JSON.stringify({
    repository: { full_name: 'zitzhen/packages-dash' },
    workflow_run: { id: runId, status: 'completed', conclusion: 'success', html_url: `https://github.com/zitzhen/packages-dash/actions/runs/${runId}` },
  });
  await h.req('/api/webhooks/github', {
    method: 'POST',
    body: runDone,
    headers: {
      'X-GitHub-Event': 'workflow_run',
      'X-Hub-Signature-256': `sha256=${await hmacSha256Hex(h.env.GITHUB_WEBHOOK_SECRET, runDone)}`,
    },
  });
  const detail = await h.req(`/api/v1/builds/${reqId}`, { cookie });
  assert.equal(detail.json.builds[0].state, 'discarded');

  // Now test too_late_to_stop when Build job is already completed
  const r2 = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(r2.status, 202);
  const reqId2 = r2.json.results[0].id;
  const runId2 = h.state.dispatches[1].runId;
  h.state.runJobs.set(runId2, [
    { id: 902, name: 'Build https://github.com/zitzhen/patchsplit', status: 'completed' },
  ]);
  const tooLate = await h.req(`/api/v1/builds/${reqId2}/stop`, { method: 'POST', cookie });
  assert.equal(tooLate.status, 409);
  assert.equal(tooLate.json.error, 'too_late_to_stop');

  // Test stopping a waiting request refunds quota (block zss with an active external run)
  h.state.activeRuns = [{ id: 77777, display_title: '[zss] manual run', status: 'in_progress' }];
  const meBefore = await h.req('/api/v1/me', { cookie });
  const usedBefore = meBefore.json.projects[0].quota.used;

  const rWait = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zss', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(rWait.status, 202);
  const waitId = rWait.json.results[0].id;
  const stopWait = await h.req(`/api/v1/builds/${waitId}/stop`, { method: 'POST', cookie });
  assert.equal(stopWait.status, 200);
  assert.equal(stopWait.json.results[0].state, 'cancelled');
  assert.equal(stopWait.json.results[0].quota_refunded, true);

  const meAfter = await h.req('/api/v1/me', { cookie });
  assert.equal(meAfter.json.projects[0].quota.used, usedBefore);
});

test('concurrent dispatchSource calls acquire atomic lock and dispatch only once', async () => {
  const h = createHarness();
  const cookie = await h.loginAs('code-dev');
  await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/zitzhen/patchsplit' },
  });

  // Block initial waitUntil dispatch so request stays waiting
  h.state.activeRuns = [{ id: 99999, display_title: '[zgs] busy', status: 'in_progress' }];
  await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(h.state.dispatches.length, 0);

  // Now source frees up and two workers attempt dispatchSource simultaneously
  h.state.activeRuns = [];
  const [d1, d2] = await Promise.all([
    dispatchSource(h.env, 'zgs', { fetchImpl: h.fetchImpl, nowSec: h.getNow() }),
    dispatchSource(h.env, 'zgs', { fetchImpl: h.fetchImpl, nowSec: h.getNow() }),
  ]);

  const actions = [d1.action, d2.action].sort();
  assert.deepEqual(actions, ['dispatched', 'locked']);
  assert.equal(h.state.dispatches.length, 1);
});

test('parseSoftwareList handles arm64 flags, pinned refs, comments, and conflicts', () => {
  const entries = parseSoftwareList(`
    # comment line
    https://github.com/zitzhen/patchsplit arm64=true # inline comment
    https://github.com/zitzhen/BlockIDE#tag=v1.0.5-3 arm64=true
    https://github.com/Iamliuxiaozhen/ddm-sync
    https://github.com/Iamliuxiaozhen/ScreenFlow arm64=false
  `);
  assert.deepEqual(entries, [
    { url: 'https://github.com/zitzhen/patchsplit', ref: '', arm64: true },
    { url: 'https://github.com/zitzhen/BlockIDE', ref: 'tag=v1.0.5-3', arm64: true },
    { url: 'https://github.com/Iamliuxiaozhen/ddm-sync', ref: '', arm64: false },
    { url: 'https://github.com/Iamliuxiaozhen/ScreenFlow', ref: '', arm64: false },
  ]);

  assert.throws(
    () =>
      parseSoftwareList(`
        https://github.com/zitzhen/patchsplit arm64=true
        https://github.com/zitzhen/patchsplit arm64=false
      `),
    /Conflicting duplicate/,
  );

  assert.throws(
    () => parseSoftwareList('https://github.com/zitzhen/patchsplit foo=bar'),
    /Unknown option/,
  );
});

test('multi-arch defaults, manual arm64 override, ZSS/KSS guard, and single-quota charging', async () => {
  const h = createHarness();
  h.state.manifests.zgs = [
    'https://github.com/zitzhen/patchsplit arm64=true',
    'https://github.com/Iamliuxiaozhen/ddm-sync',
  ].join('\n');
  h.state.manifests.zss = 'https://github.com/zitzhen/patchsplit\n';
  h.state.manifests.kss = 'https://github.com/zitzhen/patchsplit\n';
  h.state.repoPermissions['Iamliuxiaozhen/ddm-sync'] = { admin: true, maintain: true };

  // Status exposes per-source supported_arches (ZGS, ZSS, and KSS all arm64 enabled)
  const statusRes = await h.req('/api/v1/status');
  assert.equal(statusRes.status, 200);
  const zgsStatus = statusRes.json.sources.find((s) => s.source === 'zgs');
  const zssStatus = statusRes.json.sources.find((s) => s.source === 'zss');
  const kssStatus = statusRes.json.sources.find((s) => s.source === 'kss');
  assert.deepEqual(zgsStatus.supported_arches, ['amd64', 'arm64']);
  assert.deepEqual(zssStatus.supported_arches, ['amd64', 'arm64']);
  assert.deepEqual(kssStatus.supported_arches, ['amd64', 'arm64']);

  // Packages endpoint reports default_architectures from Software.list
  const pkgsRes = await h.req('/api/v1/packages?source=zgs');
  assert.equal(pkgsRes.status, 200);
  const psPkg = pkgsRes.json.packages.find((p) => p.package.endsWith('/patchsplit'));
  const ddmPkg = pkgsRes.json.packages.find((p) => p.package.endsWith('/ddm-sync'));
  assert.deepEqual(psPkg.default_architectures, ['amd64', 'arm64']);
  assert.deepEqual(ddmPkg.default_architectures, ['amd64']);

  const cookie = await h.loginAs('code-dev');
  await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/zitzhen/patchsplit' },
  });
  await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/Iamliuxiaozhen/ddm-sync' },
  });

  // 1. Default build for arm64=true package on ZGS builds both arches, charges quota ONCE
  const rDefault = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(rDefault.status, 202);
  assert.deepEqual(rDefault.json.results[0].architectures, ['amd64', 'arm64']);
  assert.equal(h.state.dispatches.length, 1);
  assert.deepEqual(
    JSON.parse(h.state.dispatches[0].body.inputs.arch_overrides),
    { 'https://github.com/zitzhen/patchsplit': ['amd64', 'arm64'] },
  );

  const meAfterDual = await h.req('/api/v1/me', { cookie });
  const psProject = meAfterDual.json.projects.find((p) => p.package_url.endsWith('/patchsplit'));
  assert.equal(psProject.quota.used, 1, 'dual-arch build must charge quota only once');

  // 2. Non-arm64 package defaults to amd64 only; manual override can add arm64 and still charges 1
  const rDdmDefault = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zgs', package: 'https://github.com/Iamliuxiaozhen/ddm-sync' },
  });
  assert.equal(rDdmDefault.status, 202);
  assert.deepEqual(rDdmDefault.json.results[0].architectures, ['amd64']);
  // Cancel waiting request so we can immediately test manual dual-arch request
  await h.req(`/api/v1/builds/${rDdmDefault.json.results[0].id}/stop`, { method: 'POST', cookie });

  const rDdmManual = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: {
      source: 'zgs',
      package: 'https://github.com/Iamliuxiaozhen/ddm-sync',
      architectures: ['amd64', 'arm64'],
    },
  });
  assert.equal(rDdmManual.status, 202);
  assert.deepEqual(rDdmManual.json.results[0].architectures, ['amd64', 'arm64']);
  const meAfterManual = await h.req('/api/v1/me', { cookie });
  const ddmProject = meAfterManual.json.projects.find((p) => p.package_url.endsWith('/ddm-sync'));
  assert.equal(ddmProject.quota.used, 1, 'manual dual-arch build must charge quota only once');

  // 3. Unknown architecture is rejected with 422, and resolveTargetArches guards amd64-only sources
  const rBadArch = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: {
      source: 'kss',
      package: 'https://github.com/zitzhen/patchsplit',
      architectures: ['amd64', 'riscv64'],
    },
  });
  assert.equal(rBadArch.status, 422);
  assert.equal(rBadArch.json.error, 'invalid_architectures');
  assert.deepEqual(
    resolveTargetArches({ supportedArches: ['amd64'] }, { arm64: true }, ['amd64', 'arm64']),
    { arches: ['amd64'], unsupported: ['arm64'] },
  );

  // 4. source='all' with ['amd64', 'arm64'] enables both arches across ZSS and KSS
  const rAll = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: {
      source: 'all',
      package: 'https://github.com/zitzhen/patchsplit',
      architectures: ['amd64', 'arm64'],
    },
  });
  assert.equal(rAll.status, 202);
  const zssRes = rAll.json.results.find((r) => r.source === 'zss');
  const kssRes = rAll.json.results.find((r) => r.source === 'kss');
  assert.deepEqual(zssRes.architectures, ['amd64', 'arm64']);
  assert.deepEqual(kssRes.architectures, ['amd64', 'arm64']);
});

test('multi-arch webhook and stop aggregation allows stop until all arch jobs complete', async () => {
  const h = createHarness();
  h.state.manifests.zgs = 'https://github.com/zitzhen/patchsplit arm64=true\n';
  const cookie = await h.loginAs('code-dev');
  await h.req('/api/v1/projects/claim', {
    method: 'POST',
    cookie,
    body: { package: 'https://github.com/zitzhen/patchsplit' },
  });

  const created = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(created.status, 202);
  const reqId = created.json.results[0].id;
  const runId = h.state.dispatches[0].runId;

  // Webhook: amd64 job completes while arm64 is still in_progress
  const whBody = JSON.stringify({
    repository: { full_name: 'zitzhen/packages-dash' },
    workflow_job: {
      id: 3001,
      run_id: runId,
      name: 'Build https://github.com/zitzhen/patchsplit (amd64)',
      status: 'completed',
    },
  });
  const sig = `sha256=${await hmacSha256Hex(h.env.GITHUB_WEBHOOK_SECRET, whBody)}`;
  const whRes = await h.req('/api/webhooks/github', {
    method: 'POST',
    headers: { 'X-GitHub-Event': 'workflow_job', 'X-Hub-Signature-256': sig },
    body: whBody,
  });
  assert.equal(whRes.status, 200);
  assert.equal(whRes.json.updated, 1);

  // GitHub Jobs API shows amd64 completed, arm64 still in_progress -> stop MUST succeed
  h.state.runJobs.set(runId, [
    { id: 3001, name: 'Build https://github.com/zitzhen/patchsplit (amd64)', status: 'completed' },
    { id: 3002, name: 'Build https://github.com/zitzhen/patchsplit (arm64)', status: 'in_progress' },
  ]);
  const stopOk = await h.req(`/api/v1/builds/${reqId}/stop`, { method: 'POST', cookie });
  assert.equal(stopOk.status, 200);
  assert.equal(stopOk.json.results[0].state, 'stop_requested');

  // Complete the run and start a second dual-arch build where both arches finish
  const runDoneBody = JSON.stringify({
    repository: { full_name: 'zitzhen/packages-dash' },
    workflow_run: {
      id: runId,
      display_title: `[zgs] ${h.state.dispatches[0].body.inputs.batch_id}`,
      status: 'completed',
      conclusion: 'success',
      html_url: h.state.dispatches[0].runUrl,
    },
  });
  const runDoneSig = `sha256=${await hmacSha256Hex(h.env.GITHUB_WEBHOOK_SECRET, runDoneBody)}`;
  await h.req('/api/webhooks/github', {
    method: 'POST',
    headers: { 'X-GitHub-Event': 'workflow_run', 'X-Hub-Signature-256': runDoneSig },
    body: runDoneBody,
  });

  const created2 = await h.req('/api/v1/builds', {
    method: 'POST',
    cookie,
    body: { source: 'zgs', package: 'https://github.com/zitzhen/patchsplit' },
  });
  assert.equal(created2.status, 202);
  const reqId2 = created2.json.results[0].id;
  const runId2 = h.state.dispatches[1].runId;
  h.state.runJobs.set(runId2, [
    { id: 4001, name: 'Build https://github.com/zitzhen/patchsplit (amd64)', status: 'completed' },
    { id: 4002, name: 'Build https://github.com/zitzhen/patchsplit (arm64)', status: 'completed' },
  ]);
  const stopLate = await h.req(`/api/v1/builds/${reqId2}/stop`, { method: 'POST', cookie });
  assert.equal(stopLate.status, 409);
  assert.equal(stopLate.json.error, 'too_late_to_stop');
});
