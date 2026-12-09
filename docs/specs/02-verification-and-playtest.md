# Spec 02 — Autonomous Verification & Test Bridge Contract

- **Status**: `Locked`

`window.__GAME_TEST__` (`src/testBridge.ts`) must remain backward-compatible so Playwright and AI agents can play deterministically without timing flakiness:
- `getSnapshot()`, `getCells()`, `getScreen()` — read-only simulation & UI state.
- `stepTicks(n)` — steps simulation deterministically, renders one frame, flushes GPU queue, serialized via `frameInFlight`.
- `startCampaign(idx)`, `startDaily(dateKey)`, `startRandom(seed)`, `tapCell(idx)`, `undo()`, `hint()` — deterministic gameplay actions.
- `setSolarHour(h)`, `setTheme(idx)`, `simulatePwaUpdate()`, `openSheet(name)`.
- `getRendererDiagnostics()`, `getAudioDiagnostics()` — validates zero WebGPU validation errors and audio state.
