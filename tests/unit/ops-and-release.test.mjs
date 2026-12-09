import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isValidConventionalCommit } from '../../scripts/check-conventional-commit.mjs';
import { classifyDependabotPr } from '../../scripts/classify-dependabot-pr.mjs';
import { assertReadOnlySql } from '../../scripts/inspect-backend.mjs';
import { sanitizeMarkdown } from '../../scripts/sync-feedback-to-github.mjs';

test('Conventional Commit validator accepts valid headers and rejects invalid ones', () => {
  assert.equal(isValidConventionalCommit('feat(sim): add daily challenge'), true);
  assert.equal(isValidConventionalCommit('fix!: repair buffer stride'), true);
  assert.equal(isValidConventionalCommit('Updated readme'), false);
});

test('Dependabot PR classifier auto-merges minor/patch/security and holds major', () => {
  assert.equal(
    classifyDependabotPr({ title: 'chore(deps): bump vite from 8.3.0 to 8.4.0' }).allowAutoMerge,
    true,
  );
  const major = classifyDependabotPr({ title: 'chore(deps): bump vite from 8.4.0 to 9.0.0' });
  assert.equal(major.allowAutoMerge, false);
  assert.equal(major.reason, 'major_version_bump');
});

test('Read-only SQL guard allows SELECT and rejects mutations', () => {
  assert.equal(assertReadOnlySql('SELECT COUNT(*) FROM users;'), 'SELECT COUNT(*) FROM users');
  assert.throws(() => assertReadOnlySql('DELETE FROM users'));
  assert.throws(() => assertReadOnlySql('SELECT 1; DROP TABLE users'));
});

test('Markdown sanitizer neutralizes HTML tags, code fences, and mentions', () => {
  const out = sanitizeMarkdown('<script>alert(1)</script> @admin ```');
  assert.ok(!out.includes('<script>'));
  assert.ok(out.includes('`@admin`'));
});
