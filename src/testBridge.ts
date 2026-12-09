import type { AudioDiagnostics } from './audio/soundscape';
import type { RendererDiagnostics } from './renderer/webgpu';
import type { CellTelemetry, SimSnapshot } from './wasmBridge';

export interface GameTestApi {
  version: string;
  getSnapshot(): SimSnapshot;
  getCells(): CellTelemetry[];
  getScreen(): string;
  getRendererDiagnostics(): RendererDiagnostics | null;
  getAudioDiagnostics(): AudioDiagnostics;
  stepTicks(ticks: number): Promise<SimSnapshot>;
  startCampaign(levelIdx?: number): void;
  startDaily(dateKey?: number): void;
  startRandom(seed?: number): void;
  tapCell(idx: number): boolean;
  undo(): boolean;
  hint(): number;
  setSolarHour(hour: number): void;
  setTheme(themeIdx: number): void;
  simulatePwaUpdate(): void;
  openSheet(name: 'menu' | 'settings' | 'profile' | 'leaderboard' | 'feedback' | 'none'): void;
}

declare global {
  interface Window {
    __GAME_TEST__?: GameTestApi;
  }
}

export function installTestBridge(api: GameTestApi): void {
  window.__GAME_TEST__ = api;
}
