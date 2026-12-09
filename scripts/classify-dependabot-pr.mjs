#!/usr/bin/env node
/**
 * Classifies a Dependabot Pull Request for safe CI-gated auto-merge:
 * - Allows auto-merge for patch, minor, grouped minor-and-patch, and security alert PRs.
 * - Holds major version bumps for 1-click human review.
 * - Fails closed if version info cannot be verified.
 */

const FROM_TO_RE = /\bfrom\s+`?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-[0-9A-Za-z.-]+)?`?\s+to\s+`?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-[0-9A-Za-z.-]+)?`?/gi;
const TABLE_ROW_RE = /\|\s*\[?([^|\]]+?)\]?(?:\([^)]+\))?\s*\|\s*`?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-[0-9A-Za-z.-]+)?`?\s*\|\s*`?v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-[0-9A-Za-z.-]+)?`?\s*\|/gi;

export function extractVersionBumps(title = '', body = '') {
  const bumps = [];
  const seen = new Set();
  const summaryBody = String(body).replace(/<details\b[\s\S]*?<\/details>/gi, '');

  const record = (fromMajor, fromRaw, toMajor, toRaw) => {
    const key = `${fromRaw}->${toRaw}`;
    if (seen.has(key)) return;
    seen.add(key);
    bumps.push({
      fromMajor: Number(fromMajor),
      toMajor: Number(toMajor),
      fromRaw,
      toRaw,
      isMajor: Number(toMajor) > Number(fromMajor),
    });
  };

  for (const text of [String(title), summaryBody]) {
    FROM_TO_RE.lastIndex = 0;
    let m;
    while ((m = FROM_TO_RE.exec(text)) !== null) {
      const fromRaw = [m[1], m[2], m[3]].filter((p) => p !== undefined).join('.');
      const toRaw = [m[4], m[5], m[6]].filter((p) => p !== undefined).join('.');
      record(m[1], fromRaw, m[4], toRaw);
    }
  }

  TABLE_ROW_RE.lastIndex = 0;
  let tm;
  while ((tm = TABLE_ROW_RE.exec(summaryBody)) !== null) {
    const fromRaw = [tm[2], tm[3], tm[4]].filter((p) => p !== undefined).join('.');
    const toRaw = [tm[5], tm[6], tm[7]].filter((p) => p !== undefined).join('.');
    record(tm[2], fromRaw, tm[5], toRaw);
  }

  return bumps;
}

export function classifyDependabotPr({ title = '', body = '', labels = [] }) {
  const normalizedLabels = labels.map((l) => String(typeof l === 'string' ? l : l?.name ?? '').toLowerCase());
  const text = `${title}\n${body}`;

  const isSecurity =
    normalizedLabels.includes('security') ||
    /\b(?:CVE-\d{4}-\d{4,}|GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4})\b/i.test(text) ||
    /fixes?\s+a\s+security\s+vulnerability/i.test(text);

  if (isSecurity) {
    return { allowAutoMerge: true, reason: 'security_update', majorBumps: [] };
  }

  const bumps = extractVersionBumps(title, body);
  const majorBumps = bumps.filter((b) => b.isMajor);

  if (majorBumps.length > 0) {
    return {
      allowAutoMerge: false,
      reason: 'major_version_bump',
      majorBumps: majorBumps.map((b) => `${b.fromRaw} -> ${b.toRaw}`),
    };
  }

  if (bumps.length > 0) {
    return { allowAutoMerge: true, reason: 'minor_or_patch', majorBumps: [] };
  }

  if (/\b(?:root|worker|actions)-minor-and-patch\b/i.test(String(title))) {
    return { allowAutoMerge: true, reason: 'grouped_minor_or_patch', majorBumps: [] };
  }

  return { allowAutoMerge: false, reason: 'unrecognized_version_format', majorBumps: [] };
}
