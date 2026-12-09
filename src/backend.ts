import type { LiveConfig } from './config';
import { generateRequestId } from './errorReporter.ts';
import {
  type AppStore,
  enqueueOutboxScore,
  recordCampaignResult,
  recordDailyResult,
  saveStore,
} from './store.ts';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  avatarColor: string;
  score: number;
  stars: number;
  maxStreak: number;
  cleanPct: number;
  isYou: boolean;
}

export interface SubmitScoreInput {
  boardKey: string;
  score: number;
  stars: number;
  maxStreak: number;
  cleanPct: number;
}

export interface BackendClient {
  isCloudflare(): boolean;
  ensureAuthenticated(store: AppStore): Promise<boolean>;
  updateProfile(store: AppStore, displayName: string, avatarColor: string): Promise<boolean>;
  createSyncCode(store: AppStore): Promise<{ code: string; expiresAt: number } | null>;
  redeemSyncCode(store: AppStore, code: string): Promise<boolean>;
  syncProgress(store: AppStore): Promise<boolean>;
  submitScore(store: AppStore, input: SubmitScoreInput): Promise<void>;
  flushOutbox(store: AppStore): Promise<number>;
  fetchLeaderboard(store: AppStore, boardKey: string): Promise<LeaderboardEntry[]>;
  submitFeedback(store: AppStore, category: 'bug' | 'idea' | 'feedback', message: string, diagnostics: Record<string, unknown>): Promise<boolean>;
  resetCircuit(): void;
}

export interface BackendClientOptions {
  appVersion?: string;
  onUpgradeRequired?: () => void;
  fetchFn?: typeof fetch;
}

function getPlatformTag(): string {
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios-pwa';
  if (/Android/i.test(ua)) return 'android-pwa';
  return 'desktop-pwa';
}

export function createBackendClient(config: LiveConfig, clientOpts: BackendClientOptions = {}): BackendClient {
  const isCloud = config.leaderboard.mode === 'cloudflare' && Boolean(config.leaderboard.apiBaseUrl);
  const baseUrl = config.leaderboard.apiBaseUrl;
  const timeoutMs = config.leaderboard.requestTimeoutMs;
  const fetchImpl = clientOpts.fetchFn ?? fetch;
  let consecutiveFailures = 0;
  let circuitOpenUntil = 0;

  async function apiFetch<T>(
    path: string,
    opts: { method?: string; token?: string; body?: unknown } = {},
  ): Promise<{ ok: boolean; status: number; data: T | null; requestId: string }> {
    const requestId = generateRequestId();
    if (Date.now() < circuitOpenUntil) {
      return { ok: false, status: 0, data: null, requestId };
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'X-Request-Id': requestId,
      };
      if (clientOpts.appVersion) headers['X-App-Version'] = clientOpts.appVersion;
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

      const res = await fetchImpl(`${baseUrl}${path}`, {
        method: opts.method ?? 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: ctrl.signal,
      });
      if (res.status === 426) {
        clientOpts.onUpgradeRequired?.();
      }
      if (res.status >= 500) {
        consecutiveFailures++;
        if (consecutiveFailures >= 2) circuitOpenUntil = Date.now() + 30_000;
      } else {
        consecutiveFailures = 0;
      }
      const data = res.headers.get('content-type')?.includes('application/json')
        ? ((await res.json()) as T)
        : null;
      return { ok: res.ok, status: res.status, data, requestId: res.headers.get('X-Request-Id') ?? requestId };
    } catch {
      consecutiveFailures++;
      if (consecutiveFailures >= 2) circuitOpenUntil = Date.now() + 30_000;
      return { ok: false, status: 0, data: null, requestId };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    isCloudflare: () => isCloud,

    async ensureAuthenticated(store: AppStore): Promise<boolean> {
      if (!isCloud) return true;
      if (store.auth.token && store.auth.userId) return true;

      const res = await apiFetch<{ userId: string; token: string; displayName: string; avatarColor: string }>(
        '/api/auth/register',
        {
          method: 'POST',
          body: {
            displayName: store.auth.displayName,
            avatarColor: store.auth.avatarColor,
            platform: getPlatformTag(),
          },
        },
      );
      if (!res.ok || !res.data?.token || !res.data?.userId) return false;
      store.auth.userId = res.data.userId;
      store.auth.token = res.data.token;
      store.auth.displayName = res.data.displayName;
      store.auth.avatarColor = res.data.avatarColor;
      saveStore(store);
      return true;
    },

    async updateProfile(store: AppStore, displayName: string, avatarColor: string): Promise<boolean> {
      const cleanName = displayName.trim().slice(0, 24) || 'Player';
      store.auth.displayName = cleanName;
      store.auth.avatarColor = avatarColor;
      saveStore(store);
      if (!isCloud) return true;

      const okAuth = await this.ensureAuthenticated(store);
      if (!okAuth) return false;
      const res = await apiFetch('/api/auth/profile', {
        method: 'POST',
        token: store.auth.token,
        body: { displayName: cleanName, avatarColor },
      });
      return res.ok;
    },

    async createSyncCode(store: AppStore): Promise<{ code: string; expiresAt: number } | null> {
      if (!isCloud) return null;
      const okAuth = await this.ensureAuthenticated(store);
      if (!okAuth) return null;
      const res = await apiFetch<{ code: string; expiresAt: number }>('/api/auth/link-code', {
        method: 'POST',
        token: store.auth.token,
      });
      return res.ok && res.data?.code ? res.data : null;
    },

    async redeemSyncCode(store: AppStore, code: string): Promise<boolean> {
      if (!isCloud) return false;
      const clean = code.trim().toUpperCase();
      if (!clean) return false;
      const res = await apiFetch<{ userId: string; token: string; displayName: string; avatarColor: string }>(
        '/api/auth/redeem',
        {
          method: 'POST',
          body: { code: clean, platform: getPlatformTag() },
        },
      );
      if (!res.ok || !res.data?.token || !res.data?.userId) return false;
      store.auth.userId = res.data.userId;
      store.auth.token = res.data.token;
      store.auth.displayName = res.data.displayName;
      store.auth.avatarColor = res.data.avatarColor;
      saveStore(store);
      await this.syncProgress(store);
      return true;
    },

    async syncProgress(store: AppStore): Promise<boolean> {
      if (!isCloud || !store.auth.token) return false;
      const localScores: SubmitScoreInput[] = [];
      for (const [lvl, prog] of Object.entries(store.campaignCompleted)) {
        localScores.push({
          boardKey: `curated:${lvl}`,
          score: prog.bestScore,
          stars: prog.bestStars,
          maxStreak: 0,
          cleanPct: 100,
        });
      }
      for (const [dateKey, prog] of Object.entries(store.dailyCompleted)) {
        localScores.push({
          boardKey: `daily:${dateKey}`,
          score: prog.bestScore,
          stars: prog.bestStars,
          maxStreak: 0,
          cleanPct: 100,
        });
      }

      const res = await apiFetch<{
        profile?: { displayName?: string; avatarColor?: string };
        scores?: SubmitScoreInput[];
      }>('/api/me/sync', {
        method: 'POST',
        token: store.auth.token,
        body: { scores: localScores },
      });
      if (!res.ok || !res.data) return false;

      if (res.data.profile?.displayName) store.auth.displayName = res.data.profile.displayName;
      if (res.data.profile?.avatarColor) store.auth.avatarColor = res.data.profile.avatarColor;
      for (const s of res.data.scores ?? []) {
        if (s.boardKey.startsWith('curated:')) {
          const idx = Number.parseInt(s.boardKey.slice('curated:'.length), 10);
          if (Number.isFinite(idx)) recordCampaignResult(store, idx, s.score, s.stars, 0);
        } else if (s.boardKey.startsWith('daily:')) {
          const dateKey = s.boardKey.slice('daily:'.length);
          recordDailyResult(store, dateKey, s.score, s.stars, 0);
        }
      }
      saveStore(store);
      return true;
    },

    async submitScore(store: AppStore, input: SubmitScoreInput): Promise<void> {
      if (!isCloud) return;
      const okAuth = await this.ensureAuthenticated(store);
      if (!okAuth) {
        enqueueOutboxScore(store, { ...input, queuedAt: Date.now() });
        saveStore(store);
        return;
      }

      const res = await apiFetch('/api/scores', {
        method: 'POST',
        token: store.auth.token,
        body: input,
      });
      if (!res.ok && (res.status === 0 || res.status === 426 || res.status >= 500)) {
        enqueueOutboxScore(store, { ...input, queuedAt: Date.now() });
        saveStore(store);
      }
    },

    async flushOutbox(store: AppStore): Promise<number> {
      if (!isCloud || store.outbox.length === 0) return 0;
      const okAuth = await this.ensureAuthenticated(store);
      if (!okAuth) return 0;

      const remaining = [];
      let flushed = 0;
      for (const item of store.outbox) {
        const res = await apiFetch('/api/scores', {
          method: 'POST',
          token: store.auth.token,
          body: {
            boardKey: item.boardKey,
            score: item.score,
            stars: item.stars,
            maxStreak: item.maxStreak,
            cleanPct: item.cleanPct,
          },
        });
        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 426)) {
          if (res.ok) flushed++;
        } else {
          remaining.push(item);
        }
      }
      store.outbox = remaining;
      saveStore(store);
      return flushed;
    },

    async fetchLeaderboard(store: AppStore, boardKey: string): Promise<LeaderboardEntry[]> {
      if (!isCloud) {
        // Local offline/mock preview using the player's own local bests
        const rows: LeaderboardEntry[] = [];
        if (boardKey.startsWith('curated:')) {
          const idx = Number.parseInt(boardKey.slice('curated:'.length), 10);
          const local = store.campaignCompleted[idx];
          if (local) {
            rows.push({
              rank: 1,
              userId: 'local-you',
              displayName: store.auth.displayName,
              avatarColor: store.auth.avatarColor,
              score: local.bestScore,
              stars: local.bestStars,
              maxStreak: 0,
              cleanPct: 100,
              isYou: true,
            });
          }
        } else if (boardKey.startsWith('daily:')) {
          const key = boardKey.slice('daily:'.length);
          const local = store.dailyCompleted[key];
          if (local) {
            rows.push({
              rank: 1,
              userId: 'local-you',
              displayName: store.auth.displayName,
              avatarColor: store.auth.avatarColor,
              score: local.bestScore,
              stars: local.bestStars,
              maxStreak: 0,
              cleanPct: 100,
              isYou: true,
            });
          }
        }
        return rows;
      }

      const res = await apiFetch<{ entries?: LeaderboardEntry[] }>(
        `/api/leaderboard?board=${encodeURIComponent(boardKey)}`,
        { token: store.auth.token || undefined },
      );
      if (!res.ok || !Array.isArray(res.data?.entries)) return [];
      return res.data.entries.map((e) => ({
        ...e,
        isYou: Boolean(store.auth.userId && e.userId === store.auth.userId),
      }));
    },

    async submitFeedback(
      store: AppStore,
      category: 'bug' | 'idea' | 'feedback',
      message: string,
      diagnostics: Record<string, unknown>,
    ): Promise<boolean> {
      if (!isCloud) return true;
      const res = await apiFetch('/api/feedback', {
        method: 'POST',
        token: store.auth.token || undefined,
        body: {
          category,
          message,
          displayName: store.auth.displayName,
          platform: getPlatformTag(),
          diagnostics,
        },
      });
      return res.ok;
    },

    resetCircuit(): void {
      consecutiveFailures = 0;
      circuitOpenUntil = 0;
    },
  };
}
