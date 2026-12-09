# WebGPU + TinyGo WASM PWA Game Template

A production-grade, **mobile-first, Apple-first** (plus Android & Desktop) starter repository for real-time **WebGPU raytraced** games powered by **TinyGo WebAssembly**, **Cloudflare Workers + D1**, full CI/CD, observability, and AI-agent workflows.

> **Out-of-the-box playable starter (`Prism Pulse`)**: includes a tiny 3×3 / 4×4 raytraced crystal-resonance puzzle with deterministic Daily challenges, Endless Random boards, a GF(2) optimal Hint solver, procedural Web Audio, haptics, and autonomous Playwright WebGPU E2E tests — ready to run on day 1 and trivial to swap out for your own game.

## What Is Included

- **Platform & PWA Shell (`src/`, `public/`)**:
  - Apple-first standalone PWA (`viewport-fit=cover`, Dynamic Island & Home Indicator safe areas, `100dvh`, zero scroll/overscroll/selection) + adaptive full-bleed framing for Android, tablets, and Desktop.
  - Touch + mouse + keyboard shortcuts (`U` / `Ctrl+Z` Undo, `H` Hint, `R` Restart, `Esc` Menu).
  - Atomic Service Worker (`public/sw.js`) with 3s lie-fi timeout, `updateViaCache: 'none'`, `version.json` probe, and 1-tap in-app update banner (never reloads mid-game).
  - Cross-platform install UX (`beforeinstallprompt` on Android/Chrome/Edge, Safari iOS & macOS install hints).
  - Battery Saver mode (dynamic DPR cap), true **0-FPS event-driven idle loop**, and automatic WebGPU `device.lost` recovery.
- **Compute / Render Split (`sim/` + `src/renderer/`)**:
  - Deterministic pure-Go simulation compiled via TinyGo (`-target=wasip1 -buildmode=c-shared`, ~31 KB raw WASM) with zero per-frame allocations in `Step(dt)`.
  - WebGPU WGSL raytracer with linear-space lighting (`toLinear` → single `sqrt`), 24-hour real-time solar lighting drift, 4 visual themes, and zero resting spoiler flags.
- **Zero-Asset Audio, Haptics & i18n (`src/audio/`, `src/i18n.ts`)**:
  - Procedural pentatonic Web Audio soundscape with iOS `navigator.audioSession.type = 'playback'`, `'interrupted'` recovery, and CoreAudio route healing.
  - Android `navigator.vibrate` + iOS Safari `checkbox[switch]` Taptic Engine hook.
  - Typed i18n dictionary + language switcher + contract key-parity check.
- **Zero-Cost Edge Backend & Tracing (`workers/api/`)**:
  - Cloudflare Worker + D1 SQLite: anonymous-first 256-bit device tokens (SHA-256 hashed), single-use expiring Sync Codes (`PP-XXXX-XX`), offline score Outbox, per-board `level_bounds` anti-cheat, trusted `/api/time`, `/api/health`.
  - End-to-end `X-Request-Id` tracing + `[observability.traces]` (`head_sampling_rate = 1`) + crash & feedback → GitHub Issues daily sync + `pnpm api:inspect` read-only CLI + 6-hour health monitor + nightly player stats badges.
- **CI/CD, Security & AI Ergonomics (`.github/`, `AGENTS.md`, `scripts/`)**:
  - Fail-fast `<100ms` contract guard (`pnpm check:contracts`), Go unit tests, `govulncheck` Go vulnerability scanner, `pnpm audit`, Node `node:sqlite` Worker tests, CodeQL (Go + TS/JS), Playwright SwiftShader WebGPU E2E (mobile + desktop), plus `pnpm playtest:ai` autonomous playtest & feedback report generator.
  - Conventional Commits guard, Release Please automated versioning/changelogs, Dependabot with 7-day cooldown & CI-gated minor/patch auto-merge.
  - Token-efficient `AGENTS.md`, `docs/REPO_MAP.md`, living specs, ADRs, and `.agents/skills/`.

## Quickstart

```bash
# 1. Install dependencies (and pinned Go/TinyGo via `bash scripts/setup-env.sh` if needed)
pnpm install
pnpm --dir workers/api install

# 2. Run full verification (contracts + Go + Worker SQLite + WASM + Vite + Playwright WebGPU E2E)
pnpm verify

# 3. Run autonomous AI playtest & generate feedback report (`test-results/ai-playtest-report.md`)
pnpm playtest:ai

# 4. Start hot-reloading dev server (auto-rebuilds Go WASM + Vite HMR on :5173)
pnpm dev
```

See [`SETUP.md`](SETUP.md) for customizing identifiers, enabling GitHub Pages, and connecting Cloudflare Workers + D1 in 3 minutes.
