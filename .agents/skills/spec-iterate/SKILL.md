---
name: spec-iterate
description: Spec-first iteration for mechanics, visuals, or architecture — update the current-truth spec and history, build a small vertical slice, verify, and record findings.
---
# Spec-Driven Iteration Workflow

1. **Orient cheaply**: read `docs/REPO_MAP.md` and `docs/specs/01-game-vision.md`. Search `docs/specs/history/01-game-vision-deltas.md` with grep if you need past rationale.
2. **Spec delta first**: update `01-game-vision.md` and add a dated delta section in `docs/specs/history/01-game-vision-deltas.md`.
3. **Minimal vertical slice**: implement rules in `sim/` with Go unit tests. Keep `sim/engine.go`, `src/main.ts` (`SCENE_BUFFER_BYTES`), and `src/renderer/raytrace.wgsl` (`SceneData`) in sync and run `pnpm check:contracts`.
4. **Verify**: run `pnpm verify` and inspect only screenshots relevant to the change.
5. **Close the loop**: update the iteration log table in `docs/specs/history/01-game-vision-deltas.md` and commit with a Conventional Commit message.
