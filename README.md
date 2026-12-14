# packages-dash

Developer dashboard and build scheduler for the ZIT Studio APT repositories
(`ZGS`, `zhento-Software-Source`, `kzhento-Software-Source`), running on
Cloudflare Workers + D1 + KV + Astro static assets at `dash.zitzhen.cn`.

## Local verification

```bash
npm install
npm run test
npm run test:scripts
npm run build
npm run check
```

## Architecture & Design

See [docs/design.md](docs/design.md) for the full D1 schema, state machines,
quota/urgency rules, stop/discard semantics, and API contract.

## Deployment Prerequisites

1. Make `zitzhen/packages-dash` public so standard GitHub-hosted runners are free.
2. Configure GitHub Actions secrets in `zitzhen/packages-dash`:
   - `ZGS_*`, `ZSS_*`, `KSS_*` (`R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`,
     `R2_SECRET_ACCESS_KEY`, `APT_GPG_PRIVATE_KEY`, `APT_GPG_PASSPHRASE`)
   - `LOG_APP_KEY` (and repo vars `LOG_APP_ID`, `LOG_APP_INSTALLATION_ID`)
3. Create two GitHub Apps:
   - **Dispatch + OAuth App**: installed on `zitzhen/packages-dash`
     (`Actions: write`, `Metadata: read`), webhooks `workflow_job` & `workflow_run`
     pointing to `https://dash.zitzhen.cn/api/webhooks/github`.
   - **Log Mirror App**: installed on `ZGS-build-log`, `ZSS-build-History`,
     `KSS-build-History` (`Contents: write`, `Releases: write`).
4. Provision D1 & KV, update IDs in `wrangler.jsonc`, set Worker secrets via
   `wrangler secret put`, apply `migrations/0001_init.sql`, and deploy.
