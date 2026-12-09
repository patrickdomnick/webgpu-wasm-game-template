# Spec 01 — Game Vision (Current Truth: Prism Pulse Starter)

- **Status**: `Locked` (Starter Template)

Replace this file with your game's current-truth design spec when starting a new project.

## Core Loop (Starter: Prism Pulse)
- **Board**: `3×3` or `4×4` raytraced crystal prisms on a crafted slate pedestal.
- **Rule**: Tapping a prism toggles itself and its 4 orthogonal neighbors between dormant and lit. Ignite every prism to clear the board.
- **Modes**:
  1. **Starter Campaign**: 5 progressive curated levels (`3×3` → `4×4`), backed by `workers/api/seed-bounds.sql`.
  2. **Daily Resonance**: Deterministic `4×4` puzzle seeded by trusted UTC `YYYYMMDD`.
  3. **Endless Random**: Seeded `4×4` boards guaranteed solvable by construction + GF(2) verification.
- **Scoring & Mastery**: Base lit bonuses, clean-progress streak multiplier (`×1..×6`), par efficiency (`3★` at `<= par`, `2★` at `<= par+2`, `1★` otherwise), undo/hint penalties, clamped to `MaxScoreForPar`.
- **Zero Spoilers**: Resting tiles never expose solver bits; `Hint` computes an optimal tap via GF(2) Gaussian elimination only on explicit player request.
