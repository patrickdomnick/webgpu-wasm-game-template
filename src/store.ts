import type { LanguagePref } from './i18n';

export const STORE_VERSION = 1;
const STORAGE_KEY = 'prism-pulse-store-v1';

export interface LevelProgress {
  bestScore: number;
  bestStars: number;
  bestMoves: number;
}

export interface QueuedScore {
  boardKey: string;
  score: number;
  stars: number;
  maxStreak: number;
  cleanPct: number;
  queuedAt: number;
}

export interface AuthState {
  userId: string;
  token: string;
  displayName: string;
  avatarColor: string;
}

export interface SettingsState {
  muted: boolean;
  hapticsEnabled: boolean;
  batterySaver: boolean;
  solarAuto: boolean;
  solarHour: number;
  themeIdx: number;
  language: LanguagePref;
}

export interface AppStore {
  version: number;
  campaignCompleted: Record<number, LevelProgress>;
  dailyCompleted: Record<string, LevelProgress>;
  settings: SettingsState;
  auth: AuthState;
  outbox: QueuedScore[];
}

export const AVATAR_COLORS = ['#38bdf8', '#f59e0b', '#ec4899', '#10b981', '#a855f7', '#fb7185'] as const;

export function createDefaultStore(): AppStore {
  return {
    version: STORE_VERSION,
    campaignCompleted: {},
    dailyCompleted: {},
    settings: {
      muted: false,
      hapticsEnabled: true,
      batterySaver: false,
      solarAuto: true,
      solarHour: 14.5,
      themeIdx: 0,
      language: 'auto',
    },
    auth: {
      userId: '',
      token: '',
      displayName: 'Player',
      avatarColor: AVATAR_COLORS[0],
    },
    outbox: [],
  };
}

export function migrateStore(raw: unknown): AppStore {
  const base = createDefaultStore();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<AppStore>;

  if (obj.campaignCompleted && typeof obj.campaignCompleted === 'object') {
    base.campaignCompleted = { ...obj.campaignCompleted };
  }
  if (obj.dailyCompleted && typeof obj.dailyCompleted === 'object') {
    base.dailyCompleted = { ...obj.dailyCompleted };
  }
  if (obj.settings && typeof obj.settings === 'object') {
    base.settings = { ...base.settings, ...obj.settings };
  }
  if (obj.auth && typeof obj.auth === 'object') {
    base.auth = { ...base.auth, ...obj.auth };
  }
  if (Array.isArray(obj.outbox)) {
    base.outbox = obj.outbox.slice(-32);
  }
  base.version = STORE_VERSION;
  return base;
}

export function loadStore(storage?: Pick<Storage, 'getItem'>): AppStore {
  try {
    const s = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!s) return createDefaultStore();
    const raw = s.getItem(STORAGE_KEY);
    if (!raw) return createDefaultStore();
    return migrateStore(JSON.parse(raw));
  } catch {
    return createDefaultStore();
  }
}

export function saveStore(store: AppStore, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const s = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!s) return;
    s.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

function mergeMoves(prevMoves: number | undefined, nextMoves: number): number {
  if (nextMoves <= 0) return prevMoves ?? 0;
  return prevMoves && prevMoves > 0 ? Math.min(prevMoves, nextMoves) : nextMoves;
}

export function recordCampaignResult(store: AppStore, levelIdx: number, score: number, stars: number, moves: number): void {
  const prev = store.campaignCompleted[levelIdx];
  store.campaignCompleted[levelIdx] = {
    bestScore: Math.max(prev?.bestScore ?? 0, score),
    bestStars: Math.max(prev?.bestStars ?? 0, stars),
    bestMoves: mergeMoves(prev?.bestMoves, moves),
  };
}

export function recordDailyResult(store: AppStore, dateKey: string, score: number, stars: number, moves: number): void {
  const prev = store.dailyCompleted[dateKey];
  store.dailyCompleted[dateKey] = {
    bestScore: Math.max(prev?.bestScore ?? 0, score),
    bestStars: Math.max(prev?.bestStars ?? 0, stars),
    bestMoves: mergeMoves(prev?.bestMoves, moves),
  };
}

export function enqueueOutboxScore(store: AppStore, item: QueuedScore): void {
  const existingIdx = store.outbox.findIndex((q) => q.boardKey === item.boardKey);
  if (existingIdx >= 0) {
    const prev = store.outbox[existingIdx];
    if (item.score > prev.score) {
      store.outbox[existingIdx] = item;
    }
    return;
  }
  store.outbox.push(item);
  if (store.outbox.length > 32) {
    store.outbox = store.outbox.slice(-32);
  }
}
