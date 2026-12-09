#!/usr/bin/env node
/**
 * Read-only nightly player stats snapshot (D1 -> shields.io endpoint JSONs + `player-stats` Issue).
 * Exits cleanly (0) when Cloudflare secrets or placeholder database_id are not configured yet.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertReadOnlySql } from './inspect-backend.mjs';
import { discoverDatabaseId, queryD1 } from './sync-feedback-to-github.mjs';

const DAY_MS = 86_400_000;
const ISSUE_LABEL = 'player-stats';
const ISSUE_TITLE = 'Player stats (updated nightly)';

export const METRICS_SQL = `SELECT
  (SELECT COUNT(*) FROM users) AS total_players,
  (SELECT COUNT(*) FROM (SELECT user_id FROM scores GROUP BY user_id HAVING COUNT(*) >= 1)) AS registered,
  (SELECT COUNT(DISTINCT user_id) FROM device_tokens WHERE last_seen_at >= ?1) AS active_today,
  (SELECT COUNT(DISTINCT user_id) FROM device_tokens WHERE last_seen_at >= ?2) AS active_7d,
  (SELECT COUNT(*) FROM client_errors WHERE status = 'pending') AS pending_crashes,
  (SELECT COUNT(*) FROM feedback_reports WHERE status = 'pending') AS pending_feedback`;

async function syncStatsIssue(repo, ghToken, stats) {
  const headers = {
    Authorization: `Bearer ${ghToken}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
  const body = [
    `Updated: **${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC**`,
    '',
    '| Metric | Value |',
    '| :--- | ---: |',
    `| Active today (24h) | ${stats.active_today ?? 0} |`,
    `| Active 7d | ${stats.active_7d ?? 0} |`,
    `| Players with scores | ${stats.registered ?? 0} |`,
    `| Total device profiles | ${stats.total_players ?? 0} |`,
    `| Pending crash groups | ${stats.pending_crashes ?? 0} |`,
    `| Pending feedback | ${stats.pending_feedback ?? 0} |`,
  ].join('\n');

  const listRes = await fetch(
    `https://api.github.com/repos/${repo}/issues?labels=${encodeURIComponent(ISSUE_LABEL)}&state=open&per_page=1`,
    { headers },
  );
  if (!listRes.ok) return;
  const existing = await listRes.json();
  if (Array.isArray(existing) && existing.length > 0) {
    await fetch(`https://api.github.com/repos/${repo}/issues/${existing[0].number}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ title: ISSUE_TITLE, body }),
    });
  } else {
    await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: ISSUE_TITLE, body, labels: [ISSUE_LABEL] }),
    });
  }
}

async function main() {
  const outIdx = process.argv.indexOf('--out');
  const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : null;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
  const token = process.env.CLOUDFLARE_API_TOKEN ?? '';
  const ghToken = process.env.GITHUB_TOKEN ?? '';
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  const dbId = discoverDatabaseId();

  if (!accountId || !token || !dbId || dbId === '00000000-0000-0000-0000-000000000000') {
    console.log('Skipping player stats — Cloudflare credentials or D1 database_id not configured yet.');
    return;
  }

  const now = Date.now();
  const rows = await queryD1(accountId, token, dbId, assertReadOnlySql(METRICS_SQL), [now - DAY_MS, now - 7 * DAY_MS]);
  const stats = rows[0] ?? { total_players: 0, registered: 0, active_today: 0, active_7d: 0 };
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

  if (ghToken && repo) {
    await syncStatsIssue(repo, ghToken, stats);
  }
}

const isCli = typeof process.argv[1] === 'string' && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
