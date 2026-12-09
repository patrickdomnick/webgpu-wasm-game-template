# ADR 0002 — Autonomous Headless Verification via Chromium WebGPU

- **Status**: Accepted

## Decision
Use Playwright Chromium (`channel: "chromium"`) with ANGLE SwiftShader WebGPU flags (`tests/e2e/webgpu-flags.ts`) across both mobile portrait (`393×852 @ 3x`) and desktop (`1280×800`) profiles, paired with `window.__GAME_TEST__` so CI and AI agents verify real WGSL compilation, raytraced pixels, and full gameplay with zero hardware GPU.
