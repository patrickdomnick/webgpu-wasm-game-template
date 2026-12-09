import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import worker from '../../workers/api/src/index.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIGRATION_0001 = fs.readFileSync(path.join(ROOT, 'workers/api/migrations/0001_initial.sql'), 'utf8');
const SEED_BOUNDS = fs.readFileSync(path.join(ROOT, 'workers/api/seed-bounds.sql'), 'utf8');

function createSqliteD1() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(MIGRATION_0001);
  db.exec(SEED_BOUNDS);

  const makeStmt = (sql, params = []) => ({
    sql,
    params,
    bind(...args) {
      return makeStmt(sql, args);
    },
    async first() {
      const row = db.prepare(sql).get(...params);
      return row ?? null;
    },
    async all() {
      const results = db.prepare(sql).all(...params);
      return { results, success: true };
    },
    async run() {
      const info = db.prepare(sql).run(...params);
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  return {
    db,
    d1: {
      prepare(sql) {
        return makeStmt(sql);
      },
    },
  };
}

async function callWorker(d1, pathname, opts = {}) {
  const req = new Request(`https://api.example.test${pathname}`, {
    method: opts.method ?? 'GET',
    headers: {
      Origin: opts.origin ?? 'http://localhost:5173',
      'X-Request-Id': opts.requestId ?? 'test-req-123456',
      ...(opts.appVersion ? { 'X-App-Version': opts.appVersion } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const res = await worker.fetch(req, {
    DB: d1,
    ALLOWED_ORIGINS: 'http://localhost:5173',
    APP_VERSION: '0.1.0',
    ...(opts.minAppVersion ? { MIN_APP_VERSION: opts.minAppVersion } : {}),
  });
  const data = await res.json();
  return { res, data };
}

test('Worker health, time, X-Request-Id correlation, auth, sync code, scores, feedback & crash telemetry', async () => {
  const { db, d1 } = createSqliteD1();

  // Health & Time + X-Request-Id echo
  const health = await callWorker(d1, '/api/health', { requestId: 'trace-abc-0001' });
  assert.equal(health.res.status, 200);
  assert.equal(health.res.headers.get('X-Request-Id'), 'trace-abc-0001');
  assert.equal(health.data.ok, true);
  assert.equal(health.data.boundsCount, 5);

  const time = await callWorker(d1, '/api/time');
  assert.equal(time.res.status, 200);
  assert.match(time.data.dateKey, /^\d{8}$/);

  // Register anonymous player
  const reg = await callWorker(d1, '/api/auth/register', {
    method: 'POST',
    body: { displayName: 'Nova', avatarColor: '#38bdf8', platform: 'ios-pwa' },
  });
  assert.equal(reg.res.status, 201);
  assert.ok(reg.data.token.length >= 32);

  // Token stored hashed in D1 (never plaintext)
  const storedTok = db.prepare('SELECT token_hash FROM device_tokens WHERE user_id = ?').get(reg.data.userId);
  assert.ok(storedTok.token_hash !== reg.data.token);

  // Sync code generate & single-use redeem
  const link = await callWorker(d1, '/api/auth/link-code', {
    method: 'POST',
    token: reg.data.token,
  });
  assert.equal(link.res.status, 201);
  assert.match(link.data.code, /^PP-[A-Z2-9]{4}-[A-Z2-9]{2}$/);

  const redeem = await callWorker(d1, '/api/auth/redeem', {
    method: 'POST',
    body: { code: link.data.code, platform: 'desktop-pwa' },
  });
  assert.equal(redeem.res.status, 200);
  assert.equal(redeem.data.userId, reg.data.userId);

  const reuse = await callWorker(d1, '/api/auth/redeem', {
    method: 'POST',
    body: { code: link.data.code },
  });
  assert.equal(reuse.res.status, 400);

  // Score anti-cheat bound rejection & acceptance
  const cheat = await callWorker(d1, '/api/scores', {
    method: 'POST',
    token: reg.data.token,
    body: { boardKey: 'curated:0', score: 999999, stars: 3, maxStreak: 2, cleanPct: 100 },
  });
  assert.equal(cheat.res.status, 400);

  const valid = await callWorker(d1, '/api/scores', {
    method: 'POST',
    token: reg.data.token,
    body: { boardKey: 'curated:0', score: 1850, stars: 3, maxStreak: 2, cleanPct: 100 },
  });
  assert.equal(valid.res.status, 200);

  // Future daily board rejected
  db.prepare('UPDATE users SET last_submit_ms = 0 WHERE user_id = ?').run(reg.data.userId);
  const futureDaily = await callWorker(d1, '/api/scores', {
    method: 'POST',
    token: reg.data.token,
    body: { boardKey: 'daily:20991231', score: 1500, stars: 3, maxStreak: 2, cleanPct: 100 },
  });
  assert.equal(futureDaily.res.status, 400);
  assert.equal(futureDaily.data.error, 'board_not_open_yet');

  // Lower re-submission skips overwrite and preserves higher score & timestamp
  const beforeRow = db.prepare('SELECT score, updated_at FROM scores WHERE user_id = ?').get(reg.data.userId);
  db.prepare('UPDATE users SET last_submit_ms = 0 WHERE user_id = ?').run(reg.data.userId);
  const lower = await callWorker(d1, '/api/scores', {
    method: 'POST',
    token: reg.data.token,
    body: { boardKey: 'curated:0', score: 900, stars: 1, maxStreak: 0, cleanPct: 50 },
  });
  assert.equal(lower.res.status, 200);
  const afterRow = db.prepare('SELECT score, updated_at FROM scores WHERE user_id = ?').get(reg.data.userId);
  assert.equal(afterRow.score, 1850);
  assert.equal(afterRow.updated_at, beforeRow.updated_at);

  const lb = await callWorker(d1, '/api/leaderboard?board=curated:0');
  assert.equal(lb.res.status, 200);
  assert.equal(lb.data.entries.length, 1);
  assert.equal(lb.data.entries[0].score, 1850);

  // Feedback & crash telemetry with X-Request-Id
  const fb = await callWorker(d1, '/api/feedback', {
    method: 'POST',
    token: reg.data.token,
    body: { category: 'idea', message: 'Add more levels!', platform: 'ios-pwa' },
  });
  assert.equal(fb.res.status, 201);

  const err1 = await callWorker(d1, '/api/client-error', {
    method: 'POST',
    requestId: 'crash-trace-777',
    body: { kind: 'wasm', message: 'Out of memory', stack: 'at boot', appVersion: '0.1.0', screen: 'menu' },
  });
  const err2 = await callWorker(d1, '/api/client-error', {
    method: 'POST',
    requestId: 'crash-trace-888',
    body: { kind: 'wasm', message: 'Out of memory', stack: 'at boot', appVersion: '0.1.0', screen: 'menu' },
  });
  assert.equal(err1.res.status, 202);
  assert.equal(err2.res.status, 202);
  const errRow = db.prepare('SELECT count, request_id FROM client_errors').get();
  assert.equal(errRow.count, 2);
  assert.equal(errRow.request_id, 'crash-trace-888');

  // Disallowed Origin rejected with 403
  const evilOrigin = await callWorker(d1, '/api/auth/register', {
    method: 'POST',
    origin: 'https://evil.example',
    body: { displayName: 'Evil' },
  });
  assert.equal(evilOrigin.res.status, 403);
  assert.equal(evilOrigin.data.error, 'origin_not_allowed');

  // Bi-directional CRDT merge via /api/me/sync across linked device token
  const syncMerge = await callWorker(d1, '/api/me/sync', {
    method: 'POST',
    token: redeem.data.token,
    body: {
      scores: [
        { boardKey: 'curated:0', score: 1200, stars: 2, maxStreak: 1, cleanPct: 80 }, // lower -> keep 1850
        { boardKey: 'curated:1', score: 2100, stars: 3, maxStreak: 3, cleanPct: 100 }, // new -> add
      ],
    },
  });
  assert.equal(syncMerge.res.status, 200);
  const scoreMap = new Map(syncMerge.data.scores.map((s) => [s.boardKey, s.score]));
  assert.equal(scoreMap.get('curated:0'), 1850);
  assert.equal(scoreMap.get('curated:1'), 2100);

  // 426 Upgrade Required when MIN_APP_VERSION exceeds client X-App-Version
  const stale = await callWorker(d1, '/api/scores', {
    method: 'POST',
    token: reg.data.token,
    appVersion: '0.1.0',
    minAppVersion: '0.2.0',
    body: { boardKey: 'curated:2', score: 1500, stars: 3, maxStreak: 2, cleanPct: 100 },
  });
  assert.equal(stale.res.status, 426);
  assert.equal(stale.data.error, 'upgrade_required');

  db.prepare('UPDATE users SET last_submit_ms = 0 WHERE user_id = ?').run(reg.data.userId);
  const fresh = await callWorker(d1, '/api/scores', {
    method: 'POST',
    token: reg.data.token,
    appVersion: '0.2.0',
    minAppVersion: '0.2.0',
    body: { boardKey: 'curated:2', score: 1500, stars: 3, maxStreak: 2, cleanPct: 100 },
  });
  assert.equal(fresh.res.status, 200);
});
