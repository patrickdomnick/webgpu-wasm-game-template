import { reportClientError } from './errorReporter';

export interface SimExports {
  memory: WebAssembly.Memory;
  sim_reset: () => void;
  sim_load_level: (idx: number) => void;
  sim_load_daily: (dateKey: number) => void;
  sim_load_random: (seed: number) => void;
  sim_step: (dt: number) => void;
  sim_set_time_of_day: (hours: number) => void;
  sim_set_theme: (idx: number) => void;
  sim_tap_world: (wx: number, wz: number) => number;
  sim_tap_cell: (idx: number) => number;
  sim_undo: () => number;
  sim_hint: () => number;
  sim_scene_ptr: () => number;
  sim_scene_len: () => number;
  sim_state_ptr: () => number;
  sim_state_len: () => number;
  sim_cells_ptr: () => number;
  sim_cells_len: () => number;
}

export type SimPhase = 'menu' | 'playing' | 'complete';
export type SimMode = 'campaign' | 'daily' | 'random';

export interface CellTelemetry {
  index: number;
  wx: number;
  wy: number;
  wz: number;
  lit: boolean;
}

export interface AudioEventCounters {
  tapSeq: number;
  streakSeq: number;
  victorySeq: number;
  undoSeq: number;
  hintSeq: number;
}

export interface SimSnapshot {
  phase: SimPhase;
  mode: SimMode;
  levelIndex: number;
  gridSide: number;
  moves: number;
  parMoves: number;
  score: number;
  stars: number;
  streak: number;
  maxStreak: number;
  litCount: number;
  totalCells: number;
  undoCount: number;
  hintCount: number;
  hintCell: number;
  themeIdx: number;
  solarHour: number;
  isSettled: boolean;
  lastTapCell: number;
  lastTapDeltaLit: number;
  seed: number;
  cleanPct: number;
  shockProgress: number;
  audio: AudioEventCounters;
}

const PHASE_NAMES: readonly SimPhase[] = ['menu', 'playing', 'complete'];
const MODE_NAMES: readonly SimMode[] = ['campaign', 'daily', 'random'];

export class WasmSimulation {
  readonly exports: SimExports;
  readonly sceneFloats: number;
  readonly stateFloats: number;
  readonly cellsFloats: number;

  private readonly scenePtr: number;
  private readonly statePtr: number;
  private readonly cellsPtr: number;

  private constructor(exports: SimExports) {
    this.exports = exports;
    this.scenePtr = exports.sim_scene_ptr();
    this.sceneFloats = exports.sim_scene_len();
    this.statePtr = exports.sim_state_ptr();
    this.stateFloats = exports.sim_state_len();
    this.cellsPtr = exports.sim_cells_ptr();
    this.cellsFloats = exports.sim_cells_len();
  }

  static async load(wasmUrl = './game.wasm'): Promise<WasmSimulation> {
    const decoder = new TextDecoder();
    let wasmMemory: WebAssembly.Memory | null = null;
    let stdoutBuf = '';

    const wasiImports: WebAssembly.Imports = {
      wasi_snapshot_preview1: {
        fd_write: (fd: number, iovsPtr: number, iovsLen: number, nwrittenPtr: number): number => {
          if (!wasmMemory) return 0;
          const view = new DataView(wasmMemory.buffer);
          let written = 0;
          for (let i = 0; i < iovsLen; i++) {
            const ptr = view.getUint32(iovsPtr + i * 8, true);
            const len = view.getUint32(iovsPtr + i * 8 + 4, true);
            const bytes = new Uint8Array(wasmMemory.buffer, ptr, len);
            if (fd === 1 || fd === 2) {
              stdoutBuf += decoder.decode(bytes, { stream: true });
              const nl = stdoutBuf.lastIndexOf('\n');
              if (nl >= 0) {
                const lines = stdoutBuf.slice(0, nl);
                stdoutBuf = stdoutBuf.slice(nl + 1);
                if (fd === 2 && lines.trim()) console.warn('[sim]', lines);
              }
            }
            written += len;
          }
          view.setUint32(nwrittenPtr, written, true);
          return 0;
        },
        proc_exit: (code: number) => {
          throw new Error(`WASM sim exited with code ${code}`);
        },
        clock_time_get: (_id: number, _prec: bigint, outPtr: number): number => {
          if (wasmMemory) {
            const view = new DataView(wasmMemory.buffer);
            view.setBigUint64(outPtr, BigInt(Math.floor(performance.now() * 1e6)), true);
          }
          return 0;
        },
        environ_sizes_get: (countPtr: number, bufSizePtr: number): number => {
          if (wasmMemory) {
            const view = new DataView(wasmMemory.buffer);
            view.setUint32(countPtr, 0, true);
            view.setUint32(bufSizePtr, 0, true);
          }
          return 0;
        },
        environ_get: (): number => 0,
        random_get: (bufPtr: number, bufLen: number): number => {
          if (wasmMemory) {
            const target = new Uint8Array(wasmMemory.buffer, bufPtr, bufLen);
            crypto.getRandomValues(target);
          }
          return 0;
        },
      },
    };

    try {
      const response = await fetch(wasmUrl);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} loading ${wasmUrl}`);
      }
      let result: WebAssembly.WebAssemblyInstantiatedSource;
      if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
          result = await WebAssembly.instantiateStreaming(response.clone(), wasiImports);
        } catch {
          const buf = await response.arrayBuffer();
          result = await WebAssembly.instantiate(buf, wasiImports);
        }
      } else {
        const buf = await response.arrayBuffer();
        result = await WebAssembly.instantiate(buf, wasiImports);
      }

      const exports = result.instance.exports as unknown as SimExports & { _initialize?: () => void };
      wasmMemory = exports.memory;
      if (typeof exports._initialize === 'function') {
        exports._initialize();
      }
      exports.sim_reset();
      return new WasmSimulation(exports);
    } catch (err) {
      reportClientError('wasm', err);
      throw err;
    }
  }

  getSceneView(): Float32Array {
    return new Float32Array(this.exports.memory.buffer, this.scenePtr, this.sceneFloats);
  }

  private getStateView(): Float32Array {
    return new Float32Array(this.exports.memory.buffer, this.statePtr, this.stateFloats);
  }

  getSnapshot(): SimSnapshot {
    const s = this.getStateView();
    const seedLo = Math.round(s[25]) & 0xffff;
    const seedHi = Math.round(s[26]) & 0xffff;
    return {
      phase: PHASE_NAMES[Math.round(s[0])] ?? 'menu',
      mode: MODE_NAMES[Math.round(s[1])] ?? 'campaign',
      levelIndex: Math.round(s[2]),
      gridSide: Math.round(s[3]),
      moves: Math.round(s[4]),
      parMoves: Math.round(s[5]),
      score: Math.round(s[6]),
      stars: Math.round(s[7]),
      streak: Math.round(s[8]),
      maxStreak: Math.round(s[9]),
      litCount: Math.round(s[10]),
      totalCells: Math.round(s[11]),
      undoCount: Math.round(s[12]),
      hintCount: Math.round(s[13]),
      hintCell: Math.round(s[14]),
      themeIdx: Math.round(s[15]),
      solarHour: s[16],
      isSettled: s[17] > 0.5,
      lastTapCell: Math.round(s[23]),
      lastTapDeltaLit: Math.round(s[24]),
      seed: ((seedHi << 16) | seedLo) >>> 0,
      cleanPct: Math.round(s[27]),
      shockProgress: s[28] ?? 0,
      audio: {
        tapSeq: Math.round(s[18]),
        streakSeq: Math.round(s[19]),
        victorySeq: Math.round(s[20]),
        undoSeq: Math.round(s[21]),
        hintSeq: Math.round(s[22]),
      },
    };
  }

  getCells(): CellTelemetry[] {
    const snap = this.getSnapshot();
    const view = new Float32Array(this.exports.memory.buffer, this.cellsPtr, this.cellsFloats);
    const out: CellTelemetry[] = [];
    for (let i = 0; i < snap.totalCells; i++) {
      const off = i * 4;
      out.push({
        index: i,
        wx: view[off],
        wy: view[off + 1],
        wz: view[off + 2],
        lit: view[off + 3] > 0.5,
      });
    }
    return out;
  }

  reset(): void {
    this.exports.sim_reset();
  }

  loadLevel(idx: number): void {
    this.exports.sim_load_level(idx);
  }

  loadDaily(dateKey: number): void {
    this.exports.sim_load_daily(dateKey);
  }

  loadRandom(seed: number): void {
    this.exports.sim_load_random(seed >>> 0);
  }

  step(dt: number): void {
    this.exports.sim_step(dt);
  }

  setTimeOfDayHours(hours: number): void {
    this.exports.sim_set_time_of_day(hours);
  }

  setTheme(idx: number): void {
    this.exports.sim_set_theme(idx);
  }

  tapWorld(wx: number, wz: number): boolean {
    return this.exports.sim_tap_world(wx, wz) === 1;
  }

  tapCell(idx: number): boolean {
    return this.exports.sim_tap_cell(idx) === 1;
  }

  undo(): boolean {
    return this.exports.sim_undo() === 1;
  }

  hint(): number {
    return this.exports.sim_hint();
  }
}
