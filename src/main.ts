import { Soundscape } from './audio/soundscape';
import { createBackendClient } from './backend';
import { projectWorldToScreen, unprojectScreenToPlane } from './camera';
import { dateKeyToNumber, formatDateKey, resolveTrustedDateKey } from './clock';
import { DEFAULT_CONFIG, loadLiveConfig, type LiveConfig } from './config';
import { initErrorReporter, installGlobalErrorListeners, reportClientError } from './errorReporter';
import { getLocale, hydrateI18n, setLanguagePref, t } from './i18n';
import { isStandalonePwa, isTouchDevice, setupInstallPrompt, setupPwaUpdateManager } from './pwa';
import { WebGPURaytracer } from './renderer/webgpu';
import { loadStore, recordCampaignResult, recordDailyResult, saveStore, type AppStore } from './store';
import { installTestBridge } from './testBridge';
import { spawnCallout, updateRollingScore } from './ui/fx';
import { byId, createSheetsController } from './ui/sheets';
import { type SimSnapshot, WasmSimulation } from './wasmBridge';
import './style.css';

declare const __APP_VERSION__: string | undefined;

export const SCENE_BUFFER_BYTES = 168 * 4;
const TOTAL_CAMPAIGN_LEVELS = 5;

function getLocalSolarHours(): number {
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}

function attachHapticOverlays(buttonIds: readonly string[]): void {
  if (!isTouchDevice()) return;
  const boardOverlay = document.getElementById('board-haptic-overlay');
  if (boardOverlay) boardOverlay.hidden = false;

  for (const id of buttonIds) {
    const btn = document.getElementById(id);
    if (!btn || btn.querySelector('.btn-haptic-overlay')) continue;
    btn.classList.add('has-haptic-overlay');
    const overlay = document.createElement('label');
    overlay.className = 'btn-haptic-overlay';
    overlay.htmlFor = 'ios-haptic-switch';
    overlay.setAttribute('aria-hidden', 'true');
    btn.append(overlay);
  }
}

async function boot(): Promise<void> {
  installGlobalErrorListeners();
  const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.1.0';
  document.documentElement.classList.toggle('is-standalone', isStandalonePwa());

  const store: AppStore = loadStore();
  setLanguagePref(store.settings.language);
  document.documentElement.lang = getLocale();
  hydrateI18n();

  const appShell = byId('app-shell');
  appShell.dataset.haptics = store.settings.hapticsEnabled ? 'on' : 'off';

  const boardStage = byId('board-stage');
  const canvas = byId<HTMLCanvasElement>('game-canvas');
  const fxLayer = byId('fx-layer');
  const sound = new Soundscape(store.settings.muted);
  attachHapticOverlays([
    'btn-play-campaign',
    'btn-play-daily',
    'btn-play-random',
    'btn-hud-undo',
    'btn-hud-hint',
    'btn-next-level',
  ]);

  let currentDateKey = formatDateKey(new Date());
  let currentLevelIdx = Math.min(Object.keys(store.campaignCompleted).length, TOTAL_CAMPAIGN_LEVELS - 1);
  let lastHandledPhase: SimSnapshot['phase'] = 'menu';
  let completionRecorded = false;
  let completionPresented = false;
  let displayedScore = 0;

  let config: LiveConfig = DEFAULT_CONFIG;
  let sim: WasmSimulation;
  let gpu: WebGPURaytracer;
  try {
    const [loadedCfg, loadedSim, loadedGpu] = await Promise.all([
      loadLiveConfig(),
      WasmSimulation.load('./game.wasm'),
      WebGPURaytracer.create(canvas, SCENE_BUFFER_BYTES),
    ]);
    config = loadedCfg;
    sim = loadedSim;
    gpu = loadedGpu;
  } catch (err) {
    reportClientError('boot', err);
    byId('unsupported-overlay').hidden = false;
    appShell.hidden = true;
    return;
  }

  let sheets: ReturnType<typeof createSheetsController>;
  initErrorReporter({
    apiBaseUrl: config.leaderboard.apiBaseUrl,
    appVersion,
    enabled: config.leaderboard.mode === 'cloudflare',
    getScreen: () => sheets?.getActiveSheet() ?? 'boot',
  });

  const pwaUpdater = setupPwaUpdateManager(() => {
    byId('update-banner').hidden = false;
  });
  const backend = createBackendClient(config, {
    appVersion,
    onUpgradeRequired: () => void pwaUpdater.checkForUpdate(true),
  });
  let needsRender = true;
  let frameInFlight = false;
  let rafId = 0;
  let lastFrameMs = performance.now();

  const markDirty = (): void => {
    needsRender = true;
    scheduleFrame();
  };

  const applySolarAndTheme = (): void => {
    const hour = store.settings.solarAuto ? getLocalSolarHours() : store.settings.solarHour;
    sim.setTimeOfDayHours(hour);
    sim.setTheme(store.settings.themeIdx);
    gpu.resize(store.settings.batterySaver ? 1.25 : 2.0);
    markDirty();
  };

  gpu.setOnDeviceRecovered(() => markDirty());

  const installCtrl = setupInstallPrompt(() => sheets.renderMenuSheet());

  const getBoardKey = (snap: SimSnapshot): string => {
    if (snap.mode === 'daily') return `daily:${currentDateKey}`;
    if (snap.mode === 'random') return `random:${snap.seed}`;
    return `curated:${snap.levelIndex}`;
  };

  const renderHud = (snap: SimSnapshot): void => {
    byId('hud-mode').textContent =
      snap.mode === 'daily'
        ? t('hud.daily')
        : snap.mode === 'random'
          ? t('hud.random')
          : t('hud.level', { n: snap.levelIndex + 1 });
    byId('hud-moves').textContent = t('hud.moves', { moves: snap.moves, par: snap.parMoves });
    byId('hud-lit').textContent = t('hud.lit', { lit: snap.litCount, total: snap.totalCells });
    if (snap.isSettled) {
      displayedScore = snap.score;
      byId('hud-score').textContent = String(snap.score);
    } else {
      displayedScore = updateRollingScore(byId('hud-score'), displayedScore, snap.score);
    }
    const streakEl = byId('hud-streak');
    streakEl.textContent = snap.streak > 1 ? t('hud.streak', { streak: snap.streak }) : '';
    streakEl.hidden = snap.streak <= 1;
  };

  const recordCompletion = (snap: SimSnapshot): void => {
    if (snap.mode === 'campaign') {
      recordCampaignResult(store, snap.levelIndex, snap.score, snap.stars, snap.moves);
      currentLevelIdx = Math.min(snap.levelIndex + 1, TOTAL_CAMPAIGN_LEVELS - 1);
    } else if (snap.mode === 'daily') {
      recordDailyResult(store, currentDateKey, snap.score, snap.stars, snap.moves);
    }
    saveStore(store);
    if (snap.mode !== 'random') {
      void backend.submitScore(store, {
        boardKey: getBoardKey(snap),
        score: snap.score,
        stars: snap.stars,
        maxStreak: snap.maxStreak,
        cleanPct: snap.cleanPct,
      });
    }
    void pwaUpdater.checkForUpdate(false);
  };

  const runSimStep = (dt: number): SimSnapshot => {
    sim.step(dt);
    const snap = sim.getSnapshot();
    sound.syncEvents(snap.audio, snap.streak, store.settings.hapticsEnabled);
    renderHud(snap);
    if (snap.phase === 'complete') {
      if (!completionRecorded) {
        completionRecorded = true;
        recordCompletion(snap);
      }
      // Calm admire beat: let the victory shockwave sweep across the board before showing modal
      if (!completionPresented && (snap.shockProgress >= 0.65 || snap.isSettled)) {
        completionPresented = true;
        sheets.showCompleteSheet(snap);
      }
      lastHandledPhase = 'complete';
    } else if (lastHandledPhase !== snap.phase) {
      lastHandledPhase = snap.phase;
    }
    return snap;
  };

  const renderFrame = (): void => {
    const snap = sim.getSnapshot();
    gpu.setIdleThrottled(snap.isSettled && !needsRender);
    gpu.render(sim.getSceneView(), performance.now() * 0.001);
    needsRender = false;
  };

  function scheduleFrame(): void {
    if (rafId !== 0) return;
    rafId = requestAnimationFrame((now) => {
      rafId = 0;
      if (frameInFlight) {
        scheduleFrame();
        return;
      }
      frameInFlight = true;
      try {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) * 0.001));
        lastFrameMs = now;
        const snap = runSimStep(dt);
        if (!snap.isSettled || needsRender) renderFrame();
        if (!snap.isSettled || needsRender) scheduleFrame();
        else gpu.setIdleThrottled(true);
      } finally {
        frameInFlight = false;
      }
    });
  }

  const resetRunFlags = (): void => {
    displayedScore = 0;
    lastHandledPhase = 'playing';
    completionRecorded = false;
    completionPresented = false;
  };

  const startCampaign = (idx = currentLevelIdx): void => {
    currentLevelIdx = Math.max(0, Math.min(TOTAL_CAMPAIGN_LEVELS - 1, idx));
    resetRunFlags();
    sim.loadLevel(currentLevelIdx);
    applySolarAndTheme();
    sheets.setSheet('none');
  };

  const startDaily = (dateKeyNum?: number): void => {
    resetRunFlags();
    sim.loadDaily(dateKeyNum ?? dateKeyToNumber(currentDateKey));
    applySolarAndTheme();
    sheets.setSheet('none');
  };

  const startRandom = (seed = Math.floor(Math.random() * 900_000) + 100): void => {
    resetRunFlags();
    sim.loadRandom(seed);
    applySolarAndTheme();
    sheets.setSheet('none');
  };

  sheets = createSheetsController({
    appVersion,
    totalLevels: TOTAL_CAMPAIGN_LEVELS,
    store,
    appShell,
    sound,
    backend,
    gpu,
    installCtrl,
    getLevelIdx: () => currentLevelIdx,
    getDateKey: () => currentDateKey,
    getBoardKey,
    getSnapshot: () => sim.getSnapshot(),
    getLocalSolarHours,
    applySolarAndTheme,
    startCampaign,
    startDaily,
    startRandom,
  });

  boardStage.addEventListener('pointerdown', (e) => {
    if (sheets.getActiveSheet() !== 'none') return;
    sound.unlock();
    const rect = canvas.getBoundingClientRect();
    const u = (e.clientX - rect.left) / Math.max(1, rect.width);
    const v = (e.clientY - rect.top) / Math.max(1, rect.height);
    const aspect = rect.width / Math.max(1, rect.height);
    const hit = unprojectScreenToPlane(u, v, aspect, 0.16);
    if (!hit || !sim.tapWorld(hit.wx, hit.wz)) return;

    const snap = runSimStep(0);
    const cell = snap.lastTapCell >= 0 ? sim.getCells()[snap.lastTapCell] : undefined;
    if (cell) {
      const { screenX, screenY } = projectWorldToScreen(cell.wx, cell.wy, cell.wz, aspect);
      const label = snap.lastTapDeltaLit > 0 ? `+${snap.lastTapDeltaLit} LIT` : `${snap.lastTapDeltaLit}`;
      spawnCallout(fxLayer, label, screenX * rect.width, screenY * rect.height, snap.lastTapDeltaLit > 0);
    }
    markDirty();
  });

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
      return;
    }
    if (e.key === 'Escape') {
      sheets.setSheet(sheets.getActiveSheet() === 'none' ? 'menu' : 'none');
    } else if (sheets.getActiveSheet() === 'none' && (e.key === 'u' || e.key === 'U' || (e.key === 'z' && (e.ctrlKey || e.metaKey)))) {
      if (sim.undo()) {
        runSimStep(0);
        markDirty();
      }
    } else if (sheets.getActiveSheet() === 'none' && (e.key === 'h' || e.key === 'H')) {
      if (sim.hint() >= 0) {
        runSimStep(0);
        markDirty();
      }
    } else if (sheets.getActiveSheet() === 'none' && (e.key === 'r' || e.key === 'R')) {
      const snap = sim.getSnapshot();
      if (snap.mode === 'daily') startDaily();
      else if (snap.mode === 'random') startRandom(snap.seed);
      else startCampaign(snap.levelIndex);
    }
  });

  window.addEventListener('resize', () => {
    gpu.resize(store.settings.batterySaver ? 1.25 : 2.0);
    markDirty();
  });
  window.addEventListener('online', () => {
    backend.resetCircuit();
    void backend.flushOutbox(store);
    void backend.syncProgress(store).then((ok) => {
      if (ok && sheets.getActiveSheet() === 'menu') sheets.renderMenuSheet();
    });
  });
  document.addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState === 'hidden';
    sound.setVisibilityHidden(hidden);
    if (!hidden) {
      gpu.resize(store.settings.batterySaver ? 1.25 : 2.0);
      if (store.settings.solarAuto) applySolarAndTheme();
      void backend.flushOutbox(store);
      void backend.syncProgress(store);
      void pwaUpdater.checkForUpdate(false);
      markDirty();
    }
  });
  window.addEventListener('pageshow', () => {
    gpu.resize(store.settings.batterySaver ? 1.25 : 2.0);
    if (store.settings.solarAuto) applySolarAndTheme();
    markDirty();
  });

  byId('btn-apply-update').addEventListener('click', () => void pwaUpdater.applyUpdate());
  byId('btn-hud-menu').addEventListener('click', () => sheets.setSheet('menu'));
  byId('btn-hud-undo').addEventListener('click', () => {
    sound.unlock();
    if (sim.undo()) {
      runSimStep(0);
      markDirty();
    }
  });
  byId('btn-hud-hint').addEventListener('click', () => {
    sound.unlock();
    if (sim.hint() >= 0) {
      runSimStep(0);
      markDirty();
    }
  });
  byId('btn-hud-ranks').addEventListener('click', () => void sheets.openLeaderboardSheet());

  installTestBridge({
    version: appVersion,
    getSnapshot: () => sim.getSnapshot(),
    getCells: () => sim.getCells(),
    getScreen: () => sheets.getActiveSheet(),
    getRendererDiagnostics: () => gpu.getDiagnostics(),
    getAudioDiagnostics: () => sound.getDiagnostics(),
    async stepTicks(ticks: number): Promise<SimSnapshot> {
      while (frameInFlight) await new Promise((r) => setTimeout(r, 8));
      frameInFlight = true;
      try {
        for (let i = 0; i < ticks; i++) runSimStep(1 / 60);
        renderFrame();
        await gpu.flush();
        return sim.getSnapshot();
      } finally {
        frameInFlight = false;
      }
    },
    startCampaign,
    startDaily,
    startRandom,
    tapCell(idx: number): boolean {
      const ok = sim.tapCell(idx);
      if (ok) {
        runSimStep(0);
        markDirty();
      }
      return ok;
    },
    undo(): boolean {
      const ok = sim.undo();
      if (ok) {
        runSimStep(0);
        markDirty();
      }
      return ok;
    },
    hint(): number {
      const h = sim.hint();
      if (h >= 0) {
        runSimStep(0);
        markDirty();
      }
      return h;
    },
    setSolarHour(hour: number): void {
      store.settings.solarAuto = false;
      store.settings.solarHour = hour;
      applySolarAndTheme();
    },
    setTheme(themeIdx: number): void {
      store.settings.themeIdx = themeIdx % 4;
      applySolarAndTheme();
    },
    simulatePwaUpdate(): void {
      pwaUpdater.simulateUpdateAvailable();
    },
    openSheet(name): void {
      if (name === 'settings') sheets.renderSettingsSheet();
      if (name === 'profile') {
        sheets.openProfileSheet();
        return;
      }
      if (name === 'leaderboard') {
        void sheets.openLeaderboardSheet();
        return;
      }
      sheets.setSheet(name);
    },
  });

  applySolarAndTheme();
  sheets.setSheet('menu');
  renderFrame();

  if (config.leaderboard.mode === 'cloudflare' && config.leaderboard.apiBaseUrl) {
    void resolveTrustedDateKey(config.leaderboard.apiBaseUrl, config.leaderboard.requestTimeoutMs).then((key) => {
      currentDateKey = key;
      if (sheets.getActiveSheet() === 'menu') sheets.renderMenuSheet();
    });
    void backend.flushOutbox(store);
    void backend.syncProgress(store).then((ok) => {
      if (ok && sheets.getActiveSheet() === 'menu') sheets.renderMenuSheet();
    });
  }
}

void boot();
