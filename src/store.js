import { randomId } from './auth.js';

export const ACTIVE_STATES = ['waiting', 'dispatched', 'running', 'stop_requested'];

const BUILD_JOB_NAME_RE = /^Build\s+(https:\/\/github\.com\/[^\s]+?)(?:\s+\(([a-z0-9]+)\))?$/;

export function parseBuildJobName(jobName) {
  if (typeof jobName !== 'string') return null;
  const match = BUILD_JOB_NAME_RE.exec(jobName.trim());
  if (!match) return null;
  return {
    packageUrl: match[1].replace(/\/$/, ''),
    arch: match[2] ?? null,
  };
}

function parseArchitecturesColumn(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // Fall back to default amd64
    }
  }
  return ['amd64'];
}

function hydrateBuildRequest(row) {
  if (!row) return null;
  return {
    ...row,
    architectures: parseArchitecturesColumn(row.architectures),
  };
}

export async function writeAudit(db, { actor, action, target, detail = null, nowSec = Math.floor(Date.now() / 1000) }) {
  await db
    .prepare('INSERT INTO audit_log (id, at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(randomId('aud'), nowSec, actor, action, target, detail ? JSON.stringify(detail) : null)
    .run();
}

export async function upsertUser(db, { githubId, login, avatarUrl, isAdmin = false, nowSec = Math.floor(Date.now() / 1000) }) {
  const existing = await db
    .prepare('SELECT * FROM users WHERE github_id = ?')
    .bind(githubId)
    .first();

  if (existing) {
    const adminFlag = existing.is_admin || isAdmin ? 1 : 0;
    await db
      .prepare('UPDATE users SET login = ?, avatar_url = ?, is_admin = ? WHERE id = ?')
      .bind(login, avatarUrl ?? null, adminFlag, existing.id)
      .run();
    return { ...existing, login, avatar_url: avatarUrl ?? null, is_admin: adminFlag };
  }

  const id = randomId('usr');
  const adminFlag = isAdmin ? 1 : 0;
  await db
    .prepare('INSERT INTO users (id, github_id, login, avatar_url, is_admin, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, githubId, login, avatarUrl ?? null, adminFlag, nowSec)
    .run();
  return { id, github_id: githubId, login, avatar_url: avatarUrl ?? null, is_admin: adminFlag, created_at: nowSec };
}

export async function getUserById(db, userId) {
  return db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();
}

export async function claimProject(db, { ownerUserId, packageUrl, hourlyLimit = 5, nowSec = Math.floor(Date.now() / 1000) }) {
  const existing = await db
    .prepare('SELECT * FROM projects WHERE package_url = ?')
    .bind(packageUrl)
    .first();
  if (existing) {
    await db
      .prepare('UPDATE projects SET owner_user_id = ?, verified_at = ? WHERE id = ?')
      .bind(ownerUserId, nowSec, existing.id)
      .run();
    return { ...existing, owner_user_id: ownerUserId, verified_at: nowSec };
  }
  const id = randomId('prj');
  await db
    .prepare(
      'INSERT INTO projects (id, owner_user_id, package_url, hourly_limit, verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(id, ownerUserId, packageUrl, hourlyLimit, nowSec, nowSec)
    .run();
  return {
    id,
    owner_user_id: ownerUserId,
    package_url: packageUrl,
    hourly_limit: hourlyLimit,
    verified_at: nowSec,
    created_at: nowSec,
  };
}

export async function getProjectByUrl(db, packageUrl) {
  return db.prepare('SELECT * FROM projects WHERE package_url = ?').bind(packageUrl).first();
}

export async function listUserProjects(db, userId) {
  const res = await db
    .prepare('SELECT * FROM projects WHERE owner_user_id = ? ORDER BY created_at DESC')
    .bind(userId)
    .all();
  return res.results ?? [];
}

export async function updateProjectHourlyLimit(db, projectId, hourlyLimit) {
  const res = await db
    .prepare('UPDATE projects SET hourly_limit = ? WHERE id = ?')
    .bind(hourlyLimit, projectId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function createApiKey(
  db,
  { userId, name, prefix, keyHash, scope = 'build', allowedPackages = null, expiresAt, nowSec = Math.floor(Date.now() / 1000) },
) {
  const id = randomId('key');
  const allowedJson = Array.isArray(allowedPackages) ? JSON.stringify(allowedPackages) : null;
  await db
    .prepare(
      `INSERT INTO api_keys (id, user_id, name, prefix, key_hash, scope, allowed_packages, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, userId, name, prefix, keyHash, scope, allowedJson, expiresAt, nowSec)
    .run();
  return {
    id,
    user_id: userId,
    name,
    prefix,
    scope,
    allowed_packages: allowedPackages,
    expires_at: expiresAt,
    created_at: nowSec,
  };
}

export async function listUserApiKeys(db, userId) {
  const res = await db
    .prepare(
      `SELECT id, name, prefix, scope, allowed_packages, expires_at, last_used_at, revoked_at, created_at
       FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`,
    )
    .bind(userId)
    .all();
  return (res.results ?? []).map((row) => ({
    ...row,
    allowed_packages: row.allowed_packages ? JSON.parse(row.allowed_packages) : null,
  }));
}

export async function revokeApiKey(db, keyId, userId, nowSec = Math.floor(Date.now() / 1000)) {
  const res = await db
    .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
    .bind(nowSec, keyId, userId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function lookupApiKeyByHash(db, keyHash) {
  const row = await db
    .prepare(
      `SELECT k.*, u.login AS user_login, u.is_admin AS user_is_admin
       FROM api_keys k
       JOIN users u ON u.id = k.user_id
       WHERE k.key_hash = ?`,
    )
    .bind(keyHash)
    .first();
  if (!row) return null;
  return {
    ...row,
    allowed_packages: row.allowed_packages ? JSON.parse(row.allowed_packages) : null,
  };
}

export async function touchApiKeyLastUsed(db, keyId, nowSec = Math.floor(Date.now() / 1000)) {
  await db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').bind(nowSec, keyId).run();
}

export async function getProjectQuotaUsage(db, projectId, nowSec = Math.floor(Date.now() / 1000)) {
  const windowStart = nowSec - 3600;
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS used, MIN(created_at) AS oldest_at
       FROM build_requests
       WHERE project_id = ? AND quota_charged = 1 AND created_at > ?`,
    )
    .bind(projectId, windowStart)
    .first();
  const used = Number(row?.used ?? 0);
  const oldestAt = row?.oldest_at ? Number(row.oldest_at) : null;
  const resetAt = oldestAt ? oldestAt + 3600 : nowSec + 3600;
  return { used, oldestAt, resetAt };
}

export async function getActiveRequest(db, source, packageUrl) {
  const row = await db
    .prepare(
      `SELECT * FROM build_requests
       WHERE source = ? AND package_url = ?
         AND state IN ('waiting', 'dispatched', 'running', 'stop_requested')
       LIMIT 1`,
    )
    .bind(source, packageUrl)
    .first();
  return hydrateBuildRequest(row);
}

/**
 * Atomically enqueue a build request while enforcing both:
 * 1) No active build exists for (source, package_url)
 * 2) Rolling 60-minute project quota (unless isUrgent === true)
 * One row represents one package build intent (even across multiple architectures),
 * so quota is charged once per request.
 */
export async function enqueueBuildRequest(
  db,
  {
    id = randomId('req'),
    intentId,
    keyId = null,
    userId,
    projectId,
    source,
    packageUrl,
    refSpec = '',
    architectures = ['amd64'],
    hourlyLimit = 5,
    isUrgent = false,
    urgency = null,
    urgencyCommit = null,
    urgencyCheckedAt = null,
    nowSec = Math.floor(Date.now() / 1000),
  },
) {
  const windowStart = nowSec - 3600;
  const urgentFlag = isUrgent ? 1 : 0;
  const archesJson = JSON.stringify(Array.isArray(architectures) && architectures.length > 0 ? architectures : ['amd64']);

  try {
    const res = await db
      .prepare(
        `INSERT INTO build_requests (
           id, intent_id, key_id, user_id, project_id, source, package_url, ref_spec, architectures,
           urgency, is_urgent, urgency_commit, urgency_checked_at,
           state, quota_charged, created_at
         )
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', 1, ?
         WHERE (
           ? = 1 OR (
             SELECT COUNT(*) FROM build_requests
             WHERE project_id = ? AND quota_charged = 1 AND created_at > ?
           ) < ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM build_requests
           WHERE source = ? AND package_url = ?
             AND state IN ('waiting', 'dispatched', 'running', 'stop_requested')
         )`,
      )
      .bind(
        id,
        intentId,
        keyId,
        userId,
        projectId,
        source,
        packageUrl,
        refSpec,
        archesJson,
        urgency,
        urgentFlag,
        urgencyCommit,
        urgencyCheckedAt,
        nowSec,
        urgentFlag,
        projectId,
        windowStart,
        hourlyLimit,
        source,
        packageUrl,
      )
      .run();

    if ((res.meta?.changes ?? 0) === 1) {
      const row = await db.prepare('SELECT * FROM build_requests WHERE id = ?').bind(id).first();
      return { ok: true, request: hydrateBuildRequest(row) };
    }
  } catch (err) {
    const msg = String(err?.message || err);
    if (!msg.includes('UNIQUE')) {
      throw err;
    }
  }

  const active = await getActiveRequest(db, source, packageUrl);
  if (active) {
    return { ok: false, reason: 'in_progress', active };
  }
  const quota = await getProjectQuotaUsage(db, projectId, nowSec);
  return { ok: false, reason: 'quota_exceeded', quota };
}

export async function recordRejectedRequest(
  db,
  {
    intentId,
    keyId = null,
    userId,
    projectId,
    source,
    packageUrl,
    refSpec = '',
    architectures = ['amd64'],
    urgency = null,
    urgencyCommit = null,
    urgencyCheckedAt = null,
    errorCode,
    nowSec = Math.floor(Date.now() / 1000),
  },
) {
  const id = randomId('req');
  const archesJson = JSON.stringify(Array.isArray(architectures) && architectures.length > 0 ? architectures : ['amd64']);
  await db
    .prepare(
      `INSERT INTO build_requests (
         id, intent_id, key_id, user_id, project_id, source, package_url, ref_spec, architectures,
         urgency, is_urgent, urgency_commit, urgency_checked_at,
         state, quota_charged, error_code, created_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'rejected', 0, ?, ?, ?)`,
    )
    .bind(
      id,
      intentId,
      keyId,
      userId,
      projectId,
      source,
      packageUrl,
      refSpec,
      archesJson,
      urgency,
      urgencyCommit,
      urgencyCheckedAt,
      errorCode,
      nowSec,
      nowSec,
    )
    .run();
  return id;
}

export async function getInflightBatch(db, source) {
  return db
    .prepare(`SELECT * FROM batches WHERE source = ? AND state IN ('dispatching', 'running') LIMIT 1`)
    .bind(source)
    .first();
}

export async function listWaitingRequests(db, source, limit = 10) {
  const res = await db
    .prepare(
      `SELECT * FROM build_requests
       WHERE source = ? AND state = 'waiting'
       ORDER BY is_urgent DESC, created_at ASC
       LIMIT ?`,
    )
    .bind(source, limit)
    .all();
  return (res.results ?? []).map(hydrateBuildRequest);
}

/**
 * Atomically acquire the per-source dispatching lock in `batches`.
 * Returns the created batch object, or null if a batch is already in flight.
 */
export async function acquireBatchLock(db, source, nowSec = Math.floor(Date.now() / 1000)) {
  const batchId = randomId('bat');
  try {
    await db
      .prepare(
        `INSERT INTO batches (id, source, state, package_count, created_at)
         VALUES (?, ?, 'dispatching', 0, ?)`,
      )
      .bind(batchId, source, nowSec)
      .run();
    return { id: batchId, source, state: 'dispatching', created_at: nowSec };
  } catch (err) {
    const msg = String(err?.message || err);
    if (msg.includes('UNIQUE')) {
      return null;
    }
    throw err;
  }
}

export async function releaseEmptyBatchLock(db, batchId, nowSec = Math.floor(Date.now() / 1000)) {
  await db
    .prepare(`UPDATE batches SET state = 'completed', package_count = 0, finished_at = ? WHERE id = ?`)
    .bind(nowSec, batchId)
    .run();
}

export async function claimWaitingRequestsForBatch(db, batchId, requestIds, nowSec = Math.floor(Date.now() / 1000)) {
  const claimed = [];
  for (const reqId of requestIds) {
    const res = await db
      .prepare(
        `UPDATE build_requests
         SET state = 'dispatched', batch_id = ?, dispatched_at = ?
         WHERE id = ? AND state = 'waiting'`,
      )
      .bind(batchId, nowSec, reqId)
      .run();
    if ((res.meta?.changes ?? 0) === 1) {
      const row = await db.prepare('SELECT * FROM build_requests WHERE id = ?').bind(reqId).first();
      if (row) claimed.push(hydrateBuildRequest(row));
    }
  }
  await db
    .prepare('UPDATE batches SET package_count = ? WHERE id = ?')
    .bind(claimed.length, batchId)
    .run();
  return claimed;
}

export async function markBatchRunning(db, batchId, { runId = null, runUrl = null, nowSec = Math.floor(Date.now() / 1000) }) {
  await db
    .prepare(
      `UPDATE batches
       SET state = 'running', github_run_id = COALESCE(?, github_run_id), run_url = COALESCE(?, run_url), dispatched_at = ?
       WHERE id = ?`,
    )
    .bind(runId, runUrl, nowSec, batchId)
    .run();
  await db
    .prepare(
      `UPDATE build_requests
       SET github_run_id = COALESCE(?, github_run_id), run_url = COALESCE(?, run_url)
       WHERE batch_id = ?`,
    )
    .bind(runId, runUrl, batchId)
    .run();
}

export async function markBatchDispatchFailed(db, batchId, errorCode = 'dispatch_failed', nowSec = Math.floor(Date.now() / 1000)) {
  await db
    .prepare(`UPDATE batches SET state = 'failed', finished_at = ? WHERE id = ?`)
    .bind(nowSec, batchId)
    .run();
  await db
    .prepare(
      `UPDATE build_requests
       SET state = 'dispatch_failed', quota_charged = 0, error_code = ?, finished_at = ?
       WHERE batch_id = ? AND state IN ('dispatched', 'running')`,
    )
    .bind(errorCode, nowSec, batchId)
    .run();
}

export async function markRequestRemovedFromManifest(db, requestId, nowSec = Math.floor(Date.now() / 1000)) {
  await db
    .prepare(
      `UPDATE build_requests
       SET state = 'rejected', quota_charged = 0, error_code = 'package_not_in_manifest', finished_at = ?
       WHERE id = ? AND state = 'waiting'`,
    )
    .bind(nowSec, requestId)
    .run();
}

export async function stopWaitingRequest(db, requestId, nowSec = Math.floor(Date.now() / 1000)) {
  const res = await db
    .prepare(
      `UPDATE build_requests
       SET state = 'cancelled', quota_charged = 0, stop_requested_at = ?, finished_at = ?
       WHERE id = ? AND state = 'waiting'`,
    )
    .bind(nowSec, nowSec, requestId)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

export async function requestDiscardActiveBuild(db, requestId, nowSec = Math.floor(Date.now() / 1000)) {
  const res = await db
    .prepare(
      `UPDATE build_requests
       SET state = 'stop_requested', stop_requested_at = ?
       WHERE id = ?
         AND state IN ('dispatched', 'running')
         AND (github_job_status IS NULL OR github_job_status IN ('queued', 'in_progress'))`,
    )
    .bind(nowSec, requestId)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

export async function updateRequestJobStatus(db, requestId, { jobId = null, status, nowSec = Math.floor(Date.now() / 1000) }) {
  await db
    .prepare(
      `UPDATE build_requests
       SET github_job_id = COALESCE(?, github_job_id),
           github_job_status = ?,
           state = CASE
             WHEN state = 'dispatched' AND ? IN ('in_progress', 'completed') THEN 'running'
             ELSE state
           END
       WHERE id = ?`,
    )
    .bind(jobId, status, status, requestId)
    .run();
}

export async function updateJobStateFromWebhook(
  db,
  { runId, jobId, jobName, status, nowSec = Math.floor(Date.now() / 1000) },
) {
  if (!runId || !jobName) return 0;

  const parsedBuild = parseBuildJobName(jobName);
  if (parsedBuild) {
    const existing = await db
      .prepare('SELECT id, architectures FROM build_requests WHERE github_run_id = ? AND package_url = ? LIMIT 1')
      .bind(runId, parsedBuild.packageUrl)
      .first();
    if (!existing) return 0;

    // For multi-arch requests, a single arch job finishing must not lock out
    // mid-build stop while the other arch job is still running. Keep it as
    // in_progress until 'Sign and publish to R2' starts or /stop checks all jobs.
    const arches = parseArchitecturesColumn(existing.architectures);
    const effectiveStatus = status === 'completed' && arches.length > 1 ? 'in_progress' : status;

    const res = await db
      .prepare(
        `UPDATE build_requests
         SET github_job_id = ?,
             github_job_status = ?,
             state = CASE
               WHEN state = 'dispatched' AND ? IN ('in_progress', 'completed') THEN 'running'
               ELSE state
             END
         WHERE id = ?`,
      )
      .bind(jobId ?? null, effectiveStatus, status, existing.id)
      .run();
    return res.meta?.changes ?? 0;
  }

  // Once the publish job starts, all build jobs are finished and can no longer be stopped.
  if (jobName === 'Sign and publish to R2' && (status === 'in_progress' || status === 'completed')) {
    const res = await db
      .prepare(
        `UPDATE build_requests
         SET github_job_status = 'completed'
         WHERE github_run_id = ?
           AND (github_job_status IS NULL OR github_job_status != 'completed')`,
      )
      .bind(runId)
      .run();
    return res.meta?.changes ?? 0;
  }

  return 0;
}

export async function updateRunStateFromWebhook(
  db,
  { runId, status, conclusion = null, runUrl = null, batchIdHint = null, nowSec = Math.floor(Date.now() / 1000) },
) {
  let batch = runId
    ? await db.prepare('SELECT * FROM batches WHERE github_run_id = ?').bind(runId).first()
    : null;
  if (!batch && batchIdHint) {
    batch = await db.prepare('SELECT * FROM batches WHERE id = ?').bind(batchIdHint).first();
  }
  if (!batch) return null;

  if (runId && (!batch.github_run_id || !batch.run_url)) {
    await db
      .prepare(
        `UPDATE batches SET github_run_id = COALESCE(github_run_id, ?), run_url = COALESCE(run_url, ?) WHERE id = ?`,
      )
      .bind(runId, runUrl, batch.id)
      .run();
    await db
      .prepare(
        `UPDATE build_requests SET github_run_id = COALESCE(github_run_id, ?), run_url = COALESCE(run_url, ?) WHERE batch_id = ?`,
      )
      .bind(runId, runUrl, batch.id)
      .run();
  }

  if (status === 'completed') {
    const batchState = conclusion === 'success' ? 'completed' : 'failed';
    await db
      .prepare(`UPDATE batches SET state = ?, finished_at = ? WHERE id = ?`)
      .bind(batchState, nowSec, batch.id)
      .run();

    // Stop-requested builds become 'discarded'.
    await db
      .prepare(
        `UPDATE build_requests
         SET state = 'discarded', finished_at = ?
         WHERE batch_id = ? AND state = 'stop_requested'`,
      )
      .bind(nowSec, batch.id)
      .run();

    const finalState = conclusion === 'success' ? 'succeeded' : conclusion === 'cancelled' ? 'cancelled' : 'failed';
    await db
      .prepare(
        `UPDATE build_requests
         SET state = ?, finished_at = ?
         WHERE batch_id = ? AND state IN ('dispatched', 'running')`,
      )
      .bind(finalState, nowSec, batch.id)
      .run();
  }

  return batch.id;
}

export async function getDiscardsForRun(db, runId) {
  const res = await db
    .prepare(
      `SELECT r.package_url, r.stop_requested_at, u.login AS requested_by
       FROM build_requests r
       JOIN users u ON u.id = r.user_id
       WHERE r.github_run_id = ? AND r.state IN ('stop_requested', 'discarded')`,
    )
    .bind(runId)
    .all();
  return res.results ?? [];
}

export async function getBuildsByIdOrIntent(db, idOrIntent) {
  const res = await db
    .prepare(
      `SELECT * FROM build_requests
       WHERE id = ? OR intent_id = ?
       ORDER BY created_at ASC`,
    )
    .bind(idOrIntent, idOrIntent)
    .all();
  return (res.results ?? []).map(hydrateBuildRequest);
}

export async function listUserBuilds(db, userId, { source = null, limit = 30 } = {}) {
  if (source) {
    const res = await db
      .prepare(
        `SELECT * FROM build_requests
         WHERE user_id = ? AND source = ?
         ORDER BY created_at DESC LIMIT ?`,
      )
      .bind(userId, source, limit)
      .all();
    return (res.results ?? []).map(hydrateBuildRequest);
  }
  const res = await db
    .prepare(
      `SELECT * FROM build_requests
       WHERE user_id = ?
       ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(userId, limit)
    .all();
  return (res.results ?? []).map(hydrateBuildRequest);
}

export async function getQueuePosition(db, source, requestId) {
  const res = await db
    .prepare(
      `SELECT id FROM build_requests
       WHERE source = ? AND state = 'waiting'
       ORDER BY is_urgent DESC, created_at ASC`,
    )
    .bind(source)
    .all();
  const idx = (res.results ?? []).findIndex((r) => r.id === requestId);
  return idx === -1 ? null : idx + 1;
}

export async function listSourceOverview(db, sourceIds) {
  const out = [];
  for (const source of sourceIds) {
    const activeBatch = await getInflightBatch(db, source);
    const waitingRes = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM build_requests WHERE source = ? AND state = 'waiting'`)
      .bind(source)
      .first();
    const recentBatch = await db
      .prepare(`SELECT * FROM batches WHERE source = ? ORDER BY created_at DESC LIMIT 1`)
      .bind(source)
      .first();
    out.push({
      source,
      active_batch: activeBatch ?? null,
      waiting_count: Number(waitingRes?.cnt ?? 0),
      last_batch: recentBatch ?? null,
    });
  }
  return out;
}

export async function listAdminData(db, limit = 50) {
  const [projectsRes, queueRes, auditRes] = await Promise.all([
    db
      .prepare(
        `SELECT p.*, u.login AS owner_login
         FROM projects p
         JOIN users u ON u.id = p.owner_user_id
         ORDER BY p.created_at DESC`,
      )
      .all(),
    db
      .prepare(
        `SELECT r.*, u.login AS user_login
         FROM build_requests r
         JOIN users u ON u.id = r.user_id
         WHERE r.state IN ('waiting', 'dispatched', 'running', 'stop_requested')
         ORDER BY r.created_at ASC
         LIMIT ?`,
      )
      .bind(limit)
      .all(),
    db.prepare('SELECT * FROM audit_log ORDER BY at DESC LIMIT ?').bind(limit).all(),
  ]);
  return {
    projects: projectsRes.results ?? [],
    active_requests: (queueRes.results ?? []).map(hydrateBuildRequest),
    audit_log: auditRes.results ?? [],
  };
}
