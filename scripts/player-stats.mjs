#!/usr/bin/env node
/**
 * Read-only nightly player stats snapshot (D1 -> shields.io endpoint JSONs on orphan `stats` branch).
 * Exits cleanly (0) when Cloudflare secrets or placeholder database_id are not configured yet.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertReadOnlySql } from './inspect-backend.mjs';
import { discoverDatabaseId, queryD1 } from './sync-feedback-to-github.mjs';

export const METRICS_SQL = `SELECT
  (SELECT COUNT(*) FROM users) AS total_players,
  (SELECT COUNT(*) FROM (SELECT user_id FROM scores GROUP BY user_id HAVING COUNT(*) >= 1)) AS registered,
  (SELECT COUNT(DISTINCT user_id) FROM device_tokens WHERE last_seen_at >= ?1) AS active_today`;

async function main() {
  const outIdx = process.argv.indexOf('--out');
  const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : null;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
  const token = process.env.CLOUDFLARE_API_TOKEN ?? '';
  const dbId = discoverDatabaseId();

  if (!accountId || !token || !dbId || dbId === '00000000-0000-0000-0000-000000000000') {
    console.log('Skipping player stats — Cloudflare credentials or D1 database_id not configured yet.');
    return;
  }

  const dayStart = Date.now() - 86_400_000;
  const rows = await queryD1(accountId, token, dbId, assertReadOnlySql(METRICS_SQL), [dayStart]);
  const stats = rows[0] ?? { total_players: 0, registered: 0, active_today: 0 };
  console.log('Player stats snapshot:', JSON.stringify(stats));

  if (outDir) {
    const badgeDir = path.join(outDir, 'badges');
    fs.mkdirSync(badgeDir, { recursive: true });
    fs.writeFileSync(
      path.join(badgeDir, 'players.json'),
      JSON.stringify({ schemaVersion: 1, label: 'players', message: String(stats.registered ?? 0), color: 'blue' }),
    );
    fs.writeFileSync(
      path.join(badgeDir, 'active-today.json'),
      JSON.stringify({ schemaVersion: 1, label: 'active today', message: String(stats.active_today ?? 0), color: 'brightgreen' }),
    );
  }
}

const isCli = typeof process.argv[1] === 'string' && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
