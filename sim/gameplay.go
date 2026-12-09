package sim

func (e *Engine) cellPitch() float32 {
	if e.gridSide <= 3 {
		return 1.38
	}
	return 1.12
}

// TapWorld maps a world-space board-plane tap (wx, wz) to the closest active prism cell.
func (e *Engine) TapWorld(wx, wz float32) bool {
	if e.phase != PhasePlaying {
		return false
	}
	n := int(e.gridSide * e.gridSide)
	maxDistSq := e.cellPitch() * 0.52
	maxDistSq *= maxDistSq

	bestIdx := -1
	bestDistSq := maxDistSq
	for i := 0; i < n; i++ {
		dx := wx - e.cellAnims[i].wx
		dz := wz - e.cellAnims[i].wz
		d2 := dx*dx + dz*dz
		if d2 <= bestDistSq {
			bestDistSq = d2
			bestIdx = i
		}
	}
	if bestIdx < 0 {
		return false
	}
	return e.TapCell(bestIdx)
}

// TapCell toggles cell idx and its orthogonal neighbors, updating score, streak, and juice timers.
func (e *Engine) TapCell(idx int) bool {
	if e.phase != PhasePlaying {
		return false
	}
	n := int(e.gridSide * e.gridSide)
	if idx < 0 || idx >= n {
		return false
	}

	if e.undoTop < MaxUndoHistory {
		e.undoStack[e.undoTop] = undoEntry{
			mask:      e.boardMask,
			score:     e.score,
			streak:    e.streak,
			maxStreak: e.maxStreak,
			moves:     e.moves,
		}
		e.undoTop++
	}

	prevLit := popcount16(e.boardMask)
	tMask := ToggleMask(int(e.gridSide), idx)
	e.boardMask ^= tMask
	newLit := popcount16(e.boardMask)
	deltaLit := newLit - prevLit

	e.moves++
	e.hintCell = -1
	e.hintPulseTimer = 0
	e.lastTapCell = int32(idx)
	e.lastTapDeltaLit = int32(deltaLit)
	e.audioTapSeq++

	// Pulse & spring feedback on affected cells
	for i := 0; i < n; i++ {
		if (tMask & (1 << uint(i))) != 0 {
			e.cellAnims[i].pulse = 1.0
			if i == idx {
				e.cellAnims[i].liftV = 4.2
			} else {
				e.cellAnims[i].liftV = 2.6
			}
		}
	}

	if deltaLit > 0 {
		e.streak++
		if e.streak > e.maxStreak {
			e.maxStreak = e.streak
		}
		mult := e.streak
		if mult > 6 {
			mult = 6
		}
		e.score += int32(deltaLit*100) + int32(mult*40)
		e.audioStreakSeq++
		e.triggerShake(0.14, 0.04+float32(mult)*0.008, e.cellAnims[idx].wx, e.cellAnims[idx].wz)
	} else {
		e.streak = 0
		e.score += 25
		e.triggerShake(0.10, 0.03, e.cellAnims[idx].wx, e.cellAnims[idx].wz)
	}

	if e.boardMask == e.fullMask {
		e.completeLevel()
	}

	e.settled = false
	e.renderSync()
	return true
}

func (e *Engine) completeLevel() {
	e.phase = PhaseComplete
	e.shockActive = 1.0
	e.shockProgress = 0.0
	e.audioVictorySeq++

	// Efficiency & par mastery bonus
	overPar := e.moves - e.parMoves
	if overPar <= 0 {
		e.stars = 3
		e.score += e.parMoves*250 + 1000
	} else if overPar <= 2 {
		e.stars = 2
		e.score += e.parMoves*140 + 500
	} else {
		e.stars = 1
		e.score += 250
	}

	penalty := e.undoCount*50 + e.hintCount*120
	e.score -= penalty
	if e.score < 100 {
		e.score = 100
	}

	// Clamp to deterministic ceiling so client & Worker bounds always agree
	ceiling := MaxScoreForPar(int(e.gridSide), int(e.parMoves))
	if e.score > ceiling {
		e.score = ceiling
	}
	e.triggerShake(0.28, 0.12, 0, 0)
}

// Undo reverts the last tap.
func (e *Engine) Undo() bool {
	if e.phase != PhasePlaying || e.undoTop <= 0 {
		return false
	}
	e.undoTop--
	prev := e.undoStack[e.undoTop]
	e.boardMask = prev.mask
	e.score = prev.score
	e.streak = prev.streak
	e.maxStreak = prev.maxStreak
	e.moves = prev.moves
	e.undoCount++
	e.hintCell = -1
	e.hintPulseTimer = 0
	e.audioUndoSeq++
	e.settled = false
	e.renderSync()
	return true
}

// ComputeHint computes and highlights the optimal next cell using the GF(2) solver.
// Spoiler-free: never runs automatically on resting tiles; only on explicit player request.
func (e *Engine) ComputeHint() int {
	if e.phase != PhasePlaying {
		return -1
	}
	_, nextCell, _, ok := SolveOptimal(int(e.gridSide), e.boardMask)
	if !ok || nextCell < 0 {
		return -1
	}
	e.hintCell = int32(nextCell)
	e.hintPulseTimer = 3.5
	e.hintCount++
	e.audioHintSeq++
	e.cellAnims[nextCell].pulse = 1.0
	e.settled = false
	e.renderSync()
	return nextCell
}

func (e *Engine) triggerShake(duration, mag, wx, wz float32) {
	e.shakeTimer = duration
	e.shakeMag = mag
	if wx == 0 && wz == 0 {
		e.shakeDirX = 0.7
		e.shakeDirZ = 0.7
		return
	}
	e.shakeDirX = wx * 0.35
	e.shakeDirZ = wz * 0.35
}

// Step advances spring physics, pulse glows, shockwaves, and screenshake by dt seconds.
// Zero allocations. Sets e.settled = true when everything is calm so the renderer can sleep at 0 FPS.
func (e *Engine) Step(dt float32) {
	if dt <= 0 {
		return
	}
	if dt > 0.05 {
		dt = 0.05
	}
	e.timeSec += dt

	active := false
	n := int(e.gridSide * e.gridSide)

	const stiffness = float32(160.0)
	const damping = float32(16.0)

	for i := 0; i < n; i++ {
		a := &e.cellAnims[i]
		targetLit := float32(0.0)
		if (e.boardMask & (1 << uint(i))) != 0 {
			targetLit = 1.0
		}

		diffLit := targetLit - a.litVis
		if diffLit > 0.002 || diffLit < -0.002 {
			step := diffLit * dt * 14.0
			if diffLit > 0 && step > diffLit {
				step = diffLit
			} else if diffLit < 0 && step < diffLit {
				step = diffLit
			}
			a.litVis += step
			active = true
		} else {
			a.litVis = targetLit
		}

		// Spring lift
		targetLift := targetLit * 0.14
		acc := (targetLift-a.lift)*stiffness - a.liftV*damping
		a.liftV += acc * dt
		a.lift += a.liftV * dt
		if a.lift-targetLift > 0.001 || a.lift-targetLift < -0.001 || a.liftV > 0.005 || a.liftV < -0.005 {
			active = true
		} else {
			a.lift = targetLift
			a.liftV = 0
		}

		if a.pulse > 0.002 {
			a.pulse -= dt * 2.4
			if a.pulse < 0 {
				a.pulse = 0
			}
			active = true
		} else {
			a.pulse = 0
		}

		a.scale = 1.0 + a.pulse*0.09
	}

	if e.shakeTimer > 0 {
		e.shakeTimer -= dt
		if e.shakeTimer <= 0 {
			e.shakeTimer = 0
			e.shakeMag = 0
		} else {
			active = true
		}
	}

	if e.shockActive > 0.5 {
		e.shockProgress += dt * 1.15
		if e.shockProgress >= 1.0 {
			e.shockProgress = 1.0
			e.shockActive = 0
		} else {
			active = true
		}
	}

	if e.hintPulseTimer > 0 {
		e.hintPulseTimer -= dt
		if e.hintPulseTimer <= 0 {
			e.hintPulseTimer = 0
		} else {
			active = true
		}
	}

	e.settled = !active
	e.renderSync()
}
