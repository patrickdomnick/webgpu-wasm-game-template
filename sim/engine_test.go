package sim

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

func TestCuratedLevelsAreSolvableWithExactPar(t *testing.T) {
	for i, lvl := range CuratedLevels {
		var eng Engine
		eng.LoadCuratedLevel(i)
		if int(eng.gridSide) != lvl.GridSide {
			t.Fatalf("level %d gridSide = %d, want %d", i, eng.gridSide, lvl.GridSide)
		}
		if eng.parMoves <= 0 {
			t.Fatalf("level %d parMoves = %d, want > 0", i, eng.parMoves)
		}

		// Solve using ComputeHint and confirm it finishes in exactly parMoves
		steps := 0
		for eng.phase == PhasePlaying {
			hint := eng.ComputeHint()
			if hint < 0 {
				t.Fatalf("level %d ComputeHint returned -1 while playing at step %d", i, steps)
			}
			if !eng.TapCell(hint) {
				t.Fatalf("level %d TapCell(%d) failed", i, hint)
			}
			steps++
			if steps > 32 {
				t.Fatalf("level %d exceeded 32 moves", i)
			}
		}
		if eng.phase != PhaseComplete {
			t.Fatalf("level %d phase = %d, want Complete", i, eng.phase)
		}
		if steps != int(eng.parMoves) {
			t.Fatalf("level %d solved in %d moves, expected par %d", i, steps, eng.parMoves)
		}
	}
}

func TestDailyDeterminismAndRandomSolvability(t *testing.T) {
	var a, b Engine
	a.LoadDaily(20260115)
	b.LoadDaily(20260115)
	if a.boardMask != b.boardMask || a.parMoves != b.parMoves {
		t.Fatalf("LoadDaily not deterministic: (%x,%d) vs (%x,%d)", a.boardMask, a.parMoves, b.boardMask, b.parMoves)
	}

	for seed := uint32(1); seed <= 25; seed++ {
		var eng Engine
		eng.LoadRandom(seed * 97)
		mask, next, opt, ok := SolveOptimal(int(eng.gridSide), eng.boardMask)
		if !ok || next < 0 || opt <= 0 || mask == 0 {
			t.Fatalf("random seed %d unsolvable: ok=%v next=%d opt=%d", seed, ok, next, opt)
		}
	}
}

func TestUndoRestoresBoardAndScore(t *testing.T) {
	var eng Engine
	eng.LoadCuratedLevel(0)
	origMask := eng.boardMask
	origScore := eng.score

	if !eng.TapCell(0) {
		t.Fatal("TapCell(0) failed")
	}
	if eng.moves != 1 {
		t.Fatalf("moves = %d, want 1", eng.moves)
	}
	if !eng.Undo() {
		t.Fatal("Undo failed")
	}
	if eng.boardMask != origMask || eng.score != origScore || eng.moves != 0 {
		t.Fatalf("Undo did not restore state: mask=%x/%x score=%d/%d moves=%d", eng.boardMask, origMask, eng.score, origScore, eng.moves)
	}
}

func TestStepZeroAllocationsAndSettles(t *testing.T) {
	var eng Engine
	eng.LoadCuratedLevel(0)
	eng.TapCell(0)

	allocs := testing.AllocsPerRun(20, func() {
		eng.Step(1.0 / 60.0)
	})
	if allocs > 0 {
		t.Fatalf("Step allocated %.1f times per call, want 0", allocs)
	}

	for i := 0; i < 180; i++ {
		eng.Step(1.0 / 60.0)
	}
	if !eng.IsSettled() {
		t.Fatal("engine did not settle after 3 seconds of Step")
	}
}

func TestHintGlowSettlesToIdle(t *testing.T) {
	var eng Engine
	eng.LoadCuratedLevel(0)
	hint := eng.ComputeHint()
	if hint < 0 {
		t.Fatal("ComputeHint returned -1")
	}
	if eng.IsSettled() {
		t.Fatal("expected engine to animate immediately after ComputeHint")
	}

	// Step for 4 seconds (240 frames @ 60Hz): hint pulse (~3.5s) should settle to steady highlight
	for i := 0; i < 240; i++ {
		eng.Step(1.0 / 60.0)
	}
	if !eng.IsSettled() {
		t.Fatal("engine did not settle to 0-FPS idle after hint pulse completed")
	}
	hintGlowOff := SceneHeaderFloats + PaletteFloats + hint*CellSceneFloats + 6
	if eng.Scene[hintGlowOff] < 0.4 {
		t.Fatalf("expected steady hint glow after settling, got %f", eng.Scene[hintGlowOff])
	}
}

func TestSeedBoundsSqlParity(t *testing.T) {
	raw, err := os.ReadFile("../workers/api/seed-bounds.sql")
	if err != nil {
		t.Fatalf("failed to read seed-bounds.sql: %v", err)
	}
	sql := string(raw)
	for i, lvl := range CuratedLevels {
		var eng Engine
		eng.LoadCuratedLevel(i)
		par := int(eng.State[StParMoves])
		maxScore := MaxScoreForPar(lvl.GridSide, par)
		expected := fmt.Sprintf("('curated:%d', %d, %d, %d)", i, lvl.GridSide*lvl.GridSide, par, maxScore)
		if !strings.Contains(sql, expected) {
			t.Fatalf("seed-bounds.sql out of sync for curated:%d; expected %s", i, expected)
		}
	}
}
