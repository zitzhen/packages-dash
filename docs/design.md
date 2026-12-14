# `packages-dash` Technical Design

`packages-dash` is the developer dashboard and build scheduler for the three
ZIT Studio APT repositories (`ZGS`, `zhento-Software-Source`, and
`kzhento-Software-Source`), deployed at `dash.zitzhen.cn` on Cloudflare Workers
with D1, KV, and Astro static assets.

## Architecture

- **Single execution repository**: All API-triggered package builds and APT
  repository publications execute in `zitzhen/packages-dash` GitHub Actions
  (`.github/workflows/publish-source.yml`). The three upstream source
  repositories are treated as read-only manifests (`Software.list`) and remain
  untouched as manual full-rebuild fallbacks.
- **Per-source isolation**: Each source (`zgs`, `zss`, `kss`) dispatches its own
  workflow run with `concurrency: publish-${{ inputs.source }}` and writes to
  its own R2 bucket and GPG signing key.
- **Zero-secret CI discard callback**: Before assembling APT metadata or
  attaching GitHub Release assets, the `publish` and `publish-log-repo` jobs
  request a GitHub Actions OIDC JWT (`id-token: write`) and query
  `GET /api/v1/ci/runs/{run_id}/discards` to fetch packages stopped mid-build.

## State Machines

### `batches.state`
`dispatching -> running -> completed | failed`

Enforced by partial unique index:
`CREATE UNIQUE INDEX uq_batches_inflight ON batches(source) WHERE state IN ('dispatching', 'running');`

This guarantees atomic per-source serialization across concurrent `waitUntil`
dispatches and the 1-minute Cron trigger.

### `build_requests.state`
- Active states (protected by `uq_requests_active` on `(source, package_url)`):
  `waiting -> dispatched -> running -> stop_requested`
- Terminal states:
  `succeeded | failed | discarded | cancelled | rejected | dispatch_failed`

## Quota and Urgency Rules

- **Scope**: 5 requests per rolling 60 minutes per project (`package_url`).
- **Reservation**: Charged on enqueue (`quota_charged = 1`).
  - Stopped while `waiting`, or failed during dispatch, or removed from
    manifest before dispatch: refunded (`quota_charged = 0`).
  - Stopped after dispatch (`dispatched` / `running`): **not** refunded, since
    CI runner minutes are already spent.
  - `source=all`: fans out to every source whose `Software.list` lists the
    package and charges one slot per fanned-out source (up to 3).
- **Urgency bypass**: Evaluated **only when quota is exhausted**.
  1. Resolve the manifest ref (`#tag=`, `#branch=`, `#latest-tag`, or default
     HEAD) to an exact commit SHA.
  2. Fetch `https://raw.githubusercontent.com/<owner>/<repo>/<sha>/debian/changelog`.
  3. Parse the top stanza `urgency=<value>` (case-insensitive, strict `=`,
     matching `dpkg-parsechangelog -S urgency`).
  4. Values in `URGENT_URGENCIES` (`emergency`, `critical`, `high`) bypass the
     hourly limit and record `(urgency, urgency_commit, urgency_checked_at)`.
  5. Missing, malformed, `unknown`, or unreachable changelog fails closed (`429`).

## Stop Semantics (`POST /api/v1/builds/:id/stop`)

- `waiting`: immediately transitioned to `cancelled`, quota refunded, CI not touched.
- `dispatched` / `running` with `Build <url>` job still `queued` or `in_progress`
  (verified against webhook state and live GitHub Jobs API when needed):
  transitioned to `stop_requested`. The package's `.deb` is discarded before
  `merge-artifacts.sh` (restoring the previous published version) and excluded
  from Release assets; its build log is preserved with a `discarded: yes` footer.
  If all `.deb` files in a batch are discarded, APT index signing and R2
  `pool`/`dists` sync are skipped and only `/log/` is published.
- `Build <url>` job already `completed` or publish already started: `409 too_late_to_stop`.

## API Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/auth/login` | Public | Redirect to GitHub OAuth |
| `GET` | `/api/auth/callback` | Public | Exchange OAuth code, set HMAC cookie |
| `POST` | `/api/auth/logout` | Session | Clear session cookie |
| `GET` | `/api/v1/me` | Session / Key | Identity, claimed projects, quota |
| `GET` | `/api/v1/status` | Public | Per-source active batch and queue summary |
| `GET` | `/api/v1/packages` | Public | Manifest packages per source |
| `POST` | `/api/v1/projects/claim` | Session | Verify `admin`/`maintain` via GitHub and claim package |
| `GET/POST/DELETE` | `/api/v1/keys` | Session | List, issue (shown once), revoke API keys |
| `GET/POST` | `/api/v1/builds` | Session / Key | List builds / enqueue build (`source` required) |
| `GET` | `/api/v1/builds/:id` | Session / Key | Build detail (by request id or intent id) |
| `POST` | `/api/v1/builds/:id/stop` | Session / Key | Idempotent stop request |
| `GET` | `/api/v1/ci/runs/:run_id/discards` | GitHub OIDC | Return discarded package URLs for a run |
| `POST` | `/api/webhooks/github` | HMAC-SHA256 | Process `workflow_job` and `workflow_run` events |
| `GET/PATCH` | `/api/v1/admin/*` | Admin Session | View queue/audit, update project hourly limit |
