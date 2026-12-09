---
name: ai-playtest-feedback
description: Run the autonomous AI playtester to play every mode with real touch inputs, audit visuals/battery/ergonomics, and gather actionable gameplay feedback.
---
# Autonomous AI Playtest & Feedback Workflow

Use this skill whenever tuning gameplay balance, visual contrast, touch raycasting, or battery behavior, or when asked to "playtest the game and gather feedback".

1. **Run the autonomous AI playtest**:
   ```bash
   pnpm build && pnpm playtest:ai
   ```
2. **Read the generated feedback report**:
   - Open `test-results/ai-playtest-report.md` (and `test-results/ai-playtest-report.json` if structured metrics are needed).
3. **Inspect targeted screenshots only if a metric flags something** (e.g. `test-results/ai-playtest/theme-*.png` or `solar-*.png`).
4. **Synthesize prioritized feedback**:
   - Report raycast hit rate, level solve/par balance, contrast & saturation across all themes, solar lighting drift, and 0-FPS idle frame verification.
   - Propose concrete improvements (and log validated changes in `docs/specs/01-game-vision.md` + `docs/specs/history/01-game-vision-deltas.md`).
