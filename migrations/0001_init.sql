-- Initial schema for packages-dash (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  github_id INTEGER UNIQUE NOT NULL,
  login TEXT NOT NULL,
  avatar_url TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  package_url TEXT UNIQUE NOT NULL,
  hourly_limit INTEGER NOT NULL DEFAULT 5,
  verified_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT UNIQUE NOT NULL,
  scope TEXT NOT NULL DEFAULT 'build',
  allowed_packages TEXT,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  state TEXT NOT NULL,
  github_run_id INTEGER,
  run_url TEXT,
  package_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  dispatched_at INTEGER,
  finished_at INTEGER
);

-- Atomic serialization lock: at most one dispatching or running batch per source.
CREATE UNIQUE INDEX IF NOT EXISTS uq_batches_inflight
  ON batches(source)
  WHERE state IN ('dispatching', 'running');

CREATE INDEX IF NOT EXISTS idx_batches_run_id
  ON batches(github_run_id)
  WHERE github_run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS build_requests (
  id TEXT PRIMARY KEY,
  intent_id TEXT NOT NULL,
  key_id TEXT REFERENCES api_keys(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  source TEXT NOT NULL,
  package_url TEXT NOT NULL,
  ref_spec TEXT NOT NULL DEFAULT '',
  urgency TEXT,
  is_urgent INTEGER NOT NULL DEFAULT 0,
  urgency_commit TEXT,
  urgency_checked_at INTEGER,
  state TEXT NOT NULL,
  batch_id TEXT REFERENCES batches(id),
  github_run_id INTEGER,
  github_job_id INTEGER,
  github_job_status TEXT,
  run_url TEXT,
  quota_charged INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  dispatched_at INTEGER,
  stop_requested_at INTEGER,
  finished_at INTEGER
);

-- Prevent duplicate active requests for the same (source, package_url).
CREATE UNIQUE INDEX IF NOT EXISTS uq_requests_active
  ON build_requests(source, package_url)
  WHERE state IN ('waiting', 'dispatched', 'running', 'stop_requested');

CREATE INDEX IF NOT EXISTS idx_requests_quota
  ON build_requests(project_id, created_at)
  WHERE quota_charged = 1;

CREATE INDEX IF NOT EXISTS idx_requests_intent
  ON build_requests(intent_id);

CREATE INDEX IF NOT EXISTS idx_requests_batch
  ON build_requests(batch_id)
  WHERE batch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_requests_queue
  ON build_requests(source, is_urgent DESC, created_at ASC)
  WHERE state = 'waiting';

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  detail TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log(at DESC);
