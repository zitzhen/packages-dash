import { dispatchWorkflow, listRunJobs, listWorkflowRuns } from './github.js';
import { fetchSourceManifest, getSourceIds } from './sources.js';
import {
  acquireBatchLock,
  claimWaitingRequestsForBatch,
  listWaitingRequests,
  markBatchDispatchFailed,
  markBatchRunning,
  markRequestRemovedFromManifest,
  releaseEmptyBatchLock,
  updateJobStateFromWebhook,
  updateRunStateFromWebhook,
  writeAudit,
} from './store.js';

export function extractBatchIdFromTitle(title) {
  if (typeof title !== 'string') return null;
  const match = /\bbat_[0-9a-f]+\b/.exec(title);
  return match ? match[0] : null;
}

function runMatchesSource(run, source) {
  const title = String(run?.display_title || run?.name || '').toLowerCase();
  return title.includes(`[${source}]`) || title.includes(` ${source} `) || title.startsWith(`${source} `);
}

export async function dispatchSource(
  env,
  source,
  { fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) } = {},
) {
  const maxBatchSize = Math.max(1, Math.min(25, Number(env.MAX_BATCH_SIZE || 10)));
  const candidates = await listWaitingRequests(env.DB, source, maxBatchSize);
  if (candidates.length === 0) {
    return { source, action: 'idle' };
  }

  // Acquire the atomic per-source lock BEFORE calling GitHub API so concurrent
  // waitUntil + Cron invocations cannot double-dispatch.
  const lock = await acquireBatchLock(env.DB, source, nowSec);
  if (!lock) {
    return { source, action: 'locked' };
  }

  try {
    // Check if an external/manual run for the same source is already queued or running.
    try {
      const [inProgress, queued] = await Promise.all([
        listWorkflowRuns(env, { status: 'in_progress', perPage: 10, fetchImpl, nowSec }),
        listWorkflowRuns(env, { status: 'queued', perPage: 10, fetchImpl, nowSec }),
      ]);
      const activeForSource = [...inProgress, ...queued].find((r) => runMatchesSource(r, source));
      if (activeForSource) {
        await releaseEmptyBatchLock(env.DB, lock.id, nowSec);
        return { source, action: 'busy_external', runId: activeForSource.id };
      }
    } catch (err) {
      const message = String(err?.message || err);
      console.error(`[dispatcher:${source}] github_check_failed:`, message);
      await writeAudit(env.DB, {
        actor: 'system:dispatcher',
        action: 'dispatcher.github_check_failed',
        target: source,
        detail: { error: message },
        nowSec,
      });
      // If listing runs fails transiently, release lock and let the next Cron retry.
      await releaseEmptyBatchLock(env.DB, lock.id, nowSec);
      return { source, action: 'github_check_failed', error: message };
    }

    // Re-validate queued packages against the live Software.list so one delisted
    // repository cannot fail the whole batch.
    let manifestUrls;
    try {
      const manifest = await fetchSourceManifest(source, { fetchImpl, kv: env.KV, bypassCache: true });
      manifestUrls = new Set(manifest.map((m) => m.url));
    } catch (err) {
      const message = String(err?.message || err);
      console.error(`[dispatcher:${source}] manifest_fetch_failed:`, message);
      await writeAudit(env.DB, {
        actor: 'system:dispatcher',
        action: 'dispatcher.manifest_fetch_failed',
        target: source,
        detail: { error: message },
        nowSec,
      });
      await releaseEmptyBatchLock(env.DB, lock.id, nowSec);
      return { source, action: 'manifest_fetch_failed', error: message };
    }

    const validIds = [];
    for (const req of candidates) {
      if (!manifestUrls.has(req.package_url)) {
        await markRequestRemovedFromManifest(env.DB, req.id, nowSec);
        await writeAudit(env.DB, {
          actor: 'system:dispatcher',
          action: 'request.removed_from_manifest',
          target: req.id,
          detail: { source, package_url: req.package_url },
          nowSec,
        });
      } else {
        validIds.push(req.id);
      }
    }

    if (validIds.length === 0) {
      await releaseEmptyBatchLock(env.DB, lock.id, nowSec);
      return { source, action: 'empty_after_revalidation' };
    }

    const claimed = await claimWaitingRequestsForBatch(env.DB, lock.id, validIds, nowSec);
    if (claimed.length === 0) {
      await releaseEmptyBatchLock(env.DB, lock.id, nowSec);
      return { source, action: 'empty_after_claim' };
    }

    const repositories = claimed.map((r) => r.package_url);
    const archOverrides = Object.fromEntries(
      claimed.map((r) => [
        r.package_url,
        Array.isArray(r.architectures) && r.architectures.length > 0 ? r.architectures : ['amd64'],
      ]),
    );
    try {
      const dispatched = await dispatchWorkflow(env, {
        source,
        repositories,
        archOverrides,
        batchId: lock.id,
        fetchImpl,
        nowSec,
      });
      await markBatchRunning(env.DB, lock.id, {
        runId: dispatched.runId,
        runUrl: dispatched.runUrl,
        nowSec,
      });
      await writeAudit(env.DB, {
        actor: 'system:dispatcher',
        action: 'batch.dispatched',
        target: lock.id,
        detail: { source, repositories, archOverrides, runId: dispatched.runId, runUrl: dispatched.runUrl },
        nowSec,
      });
      return {
        source,
        action: 'dispatched',
        batchId: lock.id,
        runId: dispatched.runId,
        count: claimed.length,
      };
    } catch (err) {
      await markBatchDispatchFailed(env.DB, lock.id, 'dispatch_failed', nowSec);
      await writeAudit(env.DB, {
        actor: 'system:dispatcher',
        action: 'batch.dispatch_failed',
        target: lock.id,
        detail: { source, repositories, error: String(err?.message || err) },
        nowSec,
      });
      return { source, action: 'dispatch_failed', batchId: lock.id };
    }
  } catch (err) {
    await markBatchDispatchFailed(env.DB, lock.id, 'dispatch_error', nowSec);
    throw err;
  }
}

export async function dispatchAllSources(env, opts = {}) {
  const results = [];
  for (const source of getSourceIds()) {
    results.push(await dispatchSource(env, source, opts));
  }
  return results;
}

export async function reconcileInflightBatches(
  env,
  { fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) } = {},
) {
  const res = await env.DB
    .prepare(`SELECT * FROM batches WHERE state IN ('dispatching', 'running')`)
    .all();
  const batches = res.results ?? [];
  if (batches.length === 0) {
    return { reconciled: 0 };
  }

  let runs = [];
  try {
    runs = await listWorkflowRuns(env, { perPage: 30, fetchImpl, nowSec });
  } catch {
    return { reconciled: 0, error: 'github_unavailable' };
  }

  let reconciled = 0;
  for (const batch of batches) {
    let run = batch.github_run_id
      ? runs.find((r) => r.id === batch.github_run_id)
      : runs.find((r) => extractBatchIdFromTitle(r.display_title) === batch.id);

    if (!run) {
      // If a batch has been stuck in 'dispatching' for >5 minutes without a run, mark failed.
      if (batch.state === 'dispatching' && nowSec - batch.created_at > 300) {
        await markBatchDispatchFailed(env.DB, batch.id, 'dispatch_timeout', nowSec);
        reconciled++;
      }
      continue;
    }

    await updateRunStateFromWebhook(env.DB, {
      runId: run.id,
      status: run.status,
      conclusion: run.conclusion ?? null,
      runUrl: run.html_url ?? null,
      batchIdHint: batch.id,
      nowSec,
    });

    try {
      const jobs = await listRunJobs(env, run.id, { fetchImpl, nowSec });
      for (const job of jobs) {
        await updateJobStateFromWebhook(env.DB, {
          runId: run.id,
          jobId: job.id,
          jobName: job.name,
          status: job.status,
          nowSec,
        });
      }
    } catch {
      // Non-fatal: retry on next cron tick.
    }
    reconciled++;
  }

  return { reconciled };
}
