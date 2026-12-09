#!/usr/bin/env node
/**
 * Daily Cloudflare D1 Feedback & Crash Telemetry -> GitHub Issues Sync.
 * Exits cleanly (0) when Cloudflare secrets or placeholder database_id are not configured yet.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function sanitizeMarkdown(raw) {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/```/g, '\\`\\`\\`')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/(^|[\s([{"'])@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))/g, '$1`@$2`')
    .trim();
}

export function buildFeedbackIssuePayload(row) {
  const cat = row?.category === 'bug' ? 'Bug Report' : row?.category === 'idea' ? 'Feature Idea' : 'Player Feedback';
  const label = row?.category === 'bug' ? 'bug' : row?.category === 'idea' ? 'enhancement' : 'player-feedback';
  const snippet = String(row?.message ?? '').replace(/\s+/g, ' ').trim().slice(0, 68) || 'Untitled report';
  const title = `[${cat}] ${sanitizeMarkdown(snippet)}`;
  const body = [
    `### ${cat}`,
    '',
    sanitizeMarkdown(row?.message ?? ''),
    '',
    `- **Version**: \`${sanitizeMarkdown(row?.app_version || 'unknown')}\``,
    `- **Platform**: \`${sanitizeMarkdown(row?.platform || 'web')}\``,
    `- **Diagnostics**: \`${sanitizeMarkdown(row?.diagnostics_json || '{}')}\``,
  ].join('\n');
  return { title, body, labels: [label] };
}

export function discoverDatabaseId() {
  if (process.env.CLOUDFLARE_D1_DATABASE_ID) return process.env.CLOUDFLARE_D1_DATABASE_ID;
  const p = path.join(ROOT, 'workers/api/wrangler.toml');
  if (!fs.existsSync(p)) return '';
  const m = fs.readFileSync(p, 'utf8').match(/database_id\s*=\s*"([^"]+)"/);
  return m ? m[1] : '';
}

export async function queryD1(accountId, token, dbId, sql, params = []) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${dbId}/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params }),
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(`D1 error (${res.status}): ${JSON.stringify(data.errors ?? data)}`);
  }
  return data.result?.[0]?.results ?? [];
}

async function createGithubIssue(repo, ghToken, payload) {
  const res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`GitHub Issue create failed (${res.status})`);
  return await res.json();
}

async function postIssueComment(repo, ghToken, issueNumber, body) {
  const res = await fetch(`https://api.github.com/repos/${repo}/issues/${issueNumber}/comments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) throw new Error(`GitHub Issue comment failed (${res.status})`);
}

async function main() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? '';
  const cfToken = process.env.CLOUDFLARE_API_TOKEN ?? '';
  const ghToken = process.env.GITHUB_TOKEN ?? '';
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  const dbId = discoverDatabaseId();
  const dryRun = process.env.DRY_RUN === 'true';

  if (!accountId || !cfToken || !dbId || dbId === '00000000-0000-0000-0000-000000000000') {
    console.log('Skipping feedback sync — Cloudflare credentials or D1 database_id not configured yet.');
    return;
  }

  const pendingFeedback = await queryD1(
    accountId,
    cfToken,
    dbId,
    `SELECT * FROM feedback_reports WHERE status = 'pending' ORDER BY created_at ASC LIMIT 20`,
  );
  const pendingErrors = await queryD1(
    accountId,
    cfToken,
    dbId,
    `SELECT * FROM client_errors WHERE status = 'pending' ORDER BY last_seen DESC LIMIT 20`,
  );

  console.log(`Pending feedback: ${pendingFeedback.length}, pending errors: ${pendingErrors.length}`);
  if (dryRun || !ghToken || !repo) return;

  const now = Date.now();
  for (const row of pendingFeedback) {
    const issue = await createGithubIssue(repo, ghToken, buildFeedbackIssuePayload(row));
    await queryD1(
      accountId,
      cfToken,
      dbId,
      `UPDATE feedback_reports SET status = 'synced', github_issue_number = ?1, github_issue_url = ?2, synced_at = ?3 WHERE id = ?4`,
      [issue.number, issue.html_url, now, row.id],
    );
  }

  for (const errRow of pendingErrors) {
    const title = `[Crash] ${sanitizeMarkdown(errRow.kind)}: ${sanitizeMarkdown(String(errRow.message).slice(0, 72))}`;
    const body = [
      `### Client Crash Telemetry`,
      `- **Fingerprint**: \`${sanitizeMarkdown(errRow.fingerprint)}\``,
      `- **Request ID (Trace)**: \`${sanitizeMarkdown(errRow.request_id || 'none')}\``,
      `- **Platform / Version**: \`${sanitizeMarkdown(errRow.platform)}\` · \`${sanitizeMarkdown(errRow.last_version)}\``,
      `- **Screen**: \`${sanitizeMarkdown(errRow.screen)}\``,
      `- **Occurrences**: ${Number(errRow.count ?? 1)}`,
      '',
      '```',
      sanitizeMarkdown(errRow.stack || errRow.message),
      '```',
    ].join('\n');
    const issue = await createGithubIssue(repo, ghToken, { title, body, labels: ['bug'] });
    await queryD1(
      accountId,
      cfToken,
      dbId,
      `UPDATE client_errors SET status = 'synced', github_issue_number = ?1, github_issue_url = ?2, reported_count = count, synced_at = ?3 WHERE fingerprint = ?4`,
      [issue.number, issue.html_url, now, errRow.fingerprint],
    );
  }

  const doubledErrors = await queryD1(
    accountId,
    cfToken,
    dbId,
    `SELECT * FROM client_errors WHERE status = 'synced' AND github_issue_number IS NOT NULL AND count >= MAX(reported_count * 2, reported_count + 5) LIMIT 10`,
  );
  for (const errRow of doubledErrors) {
    await postIssueComment(
      repo,
      ghToken,
      errRow.github_issue_number,
      `Crash occurrence spike: now **${Number(errRow.count)}** total occurrences (last version \`${sanitizeMarkdown(errRow.last_version)}\`, trace \`${sanitizeMarkdown(errRow.request_id || 'none')}\`).`,
    );
    await queryD1(
      accountId,
      cfToken,
      dbId,
      `UPDATE client_errors SET reported_count = count, synced_at = ?1 WHERE fingerprint = ?2`,
      [now, errRow.fingerprint],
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
