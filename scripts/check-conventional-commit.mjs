#!/usr/bin/env node
/**
 * Validates that a PR title (or commit subject) follows Conventional Commits
 * so Release Please can compute semver bumps and categorized release notes.
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALLOWED_TYPES = [
  'feat',
  'fix',
  'perf',
  'revert',
  'docs',
  'style',
  'refactor',
  'test',
  'build',
  'ci',
  'chore',
];

const CONVENTIONAL_RE =
  /^(feat|fix|perf|revert|docs|style|refactor|test|build|ci|chore)(?:\(([a-z0-9][a-z0-9._/-]*)\))?(!)?:\s+(\S.*)$/;

export function parseConventionalCommit(subject) {
  if (typeof subject !== 'string') return null;
  if (/[\r\n]/.test(subject)) return null;
  const trimmed = subject.trim();
  if (!trimmed) return null;

  const match = CONVENTIONAL_RE.exec(trimmed);
  if (!match) return null;

  const [, type, scope, bang, description] = match;
  return {
    type,
    scope: scope ?? null,
    breaking: Boolean(bang),
    description: description.trim(),
  };
}

export function isValidConventionalCommit(subject) {
  return parseConventionalCommit(subject) !== null;
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isCliEntry) {
  const subject = process.argv[2] ?? '';
  if (isValidConventionalCommit(subject)) {
    console.log(`✓ Conventional Commit valid: ${subject.trim()}`);
    process.exit(0);
  }
  console.error(`✗ Invalid Conventional Commit title: ${JSON.stringify(subject)}`);
  console.error(`Allowed types: ${ALLOWED_TYPES.join(', ')}`);
  process.exit(1);
}
