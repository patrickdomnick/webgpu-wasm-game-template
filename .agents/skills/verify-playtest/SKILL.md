---
name: verify-playtest
description: Verifies changes end to end — fast contract guard, Go and Node/SQLite tests, WASM and Vite builds, Playwright WebGPU playtests, and targeted screenshot checks.
---
# Build & Playtest Verification

1. **While editing**: run `pnpm check:contracts` (< 100 ms) and targeted unit/Go tests.
2. **Before reporting**: run `pnpm verify` (`verify:fast` + `test:e2e`).
3. **Visual checks**: inspect screenshots in `test-results/` for contrast/pop (no grey double-gamma wash), zero resting spoilers, and safe-area framing on both mobile (`393×852`) and desktop (`1280×800`).
4. **Report**: state exact commands run, WASM binary size, and observed results.
