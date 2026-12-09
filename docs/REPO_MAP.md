# Repo Map (read this before exploring)

One line per area: what owns what. For large files, `grep -n` for the symbol you need rather than reading whole files.

## Game simulation — `sim/` (Go → TinyGo WASM)
- `engine.go` — `Engine` struct, ABI constants (`SceneFloats = 168`, `StateFloats = 32`), phases, modes, state offsets.
- `gameplay.go` — `TapWorld`, `TapCell`, `Undo`, `ComputeHint`, scoring, spring `Step(dt)` with `settled` idle flag.
- `generator.go` — `CuratedLevels`, deterministic PRNG, `LoadDaily`, `LoadRandom`, `MaxScoreForPar`.
- `solver.go` — GF(2) + nullspace minimum-move solver (`SolveOptimal`).
- `solar.go` — 24-hour sun direction, warmth, and twilight curve.
- `render_sync.go` — zero-alloc packing of `Scene`, `State`, and `Cells` buffers.
- `cmd/wasm/main.go` — `//go:wasmexport` entrypoints. `cmd/export-bounds/main.go` — prints `seed-bounds.sql`.
- `engine_test.go` — solvability, determinism, undo, zero-alloc `Step` tests.

## Rendering — `src/renderer/`
- `raytrace.wgsl` — WebGPU raytracer; `SceneData` struct must match `sim/engine.go` `SceneFloats` (`168`).
- `webgpu.ts` — adapter/device setup, `createRenderPipelineAsync`, dynamic DPR scaling, `device.lost` recovery.

## App shell — `src/`
- `main.ts` (**big**, ~670 lines — grep, don't read whole) — boot, `SCENE_BUFFER_BYTES`, 0-FPS idle `rAF` loop, pointer/keyboard input, sheet orchestration.
- `wasmBridge.ts` — streaming WASM loader and typed `SimSnapshot` / `CellTelemetry` views.
- `camera.ts` — adaptive pinhole raycast matching `raytrace.wgsl` (`unprojectScreenToPlane`, `projectWorldToScreen`).
- `audio/soundscape.ts` — zero-asset procedural Web Audio + iOS `audioSession` + `'interrupted'` recovery + `navigator.vibrate`.
- `store.ts` — `localStorage` persistence with migrations, settings, auth state, offline score outbox.
- `backend.ts` — mock/Cloudflare API client with `X-Request-Id` tracing, Sync Codes, outbox flush.
- `config.ts`, `clock.ts`, `i18n.ts`, `pwa.ts`, `errorReporter.ts`, `testBridge.ts`.
- `ui/fx.ts`, `ui/sheets.ts` — DOM-only floating callouts, rolling score, leaderboard & swatch rendering.

## Backend — `workers/api/`
- `src/index.ts` — Cloudflare Worker API routes, `X-Request-Id` tracing, SHA-256 auth/sync codes, bounds check, crash/feedback intake.
- `wrangler.toml` — Worker config with `[observability]` logs + `[observability.traces]` enabled (`head_sampling_rate = 1`).
- `migrations/0001_initial.sql`, `seed-bounds.sql`.

## Automation & Tests
- `scripts/check-contracts.mjs` — fast <100 ms guard (ABI, WGSL, spoilers, PWA paths, i18n, bounds, release parity).
- `scripts/inspect-backend.mjs`, `scripts/sync-feedback-to-github.mjs`, `scripts/player-stats.mjs`, `scripts/check-conventional-commit.mjs`, `scripts/classify-dependabot-pr.mjs`.
- `tests/unit/*.test.mjs`, `tests/e2e/playtest.spec.ts` (PR gate), `tests/e2e/ai-playtest.spec.ts` (`pnpm playtest:ai` feedback generator), `tests/e2e/pixel-audit.ts`, `tests/e2e/webgpu-flags.ts`.
