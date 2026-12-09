package sim

// CuratedLevel defines one of the 5 built-in starter campaign levels.
type CuratedLevel struct {
	GridSide int
	ThemeIdx int
	Seed     uint32
	Taps     int
}

// CuratedLevels provides 5 progressive starter boards (3x3 warmups -> 4x4 challenges).
// Replace or expand this list when designing your own campaign!
var CuratedLevels = [5]CuratedLevel{
	{GridSide: 3, ThemeIdx: 0, Seed: 101, Taps: 2},
	{GridSide: 3, ThemeIdx: 0, Seed: 204, Taps: 3},
	{GridSide: 3, ThemeIdx: 1, Seed: 309, Taps: 4},
	{GridSide: 4, ThemeIdx: 2, Seed: 417, Taps: 4},
	{GridSide: 4, ThemeIdx: 3, Seed: 523, Taps: 6},
}

// MaxScoreForPar returns the deterministic theoretical ceiling used by D1 anti-cheat bounds.
func MaxScoreForPar(gridSide int, parMoves int) int32 {
	n := int32(gridSide * gridSide)
	// Base clear + perfect par bonus + streak multiplier ceiling
	return n*120 + int32(parMoves)*250 + 1500
}

type xorshift32 struct {
	state uint32
}

func (r *xorshift32) next() uint32 {
	x := r.state
	if x == 0 {
		x = 0x9E3779B9
	}
	x ^= x << 13
	x ^= x >> 17
	x ^= x << 5
	r.state = x
	return x
}

// GenerateBoard creates a guaranteed-solvable board by applying `tapCount` distinct random moves
// from the solved state, then solving for the true minimum par moves.
func GenerateBoard(gridSide int, seed uint32, tapCount int) (boardMask uint16, parMoves int) {
	if gridSide < 3 {
		gridSide = 3
	}
	if gridSide > MaxGridSide {
		gridSide = MaxGridSide
	}
	n := gridSide * gridSide
	if tapCount < 1 {
		tapCount = 1
	}
	if tapCount >= n {
		tapCount = n - 1
	}

	rng := xorshift32{state: seed ^ (uint32(gridSide) * 0x85EBCA6B)}
	var order [MaxCells]int
	for i := 0; i < n; i++ {
		order[i] = i
	}
	for i := n - 1; i > 0; i-- {
		j := int(rng.next() % uint32(i+1))
		order[i], order[j] = order[j], order[i]
	}

	mask := fullBoardMask(gridSide)
	for i := 0; i < tapCount; i++ {
		mask ^= ToggleMask(gridSide, order[i])
	}
	if mask == fullBoardMask(gridSide) {
		mask ^= ToggleMask(gridSide, order[0])
	}

	_, _, optimal, ok := SolveOptimal(gridSide, mask)
	if !ok || optimal < 1 {
		optimal = 1
	}
	return mask, optimal
}

func (e *Engine) startBoard(mode int32, levelIdx int32, gridSide int, themeIdx int, seed uint32, tapCount int) {
	mask, par := GenerateBoard(gridSide, seed, tapCount)

	e.phase = PhasePlaying
	e.mode = mode
	e.levelIndex = levelIdx
	e.gridSide = int32(gridSide)
	e.themeIdx = int32(themeIdx % NumThemes)
	e.seed = seed

	e.boardMask = mask
	e.fullMask = fullBoardMask(gridSide)
	e.parMoves = int32(par)
	e.moves = 0
	e.score = 0
	e.stars = 0
	e.streak = 0
	e.maxStreak = 0
	e.undoCount = 0
	e.hintCount = 0
	e.hintCell = -1
	e.hintPulseTimer = 0
	e.undoTop = 0
	e.lastTapCell = -1
	e.lastTapDeltaLit = 0
	e.shockProgress = 0
	e.shockActive = 0
	e.shakeTimer = 0
	e.shakeMag = 0
	e.settled = false

	pitch := e.cellPitch()
	half := float32(gridSide-1) * 0.5 * pitch
	for i := 0; i < MaxCells; i++ {
		r := i / gridSide
		c := i % gridSide
		wx := float32(c)*pitch - half
		wz := float32(r)*pitch - half
		isLit := float32(0)
		if i < gridSide*gridSide && (e.boardMask&(1<<uint(i))) != 0 {
			isLit = 1
		}
		e.cellAnims[i] = cellAnim{
			wx:     wx,
			wz:     wz,
			lift:   0,
			liftV:  0,
			litVis: isLit,
			pulse:  0,
			scale:  1.0,
		}
	}

	e.renderSync()
}

// LoadCuratedLevel loads one of the 5 starter campaign levels (0..4).
func (e *Engine) LoadCuratedLevel(idx int) {
	if idx < 0 {
		idx = 0
	}
	if idx >= len(CuratedLevels) {
		idx = len(CuratedLevels) - 1
	}
	lvl := CuratedLevels[idx]
	e.startBoard(ModeCampaign, int32(idx), lvl.GridSide, lvl.ThemeIdx, lvl.Seed, lvl.Taps)
}

// LoadDaily loads a deterministic daily puzzle from dateKey (YYYYMMDD).
func (e *Engine) LoadDaily(dateKey uint32) {
	if dateKey == 0 {
		dateKey = 20260101
	}
	seed := dateKey*0x9E3779B1 ^ 0x45D9F3B
	theme := int(dateKey % uint32(NumThemes))
	e.startBoard(ModeDaily, int32(dateKey%100000), 4, theme, seed, 5)
}

// LoadRandom loads a seeded random 4x4 puzzle.
func (e *Engine) LoadRandom(seed uint32) {
	if seed == 0 {
		seed = 1337
	}
	theme := int((seed >> 3) % uint32(NumThemes))
	taps := 4 + int(seed%3)
	e.startBoard(ModeRandom, 0, 4, theme, seed, taps)
}
