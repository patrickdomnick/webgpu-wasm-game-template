#!/usr/bin/env node
/**
 * Strictly Read-Only Production Observability CLI (`pnpm api:inspect`)
 *
 * Inspects:
 *   1. Live `/api/health` endpoint (zero credentials required)
 *   2. Cloudflare D1 database state via strictly SELECT-only REST queries (`D1:Read`)
 *   3. Cloudflare Workers Observability logs & traces (`Workers Observability:Read`)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function assertReadOnlySql(sql) {
  if (typeof sql !== 'string') throw new Error('SQL query must be a string.');
  const stripped = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').trim();
  if (!stripped) throw new Error('Refused empty SQL query.');
  const withoutTrailingSemi = stripped.replace(/;\s*$/, '');
  if (withoutTrailingSemi.includes(';')) {
    throw new Error('Refused multi-statement SQL query in read-only inspector.');
  }
  if (!/^SELECT\b/i.test(withoutTrailingSemi)) {
    throw new Error(`Refused non-SELECT SQL statement: "${withoutTrailingSemi.slice(0, 48)}"`);
  }
  const forbidden = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|PRAGMA|ATTACH|DETACH|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK)\b/i;
  if (forbidden.test(withoutTrailingSemi)) {
    throw new Error(`Refused mutating/admin SQL keyword: "${withoutTrailingSemi.slice(0, 64)}"`);
  }
  return withoutTrailingSemi;
}

export function parseEnvFile(text) {
  const out = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function loadEnv() {
  for (const f of ['.env.local', '.env']) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) {
      const parsed = parseEnvFile(fs.readFileSync(p, 'utf8'));
      for (const [k, v] of Object.entries(parsed)) {
        if (!process.env[k]) process.env[k] = v;
      }
    }
  }
}

function discoverConfig() {
  const cfgPath = path.join(ROOT, 'public/config.json');
  const wranglerPath = path.join(ROOT, 'workers/api/wrangler.toml');
  let apiUrl = process.env.API_BASE_URL ?? '';
  let dbId = process.env.CLOUDFLARE_D1_DATABASE_ID ?? '';
  let workerName = 'prism-pulse-api';

  if (!apiUrl && fs.existsSync(cfgPath)) {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    apiUrl = cfg.leaderboard?.apiBaseUrl ?? '';
  }
  if (fs.existsSync(wranglerPath)) {
    const toml = fs.readFileSync(wranglerPath, 'utf8');
    const nm = toml.match(/^\s*name\s*=\s*"([^"]+)"/m);
    if (nm) workerName = nm[1];
    if (!dbId) {
      const dm = toml.match(/database_id\s*=\s*"([^"]+)"/);
      if (dm) dbId = dm[1];
    }
  }
  return { apiUrl: apiUrl.replace(/\/$/, ''), dbId, workerName };
}

async function queryD1(accountId, token, dbId, sql, params = []) {
  const safeSql = assertReadOnlySql(sql);
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ sql: safeSql, params }),
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(`D1 query failed (${res.status}): ${JSON.stringify(data.errors ?? data)}`);
  }
  return data.result?.[0]?.results ?? [];
}

async function main() {
  loadEnv();
  const args = new Set(process.argv.slice(2));
  const { apiUrl, dbId, workerName } = discoverConfig();

  if (args.has('--health') || args.size === 0) {
    if (!apiUrl) {
      console.log('Health: skipped (no apiBaseUrl configured in public/config.json or API_BASE_URL).');
    } else {
      const res = await fetch(`${apiUrl}/api/health`);
      console.log(`Health (${res.status}):`, await res.text());
    }
  }

  if (args.has('--db')) {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
    const token = process.env.CLOUDFLARE_READ_TOKEN || process.env.CLOUDFLARE_API_TOKEN || '';
    if (!accountId || !token || !dbId || dbId === '00000000-0000-0000-0000-000000000000') {
      console.log('D1 inspection skipped (missing CLOUDFLARE_ACCOUNT_ID, token, or non-placeholder database_id).');
      return;
    }
    const summary = await queryD1(
      accountId,
      token,
      dbId,
      `SELECT
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM scores) AS scores,
        (SELECT COUNT(*) FROM level_bounds) AS bounds,
        (SELECT COUNT(*) FROM feedback_reports WHERE status = 'pending') AS pending_feedback,
        (SELECT COUNT(*) FROM client_errors WHERE status = 'pending') AS pending_errors`,
    );
    console.log('D1 Summary:', JSON.stringify(summary, null, 2));
  }

  if (args.has('--logs')) {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
    const token = process.env.CLOUDFLARE_READ_TOKEN || process.env.CLOUDFLARE_API_TOKEN || '';
    if (!accountId || !token) {
      console.log('Workers Observability logs skipped (missing credentials).');
      return;
    }
    const now = Date.now();
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queryId: 'inspect-logs',
        timeframe: { from: now - 6 * 3600 * 1000, to: now },
        parameters: {
          filters: [{ key: '$metadata.service', operation: 'eq', type: 'string', value: workerName }],
          limit: 25,
        },
        view: 'events',
      }),
    });
    console.log(`Observability (${res.status}):`, await res.text());
  }
}

const isCli = typeof process.argv[1] === 'string' && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
