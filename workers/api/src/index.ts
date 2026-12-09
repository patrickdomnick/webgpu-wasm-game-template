export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS?: string;
  APP_VERSION?: string;
  MIN_APP_VERSION?: string;
}

const BOARD_KEY_RE = /^(?:curated:[0-4]|daily:20[2-9][0-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01]))$/;
const AVATAR_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SYNC_CODE_RE = /^PP-[A-Z2-9]{4}-[A-Z2-9]{2}$/;
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;
const SYNC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAILY_MAX_SCORE_CEILING = 5500;
const LINK_CODE_TTL_MS = 15 * 60 * 1000;
const SUBMIT_COOLDOWN_MS = 1200;
const BOUNDS_CACHE_TTL_MS = 60_000;

const boundsCacheByDb = new WeakMap<D1Database, { expiresAt: number; map: Map<string, number> }>();

async function getCuratedMaxScore(db: D1Database, boardKey: string, nowMs: number): Promise<number | null> {
  const cached = boundsCacheByDb.get(db);
  if (cached && nowMs < cached.expiresAt) {
    return cached.map.get(boardKey) ?? null;
  }
  const rows = await db.prepare('SELECT board_key, max_score FROM level_bounds').all<{ board_key: string; max_score: number }>();
  const map = new Map<string, number>();
  for (const r of rows.results ?? []) {
    map.set(r.board_key, Number(r.max_score));
  }
  boundsCacheByDb.set(db, { expiresAt: nowMs + BOUNDS_CACHE_TTL_MS, map });
  return map.get(boardKey) ?? null;
}

function logEvent(level: 'info' | 'warn' | 'error', event: string, requestId: string, fields: Record<string, unknown> = {}): void {
  const payload = JSON.stringify({ level, event, requestId, ts: Date.now(), ...fields });
  if (level === 'error') console.error(payload);
  else if (level === 'warn') console.warn(payload);
  else console.log(payload);
}

function resolveRequestId(request: Request): string {
  const incoming = request.headers.get('X-Request-Id')?.trim() ?? '';
  if (REQUEST_ID_RE.test(incoming)) return incoming;
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function checkCors(
  request: Request,
  env: Env,
  requestId: string,
): { allowed: boolean; headers: Record<string, string> } {
  const origin = request.headers.get('Origin')?.trim() ?? '';
  const allowedList = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const isAllowedOrigin = !origin || allowedList.includes(origin);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Request-Id, X-App-Version',
    'Access-Control-Expose-Headers': 'X-Request-Id',
    'Vary': 'Origin',
    'X-Request-Id': requestId,
  };
  if (origin && isAllowedOrigin) {
    headers['Access-Control-Allow-Origin'] = origin;
  } else if (!origin && allowedList[0]) {
    headers['Access-Control-Allow-Origin'] = allowedList[0];
  }
  return { allowed: isAllowedOrigin, headers };
}

function jsonResponse(data: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...cors,
    },
  });
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSyncCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const pick = (i: number) => SYNC_ALPHABET[bytes[i] % SYNC_ALPHABET.length];
  return `PP-${pick(0)}${pick(1)}${pick(2)}${pick(3)}-${pick(4)}${pick(5)}`;
}

function sanitizeDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Player';
  const cleaned = raw.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24);
  return cleaned || 'Player';
}

function sanitizeAvatarColor(raw: unknown): string {
  if (typeof raw === 'string' && AVATAR_COLOR_RE.test(raw.trim())) {
    return raw.trim();
  }
  return '#38bdf8';
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function authenticateRequest(
  request: Request,
  env: Env,
  nowMs: number,
): Promise<{ userId: string; displayName: string; avatarColor: string; lastSubmitMs: number } | null> {
  const auth = request.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length).trim();
  if (token.length < 16) return null;

  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT u.user_id, u.display_name, u.avatar_color, u.last_submit_ms
     FROM device_tokens dt
     JOIN users u ON u.user_id = dt.user_id
     WHERE dt.token_hash = ?1`,
  )
    .bind(tokenHash)
    .first<{ user_id: string; display_name: string; avatar_color: string; last_submit_ms: number }>();

  if (!row) return null;

  await env.DB.prepare('UPDATE device_tokens SET last_seen_at = ?1 WHERE token_hash = ?2')
    .bind(nowMs, tokenHash)
    .run();

  return {
    userId: row.user_id,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
    lastSubmitMs: row.last_submit_ms,
  };
}

function parseSemver(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function isVersionBelow(current: string, min: string): boolean {
  const minVer = parseSemver(min);
  if (!minVer) return false;
  const curVer = parseSemver(current);
  if (!curVer) return true;
  for (let i = 0; i < 3; i++) {
    if (curVer[i] !== minVer[i]) return curVer[i] < minVer[i];
  }
  return false;
}

async function validateAndUpsertScore(
  env: Env,
  userId: string,
  nowMs: number,
  requestId: string,
  raw: Record<string, unknown>,
): Promise<{ ok: true; boardKey: string; score: number } | { ok: false; status: number; error: string }> {
  const boardKey = typeof raw.boardKey === 'string' ? raw.boardKey.trim() : '';
  if (!BOARD_KEY_RE.test(boardKey)) return { ok: false, status: 400, error: 'invalid_board_key' };

  const score = Math.trunc(Number(raw.score));
  const stars = Math.trunc(Number(raw.stars));
  const maxStreak = Math.trunc(Number(raw.maxStreak ?? 0));
  const cleanPct = Math.trunc(Number(raw.cleanPct ?? 100));
  if (!Number.isFinite(score) || score < 0 || stars < 1 || stars > 3 || maxStreak < 0 || maxStreak > 64 || cleanPct < 0 || cleanPct > 100) {
    return { ok: false, status: 400, error: 'invalid_score_fields' };
  }

  let maxAllowed = DAILY_MAX_SCORE_CEILING;
  if (boardKey.startsWith('curated:')) {
    const boundMax = await getCuratedMaxScore(env.DB, boardKey, nowMs);
    if (boundMax === null) return { ok: false, status: 404, error: 'unknown_board' };
    maxAllowed = boundMax;
  } else if (boardKey.startsWith('daily:')) {
    const dateStr = boardKey.slice('daily:'.length);
    if (dateStr > formatUtcDateKey(nowMs + 86_400_000)) {
      return { ok: false, status: 400, error: 'board_not_open_yet' };
    }
  }

  if (score > maxAllowed) {
    logEvent('warn', 'score_rejected', requestId, { userId, boardKey, score, maxAllowed });
    return { ok: false, status: 400, error: 'score_exceeds_bound' };
  }

  await env.DB.prepare(
    `INSERT INTO scores (board_key, user_id, score, stars, max_streak, clean_pct, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (board_key, user_id) DO UPDATE SET
       score = MAX(scores.score, excluded.score),
       stars = MAX(scores.stars, excluded.stars),
       max_streak = MAX(scores.max_streak, excluded.max_streak),
       clean_pct = MAX(scores.clean_pct, excluded.clean_pct),
       updated_at = CASE WHEN excluded.score > scores.score THEN excluded.updated_at ELSE scores.updated_at END
     WHERE excluded.score > scores.score
        OR excluded.stars > scores.stars
        OR excluded.max_streak > scores.max_streak
        OR excluded.clean_pct > scores.clean_pct`,
  )
    .bind(boardKey, userId, score, stars, maxStreak, cleanPct, nowMs)
    .run();

  return { ok: true, boardKey, score };
}

function formatUtcDateKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10).replaceAll('-', '');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const requestId = resolveRequestId(request);
    const { allowed: corsAllowed, headers: cors } = checkCors(request, env, requestId);

    if (!corsAllowed && (request.method === 'OPTIONS' || request.method === 'POST')) {
      return jsonResponse({ error: 'origin_not_allowed', requestId }, 403, cors);
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const pathname = url.pathname;
    const nowMs = Date.now();

    try {
      if (request.method === 'GET' && pathname === '/api/health') {
        const row = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM level_bounds').first<{ cnt: number }>();
        const boundsCount = Number(row?.cnt ?? 0);
        return jsonResponse(
          {
            ok: true,
            db: 'ok',
            boundsCount,
            version: env.APP_VERSION ?? '0.1.0',
            requestId,
          },
          200,
          cors,
        );
      }

      if (request.method === 'GET' && pathname === '/api/time') {
        return jsonResponse(
          {
            nowMs,
            dateKey: formatUtcDateKey(nowMs),
            requestId,
          },
          200,
          cors,
        );
      }

      if (request.method === 'POST' && pathname === '/api/auth/register') {
        const body = (await readJsonBody(request)) ?? {};
        const userId = `u_${randomHex(12)}`;
        const token = randomHex(32);
        const tokenHash = await sha256Hex(token);
        const displayName = sanitizeDisplayName(body.displayName);
        const avatarColor = sanitizeAvatarColor(body.avatarColor);
        const platform = typeof body.platform === 'string' ? body.platform.slice(0, 32) : 'web';

        await env.DB.prepare(
          `INSERT INTO users (user_id, display_name, avatar_color, last_submit_ms, created_at, updated_at)
           VALUES (?1, ?2, ?3, 0, ?4, ?4)`,
        )
          .bind(userId, displayName, avatarColor, nowMs)
          .run();

        await env.DB.prepare(
          `INSERT INTO device_tokens (token_hash, user_id, platform, created_at, last_seen_at)
           VALUES (?1, ?2, ?3, ?4, ?4)`,
        )
          .bind(tokenHash, userId, platform, nowMs)
          .run();

        logEvent('info', 'user_registered', requestId, { userId, platform });
        return jsonResponse({ userId, token, displayName, avatarColor, requestId }, 201, cors);
      }

      if (request.method === 'POST' && pathname === '/api/auth/profile') {
        const user = await authenticateRequest(request, env, nowMs);
        if (!user) return jsonResponse({ error: 'unauthorized', requestId }, 401, cors);
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', requestId }, 400, cors);

        const displayName = sanitizeDisplayName(body.displayName);
        const avatarColor = sanitizeAvatarColor(body.avatarColor);
        await env.DB.prepare('UPDATE users SET display_name = ?1, avatar_color = ?2, updated_at = ?3 WHERE user_id = ?4')
          .bind(displayName, avatarColor, nowMs, user.userId)
          .run();

        return jsonResponse({ ok: true, displayName, avatarColor, requestId }, 200, cors);
      }

      if (request.method === 'POST' && pathname === '/api/auth/link-code') {
        const user = await authenticateRequest(request, env, nowMs);
        if (!user) return jsonResponse({ error: 'unauthorized', requestId }, 401, cors);

        const code = generateSyncCode();
        const codeHash = await sha256Hex(code);
        const expiresAt = nowMs + LINK_CODE_TTL_MS;

        await env.DB.prepare(
          `INSERT INTO link_codes (code_hash, user_id, expires_at, used_at, created_at)
           VALUES (?1, ?2, ?3, NULL, ?4)`,
        )
          .bind(codeHash, user.userId, expiresAt, nowMs)
          .run();

        return jsonResponse({ code, expiresAt, requestId }, 201, cors);
      }

      if (request.method === 'POST' && pathname === '/api/auth/redeem') {
        const body = await readJsonBody(request);
        const rawCode = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
        if (!SYNC_CODE_RE.test(rawCode)) {
          return jsonResponse({ error: 'invalid_code_format', requestId }, 400, cors);
        }

        const codeHash = await sha256Hex(rawCode);
        const link = await env.DB.prepare(
          `SELECT lc.user_id, lc.expires_at, lc.used_at, u.display_name, u.avatar_color
           FROM link_codes lc
           JOIN users u ON u.user_id = lc.user_id
           WHERE lc.code_hash = ?1`,
        )
          .bind(codeHash)
          .first<{ user_id: string; expires_at: number; used_at: number | null; display_name: string; avatar_color: string }>();

        if (!link || link.used_at !== null || link.expires_at < nowMs) {
          return jsonResponse({ error: 'code_expired_or_used', requestId }, 400, cors);
        }

        const claim = await env.DB.prepare('UPDATE link_codes SET used_at = ?1 WHERE code_hash = ?2 AND used_at IS NULL')
          .bind(nowMs, codeHash)
          .run();
        if (!claim.meta?.changes) {
          return jsonResponse({ error: 'code_already_claimed', requestId }, 409, cors);
        }

        const token = randomHex(32);
        const tokenHash = await sha256Hex(token);
        const platform = typeof body?.platform === 'string' ? body.platform.slice(0, 32) : 'web';
        await env.DB.prepare(
          `INSERT INTO device_tokens (token_hash, user_id, platform, created_at, last_seen_at)
           VALUES (?1, ?2, ?3, ?4, ?4)`,
        )
          .bind(tokenHash, link.user_id, platform, nowMs)
          .run();

        return jsonResponse(
          {
            userId: link.user_id,
            token,
            displayName: link.display_name,
            avatarColor: link.avatar_color,
            requestId,
          },
          200,
          cors,
        );
      }

      if (request.method === 'POST' && pathname === '/api/scores') {
        if (env.MIN_APP_VERSION && isVersionBelow(request.headers.get('X-App-Version') ?? '', env.MIN_APP_VERSION)) {
          return jsonResponse({ error: 'upgrade_required', minVersion: env.MIN_APP_VERSION, requestId }, 426, cors);
        }
        const user = await authenticateRequest(request, env, nowMs);
        if (!user) return jsonResponse({ error: 'unauthorized', requestId }, 401, cors);
        if (nowMs - user.lastSubmitMs < SUBMIT_COOLDOWN_MS) {
          logEvent('warn', 'rate_limited', requestId, { userId: user.userId });
          return jsonResponse({ error: 'rate_limited', requestId }, 429, cors);
        }

        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', requestId }, 400, cors);

        const outcome = await validateAndUpsertScore(env, user.userId, nowMs, requestId, body);
        if (!outcome.ok) return jsonResponse({ error: outcome.error, requestId }, outcome.status, cors);

        await env.DB.prepare('UPDATE users SET last_submit_ms = ?1, updated_at = ?1 WHERE user_id = ?2')
          .bind(nowMs, user.userId)
          .run();

        return jsonResponse({ ok: true, boardKey: outcome.boardKey, score: outcome.score, requestId }, 200, cors);
      }

      if (request.method === 'POST' && pathname === '/api/me/sync') {
        if (env.MIN_APP_VERSION && isVersionBelow(request.headers.get('X-App-Version') ?? '', env.MIN_APP_VERSION)) {
          return jsonResponse({ error: 'upgrade_required', minVersion: env.MIN_APP_VERSION, requestId }, 426, cors);
        }
        const user = await authenticateRequest(request, env, nowMs);
        if (!user) return jsonResponse({ error: 'unauthorized', requestId }, 401, cors);

        const body = (await readJsonBody(request)) ?? {};
        const incoming = Array.isArray(body.scores) ? body.scores.slice(0, 100) : [];
        for (const item of incoming) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            await validateAndUpsertScore(env, user.userId, nowMs, requestId, item as Record<string, unknown>);
          }
        }

        const merged = await env.DB.prepare(
          `SELECT board_key, score, stars, max_streak, clean_pct
           FROM scores
           WHERE user_id = ?1
           ORDER BY updated_at DESC
           LIMIT 200`,
        )
          .bind(user.userId)
          .all<{ board_key: string; score: number; stars: number; max_streak: number; clean_pct: number }>();

        return jsonResponse(
          {
            ok: true,
            profile: { displayName: user.displayName, avatarColor: user.avatarColor },
            scores: (merged.results ?? []).map((r) => ({
              boardKey: r.board_key,
              score: r.score,
              stars: r.stars,
              maxStreak: r.max_streak,
              cleanPct: r.clean_pct,
            })),
            requestId,
          },
          200,
          cors,
        );
      }

      if (request.method === 'GET' && pathname === '/api/leaderboard') {
        const boardKey = url.searchParams.get('board')?.trim() ?? '';
        if (!BOARD_KEY_RE.test(boardKey)) {
          return jsonResponse({ error: 'invalid_board_key', requestId }, 400, cors);
        }

        const result = await env.DB.prepare(
          `SELECT s.user_id, u.display_name, u.avatar_color, s.score, s.stars, s.max_streak, s.clean_pct
           FROM scores s
           JOIN users u ON u.user_id = s.user_id
           WHERE s.board_key = ?1
           ORDER BY s.score DESC, s.stars DESC, s.max_streak DESC, s.updated_at ASC
           LIMIT 50`,
        )
          .bind(boardKey)
          .all<{
            user_id: string;
            display_name: string;
            avatar_color: string;
            score: number;
            stars: number;
            max_streak: number;
            clean_pct: number;
          }>();

        const entries = (result.results ?? []).map((r, idx) => ({
          rank: idx + 1,
          userId: r.user_id,
          displayName: r.display_name,
          avatarColor: r.avatar_color,
          score: r.score,
          stars: r.stars,
          maxStreak: r.max_streak,
          cleanPct: r.clean_pct,
        }));

        return jsonResponse({ boardKey, entries, requestId }, 200, cors);
      }

      if (request.method === 'POST' && pathname === '/api/feedback') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', requestId }, 400, cors);

        const user = await authenticateRequest(request, env, nowMs);
        const category = body.category === 'bug' || body.category === 'idea' ? body.category : 'feedback';
        const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1200) : '';
        if (message.length < 3) {
          return jsonResponse({ error: 'message_too_short', requestId }, 400, cors);
        }

        const clientIp = request.headers.get('CF-Connecting-IP') ?? 'unknown';
        const clientHash = (await sha256Hex(`${clientIp}:${user?.userId ?? ''}`)).slice(0, 24);
        const id = `fb_${randomHex(10)}`;
        const displayName = sanitizeDisplayName(body.displayName ?? user?.displayName ?? 'Player');
        const platform = typeof body.platform === 'string' ? body.platform.slice(0, 32) : 'web';
        const ua = (request.headers.get('User-Agent') ?? '').slice(0, 240);
        const diagnostics = JSON.stringify({
          ...(typeof body.diagnostics === 'object' && body.diagnostics ? body.diagnostics : {}),
          requestId,
        }).slice(0, 4000);

        await env.DB.prepare(
          `INSERT INTO feedback_reports
           (id, user_id, client_hash, category, message, display_name, app_version, platform, user_agent, diagnostics_json, status, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11)`,
        )
          .bind(
            id,
            user?.userId ?? null,
            clientHash,
            category,
            message,
            displayName,
            env.APP_VERSION ?? '0.1.0',
            platform,
            ua,
            diagnostics,
            nowMs,
          )
          .run();

        return jsonResponse({ ok: true, id, requestId }, 201, cors);
      }

      if (request.method === 'POST' && pathname === '/api/client-error') {
        const body = await readJsonBody(request);
        if (!body) return jsonResponse({ error: 'invalid_json', requestId }, 400, cors);

        const kind = typeof body.kind === 'string' ? body.kind.slice(0, 32) : 'error';
        const message = typeof body.message === 'string' ? body.message.trim().slice(0, 600) : '';
        if (!message) return jsonResponse({ error: 'missing_message', requestId }, 400, cors);

        const stack = typeof body.stack === 'string' ? body.stack.slice(0, 2000) : '';
        const appVersion = typeof body.appVersion === 'string' ? body.appVersion.slice(0, 32) : '';
        const platform = typeof body.platform === 'string' ? body.platform.slice(0, 32) : 'web';
        const screen = typeof body.screen === 'string' ? body.screen.slice(0, 32) : 'unknown';
        const ua = (request.headers.get('User-Agent') ?? '').slice(0, 240);
        const fp = (await sha256Hex(`${kind}|${message.slice(0, 140)}|${stack.split('\n')[0] ?? ''}`)).slice(0, 32);

        await env.DB.prepare(
          `INSERT INTO client_errors
           (fingerprint, kind, message, stack, first_version, last_version, platform, user_agent, screen, request_id, count, first_seen, last_seen, status)
           VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?9, 1, ?10, ?10, 'pending')
           ON CONFLICT (fingerprint) DO UPDATE SET
             count = client_errors.count + 1,
             last_seen = excluded.last_seen,
             last_version = excluded.last_version,
             request_id = excluded.request_id`,
        )
          .bind(fp, kind, message, stack, appVersion, platform, ua, screen, requestId, nowMs)
          .run();

        return jsonResponse({ ok: true, fingerprint: fp, requestId }, 202, cors);
      }

      return jsonResponse({ error: 'not_found', requestId }, 404, cors);
    } catch (err) {
      logEvent('error', 'internal_error', requestId, {
        path: pathname,
        message: err instanceof Error ? err.message : String(err),
      });
      return jsonResponse({ error: 'internal_error', requestId }, 500, cors);
    }
  },
};
