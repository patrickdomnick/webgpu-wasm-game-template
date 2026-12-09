import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { projectWorldToScreen } from '../../src/camera';
import { analyzePngPixels, diffPngPct } from './pixel-audit';

const REPORT_DIR = path.resolve(process.cwd(), 'test-results');
const SHOT_DIR = path.join(REPORT_DIR, 'ai-playtest');

interface LevelReport {
  label: string;
  mode: string;
  gridSide: number;
  parMoves: number;
  moves: number;
  stars: number;
  score: number;
  attemptedTaps: number;
  successfulTaps: number;
  settledAfterWin: boolean;
}

interface ThemeAudit {
  themeIdx: number;
  meanLuma: number;
  contrastP95P05: number;
  meanSaturation: number;
  diffFromPrevPct: number;
}

interface SolarAudit {
  hour: number;
  meanLuma: number;
  contrastP95P05: number;
  diffFromMiddayPct: number;
}

test('Autonomous AI Playtest & Feedback Report (all modes, real taps, themes, solar, idle & ergonomics)', async ({ page }) => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const runtimeErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => runtimeErrors.push(`pageerror: ${err.message}`));

  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__GAME_TEST__), null, { timeout: 25_000 });
  await page.evaluate(() => window.__GAME_TEST__!.stepTicks(6));

  async function realTouchCell(idx: number): Promise<boolean> {
    const info = await page.evaluate((cellIdx) => {
      const c = window.__GAME_TEST__!.getCells()[cellIdx];
      const r = document.getElementById('game-canvas')!.getBoundingClientRect();
      return { wx: c.wx, wy: c.wy, wz: c.wz, left: r.left, top: r.top, width: r.width, height: r.height };
    }, idx);
    const proj = projectWorldToScreen(info.wx, info.wy, info.wz, info.width / info.height);
    const beforeMoves = (await page.evaluate(() => window.__GAME_TEST__!.getSnapshot())).moves;
    await page.touchscreen.tap(info.left + proj.screenX * info.width, info.top + proj.screenY * info.height);
    await page.evaluate(() => window.__GAME_TEST__!.stepTicks(8));
    const afterMoves = (await page.evaluate(() => window.__GAME_TEST__!.getSnapshot())).moves;
    return afterMoves > beforeMoves;
  }

  async function playBoardToCompletion(label: string): Promise<LevelReport> {
    let attemptedTaps = 0;
    let successfulTaps = 0;
    for (let step = 0; step < 24; step++) {
      const snap = await page.evaluate(() => window.__GAME_TEST__!.getSnapshot());
      if (snap.phase === 'complete') break;
      const hint = await page.evaluate(() => window.__GAME_TEST__!.hint());
      if (hint < 0) break;
      attemptedTaps++;
      if (await realTouchCell(hint)) {
        successfulTaps++;
      } else {
        // Fallback direct tap so run finishes even if raycast missed
        await page.evaluate((cellIdx) => window.__GAME_TEST__!.tapCell(cellIdx), hint);
      }
    }
    const endSnap = await page.evaluate(() => window.__GAME_TEST__!.stepTicks(160));
    return {
      label,
      mode: endSnap.mode,
      gridSide: endSnap.gridSide,
      parMoves: endSnap.parMoves,
      moves: endSnap.moves,
      stars: endSnap.stars,
      score: endSnap.score,
      attemptedTaps,
      successfulTaps,
      settledAfterWin: endSnap.isSettled,
    };
  }

  const levels: LevelReport[] = [];
  for (let i = 0; i < 5; i++) {
    await page.evaluate((idx) => {
      window.__GAME_TEST__!.startCampaign(idx);
      return window.__GAME_TEST__!.stepTicks(6);
    }, i);
    levels.push(await playBoardToCompletion(`Campaign L${i + 1}`));
  }

  await page.evaluate(() => {
    window.__GAME_TEST__!.startDaily(20260115);
    return window.__GAME_TEST__!.stepTicks(6);
  });
  levels.push(await playBoardToCompletion('Daily 20260115'));

  for (const seed of [4242, 9001]) {
    await page.evaluate((s) => {
      window.__GAME_TEST__!.startRandom(s);
      return window.__GAME_TEST__!.stepTicks(6);
    }, seed);
    levels.push(await playBoardToCompletion(`Random #${seed}`));
  }

  // Audit all 4 visual themes
  const themeAudits: ThemeAudit[] = [];
  let prevThemePng: Buffer | null = null;
  await page.evaluate(() => {
    window.__GAME_TEST__!.startCampaign(3);
    window.__GAME_TEST__!.setSolarHour(13);
    return window.__GAME_TEST__!.stepTicks(6);
  });
  for (let tIdx = 0; tIdx < 4; tIdx++) {
    await page.evaluate((ti) => {
      window.__GAME_TEST__!.setTheme(ti);
      return window.__GAME_TEST__!.stepTicks(4);
    }, tIdx);
    const png = await page.screenshot({ path: path.join(SHOT_DIR, `theme-${tIdx}.png`) });
    const metrics = analyzePngPixels(png);
    themeAudits.push({
      themeIdx: tIdx,
      meanLuma: Number(metrics.meanLuma.toFixed(3)),
      contrastP95P05: Number(metrics.contrastP95P05.toFixed(3)),
      meanSaturation: Number(metrics.meanSaturation.toFixed(3)),
      diffFromPrevPct: prevThemePng ? Number(diffPngPct(prevThemePng, png).toFixed(2)) : 0,
    });
    prevThemePng = png;
  }

  // Audit 24h Solar Lighting mood transitions
  await page.evaluate(() => {
    window.__GAME_TEST__!.setTheme(0);
    window.__GAME_TEST__!.setSolarHour(13);
    return window.__GAME_TEST__!.stepTicks(4);
  });
  const middayPng = await page.screenshot({ path: path.join(SHOT_DIR, 'solar-13.png') });
  const solarAudits: SolarAudit[] = [];
  for (const hr of [6, 13, 19, 23]) {
    await page.evaluate((h) => {
      window.__GAME_TEST__!.setSolarHour(h);
      return window.__GAME_TEST__!.stepTicks(4);
    }, hr);
    const png = await page.screenshot({ path: path.join(SHOT_DIR, `solar-${hr}.png`) });
    const metrics = analyzePngPixels(png);
    solarAudits.push({
      hour: hr,
      meanLuma: Number(metrics.meanLuma.toFixed(3)),
      contrastP95P05: Number(metrics.contrastP95P05.toFixed(3)),
      diffFromMiddayPct: Number(diffPngPct(middayPng, png).toFixed(2)),
    });
  }

  // Idle battery audit after Hint pulse settles
  await page.evaluate(() => {
    window.__GAME_TEST__!.startCampaign(0);
    window.__GAME_TEST__!.hint();
    return window.__GAME_TEST__!.stepTicks(240);
  });
  const beforeIdleFrames = await page.evaluate(() => window.__GAME_TEST__!.getRendererDiagnostics()!.renderedFrames);
  await page.waitForTimeout(500);
  const afterIdleFrames = await page.evaluate(() => window.__GAME_TEST__!.getRendererDiagnostics()!.renderedFrames);
  const idleWakeFrames = afterIdleFrames - beforeIdleFrames;

  const diag = await page.evaluate(() => window.__GAME_TEST__!.getRendererDiagnostics());
  const findings: string[] = [];
  for (const lvl of levels) {
    if (lvl.successfulTaps < lvl.attemptedTaps) {
      findings.push(`[Raycast] ${lvl.label}: ${lvl.attemptedTaps - lvl.successfulTaps}/${lvl.attemptedTaps} touch taps missed target cell.`);
    }
    if (!lvl.settledAfterWin) {
      findings.push(`[Battery] ${lvl.label}: simulation did not settle after completion.`);
    }
    if (lvl.stars < 3) {
      findings.push(`[Balance] ${lvl.label}: optimal AI play scored ${lvl.stars}★ (${lvl.moves}/${lvl.parMoves} moves).`);
    }
  }
  for (const th of themeAudits) {
    if (th.contrastP95P05 < 0.14) {
      findings.push(`[Visuals] Theme ${th.themeIdx} contrast is low (${th.contrastP95P05}).`);
    }
  }
  if (idleWakeFrames > 0) {
    findings.push(`[Battery] Renderer drew ${idleWakeFrames} extra frame(s) during 500ms idle window.`);
  }
  if (runtimeErrors.length > 0) {
    findings.push(`[Stability] ${runtimeErrors.length} runtime error(s): ${runtimeErrors.join('; ')}`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    renderer: diag,
    levels,
    themeAudits,
    solarAudits,
    idleWakeFrames,
    runtimeErrors,
    findings,
  };
  fs.writeFileSync(path.join(REPORT_DIR, 'ai-playtest-report.json'), JSON.stringify(report, null, 2));

  const mdLines = [
    '# AI Autonomous Playtest & Feedback Report',
    '',
    `- **Generated**: ${report.generatedAt}`,
    `- **Renderer**: ${diag?.width}×${diag?.height} (DPR ${diag?.dpr}, lastFrame ${diag?.lastFrameMs.toFixed(2)} ms, validationErrors=${diag?.validationErrors.length ?? 0})`,
    `- **Idle 0-FPS Check (500ms)**: ${idleWakeFrames} extra frames`,
    `- **Runtime Errors**: ${runtimeErrors.length}`,
    '',
    '## Gameplay & Raycast Tap Accuracy',
    '',
    '| Board | Grid | Moves / Par | Stars | Score | Touch Hit Rate | Settled |',
    '| :--- | :---: | :---: | :---: | ---: | :---: | :---: |',
    ...levels.map(
      (l) =>
        `| ${l.label} | ${l.gridSide}×${l.gridSide} | ${l.moves}/${l.parMoves} | ${l.stars}★ | ${l.score} | ${l.successfulTaps}/${l.attemptedTaps} | ${l.settledAfterWin ? 'Yes' : 'No'} |`,
    ),
    '',
    '## Visual Themes Audit',
    '',
    '| Theme | Mean Luma | Contrast (P95-P05) | Saturation | Diff vs Prev |',
    '| :--- | ---: | ---: | ---: | ---: |',
    ...themeAudits.map(
      (t) => `| Theme ${t.themeIdx} | ${t.meanLuma} | ${t.contrastP95P05} | ${t.meanSaturation} | ${t.diffFromPrevPct}% |`,
    ),
    '',
    '## Solar Lighting Drift Audit',
    '',
    '| Hour | Mean Luma | Contrast | Diff vs 13:00 |',
    '| :---: | ---: | ---: | ---: |',
    ...solarAudits.map((s) => `| ${String(s.hour).padStart(2, '0')}:00 | ${s.meanLuma} | ${s.contrastP95P05} | ${s.diffFromMiddayPct}% |`),
    '',
    '## Actionable Feedback & Findings',
    '',
    ...(findings.length === 0 ? ['- No issues flagged! All boards solved at 3★ with 100% raycast accuracy, crisp contrast, and 0 idle frames.'] : findings.map((f) => `- ${f}`)),
    '',
  ];
  fs.writeFileSync(path.join(REPORT_DIR, 'ai-playtest-report.md'), mdLines.join('\n'));

  expect(runtimeErrors).toEqual([]);
  expect(idleWakeFrames).toBe(0);
  expect(levels.every((l) => l.successfulTaps === l.attemptedTaps)).toBe(true);
});
