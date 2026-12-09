package sim

// ToggleMask returns the bitmask toggled when tapping cell idx on a gridSide x gridSide board.
func ToggleMask(gridSide int, idx int) uint16 {
	if gridSide <= 0 || gridSide > MaxGridSide || idx < 0 || idx >= gridSide*gridSide {
		return 0
	}
	r := idx / gridSide
	c := idx % gridSide
	mask := uint16(1 << uint(idx))
	if r > 0 {
		mask |= 1 << uint((r-1)*gridSide+c)
	}
	if r+1 < gridSide {
		mask |= 1 << uint((r+1)*gridSide+c)
	}
	if c > 0 {
		mask |= 1 << uint(r*gridSide+(c-1))
	}
	if c+1 < gridSide {
		mask |= 1 << uint(r*gridSide+(c+1))
	}
	return mask
}

func fullBoardMask(gridSide int) uint16 {
	n := gridSide * gridSide
	if n >= 16 {
		return 0xFFFF
	}
	return uint16((1 << uint(n)) - 1)
}

func popcount16(v uint16) int {
	c := 0
	for v != 0 {
		v &= v - 1
		c++
	}
	return c
}

// SolveOptimal returns the minimum-move tap mask needed to transform boardMask into fullMask,
// along with the lowest-index cell to tap next (-1 if already solved or unsolvable).
// Uses GF(2) Gaussian elimination + nullspace search over at most 16 cells (zero heap allocs).
func SolveOptimal(gridSide int, boardMask uint16) (tapMask uint16, firstCell int, minMoves int, solvable bool) {
	n := gridSide * gridSide
	if n <= 0 || n > MaxCells {
		return 0, -1, 0, false
	}
	target := fullBoardMask(gridSide) ^ (boardMask & fullBoardMask(gridSide))
	if target == 0 {
		return 0, -1, 0, true
	}

	// Build augmented matrix: rows 0..n-1, columns 0..n-1 are toggle effects, column n is target bit.
	var rows [MaxCells]uint32
	for c := 0; c < n; c++ {
		tMask := ToggleMask(gridSide, c)
		for r := 0; r < n; r++ {
			if (tMask & (1 << uint(r))) != 0 {
				rows[r] |= 1 << uint(c)
			}
		}
	}
	for r := 0; r < n; r++ {
		if (target & (1 << uint(r))) != 0 {
			rows[r] |= 1 << uint(n)
		}
	}

	var pivotCol [MaxCells]int
	for i := range pivotCol {
		pivotCol[i] = -1
	}

	pivotRow := 0
	var isPivotCol [MaxCells]bool
	for col := 0; col < n && pivotRow < n; col++ {
		found := -1
		for r := pivotRow; r < n; r++ {
			if (rows[r] & (1 << uint(col))) != 0 {
				found = r
				break
			}
		}
		if found < 0 {
			continue
		}
		rows[pivotRow], rows[found] = rows[found], rows[pivotRow]
		for r := 0; r < n; r++ {
			if r != pivotRow && (rows[r]&(1<<uint(col))) != 0 {
				rows[r] ^= rows[pivotRow]
			}
		}
		pivotCol[pivotRow] = col
		isPivotCol[col] = true
		pivotRow++
	}

	// Check consistency
	for r := pivotRow; r < n; r++ {
		if (rows[r] & (1 << uint(n))) != 0 {
			return 0, -1, 0, false
		}
	}

	// Extract particular solution (free variables = 0)
	var particular uint16
	for r := 0; r < pivotRow; r++ {
		if (rows[r] & (1 << uint(n))) != 0 {
			particular |= 1 << uint(pivotCol[r])
		}
	}

	// Extract nullspace basis vectors (for 4x4, at most 4 free vars -> <= 16 combos)
	var freeCols [MaxCells]int
	numFree := 0
	for col := 0; col < n; col++ {
		if !isPivotCol[col] {
			freeCols[numFree] = col
			numFree++
		}
	}

	var basis [MaxCells]uint16
	for fi := 0; fi < numFree; fi++ {
		fc := freeCols[fi]
		vec := uint16(1 << uint(fc))
		for r := 0; r < pivotRow; r++ {
			if (rows[r] & (1 << uint(fc))) != 0 {
				vec |= 1 << uint(pivotCol[r])
			}
		}
		basis[fi] = vec
	}

	bestMask := particular
	bestCount := popcount16(particular)

	if numFree > 0 && numFree <= 8 {
		combos := 1 << uint(numFree)
		for mask := 1; mask < combos; mask++ {
			cand := particular
			for fi := 0; fi < numFree; fi++ {
				if (mask & (1 << uint(fi))) != 0 {
					cand ^= basis[fi]
				}
			}
			cnt := popcount16(cand)
			if cnt < bestCount {
				bestCount = cnt
				bestMask = cand
			}
		}
	}

	nextCell := -1
	for c := 0; c < n; c++ {
		if (bestMask & (1 << uint(c))) != 0 {
			nextCell = c
			break
		}
	}
	return bestMask, nextCell, bestCount, true
}
