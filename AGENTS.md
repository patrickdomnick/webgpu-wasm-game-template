# AGENTS.md — Agentic Workflow & Project Rules

Every agent in this repo follows these rules.

**Start here:** [`docs/REPO_MAP.md`](docs/REPO_MAP.md) says which file owns what and which files should be grepped rather than read whole.

---

## 1. Architecture & Platform Constraints

- **Target**: Apple-first standalone PWA (`iPhone 16` portrait `393×852`, `3x` DPR, Safari 26+ WebGPU, Dynamic Island + Home Indicator safe areas), with adaptive full-bleed framing for Android, tablets, and Desktop.
- **No scrolling / no browser chrome bleed**: full-bleed `100dvh`, `viewport-fit=cover`, `touch-action: none`, `overscroll-behavior: none`, `user-select: none`; HUD respects `env(safe-area-inset-*)`.
- **Compute / render split**:
  - `sim/` (TinyGo → WASM, `-target=wasip1 -buildmode=c-shared`) owns all game rules, scoring, procedural generation, and the flat `float32` scene buffer. Zero heap allocations in `Step`.
  - `src/renderer/` (WebGPU + WGSL) raytraces from that buffer.
  - `src/` (TypeScript + Vite) is a thin modular shell: WASM loading, GPU lifecycle, input, PWA, test bridge. Never duplicate game rules in TypeScript.
- **pnpm only** (never npm or yarn).

## 2. Spec-First Workflow & Token Efficiency

1. **Read only what the task needs**: `docs/REPO_MAP.md` + `docs/specs/01-game-vision.md` (short current truth) plus, when relevant, `00-platform-and-tech.md`, `02-verification-and-playtest.md`, `03-design-philosophy-and-polish.md`, or `docs/adr/`. Search `docs/specs/history/01-game-vision-deltas.md` with grep; never load it whole.
2. **Keep files modular**: keep TypeScript and Go modules focused and small so edits stay surgical and cheap on context.
3. **Update the spec with the code**: change the relevant line in `01-game-vision.md`, and add a dated delta section to `docs/specs/history/01-game-vision-deltas.md`.
4. **Small vertical slices** over speculative rewrites. Project skills: `.agents/skills/init-project`, `.agents/skills/spec-iterate`, `.agents/skills/verify-playtest`, `.agents/skills/ai-playtest-feedback`.

## 3. Dev Server & Verification Gate

- `pnpm dev` serves a hot-reloading build on **:5173** (Vite also rebuilds `sim/**/*.go` → `public/game.wasm`). E2E uses `pnpm preview` on **:4173**.
- **Fast loop while editing**: `pnpm check:contracts` (< 100 ms: Go/TS/WGSL ABI parity, WGSL reserved words, `toLinear`, no spoiler flags, relative PWA paths, i18n parity, bounds & Release Please version parity).
- **`pnpm verify:fast`** = `check:contracts` → `test:go` → `test:unit` → Worker `typecheck` → `build:wasm` (250 KB budget) → `typecheck` → `vite build`.
- **`pnpm verify`** = `verify:fast` + `pnpm test:e2e` (Playwright iPhone 16 + Desktop WebGPU playtests, pixel audit, zero console/page/HTTP/WebGPU errors). This is the definition of done.
- **`pnpm playtest:ai`** = autonomous AI playtest across all curated/daily/random boards, 4 visual themes, 24h solar transitions, 0-FPS idle check, and raycast hit audit — outputs `test-results/ai-playtest-report.md` and `.json` for feedback.
- **Security scanners**: `govulncheck` (`cd sim && go run golang.org/x/vuln/cmd/govulncheck@latest ./...`), `pnpm audit --audit-level=high`, and CodeQL run in CI.
- **Cloud containers without GPU**: if WebGPU cannot initialize in E2E, run `pnpm verify:fast` and report plainly that E2E was skipped.

### Learned Pitfalls (Enforced & Battle-Tested)
- **Linear-space color**: convert palette colors with `toLinear(c) = c * c` before lighting, encode once with `sqrt`; no double-gamma washout.
- **No WGSL reserved identifiers** (`meta`, `ref`, `self`, `type`, `using`, `class`, `static`, ...).
- **True 0-FPS idle loop & settling hints**: DOM/CSS animations must never wake the GPU loop; `stepTicks` and `rAF` are serialized with `frameInFlight`; hint pulses must decay (`hintPulseTimer`) so the GPU returns to 0 FPS when resting.
- **iOS Safari direct-tap haptics & BFCache**: attach real `<label for="ios-haptic-switch">` overlays on touch devices (never rely solely on synthetic `label.click()` or `left: -9999px` inputs), suspend `AudioContext` on `visibilitychange` hidden, handle `pageshow` for BFCache restores, and guard completion modal buttons (~400 ms) against synthetic touch ghost-clicks from the winning board tap.
- **Cloudflare D1 free-tier & clock hygiene**: cache `level_bounds` per Worker isolate (60s), skip no-op score overwrites, reject future `daily:YYYYMMDD` boards (`board_not_open_yet`), keep HTTP `426` queued in outbox, and enforce LF endings via `.gitattributes` so `*.sh` scripts run on Linux CI.
- **Large board shader scaling**: when boards grow beyond ~25 tiles, index cells via a flat grid LUT in the scene buffer (`O(1)` 3×3 neighborhood lookup) instead of looping over every tile per pixel.
- **No visual spoilers**: never encode solver/solution state in resting tile GPU flags; causal feedback only on tap or explicit Hint.
- **Releases are automated** via Release Please: write Conventional Commits (`feat:`, `fix:`, `perf:`, `chore:`, etc.) and never manually bump `package.json`, `public/sw.js` `CACHE_NAME`, or `workers/api/package.json`. See [`docs/release.md`](docs/release.md).

## 4. Autonomous Playtest Contract & Git Hygiene

- Keep `window.__GAME_TEST__` (`src/testBridge.ts`) backward-compatible: extend, never break.
- Never commit `node_modules/`, `dist/`, `test-results/`, `.wrangler/`, or `public/game.wasm`.
