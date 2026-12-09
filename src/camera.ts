// Exact pinhole camera math matching src/renderer/raytrace.wgsl
export const CAM_POS = [0.0, 10.2, 2.2] as const;
export const CAM_TARGET = [0.0, 0.0, 0.15] as const;
export const CAM_FOV_Y = 0.68;

interface Basis {
  fx: number;
  fy: number;
  fz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  baseTanHalfFov: number;
}

function getCameraBasis(): Basis {
  const dx = CAM_TARGET[0] - CAM_POS[0];
  const dy = CAM_TARGET[1] - CAM_POS[1];
  const dz = CAM_TARGET[2] - CAM_POS[2];
  const fLen = Math.hypot(dx, dy, dz);
  const fx = dx / fLen;
  const fy = dy / fLen;
  const fz = dz / fLen;

  const rLen = Math.hypot(-fz, fx);
  const rx = -fz / rLen;
  const ry = 0;
  const rz = fx / rLen;

  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  return {
    fx,
    fy,
    fz,
    rx,
    ry,
    rz,
    ux,
    uy,
    uz,
    baseTanHalfFov: Math.tan(CAM_FOV_Y * 0.5),
  };
}

const BASIS = getCameraBasis();

function effectiveTanHalfFov(aspect: number): number {
  return BASIS.baseTanHalfFov / Math.min(aspect / 0.78, 1.0);
}

/**
 * Unprojects normalized viewport coordinates (u, v in [0, 1], top-left origin)
 * onto the horizontal plane y = planeY in world space.
 */
export function unprojectScreenToPlane(
  u: number,
  v: number,
  aspect: number,
  planeY = 0.16,
): { wx: number; wz: number } | null {
  const ndcX = u * 2 - 1;
  const ndcY = 1 - v * 2;
  const tanHalf = effectiveTanHalfFov(aspect);

  const rdx = BASIS.fx + BASIS.rx * (ndcX * aspect * tanHalf) + BASIS.ux * (ndcY * tanHalf);
  const rdy = BASIS.fy + BASIS.ry * (ndcX * aspect * tanHalf) + BASIS.uy * (ndcY * tanHalf);
  const rdz = BASIS.fz + BASIS.rz * (ndcX * aspect * tanHalf) + BASIS.uz * (ndcY * tanHalf);

  if (Math.abs(rdy) < 1e-5) return null;
  const t = (planeY - CAM_POS[1]) / rdy;
  if (t <= 0) return null;

  return {
    wx: CAM_POS[0] + rdx * t,
    wz: CAM_POS[2] + rdz * t,
  };
}

/**
 * Projects a world-space point (wx, wy, wz) to normalized viewport coordinates
 * (screenX, screenY in [0, 1], top-left origin) for exact pointer/E2E tapping.
 */
export function projectWorldToScreen(
  wx: number,
  wy: number,
  wz: number,
  aspect: number,
): { screenX: number; screenY: number } {
  const vx = wx - CAM_POS[0];
  const vy = wy - CAM_POS[1];
  const vz = wz - CAM_POS[2];
  const tanHalf = effectiveTanHalfFov(aspect);

  const zDepth = vx * BASIS.fx + vy * BASIS.fy + vz * BASIS.fz;
  const xProj = vx * BASIS.rx + vy * BASIS.ry + vz * BASIS.rz;
  const yProj = vx * BASIS.ux + vy * BASIS.uy + vz * BASIS.uz;

  const ndcX = xProj / (zDepth * aspect * tanHalf);
  const ndcY = yProj / (zDepth * tanHalf);

  return {
    screenX: (ndcX + 1) * 0.5,
    screenY: (1 - ndcY) * 0.5,
  };
}
