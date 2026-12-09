import type { Soundscape } from '../audio/soundscape';
import type { BackendClient, LeaderboardEntry } from '../backend';
import { getLocale, hydrateI18n, setLanguagePref, t } from '../i18n';
import { isIosDevice, isMacSafari, isStandalonePwa, type InstallPromptController } from '../pwa';
import type { WebGPURaytracer } from '../renderer/webgpu';
import { AVATAR_COLORS, saveStore, type AppStore } from '../store';
import type { SimSnapshot } from '../wasmBridge';

export type ActiveSheet = 'menu' | 'settings' | 'profile' | 'leaderboard' | 'feedback' | 'complete' | 'none';

export function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element #${id}`);
  return node as T;
}

export function renderLeaderboardRows(
  container: HTMLElement,
  entries: LeaderboardEntry[],
  outboxCount: number,
  isCloud: boolean,
): void {
  container.innerHTML = '';

  if (!isCloud) {
    const note = document.createElement('p');
    note.className = 'sheet-muted';
    note.textContent = t('leaderboard.mockNote');
    container.appendChild(note);
  }

  if (outboxCount > 0) {
    const ob = document.createElement('p');
    ob.className = 'sheet-pill-note';
    ob.textContent = t('leaderboard.outbox', { count: outboxCount });
    container.appendChild(ob);
  }

  if (entries.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'sheet-muted';
    empty.textContent = t('leaderboard.empty');
    container.appendChild(empty);
    return;
  }

  for (const row of entries) {
    const item = document.createElement('div');
    item.className = `lb-row${row.isYou ? ' lb-you' : ''}`;

    const rank = document.createElement('span');
    rank.className = 'lb-rank';
    rank.textContent = `#${row.rank}`;

    const dot = document.createElement('span');
    dot.className = 'lb-dot';
    dot.style.background = row.avatarColor;

    const name = document.createElement('span');
    name.className = 'lb-name';
    name.textContent = row.isYou ? `${row.displayName} (${t('common.you')})` : row.displayName;

    const stars = document.createElement('span');
    stars.className = 'lb-stars';
    stars.textContent = '★'.repeat(Math.max(1, Math.min(3, row.stars)));

    const score = document.createElement('span');
    score.className = 'lb-score';
    score.textContent = String(row.score);

    item.append(rank, dot, name, stars, score);
    container.appendChild(item);
  }
}

export function renderAvatarSwatches(container: HTMLElement, store: AppStore, onPick: (color: string) => void): void {
  container.innerHTML = '';
  for (const color of AVATAR_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch-btn${store.auth.avatarColor === color ? ' is-active' : ''}`;
    btn.style.background = color;
    btn.setAttribute('aria-label', color);
    btn.addEventListener('click', () => onPick(color));
    container.appendChild(btn);
  }
}

export interface SheetsDeps {
  appVersion: string;
  totalLevels: number;
  store: AppStore;
  appShell: HTMLElement;
  sound: Soundscape;
  backend: BackendClient;
  gpu: WebGPURaytracer;
  installCtrl: InstallPromptController;
  getLevelIdx: () => number;
  getDateKey: () => string;
  getBoardKey: (snap: SimSnapshot) => string;
  getSnapshot: () => SimSnapshot;
  getLocalSolarHours: () => number;
  applySolarAndTheme: () => void;
  startCampaign: (idx?: number) => void;
  startDaily: () => void;
  startRandom: (seed?: number) => void;
}

export function createSheetsController(deps: SheetsDeps) {
  let activeSheet: ActiveSheet = 'menu';
  let completeGuardUntil = 0;

  const setSheet = (next: ActiveSheet): void => {
    activeSheet = next;
    const sheets: Record<Exclude<ActiveSheet, 'none'>, HTMLElement> = {
      menu: byId('sheet-menu'),
      settings: byId('sheet-settings'),
      profile: byId('sheet-profile'),
      leaderboard: byId('sheet-leaderboard'),
      feedback: byId('sheet-feedback'),
      complete: byId('sheet-complete'),
    };
    for (const [key, node] of Object.entries(sheets)) {
      node.hidden = key !== next;
    }
    byId('hud-bar').hidden = next === 'menu';
    byId('hud-actions').hidden = next !== 'none';
    if (next === 'menu') renderMenuSheet();
  };

  const renderMenuSheet = (): void => {
    const lvlIdx = deps.getLevelIdx();
    const dateKey = deps.getDateKey();
    const grid = deps.store.campaignCompleted[lvlIdx] ? 4 : lvlIdx >= 3 ? 4 : 3;
    byId('menu-campaign-sub').textContent = t('menu.campaignSub', {
      pos: lvlIdx + 1,
      total: deps.totalLevels,
      grid,
    });
    const dailyDone = deps.store.dailyCompleted[dateKey];
    byId('menu-daily-sub').textContent = dailyDone
      ? t('menu.dailyDone', { score: dailyDone.bestScore })
      : t('menu.dailySub', { date: dateKey });

    const installCard = byId('menu-install-card');
    const installHint = byId('menu-install-hint');
    const installBtn = byId<HTMLButtonElement>('btn-install-pwa');
    if (isStandalonePwa()) {
      installCard.hidden = true;
    } else if (deps.installCtrl.canTriggerNativeInstall()) {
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
    byId('val-theme').textContent = t(`theme.${deps.store.settings.themeIdx}` as 'theme.0');
    byId('val-audio').textContent = deps.store.settings.muted ? t('common.off') : t('common.on');
    byId('val-haptics').textContent = deps.store.settings.hapticsEnabled ? t('common.on') : t('common.off');
    byId('val-battery').textContent = deps.store.settings.batterySaver ? t('common.on') : t('common.off');
    byId('val-solar-auto').textContent = deps.store.settings.solarAuto ? t('common.on') : t('common.off');
    const slider = byId<HTMLInputElement>('input-solar-hour');
    const hour = deps.store.settings.solarAuto ? deps.getLocalSolarHours() : deps.store.settings.solarHour;
    slider.value = String(Math.round(deps.store.settings.solarHour));
    slider.disabled = deps.store.settings.solarAuto;
    byId('label-solar-hour').textContent = t('settings.solarHour', { hour: Math.round(hour) });
    byId<HTMLSelectElement>('select-language').value = deps.store.settings.language;
  };

  const openProfileSheet = (): void => {
    byId<HTMLInputElement>('input-display-name').value = deps.store.auth.displayName;
    byId('sync-code-display').textContent = '';
    renderAvatarSwatches(byId('avatar-swatches'), deps.store, (color) => {
      deps.store.auth.avatarColor = color;
      saveStore(deps.store);
      openProfileSheet();
    });
    setSheet('profile');
  };

  const openLeaderboardSheet = async (): Promise<void> => {
    setSheet('leaderboard');
    const boardKey = deps.getBoardKey(deps.getSnapshot());
    const rows = await deps.backend.fetchLeaderboard(deps.store, boardKey);
    renderLeaderboardRows(byId('leaderboard-rows'), rows, deps.store.outbox.length, deps.backend.isCloudflare());
  };

  const showCompleteSheet = (snap: SimSnapshot): void => {
    completeGuardUntil = performance.now() + 400;
    byId('complete-stars').textContent = '★'.repeat(snap.stars) + '☆'.repeat(3 - snap.stars);
    byId('complete-score').textContent = t('complete.score', { score: snap.score });
    byId('complete-stats').textContent = t('complete.stats', {
      moves: snap.moves,
      par: snap.parMoves,
      streak: snap.maxStreak,
    });
    byId<HTMLButtonElement>('btn-next-level').hidden =
      snap.mode !== 'campaign' || snap.levelIndex >= deps.totalLevels - 1;
    setSheet('complete');
  };

  // Menu & navigation buttons
  byId('btn-play-campaign').addEventListener('click', () => {
    deps.sound.unlock();
    deps.startCampaign(deps.getLevelIdx());
  });
  byId('btn-play-daily').addEventListener('click', () => {
    deps.sound.unlock();
    deps.startDaily();
  });
  byId('btn-play-random').addEventListener('click', () => {
    deps.sound.unlock();
    deps.startRandom();
  });
  byId('btn-open-settings').addEventListener('click', () => {
    renderSettingsSheet();
    setSheet('settings');
  });
  byId('btn-open-profile').addEventListener('click', openProfileSheet);
  byId('btn-open-ranks').addEventListener('click', () => void openLeaderboardSheet());
  byId('btn-open-feedback').addEventListener('click', () => setSheet('feedback'));
  byId('btn-install-pwa').addEventListener('click', () => void deps.installCtrl.triggerNativeInstall());

  // Complete sheet (400 ms touch ghost-click guard)
  byId('btn-next-level').addEventListener('click', () => {
    if (performance.now() < completeGuardUntil) return;
    deps.startCampaign(deps.getLevelIdx());
  });
  byId('btn-replay-level').addEventListener('click', () => {
    if (performance.now() < completeGuardUntil) return;
    const snap = deps.getSnapshot();
    if (snap.mode === 'daily') deps.startDaily();
    else if (snap.mode === 'random') deps.startRandom(snap.seed);
    else deps.startCampaign(snap.levelIndex);
  });
  byId('btn-complete-menu').addEventListener('click', () => {
    if (performance.now() < completeGuardUntil) return;
    setSheet('menu');
  });

  // Settings sheet
  byId('btn-close-settings').addEventListener('click', () => setSheet('menu'));
  byId('btn-toggle-theme').addEventListener('click', () => {
    deps.store.settings.themeIdx = (deps.store.settings.themeIdx + 1) % 4;
    saveStore(deps.store);
    deps.applySolarAndTheme();
    renderSettingsSheet();
  });
  byId('btn-toggle-audio').addEventListener('click', () => {
    deps.store.settings.muted = !deps.store.settings.muted;
    deps.sound.setMuted(deps.store.settings.muted);
    saveStore(deps.store);
    renderSettingsSheet();
  });
  byId('btn-toggle-haptics').addEventListener('click', () => {
    deps.store.settings.hapticsEnabled = !deps.store.settings.hapticsEnabled;
    deps.appShell.dataset.haptics = deps.store.settings.hapticsEnabled ? 'on' : 'off';
    saveStore(deps.store);
    renderSettingsSheet();
  });
  byId('btn-toggle-battery').addEventListener('click', () => {
    deps.store.settings.batterySaver = !deps.store.settings.batterySaver;
    saveStore(deps.store);
    deps.applySolarAndTheme();
    renderSettingsSheet();
  });
  byId('btn-toggle-solar-auto').addEventListener('click', () => {
    deps.store.settings.solarAuto = !deps.store.settings.solarAuto;
    saveStore(deps.store);
    deps.applySolarAndTheme();
    renderSettingsSheet();
  });
  byId<HTMLInputElement>('input-solar-hour').addEventListener('input', (e) => {
    deps.store.settings.solarHour = Number((e.target as HTMLInputElement).value);
    saveStore(deps.store);
    deps.applySolarAndTheme();
    renderSettingsSheet();
  });
  byId<HTMLSelectElement>('select-language').addEventListener('change', (e) => {
    deps.store.settings.language = (e.target as HTMLSelectElement).value as AppStore['settings']['language'];
    setLanguagePref(deps.store.settings.language);
    document.documentElement.lang = getLocale();
    hydrateI18n();
    saveStore(deps.store);
    renderSettingsSheet();
  });

  // Profile sheet
  byId('btn-close-profile').addEventListener('click', () => setSheet('menu'));
  byId('btn-save-profile').addEventListener('click', async () => {
    const name = byId<HTMLInputElement>('input-display-name').value;
    await deps.backend.updateProfile(deps.store, name, deps.store.auth.avatarColor);
    setSheet('menu');
  });
  byId('btn-gen-sync').addEventListener('click', async () => {
    const res = await deps.backend.createSyncCode(deps.store);
    byId('sync-code-display').textContent = res ? res.code : 'Offline / Mock mode';
  });
  byId('btn-redeem-sync').addEventListener('click', async () => {
    const code = byId<HTMLInputElement>('input-sync-code').value;
    if (await deps.backend.redeemSyncCode(deps.store, code)) openProfileSheet();
  });

  // Leaderboard & Feedback
  byId('btn-close-leaderboard').addEventListener('click', () => setSheet('menu'));
  byId('btn-close-feedback').addEventListener('click', () => setSheet('menu'));
  byId('btn-send-feedback').addEventListener('click', async () => {
    const cat = byId<HTMLSelectElement>('select-feedback-cat').value as 'bug' | 'idea' | 'feedback';
    const msgEl = byId<HTMLTextAreaElement>('input-feedback-msg');
    const msg = msgEl.value.trim();
    if (!msg) return;
    await deps.backend.submitFeedback(deps.store, cat, msg, {
      appVersion: deps.appVersion,
      renderer: deps.gpu.getDiagnostics(),
      audio: deps.sound.getDiagnostics(),
    });
    msgEl.value = '';
    byId('feedback-status').textContent = t('feedback.sent');
  });

  return {
    getActiveSheet: () => activeSheet,
    setSheet,
    renderMenuSheet,
    renderSettingsSheet,
    openProfileSheet,
    openLeaderboardSheet,
    showCompleteSheet,
  };
}
