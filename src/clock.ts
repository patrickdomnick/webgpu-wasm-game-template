export function formatDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function dateKeyToNumber(key: string): number {
  const n = Number.parseInt(key, 10);
  if (Number.isFinite(n) && n > 20200101) return n;
  return Number.parseInt(formatDateKey(new Date()), 10);
}

/**
 * Fetches trusted UTC date key from the Worker `/api/time` when online in cloudflare mode,
 * falling back cleanly to local UTC clock offline or in mock mode.
 */
export async function resolveTrustedDateKey(apiBaseUrl: string, timeoutMs = 3000): Promise<string> {
  const localFallback = formatDateKey(new Date());
  if (!apiBaseUrl) return localFallback;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${apiBaseUrl}/api/time`, {
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok) return localFallback;
    const data = (await res.json()) as { dateKey?: unknown };
    if (typeof data.dateKey === 'string' && /^\d{8}$/.test(data.dateKey)) {
      return data.dateKey;
    }
    return localFallback;
  } catch {
    return localFallback;
  } finally {
    clearTimeout(timer);
  }
}
