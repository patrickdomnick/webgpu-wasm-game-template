package sim

import "math"

// Visual theme palettes (sRGB values 0..1; shader applies toLinear once before lighting).
var themePalettes = [NumThemes][NumPaletteColors][4]float32{
	// 0: Jewel Atelier (Midnight Slate + Warm Sapphire + Champagne Gold)
	{
		{0.08, 0.11, 0.19, 1.0}, // sky top
		{0.16, 0.21, 0.34, 1.0}, // horizon
		{0.19, 0.23, 0.31, 1.0}, // board slate
		{0.26, 0.31, 0.42, 1.0}, // dormant prism
		{0.18, 0.78, 0.96, 1.0}, // lit prism (aqua sapphire)
		{0.98, 0.76, 0.28, 1.0}, // accent / shockwave gold
	},
	// 1: Cyber Arcade (Deep Indigo + Neon Magenta + Electric Cyan)
	{
		{0.06, 0.05, 0.16, 1.0},
		{0.15, 0.10, 0.32, 1.0},
		{0.14, 0.13, 0.24, 1.0},
		{0.27, 0.22, 0.40, 1.0},
		{0.96, 0.28, 0.72, 1.0},
		{0.20, 0.95, 0.88, 1.0},
	},
	// 2: Sunlit Studio (Warm Cream-Teal + Terracotta + Emerald)
	{
		{0.13, 0.22, 0.26, 1.0},
		{0.26, 0.37, 0.40, 1.0},
		{0.28, 0.31, 0.33, 1.0},
		{0.38, 0.40, 0.42, 1.0},
		{0.22, 0.88, 0.62, 1.0},
		{0.99, 0.56, 0.32, 1.0},
	},
	// 3: Cathedral Glass (Velvet Plum + Ruby + Amber Rose)
	{
		{0.12, 0.07, 0.15, 1.0},
		{0.25, 0.14, 0.28, 1.0},
		{0.22, 0.18, 0.25, 1.0},
		{0.34, 0.27, 0.37, 1.0},
		{0.98, 0.64, 0.22, 1.0},
		{0.96, 0.36, 0.52, 1.0},
	},
}

func (e *Engine) renderSync() {
	solar := ComputeSolarState(e.solarHour)

	pitch := e.cellPitch()
	boardHalf := float32(e.gridSide)*pitch*0.5 + 0.32

	// Header [0..15]
	e.Scene[0] = float32(e.gridSide)
	e.Scene[1] = pitch
	e.Scene[2] = boardHalf
	e.Scene[3] = float32(e.themeIdx)

	e.Scene[4] = solar.DirX
	e.Scene[5] = solar.DirY
	e.Scene[6] = solar.DirZ
	e.Scene[7] = solar.Intensity

	e.Scene[8] = solar.Warmth
	e.Scene[9] = solar.Twilight
	e.Scene[10] = e.shockProgress
	e.Scene[11] = e.shockActive

	shakeFactor := float32(0)
	if e.shakeTimer > 0 {
		shakeFactor = e.shakeMag * (e.shakeTimer / 0.28)
	}
	e.Scene[12] = e.shakeDirX * shakeFactor
	e.Scene[13] = e.shakeDirZ * shakeFactor
	e.Scene[14] = float32(e.phase)
	e.Scene[15] = e.timeSec

	// Palette [16..39]
	pal := themePalettes[e.themeIdx%NumThemes]
	for c := 0; c < NumPaletteColors; c++ {
		base := SceneHeaderFloats + c*4
		e.Scene[base+0] = pal[c][0]
		e.Scene[base+1] = pal[c][1]
		e.Scene[base+2] = pal[c][2]
		e.Scene[base+3] = pal[c][3]
	}

	// Cells [40..167]
	n := int(e.gridSide * e.gridSide)
	cellBase := SceneHeaderFloats + PaletteFloats
	for i := 0; i < MaxCells; i++ {
		off := cellBase + i*CellSceneFloats
		tOff := i * 4
		if i < n {
			a := e.cellAnims[i]
			e.Scene[off+0] = a.wx
			e.Scene[off+1] = a.lift
			e.Scene[off+2] = a.wz
			e.Scene[off+3] = a.scale

			hintGlow := float32(0)
			if e.hintCell == int32(i) {
				if e.hintPulseTimer > 0 {
					hintGlow = 0.55 + 0.45*float32(math.Sin(float64(e.hintPulseTimer)*5.5))
				} else {
					hintGlow = 0.55
				}
			}
			e.Scene[off+4] = a.litVis
			e.Scene[off+5] = a.pulse
			e.Scene[off+6] = hintGlow
			e.Scene[off+7] = 1.0

			e.Cells[tOff+0] = a.wx
			e.Cells[tOff+1] = a.lift + 0.16
			e.Cells[tOff+2] = a.wz
			if (e.boardMask & (1 << uint(i))) != 0 {
				e.Cells[tOff+3] = 1
			} else {
				e.Cells[tOff+3] = 0
			}
		} else {
			for k := 0; k < CellSceneFloats; k++ {
				e.Scene[off+k] = 0
			}
			for k := 0; k < 4; k++ {
				e.Cells[tOff+k] = 0
			}
		}
	}

	// State buffer [0..31]
	litCount := popcount16(e.boardMask)
	cleanPct := int32(100)
	if e.moves > e.parMoves && e.moves > 0 {
		cleanPct = (e.parMoves * 100) / e.moves
		if cleanPct < 0 {
			cleanPct = 0
		}
	}

	e.State[StPhase] = float32(e.phase)
	e.State[StMode] = float32(e.mode)
	e.State[StLevelIndex] = float32(e.levelIndex)
	e.State[StGridSide] = float32(e.gridSide)
	e.State[StMoves] = float32(e.moves)
	e.State[StParMoves] = float32(e.parMoves)
	e.State[StScore] = float32(e.score)
	e.State[StStars] = float32(e.stars)
	e.State[StStreak] = float32(e.streak)
	e.State[StMaxStreak] = float32(e.maxStreak)
	e.State[StLitCount] = float32(litCount)
	e.State[StTotalCells] = float32(n)
	e.State[StUndoCount] = float32(e.undoCount)
	e.State[StHintCount] = float32(e.hintCount)
	e.State[StHintCell] = float32(e.hintCell)
	e.State[StThemeIdx] = float32(e.themeIdx)
	e.State[StSolarHour] = e.solarHour
	if e.settled {
		e.State[StIsSettled] = 1
	} else {
		e.State[StIsSettled] = 0
	}
	e.State[StAudioTapSeq] = float32(e.audioTapSeq)
	e.State[StAudioStreakSeq] = float32(e.audioStreakSeq)
	e.State[StAudioVictorySeq] = float32(e.audioVictorySeq)
	e.State[StAudioUndoSeq] = float32(e.audioUndoSeq)
	e.State[StAudioHintSeq] = float32(e.audioHintSeq)
	e.State[StLastTapCell] = float32(e.lastTapCell)
	e.State[StLastTapDeltaLit] = float32(e.lastTapDeltaLit)
	e.State[StSeedLo] = float32(e.seed & 0xFFFF)
	e.State[StSeedHi] = float32((e.seed >> 16) & 0xFFFF)
	e.State[StCleanPct] = float32(cleanPct)
	e.State[StShockProgress] = e.shockProgress
}
