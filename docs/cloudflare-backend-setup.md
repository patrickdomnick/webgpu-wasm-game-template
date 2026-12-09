# Cloudflare Workers + D1 Backend Setup & Operations

Run a **\$0/month cross-platform backend** (auth, sync codes, leaderboards, trusted clock, feedback, crash telemetry, and tracing) on **Cloudflare Workers + D1**.

## 1. Local Development
```bash
pnpm --dir workers/api install
pnpm api:dev
```
Temporarily point `public/config.json` to `"mode": "cloudflare"` and `"apiBaseUrl": "http://localhost:8787"` to test live endpoints locally.

## 2. Production Provisioning
```bash
cd workers/api
npx wrangler login
npx wrangler d1 create prism-pulse-db
```
Paste the `database_id` into `workers/api/wrangler.toml`, add `CLOUDFLARE_API_TOKEN` & `CLOUDFLARE_ACCOUNT_ID` to GitHub Actions Secrets, and run `pnpm api:deploy` (or push to `main`).

## 3. Tracing, Logs & Read-Only Inspection
- `workers/api/wrangler.toml` enables `[observability.logs]` and `[observability.traces]` (`head_sampling_rate = 1`).
- Every client request generates an `X-Request-Id` header echoed by the Worker, attached to structured JSON logs, and saved on `client_errors.request_id`.
- Copy `.env.example` → `.env.local` with a read-only token and run:
  - `pnpm api:inspect --health`
  - `pnpm api:inspect --db`
  - `pnpm api:inspect --logs`
- Live tail: `pnpm api:tail`
- 5-second rollback: `pnpm --dir workers/api run rollback`
