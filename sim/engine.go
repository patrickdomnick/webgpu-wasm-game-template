package sim

const (
	MaxGridSide = 4
	MaxCells    = MaxGridSide * MaxGridSide // 16

	SceneHeaderFloats = 16
	NumPaletteColors  = 6
	PaletteFloats     = NumPaletteColors * 4 // 24
	CellSceneFloats   = 8
	SceneFloats       = SceneHeaderFloats + PaletteFloats + MaxCells*CellSceneFloats // 168

	StateFloats         = 32
	CellTelemetryFloats = MaxCells * 4 // 64
	MaxUndoHistory      = 64
)

// Game phases.
const (
	PhaseMenu     = 0
	PhasePlaying  = 1
	PhaseComplete = 2
)

// Game modes.
const (
	ModeCampaign = 0
	ModeDaily    = 1
	ModeRandom   = 2
)

// Visual theme count.
const NumThemes = 4

// State buffer indices.
const (
	StPhase           = 0
	StMode            = 1
	StLevelIndex      = 2
	StGridSide        = 3
	StMoves           = 4
	StParMoves        = 5
	StScore           = 6
	StStars           = 7
	StStreak          = 8
	StMaxStreak       = 9
	StLitCount        = 10
	StTotalCells      = 11
	StUndoCount       = 12
	StHintCount       = 13
	StHintCell        = 14
	StThemeIdx        = 15
	StSolarHour       = 16
	StIsSettled       = 17
	StAudioTapSeq     = 18
	StAudioStreakSeq  = 19
	StAudioVictorySeq = 20
	StAudioUndoSeq    = 21
	StAudioHintSeq    = 22
	StLastTapCell     = 23
	StLastTapDeltaLit = 24
	StSeedLo          = 25
	StSeedHi          = 26
	StCleanPct        = 27
	StShockProgress   = 28
)

type undoEntry struct {
	mask      uint16
	score     int32
	streak    int32
	maxStreak int32
	moves     int32
}

type cellAnim struct {
	wx     float32
	wz     float32
	lift   float32
	liftV  float32
	litVis float32
	pulse  float32
	scale  float32
}

// Engine holds all deterministic game state and flat linear-memory render buffers.
// Zero heap allocations occur in Step(dt) or RenderSync().
type Engine struct {
	Scene [SceneFloats]float32
	State [StateFloats]float32
	Cells [CellTelemetryFloats]float32

	phase      int32
	mode       int32
	levelIndex int32
	gridSide   int32
	seed       uint32

	boardMask uint16
	fullMask  uint16
	parMoves  int32
	moves     int32
	score     int32
	stars     int32
	streak    int32
	maxStreak int32
	undoCount      int32
	hintCount      int32
	hintCell       int32
	hintPulseTimer float32

	themeIdx  int32
	solarHour float32
	timeSec   float32
	settled   bool

	shakeTimer    float32
	shakeMag      float32
	shakeDirX     float32
	shakeDirZ     float32
	shockProgress float32
	shockActive   float32

	audioTapSeq     int32
	audioStreakSeq  int32
	audioVictorySeq int32
	audioUndoSeq    int32
	audioHintSeq    int32
	lastTapCell     int32
	lastTapDeltaLit int32

	cellAnims [MaxCells]cellAnim
	undoStack [MaxUndoHistory]undoEntry
	undoTop   int
}

// Reset initializes the engine to the menu state with a calm showcase board.
func (e *Engine) Reset() {
	e.phase = PhaseMenu
	e.mode = ModeCampaign
	e.levelIndex = 0
	e.themeIdx = 0
	if e.solarHour <= 0 {
		e.solarHour = 14.5
	}
	e.LoadCuratedLevel(0)
	e.phase = PhaseMenu
	e.settled = true
	e.renderSync()
}

// SetTheme switches the active visual palette (0..NumThemes-1).
func (e *Engine) SetTheme(idx int) {
	if idx < 0 {
		idx = 0
	}
	e.themeIdx = int32(idx % NumThemes)
	e.settled = false
	e.renderSync()
}

// SetTimeOfDayHours sets the 24-hour solar clock (0..24) for real-time lighting drift.
func (e *Engine) SetTimeOfDayHours(hours float32) {
	for hours < 0 {
		hours += 24
	}
	for hours >= 24 {
		hours -= 24
	}
	e.solarHour = hours
	e.settled = false
	e.renderSync()
}

// IsSettled reports whether all springs and shockwaves have come to rest (0-FPS idle throttle).
func (e *Engine) IsSettled() bool {
	return e.settled
}
