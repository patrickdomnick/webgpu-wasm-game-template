import { chromium } from '@playwright/test';

const ANGLE_BACKENDS = ['swiftshader', 'vulkan'] as const;
type AngleBackend = (typeof ANGLE_BACKENDS)[number];

export function webgpuArgs(angle: AngleBackend): string[] {
  return [
    '--enable-unsafe-webgpu',
    '--use-gl=angle',
    `--use-angle=${angle}`,
    '--enable-unsafe-swiftshader',
    '--enable-features=Vulkan',
    '--use-vulkan=swiftshader',
    '--ignore-gpu-blocklist',
  ];
}

const PROBE_PAGE = '<canvas id="c" width="8" height="8"></canvas>';

async function canPresentWebGPU(angle: AngleBackend): Promise<boolean> {
  const browser = await chromium.launch({ channel: 'chromium', headless: true, args: webgpuArgs(angle) });
  try {
    const page = await browser.newPage();
    await page.route('http://webgpu-probe.localhost/', (route) =>
      route.fulfill({ contentType: 'text/html', body: PROBE_PAGE }),
    );
    await page.goto('http://webgpu-probe.localhost/');
    return await page.evaluate(async () => {
      try {
        const adapter = await navigator.gpu?.requestAdapter();
        if (!adapter) return false;
        const device = await adapter.requestDevice();
        const ctx = (document.getElementById('c') as HTMLCanvasElement).getContext('webgpu');
        if (!ctx) return false;
        ctx.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });
        const encoder = device.createCommandEncoder();
        encoder
          .beginRenderPass({
            colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }],
          })
          .end();
        device.queue.submit([encoder.finish()]);
        await device.queue.onSubmittedWorkDone();
        return true;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  } finally {
    await browser.close();
  }
}

export async function resolveAngleBackend(): Promise<AngleBackend> {
  const forced = process.env.E2E_ANGLE_BACKEND as AngleBackend | undefined;
  if (forced && ANGLE_BACKENDS.includes(forced)) return forced;
  let chosen: AngleBackend = 'swiftshader';
  if (process.platform === 'linux' && !(await canPresentWebGPU('swiftshader'))) {
    if (await canPresentWebGPU('vulkan')) chosen = 'vulkan';
  }
  process.env.E2E_ANGLE_BACKEND = chosen;
  console.log(`[e2e] software WebGPU: ANGLE backend '${chosen}'`);
  return chosen;
}
