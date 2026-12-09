//go:build tinygo.wasm

package main

import (
	"unsafe"

	"github.com/patrickdomnick/webgpu-wasm-game-template/sim"
)

var engine sim.Engine

func main() {
	engine.Reset()
}

//go:wasmexport sim_reset
func simReset() {
	engine.Reset()
}

//go:wasmexport sim_load_level
func simLoadLevel(idx uint32) {
	engine.LoadCuratedLevel(int(idx))
}

//go:wasmexport sim_load_daily
func simLoadDaily(dateKey uint32) {
	engine.LoadDaily(dateKey)
}

//go:wasmexport sim_load_random
func simLoadRandom(seed uint32) {
	engine.LoadRandom(seed)
}

//go:wasmexport sim_step
func simStep(dt float32) {
	engine.Step(dt)
}

//go:wasmexport sim_set_time_of_day
func simSetTimeOfDay(hours float32) {
	engine.SetTimeOfDayHours(hours)
}

//go:wasmexport sim_set_theme
func simSetTheme(idx uint32) {
	engine.SetTheme(int(idx))
}

//go:wasmexport sim_tap_world
func simTapWorld(wx, wz float32) uint32 {
	if engine.TapWorld(wx, wz) {
		return 1
	}
	return 0
}

//go:wasmexport sim_tap_cell
func simTapCell(idx uint32) uint32 {
	if engine.TapCell(int(idx)) {
		return 1
	}
	return 0
}

//go:wasmexport sim_undo
func simUndo() uint32 {
	if engine.Undo() {
		return 1
	}
	return 0
}

//go:wasmexport sim_hint
func simHint() int32 {
	return int32(engine.ComputeHint())
}

//go:wasmexport sim_scene_ptr
func simScenePtr() uint32 {
	return uint32(uintptr(unsafe.Pointer(&engine.Scene[0])))
}

//go:wasmexport sim_scene_len
func simSceneLen() uint32 {
	return sim.SceneFloats
}

//go:wasmexport sim_state_ptr
func simStatePtr() uint32 {
	return uint32(uintptr(unsafe.Pointer(&engine.State[0])))
}

//go:wasmexport sim_state_len
func simStateLen() uint32 {
	return sim.StateFloats
}

//go:wasmexport sim_cells_ptr
func simCellsPtr() uint32 {
	return uint32(uintptr(unsafe.Pointer(&engine.Cells[0])))
}

//go:wasmexport sim_cells_len
func simCellsLen() uint32 {
	return sim.CellTelemetryFloats
}
