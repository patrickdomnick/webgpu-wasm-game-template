# Release, Deploy & Dependency Rules

## Releasing (Automated via Release Please)
- Releases are automated by **Release Please** (`.github/workflows/release.yml` + `release-please-config.json` + `.release-please-manifest.json`), driven by [Conventional Commits](https://www.conventionalcommits.org/) on `main`:
  - `feat:` → minor bump (`X.Y.0`)
  - `fix:`, `perf:`, `revert:` → patch bump (`X.Y.Z`)
  - `feat!:` / `fix!:` or `BREAKING CHANGE:` → major bump (`X.0.0`)
  - `chore:`, `docs:`, `test:`, `ci:`, `refactor:`, `style:`, `build:` → hidden from release notes
- **Files updated automatically by the Release PR** (do not bump manually):
  - `package.json`
  - `workers/api/package.json`
  - `public/sw.js` (`CACHE_NAME = '...-vX.Y.Z'; // x-release-please-version`)
  - `.release-please-manifest.json`
  - `CHANGELOG.md`
- `pnpm check:contracts` verifies cross-file parity across these files.

## Deploys
- `.github/workflows/deploy-pages.yml` builds WASM + Vite and publishes `./dist` to GitHub Pages on push to `main`.
- `.github/workflows/deploy-worker.yml` runs tests, applies D1 migrations, syncs `seed-bounds.sql` when changed, deploys the Cloudflare Worker, and smoke-tests `/api/health`. Unconfigured repos skip remote steps cleanly.

## CI & Dependencies
- `.github/workflows/ci.yml` runs with zero secrets (contracts, `pnpm audit`, Go tests, `govulncheck`, Node/SQLite Worker tests, WASM/Vite builds, Playwright WebGPU E2E). Do **not** rename its workflow (`CI (Pull Request Gate)`) or job (`Verify Contracts, Go Sim, Worker SQLite, WASM & Vite Build`): `dependabot-auto-merge.yml` and branch rulesets match them by name.
- `.github/dependabot.yml` groups minor/patch updates with a 7-day cooldown; `dependabot-auto-merge.yml` squash-merges passing minor/patch/security PRs and holds major bumps for human review.

## Portability Invariant
- Keep `vite.config.ts` at `base: './'` and every runtime asset/PWA URL relative (`./game.wasm`, `./manifest.webmanifest`, `./sw.js`, `./apple-touch-icon.png`) so the same bundle runs on `localhost`, custom domains, and subpath GitHub Pages URLs.
