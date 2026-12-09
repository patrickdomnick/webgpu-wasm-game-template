import { Soundscape } from './audio/soundscape';
import { createBackendClient } from './backend';
import { projectWorldToScreen, unprojectScreenToPlane } from './camera';
import { dateKeyToNumber, formatDateKey, resolveTrustedDateKey } from './clock';
import { loadLiveConfig } from './config';
import { initErrorReporter, installGlobalErrorListeners, reportClientError } from './errorReporter';
import { getLocale, setLanguagePref, t } from './i18n';
import {
  isIosDevice,
  isMacSafari,
  isStandalonePwa,
  isTouchDevice,
  setupInstallPrompt,
  setupPwaUpdateManager,
} from './pwa';
import { WebGPURaytracer } from './renderer/webgpu';
import {
  loadStore,
  recordCampaignResult,
  recordDailyResult,
  saveStore,
  type AppStore,
} from './store';
import { installTestBridge } from './testBridge';
import { spawnCallout, updateRollingScore } from './ui/fx';
import { renderAvatarSwatches, renderLeaderboardRows } from './ui/sheets';
import { type SimSnapshot, WasmSimulation } from './wasmBridge';
import './style.css';

declare const __APP_VERSION__: string | undefined;

export const SCENE_BUFFER_BYTES = 168 * 4;
const TOTAL_CAMPAIGN_LEVELS = 5;

type ActiveSheet = 'menu' | 'settings' | 'profile' | 'leaderboard' | 'feedback' | 'complete' | 'none';

function getLocalSolarHours(): number {
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element #${id}`);
  return node as T;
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

  const appShell = el<HTMLElement>('app-shell');
  appShell.dataset.haptics = store.settings.hapticsEnabled ? 'on' : 'off';

  const boardStage = el<HTMLElement>('board-stage');
  const canvas = el<HTMLCanvasElement>('game-canvas');
  const fxLayer = el<HTMLElement>('fx-layer');
  const sound = new Soundscape(store.settings.muted);
  attachHapticOverlays([
    'btn-play-campaign',
    'btn-play-daily',
    'btn-play-random',
    'btn-hud-undo',
    'btn-hud-hint',
    'btn-next-level',
  ]);

  let activeSheet: ActiveSheet = 'menu';
  let currentDateKey = formatDateKey(new Date());
  let currentLevelIdx = Math.min(Object.keys(store.campaignCompleted).length, TOTAL_CAMPAIGN_LEVELS - 1);
  let lastHandledPhase: SimSnapshot['phase'] = 'menu';
  let displayedScore = 0;
  let completeGuardUntil = 0;

  const config = await loadLiveConfig();
  initErrorReporter({
    apiBaseUrl: config.leaderboard.apiBaseUrl,
    appVersion,
    enabled: config.leaderboard.mode === 'cloudflare',
    getScreen: () => activeSheet,
  });

  const backend = createBackendClient(config);

  let sim: WasmSimulation;
  let gpu: WebGPURaytracer;
  try {
    sim = await WasmSimulation.load('./game.wasm');
    gpu = await WebGPURaytracer.create(canvas, SCENE_BUFFER_BYTES);
  } catch (err) {
    reportClientError('boot', err);
    el<HTMLElement>('unsupported-overlay').hidden = false;
    el<HTMLElement>('app-shell').hidden = true;
    return;
  }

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

  gpu.setOnDeviceRecovered(() => {
    markDirty();
  });

  const pwaUpdater = setupPwaUpdateManager(() => {
    el<HTMLElement>('update-banner').hidden = false;
  });

  const installCtrl = setupInstallPrompt(() => {
    renderMenuSheet();
  });

  const getBoardKey = (snap: SimSnapshot): string => {
    if (snap.mode === 'daily') return `daily:${currentDateKey}`;
    if (snap.mode === 'random') return `random:${snap.seed}`;
    return `curated:${snap.levelIndex}`;
  };

  const setSheet = (next: ActiveSheet): void => {
    activeSheet = next;
    const sheets: Record<Exclude<ActiveSheet, 'none'>, HTMLElement> = {
      menu: el('sheet-menu'),
      settings: el('sheet-settings'),
      profile: el('sheet-profile'),
      leaderboard: el('sheet-leaderboard'),
      feedback: el('sheet-feedback'),
      complete: el('sheet-complete'),
    };
    for (const [key, node] of Object.entries(sheets)) {
      node.hidden = key !== next;
    }
    el<HTMLElement>('hud-bar').hidden = next === 'menu';
    el<HTMLElement>('hud-actions').hidden = next !== 'none';
    if (next === 'menu') {
      renderMenuSheet();
    }
  };

  const renderHud = (snap: SimSnapshot): void => {
    const modeLabel =
      snap.mode === 'daily'
        ? t('hud.daily')
        : snap.mode === 'random'
          ? t('hud.random')
          : t('hud.level', { n: snap.levelIndex + 1 });
    el<HTMLElement>('hud-mode').textContent = modeLabel;
    el<HTMLElement>('hud-moves').textContent = t('hud.moves', { moves: snap.moves, par: snap.parMoves });
    el<HTMLElement>('hud-lit').textContent = t('hud.lit', { lit: snap.litCount, total: snap.totalCells });
    displayedScore = updateRollingScore(el<HTMLElement>('hud-score'), displayedScore, snap.score);
    const streakEl = el<HTMLElement>('hud-streak');
    streakEl.textContent = snap.streak > 1 ? t('hud.streak', { streak: snap.streak }) : '';
    streakEl.hidden = snap.streak <= 1;
  };

  const renderMenuSheet = (): void => {
    const grid = store.campaignCompleted[currentLevelIdx] ? 4 : currentLevelIdx >= 3 ? 4 : 3;
    el<HTMLElement>('menu-campaign-sub').textContent = t('menu.campaignSub', {
      pos: currentLevelIdx + 1,
      total: TOTAL_CAMPAIGN_LEVELS,
      grid,
    });
    const dailyDone = store.dailyCompleted[currentDateKey];
    el<HTMLElement>('menu-daily-sub').textContent = dailyDone
      ? t('menu.dailyDone', { score: dailyDone.bestScore })
      : t('menu.dailySub', { date: currentDateKey });

    const installCard = el<HTMLElement>('menu-install-card');
    const installHint = el<HTMLElement>('menu-install-hint');
    const installBtn = el<HTMLButtonElement>('btn-install-pwa');
    if (isStandalonePwa()) {
      installCard.hidden = true;
    } else if (installCtrl.canTriggerNativeInstall()) {
      installCard.hidden = false;
      installHint.textContent = '';
      installBtn.hidden = false;
    } else if (isIosDevice()) {
      installCard.hidden = false;
      installHint.textContent = t('menu.installIos');
      installBtn.hidden = true;
    } else if (isMacSafari()) {
      installCard.hidden = false;
      installHint.textContent = t('menu.installMac');
      installBtn.hidden = true;
    } else {
      installCard.hidden = true;
    }
  };

  const renderSettingsSheet = (): void => {
    el<HTMLElement>('val-theme').textContent = t(`theme.${store.settings.themeIdx}` as 'theme.0');
    el<HTMLElement>('val-audio').textContent = store.settings.muted ? t('common.off') : t('common.on');
    el<HTMLElement>('val-haptics').textContent = store.settings.hapticsEnabled ? t('common.on') : t('common.off');
    el<HTMLElement>('val-battery').textContent = store.settings.batterySaver ? t('common.on') : t('common.off');
    el<HTMLElement>('val-solar-auto').textContent = store.settings.solarAuto ? t('common.on') : t('common.off');
    const slider = el<HTMLInputElement>('input-solar-hour');
    slider.value = String(Math.round(store.settings.solarHour));
    slider.disabled = store.settings.solarAuto;
    el<HTMLElement>('label-solar-hour').textContent = t('settings.solarHour', {
      hour: Math.round(store.settings.solarAuto ? getLocalSolarHours() : store.settings.solarHour),
    });
    el<HTMLSelectElement>('select-language').value = store.settings.language;
  };

  const openProfileSheet = (): void => {
    el<HTMLInputElement>('input-display-name').value = store.auth.displayName;
    el<HTMLElement>('sync-code-display').textContent = '';
    renderAvatarSwatches(el('avatar-swatches'), store, (color) => {
      store.auth.avatarColor = color;
      saveStore(store);
      openProfileSheet();
    });
    setSheet('profile');
  };

  const openLeaderboardSheet = async (): Promise<void> => {
    setSheet('leaderboard');
    const snap = sim.getSnapshot();
    const boardKey = getBoardKey(snap);
    const rows = await backend.fetchLeaderboard(store, boardKey);
    renderLeaderboardRows(el('leaderboard-rows'), rows, store.outbox.length, backend.isCloudflare());
  };

  const handleCompletion = (snap: SimSnapshot): void => {
    completeGuardUntil = performance.now() + 400;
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

    el<HTMLElement>('complete-stars').textContent = '★'.repeat(snap.stars) + '☆'.repeat(3 - snap.stars);
    el<HTMLElement>('complete-score').textContent = t('complete.score', { score: snap.score });
    el<HTMLElement>('complete-stats').textContent = t('complete.stats', {
      moves: snap.moves,
      par: snap.parMoves,
      streak: snap.maxStreak,
    });
    el<HTMLButtonElement>('btn-next-level').hidden = snap.mode !== 'campaign' || snap.levelIndex >= TOTAL_CAMPAIGN_LEVELS - 1;
    setSheet('complete');
    void pwaUpdater.checkForUpdate(false);
  };

  const runSimStep = (dt: number): SimSnapshot => {
    sim.step(dt);
    const snap = sim.getSnapshot();
    sound.syncEvents(snap.audio, snap.streak, store.settings.hapticsEnabled);
    renderHud(snap);
    if (snap.phase === 'complete' && lastHandledPhase !== 'complete') {
      lastHandledPhase = 'complete';
      handleCompletion(snap);
    } else if (snap.phase !== 'complete') {
      lastHandledPhase = snap.phase;
    }
    return snap;
  };

  const renderFrame = (): void => {
    const snap = sim.getSnapshot();
    const settled = snap.isSettled;
    gpu.setIdleThrottled(settled && !needsRender);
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
        if (!snap.isSettled || needsRender) {
          renderFrame();
        }
        if (!snap.isSettled || needsRender) {
          scheduleFrame();
        } else {
          gpu.setIdleThrottled(true);
        }
      } finally {
        frameInFlight = false;
      }
    });
  }

  const startCampaign = (idx = currentLevelIdx): void => {
    currentLevelIdx = Math.max(0, Math.min(TOTAL_CAMPAIGN_LEVELS - 1, idx));
    displayedScore = 0;
    lastHandledPhase = 'playing';
    sim.loadLevel(currentLevelIdx);
    applySolarAndTheme();
    setSheet('none');
  };

  const startDaily = (dateKeyNum?: number): void => {
    displayedScore = 0;
    lastHandledPhase = 'playing';
    const keyNum = dateKeyNum ?? dateKeyToNumber(currentDateKey);
    sim.loadDaily(keyNum);
    applySolarAndTheme();
    setSheet('none');
  };

  const startRandom = (seed = Math.floor(Math.random() * 900_000) + 100): void => {
    displayedScore = 0;
    lastHandledPhase = 'playing';
    sim.loadRandom(seed);
    applySolarAndTheme();
    setSheet('none');
  };

  const handleTapFeedback = (snap: SimSnapshot): void => {
    if (snap.lastTapCell < 0) return;
    const cells = sim.getCells();
    const cell = cells[snap.lastTapCell];
    if (!cell) return;
    const rect = canvas.getBoundingClientRect();
    const aspect = rect.width / Math.max(1, rect.height);
    const { screenX, screenY } = projectWorldToScreen(cell.wx, cell.wy, cell.wz, aspect);
    const label = snap.lastTapDeltaLit > 0 ? `+${snap.lastTapDeltaLit} LIT` : `${snap.lastTapDeltaLit}`;
    spawnCallout(fxLayer, label, screenX * rect.width, screenY * rect.height, snap.lastTapDeltaLit > 0);
  };

  boardStage.addEventListener('pointerdown', (e) => {
    if (activeSheet !== 'none') return;
    sound.unlock();

    const rect = canvas.getBoundingClientRect();
    const u = (e.clientX - rect.left) / Math.max(1, rect.width);
    const v = (e.clientY - rect.top) / Math.max(1, rect.height);
    const aspect = rect.width / Math.max(1, rect.height);
    const hit = unprojectScreenToPlane(u, v, aspect, 0.16);
    if (!hit) return;

    if (sim.tapWorld(hit.wx, hit.wz)) {
      const snap = runSimStep(0);
      handleTapFeedback(snap);
      markDirty();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
      return;
    }
    if (e.key === 'Escape') {
      setSheet(activeSheet === 'none' ? 'menu' : 'none');
    } else if (activeSheet === 'none' && (e.key === 'u' || e.key === 'U' || (e.key === 'z' && (e.ctrlKey || e.metaKey)))) {
      if (sim.undo()) {
        runSimStep(0);
        markDirty();
      }
    } else if (activeSheet === 'none' && (e.key === 'h' || e.key === 'H')) {
      if (sim.hint() >= 0) {
        runSimStep(0);
        markDirty();
      }
    } else if (activeSheet === 'none' && (e.key === 'r' || e.key === 'R')) {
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
    void backend.flushOutbox(store);
  });

  document.addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState === 'hidden';
    sound.setVisibilityHidden(hidden);
    if (!hidden) {
      gpu.resize(store.settings.batterySaver ? 1.25 : 2.0);
      if (store.settings.solarAuto) applySolarAndTheme();
      void backend.flushOutbox(store);
      void pwaUpdater.checkForUpdate(false);
      markDirty();
    }
  });

  window.addEventListener('pageshow', () => {
    gpu.resize(store.settings.batterySaver ? 1.25 : 2.0);
    if (store.settings.solarAuto) applySolarAndTheme();
    markDirty();
  });

  // Wire UI Buttons
  el('btn-play-campaign').addEventListener('click', () => {
    sound.unlock();
    startCampaign(currentLevelIdx);
  });
  el('btn-play-daily').addEventListener('click', () => {
    sound.unlock();
    startDaily();
  });
  el('btn-play-random').addEventListener('click', () => {
    sound.unlock();
    startRandom();
  });
  el('btn-open-settings').addEventListener('click', () => {
    renderSettingsSheet();
    setSheet('settings');
  });
  el('btn-open-profile').addEventListener('click', openProfileSheet);
  el('btn-open-ranks').addEventListener('click', () => void openLeaderboardSheet());
  el('btn-open-feedback').addEventListener('click', () => setSheet('feedback'));

  el('btn-install-pwa').addEventListener('click', () => {
    void installCtrl.triggerNativeInstall();
  });
  el('btn-apply-update').addEventListener('click', () => {
    void pwaUpdater.applyUpdate();
  });

  // HUD controls
  el('btn-hud-menu').addEventListener('click', () => setSheet('menu'));
  el('btn-hud-undo').addEventListener('click', () => {
    sound.unlock();
    if (sim.undo()) {
      runSimStep(0);
      markDirty();
    }
  });
  el('btn-hud-hint').addEventListener('click', () => {
    sound.unlock();
    if (sim.hint() >= 0) {
      runSimStep(0);
      markDirty();
    }
  });
  el('btn-hud-ranks').addEventListener('click', () => void openLeaderboardSheet());

  // Complete sheet (guard against synthetic touch ghost-click from the winning board tap)
  el('btn-next-level').addEventListener('click', () => {
    if (performance.now() < completeGuardUntil) return;
    startCampaign(currentLevelIdx);
  });
  el('btn-replay-level').addEventListener('click', () => {
    if (performance.now() < completeGuardUntil) return;
    const snap = sim.getSnapshot();
    if (snap.mode === 'daily') startDaily();
    else if (snap.mode === 'random') startRandom(snap.seed);
    else startCampaign(snap.levelIndex);
  });
  el('btn-complete-menu').addEventListener('click', () => {
    if (performance.now() < completeGuardUntil) return;
    setSheet('menu');
  });

  // Settings sheet
  el('btn-close-settings').addEventListener('click', () => setSheet('menu'));
  el('btn-toggle-theme').addEventListener('click', () => {
    store.settings.themeIdx = (store.settings.themeIdx + 1) % 4;
    saveStore(store);
    applySolarAndTheme();
    renderSettingsSheet();
  });
  el('btn-toggle-audio').addEventListener('click', () => {
    store.settings.muted = !store.settings.muted;
    sound.setMuted(store.settings.muted);
    saveStore(store);
    renderSettingsSheet();
  });
  el('btn-toggle-haptics').addEventListener('click', () => {
    store.settings.hapticsEnabled = !store.settings.hapticsEnabled;
    appShell.dataset.haptics = store.settings.hapticsEnabled ? 'on' : 'off';
    saveStore(store);
    renderSettingsSheet();
  });
  el('btn-toggle-battery').addEventListener('click', () => {
    store.settings.batterySaver = !store.settings.batterySaver;
    saveStore(store);
    applySolarAndTheme();
    renderSettingsSheet();
  });
  el('btn-toggle-solar-auto').addEventListener('click', () => {
    store.settings.solarAuto = !store.settings.solarAuto;
    saveStore(store);
    applySolarAndTheme();
    renderSettingsSheet();
  });
  el<HTMLInputElement>('input-solar-hour').addEventListener('input', (e) => {
    store.settings.solarHour = Number((e.target as HTMLInputElement).value);
    saveStore(store);
    applySolarAndTheme();
    renderSettingsSheet();
  });
  el<HTMLSelectElement>('select-language').addEventListener('change', (e) => {
    store.settings.language = (e.target as HTMLSelectElement).value as AppStore['settings']['language'];
    setLanguagePref(store.settings.language);
    document.documentElement.lang = getLocale();
    saveStore(store);
    renderSettingsSheet();
  });

  // Profile sheet
  el('btn-close-profile').addEventListener('click', () => setSheet('menu'));
  el('btn-save-profile').addEventListener('click', async () => {
    const name = el<HTMLInputElement>('input-display-name').value;
    await backend.updateProfile(store, name, store.auth.avatarColor);
    setSheet('menu');
  });
  el('btn-gen-sync').addEventListener('click', async () => {
    const res = await backend.createSyncCode(store);
    el<HTMLElement>('sync-code-display').textContent = res ? res.code : 'Offline / Mock mode';
  });
  el('btn-redeem-sync').addEventListener('click', async () => {
    const code = el<HTMLInputElement>('input-sync-code').value;
    const ok = await backend.redeemSyncCode(store, code);
    if (ok) openProfileSheet();
  });

  // Leaderboard & Feedback
  el('btn-close-leaderboard').addEventListener('click', () => setSheet('menu'));
  el('btn-close-feedback').addEventListener('click', () => setSheet('menu'));
  el('btn-send-feedback').addEventListener('click', async () => {
    const cat = el<HTMLSelectElement>('select-feedback-cat').value as 'bug' | 'idea' | 'feedback';
    const msg = el<HTMLTextAreaElement>('input-feedback-msg').value.trim();
    if (!msg) return;
    await backend.submitFeedback(store, cat, msg, {
      appVersion,
      renderer: gpu.getDiagnostics(),
      audio: sound.getDiagnostics(),
    });
    el<HTMLTextAreaElement>('input-feedback-msg').value = '';
    el<HTMLElement>('feedback-status').textContent = t('feedback.sent');
  });

  // Install autonomous test bridge
  installTestBridge({
    version: appVersion,
    getSnapshot: () => sim.getSnapshot(),
    getCells: () => sim.getCells(),
    getScreen: () => activeSheet,
    getRendererDiagnostics: () => gpu.getDiagnostics(),
    getAudioDiagnostics: () => sound.getDiagnostics(),
    async stepTicks(ticks: number): Promise<SimSnapshot> {
      while (frameInFlight) {
        await new Promise((r) => setTimeout(r, 8));
      }
      frameInFlight = true;
      try {
        for (let i = 0; i < ticks; i++) {
          runSimStep(1 / 60);
        }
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
      if (name === 'settings') renderSettingsSheet();
      if (name === 'profile') {
        openProfileSheet();
        return;
      }
      if (name === 'leaderboard') {
        void openLeaderboardSheet();
        return;
      }
      setSheet(name);
    },
  });

  // Initial state & trusted clock sync
  applySolarAndTheme();
  setSheet('menu');
  renderFrame();

  if (config.leaderboard.mode === 'cloudflare' && config.leaderboard.apiBaseUrl) {
    void resolveTrustedDateKey(config.leaderboard.apiBaseUrl, config.leaderboard.requestTimeoutMs).then((key) => {
      currentDateKey = key;
      if (activeSheet === 'menu') renderMenuSheet();
    });
    void backend.flushOutbox(store);
  }
}

void boot();
