import zlib from 'node:zlib';

export interface PixelMetrics {
  width: number;
  height: number;
  meanLuma: number;
  contrastP95P05: number;
  meanSaturation: number;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Minimal zero-dependency 8-bit RGBA/RGB PNG decoder for Playwright screenshots.
 * Used by both fast E2E contrast checks and `pnpm playtest:ai` visual feedback audits.
 */
export function decodePngRgba(buf: Buffer): { width: number; height: number; rgba: Uint8Array } {
  let offset = 8; // skip PNG signature
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 4;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const recon = new Uint8Array(width * height * bpp);

  for (let y = 0; y < height; y++) {
    const rowIn = y * (stride + 1);
    const filter = raw[rowIn];
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + 1 + x];
      const left = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const up = y > 0 ? recon[rowOut - stride + x] : 0;
      const upLeft = x >= bpp && y > 0 ? recon[rowOut - stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + left) & 0xff;
      else if (filter === 2) out = (val + up) & 0xff;
      else if (filter === 3) out = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(left, up, upLeft)) & 0xff;
      recon[rowOut + x] = out;
    }
  }

  if (bpp === 4) return { width, height, rgba: recon };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

export function analyzePngPixels(pngBuf: Buffer): PixelMetrics {
  const { width, height, rgba } = decodePngRgba(pngBuf);
  const lumas: number[] = [];
  let lumaSum = 0;
  let satSum = 0;
  let samples = 0;

  // Subsample every 2nd pixel for speed
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx] / 255;
      const g = rgba[idx + 1] / 255;
      const b = rgba[idx + 2] / 255;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      lumas.push(luma);
      lumaSum += luma;
      satSum += sat;
      samples++;
    }
  }
  lumas.sort((a, b) => a - b);
  const p05 = lumas[Math.floor(lumas.length * 0.05)] ?? 0;
  const p95 = lumas[Math.floor(lumas.length * 0.95)] ?? 0;

  return {
    width,
    height,
    meanLuma: samples ? lumaSum / samples : 0,
    contrastP95P05: p95 - p05,
    meanSaturation: samples ? satSum / samples : 0,
  };
}

export function diffPngPct(pngA: Buffer, pngB: Buffer): number {
  const a = decodePngRgba(pngA);
  const b = decodePngRgba(pngB);
  if (a.width !== b.width || a.height !== b.height) return 100;
  let changed = 0;
  let total = 0;
  for (let i = 0; i < a.rgba.length; i += 8) {
    const dr = Math.abs(a.rgba[i] - b.rgba[i]);
    const dg = Math.abs(a.rgba[i + 1] - b.rgba[i + 1]);
    const db = Math.abs(a.rgba[i + 2] - b.rgba[i + 2]);
    if (dr + dg + db > 18) changed++;
    total++;
  }
  return total ? (changed / total) * 100 : 0;
}
