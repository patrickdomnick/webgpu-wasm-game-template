export interface LiveConfig {
  version: number;
  leaderboard: {
    mode: 'mock' | 'cloudflare';
    apiBaseUrl: string;
    requestTimeoutMs: number;
  };
}

export const DEFAULT_CONFIG: LiveConfig = {
  version: 1,
  leaderboard: {
    mode: 'mock',
    apiBaseUrl: '',
    requestTimeoutMs: 6000,
  },
};

export async function loadLiveConfig(): Promise<LiveConfig> {
  try {
    const res = await fetch('./config.json', { cache: 'no-cache' });
    if (!res.ok) return DEFAULT_CONFIG;
    const raw = (await res.json()) as Partial<LiveConfig>;
    return {
      version: typeof raw.version === 'number' ? raw.version : DEFAULT_CONFIG.version,
      leaderboard: {
        mode: raw.leaderboard?.mode === 'cloudflare' ? 'cloudflare' : 'mock',
        apiBaseUrl: typeof raw.leaderboard?.apiBaseUrl === 'string' ? raw.leaderboard.apiBaseUrl.trim().replace(/\/$/, '') : '',
        requestTimeoutMs:
          typeof raw.leaderboard?.requestTimeoutMs === 'number' && raw.leaderboard.requestTimeoutMs > 500
            ? raw.leaderboard.requestTimeoutMs
            : DEFAULT_CONFIG.leaderboard.requestTimeoutMs,
      },
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}
