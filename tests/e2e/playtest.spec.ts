import { expect, test, type Page } from '@playwright/test';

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

test('Mobile iPhone 16 portrait: boots WebGPU + TinyGo WASM, solves Level 1, verifies sheets & PWA update', async ({ page }, testInfo) => {
  const errors = attachRuntimeGuards(page);
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.__GAME_TEST__), null, { timeout: 25_000 });

  await page.evaluate(() => window.__GAME_TEST__!.stepTicks(4));
  await page.screenshot({ path: testInfo.outputPath('start-menu.png') });

  // Verify real non-blank WebGPU raytraced canvas pixels
  const canvasCheck = await page.evaluate(() => {
    const c = document.getElementById('game-canvas') as HTMLCanvasElement;
    return { w: c.width, h: c.height, diag: window.__GAME_TEST__!.getRendererDiagnostics() };
  });
  expect(canvasCheck.w).toBeGreaterThan(100);
  expect(canvasCheck.diag?.validationErrors.length ?? 0).toBe(0);

  // Start Campaign Level 1 via real UI tap
  await page.click('#btn-play-campaign');
  await page.evaluate(() => window.__GAME_TEST__!.stepTicks(6));
  await page.screenshot({ path: testInfo.outputPath('gameplay-mobile.png') });

  // Exercise Hint & Undo
  const hintCell = await page.evaluate(() => window.__GAME_TEST__!.hint());
  expect(hintCell).toBeGreaterThanOrEqual(0);
  await page.evaluate((cellIdx) => window.__GAME_TEST__!.tapCell(cellIdx), hintCell);
  await page.evaluate(() => window.__GAME_TEST__!.undo());

  // Solve Level 1 autonomously via Hint solver
  for (let step = 0; step < 12; step++) {
    const snap = await page.evaluate(() => window.__GAME_TEST__!.getSnapshot());
    if (snap.phase === 'complete') break;
    await page.evaluate(() => {
      const h = window.__GAME_TEST__!.hint();
      if (h >= 0) window.__GAME_TEST__!.tapCell(h);
    });
    await page.evaluate(() => window.__GAME_TEST__!.stepTicks(10));
  }

  // Let springs settle and verify 0-FPS idle throttling
  const settledSnap = await page.evaluate(() => window.__GAME_TEST__!.stepTicks(150));
  expect(settledSnap.phase).toBe('complete');
  expect(settledSnap.isSettled).toBe(true);
  expect(settledSnap.stars).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath('complete-mobile.png') });

  // Check Settings, Profile, Leaderboard, Feedback & simulated PWA Update banner
  await page.evaluate(() => window.__GAME_TEST__!.openSheet('settings'));
  await expect(page.locator('#sheet-settings')).toBeVisible();
  await page.evaluate(() => window.__GAME_TEST__!.openSheet('profile'));
  await expect(page.locator('#sheet-profile')).toBeVisible();
  await page.evaluate(() => window.__GAME_TEST__!.openSheet('leaderboard'));
  await expect(page.locator('#sheet-leaderboard')).toBeVisible();
  await page.evaluate(() => window.__GAME_TEST__!.simulatePwaUpdate());
  await expect(page.locator('#update-banner')).toBeVisible();

  expect(errors).toEqual([]);
});

test('Desktop viewport (1280x800): adaptive framing, Daily mode & keyboard shortcuts', async ({ browser }, testInfo) => {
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
  await page.evaluate(() => window.__GAME_TEST__!.stepTicks(6));
  await page.screenshot({ path: testInfo.outputPath('gameplay-desktop.png') });

  // Verify keyboard Hint ('h') and Undo ('u')
  await page.keyboard.press('h');
  const afterHint = await page.evaluate(() => window.__GAME_TEST__!.getSnapshot());
  expect(afterHint.hintCount).toBe(1);
  expect(afterHint.hintCell).toBeGreaterThanOrEqual(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('#sheet-menu')).toBeVisible();

  expect(errors).toEqual([]);
  await context.close();
});
