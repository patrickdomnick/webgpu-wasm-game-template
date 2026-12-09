import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateKeyToNumber, formatDateKey } from '../../src/clock.ts';
import { setLanguagePref, t } from '../../src/i18n.ts';
import {
  createDefaultStore,
  enqueueOutboxScore,
  migrateStore,
  recordCampaignResult,
  recordDailyResult,
} from '../../src/store.ts';

test('store defaults, migration, progression, and outbox deduplication', () => {
  const def = createDefaultStore();
  assert.equal(def.version, 1);
  assert.equal(def.settings.solarAuto, true);

  const migrated = migrateStore({ settings: { muted: true } });
  assert.equal(migrated.settings.muted, true);
  assert.equal(migrated.settings.hapticsEnabled, true);

  recordCampaignResult(migrated, 0, 1200, 3, 2);
  recordCampaignResult(migrated, 0, 900, 2, 4);
  assert.equal(migrated.campaignCompleted[0].bestScore, 1200);
  assert.equal(migrated.campaignCompleted[0].bestStars, 3);
  assert.equal(migrated.campaignCompleted[0].bestMoves, 2);

  recordDailyResult(migrated, '20260115', 1500, 3, 4);
  assert.equal(migrated.dailyCompleted['20260115'].bestScore, 1500);

  enqueueOutboxScore(migrated, {
    boardKey: 'curated:0',
    score: 1000,
    stars: 2,
    maxStreak: 2,
    cleanPct: 80,
    queuedAt: 1,
  });
  enqueueOutboxScore(migrated, {
    boardKey: 'curated:0',
    score: 1400,
    stars: 3,
    maxStreak: 3,
    cleanPct: 100,
    queuedAt: 2,
  });
  assert.equal(migrated.outbox.length, 1);
  assert.equal(migrated.outbox[0].score, 1400);
});

test('i18n interpolation and clock date key formatting', () => {
  setLanguagePref('en');
  assert.equal(t('hud.moves', { moves: 2, par: 4 }), 'Moves 2/4');
  const key = formatDateKey(new Date(Date.UTC(2026, 0, 15, 12, 0, 0)));
  assert.equal(key, '20260115');
  assert.equal(dateKeyToNumber(key), 20260115);
});
