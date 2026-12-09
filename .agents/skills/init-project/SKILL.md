---
name: init-project
description: Customize this template repository for a brand-new game — renames starter identifiers, sets up specs, updates bounds, and verifies everything passes.
---
# Initialize New Game From Template

1. Read `SETUP.md` and confirm the user's chosen **Game Name**, **slug**, **Sync Code prefix** (`XX-`), **Go module path**, and **Cloudflare Worker/D1 names**.
2. Rename all starter identifiers listed in `SETUP.md` across `package.json`, `index.html`, `public/manifest.webmanifest`, `public/sw.js`, `src/i18n.ts`, `src/store.ts`, `sim/go.mod`, `sim/cmd/wasm/main.go`, `sim/cmd/export-bounds/main.go`, `workers/api/wrangler.toml`, `workers/api/package.json`, `workers/api/src/index.ts`, `.github/workflows/deploy-worker.yml`, `.env.example`, `README.md`, and `tests/unit/worker-api.test.mjs`.
3. Update `docs/specs/01-game-vision.md` with the new game's core loop.
4. Run `pnpm verify` to confirm all contracts, tests, WASM build, Vite build, and Playwright WebGPU E2E tests pass cleanly.
