import { defineConfig } from '@playwright/test';
import { resolveAngleBackend, webgpuArgs } from './webgpu-flags';

const angleBackend = await resolveAngleBackend();

export default defineConfig({
  testDir: '.',
  timeout: 180_000,
  retries: 0,
  reporter: [['list']],
  outputDir: '../../test-results',
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    browserName: 'chromium',
    channel: 'chromium',
    headless: true,
    launchOptions: {
      args: webgpuArgs(angleBackend),
    },
  },
  webServer: {
    command: 'pnpm preview',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
