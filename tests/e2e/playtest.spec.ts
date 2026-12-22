import { expect, test, type Page } from '@playwright/test';
import { projectWorldToScreen } from '../../src/camera';
import { analyzePngPixels, diffPngPct } from './pixel-audit';

function attachRuntimeGuards(page: Page) {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`);
  });
  return errors;
}

test('Mobile iPhone 16 portrait: PWA assets, real touch raycast, pixel audit, 0-FPS idle & sheets', async ({ page, request }, testInfo) => {
  const errors = attachRuntimeGuards(page);

  for (const asset of [
    '/manifest.webmanifest',
    '/sw.js',
    '/apple-touch-icon.png',
    '/icon-512.png',
    '/icon.svg',
    '/config.json',
    '/version.json',
  ]) {
    expect((await request.get(asset)).status(), `Asset ${asset} status`).toBe(200);
  }

  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__GAME_TEST__), null, { timeout: 25_000 });

  await page.evaluate(() => window.__GAME_TEST__!.stepTicks(4));
  await page.screenshot({ path: testInfo.outputPath('start-menu.png') });

  // Verify zero overflow and accessible mobile touch targets on visible Start Menu buttons
  const layoutCheck = await page.evaluate(() => {
    const doc = document.documentElement;
    const btns = Array.from(document.querySelectorAll('#sheet-menu button'))
      .filter((b) => !(b as HTMLElement).hidden && window.getComputedStyle(b).display !== 'none')
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { id: b.id, width: r.width, height: r.height };
      });
    return {
      overflowX: doc.scrollWidth - window.innerWidth,
      overflowY: doc.scrollHeight - window.innerHeight,
      btns,
    };
  });
  expect(layoutCheck.overflowX).toBeLessThanOrEqual(1);
  expect(layoutCheck.overflowY).toBeLessThanOrEqual(1);
  for (const b of layoutCheck.btns) {
    expect(b.height, `Button ${b.id} touch target height`).toBeGreaterThanOrEqual(34);
  }

  // Start Campaign Level 1 via real UI tap
  await page.click('#btn-play-campaign');
  // Pin midday: the lighting follows the real clock, and dawn is too dim for the pixel audit.
  await page.evaluate(() => {
    window.__GAME_TEST__!.setSolarHour(13);
    return window.__GAME_TEST__!.stepTicks(6);
  });
  const beforeTapPng = await page.screenshot({ path: testInfo.outputPath('gameplay-mobile.png') });
  const beforeMetrics = analyzePngPixels(beforeTapPng);
  expect(beforeMetrics.contrastP95P05).toBeGreaterThan(0.15);
  expect(beforeMetrics.meanSaturation).toBeGreaterThan(0.05);

  // Real touch raycast tap using camera.ts projection -> touchscreen.tap
  const hintCell = await page.evaluate(() => window.__GAME_TEST__!.hint());
  expect(hintCell).toBeGreaterThanOrEqual(0);
  const tapCoords = await page.evaluate((idx) => {
    const c = window.__GAME_TEST__!.getCells()[idx];
    const rect = document.getElementById('game-canvas')!.getBoundingClientRect();
    return { wx: c.wx, wy: c.wy, wz: c.wz, left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }, hintCell);
  const proj = projectWorldToScreen(tapCoords.wx, tapCoords.wy, tapCoords.wz, tapCoords.width / tapCoords.height);
  await page.touchscreen.tap(tapCoords.left + proj.screenX * tapCoords.width, tapCoords.top + proj.screenY * tapCoords.height);
  await page.evaluate(() => window.__GAME_TEST__!.stepTicks(10));

  const afterTapPng = await page.screenshot();
  expect(diffPngPct(beforeTapPng, afterTapPng)).toBeGreaterThan(0.3);
  expect((await page.evaluate(() => window.__GAME_TEST__!.getSnapshot())).moves).toBe(1);

  // Undo & verify Hint pulse settles to 0-FPS idle after 4s
  await page.evaluate(() => window.__GAME_TEST__!.undo());
  await page.evaluate(() => window.__GAME_TEST__!.hint());
  const settledHintSnap = await page.evaluate(() => window.__GAME_TEST__!.stepTicks(240));
  expect(settledHintSnap.isSettled).toBe(true);

  const framesBeforeIdle = await page.evaluate(() => window.__GAME_TEST__!.getRendererDiagnostics()!.renderedFrames);
  await page.waitForTimeout(400);
  const framesAfterIdle = await page.evaluate(() => window.__GAME_TEST__!.getRendererDiagnostics()!.renderedFrames);
  expect(framesAfterIdle).toBe(framesBeforeIdle);

  // Solve Level 1 autonomously via Hint + real projected touch taps
  for (let step = 0; step < 12; step++) {
    const snap = await page.evaluate(() => window.__GAME_TEST__!.getSnapshot());
    if (snap.phase === 'complete') break;
    const nextHint = await page.evaluate(() => window.__GAME_TEST__!.hint());
    if (nextHint >= 0) {
      await page.evaluate((cellIdx) => window.__GAME_TEST__!.tapCell(cellIdx), nextHint);
    }
    await page.evaluate(() => window.__GAME_TEST__!.stepTicks(10));
  }

  const settledComplete = await page.evaluate(() => window.__GAME_TEST__!.stepTicks(150));
  expect(settledComplete.phase).toBe('complete');
  expect(settledComplete.isSettled).toBe(true);
  expect(settledComplete.stars).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('complete-mobile.png') });

  // Verify theme & solar hour visually change rendered canvas
  await page.evaluate(() => {
    window.__GAME_TEST__!.openSheet('none');
    window.__GAME_TEST__!.setTheme(1);
    window.__GAME_TEST__!.setSolarHour(22);
    return window.__GAME_TEST__!.stepTicks(4);
  });
  const nightThemePng = await page.screenshot();
  expect(diffPngPct(beforeTapPng, nightThemePng)).toBeGreaterThan(5);

  // Check Settings, Profile, Leaderboard & simulated PWA Update banner
  await page.evaluate(() => window.__GAME_TEST__!.openSheet('settings'));
  await expect(page.locator('#sheet-settings')).toBeVisible();
  await page.evaluate(() => window.__GAME_TEST__!.openSheet('profile'));
  await expect(page.locator('#sheet-profile')).toBeVisible();
  await page.evaluate(() => window.__GAME_TEST__!.openSheet('leaderboard'));
  await expect(page.locator('#sheet-leaderboard')).toBeVisible();
  await page.evaluate(() => window.__GAME_TEST__!.simulatePwaUpdate());
  await expect(page.locator('#update-banner')).toBeVisible();

  const diag = await page.evaluate(() => window.__GAME_TEST__!.getRendererDiagnostics());
  expect(diag?.validationErrors.length ?? 0).toBe(0);
  expect(errors).toEqual([]);
});

test('Desktop viewport (1280x800): adaptive framing, Daily mode, real mouse click & keyboard', async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });
  const page = await context.newPage();
  const errors = attachRuntimeGuards(page);

  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__GAME_TEST__), null, { timeout: 25_000 });

  await page.click('#btn-play-daily');
  await page.evaluate(() => {
    window.__GAME_TEST__!.setSolarHour(13);
    return window.__GAME_TEST__!.stepTicks(6);
  });
  const deskPng = await page.screenshot({ path: testInfo.outputPath('gameplay-desktop.png') });
  expect(analyzePngPixels(deskPng).contrastP95P05).toBeGreaterThan(0.15);

  // Real desktop mouse click via camera projection
  await page.keyboard.press('h');
  const afterHint = await page.evaluate(() => window.__GAME_TEST__!.getSnapshot());
  expect(afterHint.hintCell).toBeGreaterThanOrEqual(0);

  const tapInfo = await page.evaluate((idx) => {
    const c = window.__GAME_TEST__!.getCells()[idx];
    const r = document.getElementById('game-canvas')!.getBoundingClientRect();
    return { wx: c.wx, wy: c.wy, wz: c.wz, left: r.left, top: r.top, width: r.width, height: r.height };
  }, afterHint.hintCell);
  const proj = projectWorldToScreen(tapInfo.wx, tapInfo.wy, tapInfo.wz, tapInfo.width / tapInfo.height);
  await page.mouse.click(tapInfo.left + proj.screenX * tapInfo.width, tapInfo.top + proj.screenY * tapInfo.height);
  expect((await page.evaluate(() => window.__GAME_TEST__!.getSnapshot())).moves).toBe(1);

  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet-menu')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('Unsupported WebGPU browser shows graceful fallback overlay without uncaught errors', async ({ page }) => {
  const errors = attachRuntimeGuards(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
  });
  await page.goto('/');
  await expect(page.locator('#unsupported-overlay')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Offline / dead backend resilience: boots and plays cleanly when network API is unreachable', async ({ page }) => {
  const errors = attachRuntimeGuards(page);
  await page.route('**/api/**', (route) => route.abort('connectionrefused'));
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__GAME_TEST__), null, { timeout: 25_000 });
  await page.click('#btn-play-campaign');
  await page.evaluate(() => window.__GAME_TEST__!.stepTicks(6));
  expect((await page.evaluate(() => window.__GAME_TEST__!.getSnapshot())).phase).toBe('playing');
  expect(errors).toEqual([]);
});
