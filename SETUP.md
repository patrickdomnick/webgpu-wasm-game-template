# Template Customization & Setup Checklist

Use this checklist right after clicking **Use this template** on GitHub (or ask your AI agent to run `.agents/skills/init-project/SKILL.md`).

---

## 1. Starter Identifiers to Rename for Your Game

| What | Starter Value | Where to Update |
| :--- | :--- | :--- |
| App Name | `Prism Pulse` | `index.html`, `public/manifest.webmanifest`, `src/i18n.ts`, `README.md` |
| Package / Repo Slug | `prism-pulse` | `package.json`, `public/sw.js` (`prism-pulse-v0.1.0`), `src/store.ts` (`prism-pulse-store-v1`) |
| Go Module Path | `github.com/patrickdomnick/webgpu-wasm-game-template/sim` | `sim/go.mod`, `sim/cmd/wasm/main.go`, `sim/cmd/export-bounds/main.go` |
| Sync Code Prefix | `PP-` (`PP-XXXX-XX`) | `workers/api/src/index.ts`, `src/i18n.ts`, `index.html`, `tests/unit/worker-api.test.mjs` |
| Worker & D1 Names | `prism-pulse-api`, `prism-pulse-db` | `workers/api/wrangler.toml`, `workers/api/package.json`, `.github/workflows/deploy-worker.yml`, `.env.example` |
| Security & Docs URLs | Template GitHub URLs | `SECURITY.md`, `docs/release.md` |

After renaming, run `pnpm verify` to verify every contract, unit test, WASM build, and WebGPU E2E test passes.

---

## 2. Enable GitHub Pages, Release Please & CI Rules (One Command)

After creating your repo from this template, run this once with `gh` (replace `OWNER/REPO`):

```bash
# 1. Allow GitHub Actions to open/approve Release Please & Dependabot Auto-Merge PRs
gh api -X PUT repos/OWNER/REPO/actions/permissions/workflow -f default_workflow_permissions=read -F can_approve_pull_request_reviews=true

# 2. Enable GitHub Pages (Workflow source) — Deploy to GitHub Pages also passes enablement: true
gh api -X POST repos/OWNER/REPO/pages -f build_type=workflow

# 3. Require the CI status check on main before PR merges (recommended)
gh api -X POST repos/OWNER/REPO/rulesets --input - <<'EOF'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "required_status_checks": [{ "context": "Verify Contracts, Go Sim, Worker SQLite, WASM & Vite Build" }]
      }
    }
  ]
}
EOF
```

- Optional custom domain: add `public/CNAME` containing your domain and add it to `workers/api/wrangler.toml` `ALLOWED_ORIGINS`.

---

## 3. Provision Cloudflare Workers + D1 Backend (3 Minutes, \$0/Month)

Until configured, the app automatically runs in **offline/mock mode** and Cloudflare CI jobs skip remote deploys cleanly.

1. Create your D1 database:
   ```bash
   cd workers/api
   npx wrangler login
   npx wrangler d1 create prism-pulse-db
   ```
2. Copy the returned `database_id` into `workers/api/wrangler.toml`.
3. Add GitHub Actions **Repository Secrets**:
   - `CLOUDFLARE_API_TOKEN` (`Account → D1: Edit` + `Account → Workers Scripts: Edit`)
   - `CLOUDFLARE_ACCOUNT_ID`
4. Deploy manually once or push to `main`:
   ```bash
   pnpm api:deploy
   ```
5. Set the returned Worker URL in `public/config.json`:
   ```json
   "leaderboard": {
     "mode": "cloudflare",
     "apiBaseUrl": "https://prism-pulse-api.<your-subdomain>.workers.dev",
     "requestTimeoutMs": 6000
   }
   ```
   Also set GitHub Actions **Repository Variable** `API_BASE_URL` to the same URL for 6-hour health monitoring.

---

## 4. Replace the Starter Game ("Prism Pulse") With Your Game

1. Update `docs/specs/01-game-vision.md` with your mechanics, visual design, and scoring rules.
2. Replace rules & generator in `sim/` (`gameplay.go`, `generator.go`, `solver.go`), keeping `Engine.Scene`, `Engine.State`, and zero-alloc `Step(dt)` intact.
3. Update `src/renderer/raytrace.wgsl` (`SceneData`) and `src/main.ts` (`SCENE_BUFFER_BYTES`) to match `sim.SceneFloats`, then run `pnpm check:contracts`.
4. Regenerate D1 anti-cheat bounds (`cd sim && go run ./cmd/export-bounds > ../workers/api/seed-bounds.sql`) and update `tests/e2e/playtest.spec.ts` to play your new loop.
