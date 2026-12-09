struct RenderUniforms {
  resolution: vec2<f32>,
  timeSec: f32,
  pad0: f32,
};

struct CellNode {
  pos: vec4<f32>,   // x, lift, z, scale
  props: vec4<f32>, // lit (0..1), pulse (0..1), hintGlow (0..1), active (0|1)
};

struct SceneData {
  boardInfo: vec4<f32>, // gridSide, pitch, boardHalf, themeIdx
  solarDir: vec4<f32>,  // dirX, dirY, dirZ, intensity
  solarAux: vec4<f32>,  // warmth, twilight, shockProgress, shockActive
  cameraFx: vec4<f32>,  // shakeX, shakeZ, phase, simTimeSec
  palette: array<vec4<f32>, 6>,
  cells: array<CellNode, 16>,
};

@group(0) @binding(0) var<uniform> uRender: RenderUniforms;
@group(0) @binding(1) var<storage, read> uScene: SceneData;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let p = positions[vid];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = p * 0.5 + 0.5;
  return out;
}

fn toLinear(c: vec3<f32>) -> vec3<f32> {
  return c * c;
}

fn sdRoundedBox(p: vec3<f32>, b: vec3<f32>, r: f32) -> f32 {
  let q = abs(p) - b + vec3<f32>(r);
  return length(max(q, vec3<f32>(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

fn intersectPlaneY(ro: vec3<f32>, rd: vec3<f32>, planeY: f32) -> f32 {
  if (abs(rd.y) < 1e-5) {
    return -1.0;
  }
  let t = (planeY - ro.y) / rd.y;
  if (t > 0.0) {
    return t;
  }
  return -1.0;
}

fn intersectBox(ro: vec3<f32>, rd: vec3<f32>, center: vec3<f32>, halfExt: vec3<f32>) -> vec2<f32> {
  let safeRd = select(rd, vec3<f32>(1e-6), abs(rd) < vec3<f32>(1e-6));
  let m = 1.0 / safeRd;
  let n = m * (ro - center);
  let k = abs(m) * halfExt;
  let t1 = -n - k;
  let t2 = -n + k;
  let tNear = max(max(t1.x, t1.y), t1.z);
  let tFar = min(min(t2.x, t2.y), t2.z);
  if (tNear > tFar || tFar < 0.0) {
    return vec2<f32>(-1.0, -1.0);
  }
  return vec2<f32>(tNear, tFar);
}

fn mapPrismDist(p: vec3<f32>, cellIdx: i32) -> f32 {
  let cell = uScene.cells[cellIdx];
  let halfSize = (uScene.boardInfo.y * 0.37) * cell.pos.w;
  let center = vec3<f32>(cell.pos.x, cell.pos.y + 0.17, cell.pos.z);
  return sdRoundedBox(p - center, vec3<f32>(halfSize, 0.16 * cell.pos.w, halfSize), 0.06);
}

fn estimatePrismNormal(p: vec3<f32>, cellIdx: i32) -> vec3<f32> {
  let e = 0.0025;
  let dx = mapPrismDist(p + vec3<f32>(e, 0.0, 0.0), cellIdx) - mapPrismDist(p - vec3<f32>(e, 0.0, 0.0), cellIdx);
  let dy = mapPrismDist(p + vec3<f32>(0.0, e, 0.0), cellIdx) - mapPrismDist(p - vec3<f32>(0.0, e, 0.0), cellIdx);
  let dz = mapPrismDist(p + vec3<f32>(0.0, 0.0, e), cellIdx) - mapPrismDist(p - vec3<f32>(0.0, 0.0, e), cellIdx);
  return normalize(vec3<f32>(dx, dy, dz));
}

fn tracePrisms(ro: vec3<f32>, rd: vec3<f32>, maxT: f32) -> vec2<f32> {
  let gridSide = i32(uScene.boardInfo.x + 0.5);
  let total = min(gridSide * gridSide, 16);
  let boundHalf = uScene.boardInfo.y * 0.44;
  var bestT = maxT;
  var bestIdx = -1.0;

  for (var i: i32 = 0; i < total; i = i + 1) {
    let cell = uScene.cells[i];
    if (cell.props.w < 0.5) {
      continue;
    }
    let center = vec3<f32>(cell.pos.x, cell.pos.y + 0.17, cell.pos.z);
    let boxHit = intersectBox(ro, rd, center, vec3<f32>(boundHalf, 0.28, boundHalf));
    if (boxHit.x < 0.0 || boxHit.x > bestT) {
      continue;
    }

    var t = max(0.0, boxHit.x);
    let tLimit = min(boxHit.y, bestT);
    for (var s: i32 = 0; s < 22; s = s + 1) {
      let d = mapPrismDist(ro + rd * t, i);
      if (d < 0.0018) {
        bestT = t;
        bestIdx = f32(i);
        break;
      }
      t = t + d;
      if (t > tLimit) {
        break;
      }
    }
  }
  return vec2<f32>(bestT, bestIdx);
}

fn shadowFactor(hitPos: vec3<f32>, lightDir: vec3<f32>) -> f32 {
  let gridSide = i32(uScene.boardInfo.x + 0.5);
  let total = min(gridSide * gridSide, 16);
  let boundHalf = uScene.boardInfo.y * 0.40;
  let ro = hitPos + vec3<f32>(0.0, 0.015, 0.0);
  var shadow = 1.0;
  for (var i: i32 = 0; i < total; i = i + 1) {
    let cell = uScene.cells[i];
    if (cell.props.w < 0.5) {
      continue;
    }
    let center = vec3<f32>(cell.pos.x, cell.pos.y + 0.17, cell.pos.z);
    let boxHit = intersectBox(ro, lightDir, center, vec3<f32>(boundHalf, 0.24, boundHalf));
    if (boxHit.x > 0.0) {
      shadow = min(shadow, 0.42);
    }
  }
  return shadow;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let aspect = uRender.resolution.x / max(uRender.resolution.y, 1.0);
  let ndc = in.uv * 2.0 - 1.0;

  let camPos = vec3<f32>(uScene.cameraFx.x, 10.2, 2.2 + uScene.cameraFx.y);
  let camTarget = vec3<f32>(uScene.cameraFx.x * 0.3, 0.0, 0.15 + uScene.cameraFx.y * 0.3);
  let forward = normalize(camTarget - camPos);
  let right = normalize(cross(forward, vec3<f32>(0.0, 1.0, 0.0)));
  let up = cross(right, forward);

  // Adaptive portrait-first / desktop-safe FOV matching src/camera.ts
  let baseTanHalf = tan(0.68 * 0.5);
  let tanHalfFov = baseTanHalf / min(aspect / 0.78, 1.0);
  let rd = normalize(forward + right * (ndc.x * aspect * tanHalfFov) + up * (ndc.y * tanHalfFov));

  let skyTop = toLinear(uScene.palette[0].rgb);
  let skyBot = toLinear(uScene.palette[1].rgb);
  let boardCol = toLinear(uScene.palette[2].rgb);
  let dormantCol = toLinear(uScene.palette[3].rgb);
  let litCol = toLinear(uScene.palette[4].rgb);
  let accentCol = toLinear(uScene.palette[5].rgb);

  let solarDir = normalize(uScene.solarDir.xyz);
  let sunPower = uScene.solarDir.w;
  let warmth = uScene.solarAux.x;
  let twilight = uScene.solarAux.y;
  let shockProgress = uScene.solarAux.z;
  let shockActive = uScene.solarAux.w;

  let sunTint = mix(vec3<f32>(0.88, 0.94, 1.0), vec3<f32>(1.0, 0.84, 0.66), warmth);
  let nightShift = mix(vec3<f32>(1.0), vec3<f32>(0.68, 0.76, 1.08), twilight * 0.55);

  // Studio backdrop gradient
  let bgMix = clamp(in.uv.y * 0.92 + 0.08, 0.0, 1.0);
  var col = mix(skyBot, skyTop, bgMix) * nightShift;

  // Background floor plane at y = -0.18
  let tFloor = intersectPlaneY(camPos, rd, -0.18);
  if (tFloor > 0.0 && tFloor < 60.0) {
    let floorPos = camPos + rd * tFloor;
    let distCenter = length(floorPos.xz);
    let vignette = exp(-distCenter * 0.09);
    let floorBase = mix(skyTop * 0.55, skyBot * 0.85, vignette);
    col = floorBase * nightShift;
  }

  // Crafted board slab
  let boardHalf = uScene.boardInfo.z;
  let boardBox = intersectBox(camPos, rd, vec3<f32>(0.0, -0.09, 0.0), vec3<f32>(boardHalf, 0.09, boardHalf));
  var hitT = 100.0;
  var hitKind = 0; // 0 = bg, 1 = board, 2 = prism
  var hitPrismIdx = -1;

  if (boardBox.x > 0.0) {
    hitT = boardBox.x;
    hitKind = 1;
  }

  // Early-out bounding slab: skip raymarching all 16 prisms for background pixels
  let stageBounds = intersectBox(camPos, rd, vec3<f32>(0.0, 0.20, 0.0), vec3<f32>(boardHalf, 0.42, boardHalf));
  if (stageBounds.x > 0.0 && stageBounds.x < hitT) {
    let prismHit = tracePrisms(camPos, rd, hitT);
    if (prismHit.y >= 0.0) {
      hitT = prismHit.x;
      hitKind = 2;
      hitPrismIdx = i32(prismHit.y + 0.5);
    }
  }

  if (hitKind == 1) {
    let hp = camPos + rd * hitT;
    var nrm = vec3<f32>(0.0, 1.0, 0.0);
    if (abs(hp.y - 0.0) > 0.004) {
      if (abs(abs(hp.x) - boardHalf) < 0.005) {
        nrm = vec3<f32>(sign(hp.x), 0.0, 0.0);
      } else {
        nrm = vec3<f32>(0.0, 0.0, sign(hp.z));
      }
    }

    let ndl = max(dot(nrm, solarDir), 0.0);
    let sh = shadowFactor(hp, solarDir);
    let rimDist = max(abs(hp.x), abs(hp.z));
    let rimTrim = smoothstep(boardHalf - 0.08, boardHalf - 0.01, rimDist);

    var surf = mix(boardCol, accentCol * 0.75, rimTrim * 0.55);

    // Subtle socket glow beneath lit cells + active shockwave ring
    let gridSide = i32(uScene.boardInfo.x + 0.5);
    let total = min(gridSide * gridSide, 16);
    var glowAccum = vec3<f32>(0.0);
    for (var i: i32 = 0; i < total; i = i + 1) {
      let cell = uScene.cells[i];
      let d = length(hp.xz - cell.pos.xz);
      let socketGlow = exp(-d * d * 2.8) * cell.props.x * 0.28;
      glowAccum = glowAccum + litCol * socketGlow;
    }

    if (shockActive > 0.5) {
      let rDist = length(hp.xz);
      let waveR = shockProgress * (boardHalf * 1.6);
      let ring = exp(-pow((rDist - waveR) * 4.5, 2.0)) * (1.0 - shockProgress);
      glowAccum = glowAccum + accentCol * ring * 1.4;
    }

    let litBoard = surf * (0.38 + ndl * sunPower * sh * 0.85) * sunTint + glowAccum;
    col = litBoard;
  } else if (hitKind == 2) {
    let hp = camPos + rd * hitT;
    let nrm = estimatePrismNormal(hp, hitPrismIdx);
    let cell = uScene.cells[hitPrismIdx];
    let litAmt = cell.props.x;
    let pulseAmt = cell.props.y;
    let hintAmt = cell.props.z;

    let baseAlbedo = mix(dormantCol, litCol, litAmt);
    let ndl = max(dot(nrm, solarDir), 0.0);
    let viewDir = -rd;
    let halfVec = normalize(solarDir + viewDir);
    let spec = pow(max(dot(nrm, halfVec), 0.0), 42.0);
    let fresnel = pow(1.0 - max(dot(nrm, viewDir), 0.0), 3.0);

    // Subsurface glow on lit prisms + pulse/hint emission
    let innerGlow = litCol * (litAmt * 0.42 + pulseAmt * 0.45) + accentCol * (hintAmt * 0.55);
    let refl = mix(skyBot, skyTop, clamp(reflect(rd, nrm).y * 0.5 + 0.5, 0.0, 1.0));

    col = baseAlbedo * (0.34 + ndl * sunPower * 0.92) * sunTint
      + vec3<f32>(1.0) * spec * (0.45 + litAmt * 0.4) * sunTint
      + refl * fresnel * 0.32
      + innerGlow;
  }

  // Soft completion aura across the scene
  if (shockActive > 0.5) {
    let aura = (1.0 - shockProgress) * 0.22;
    col = col + accentCol * aura;
  }

  // Gentle filmic shoulder + single gamma encode (sqrt)
  let mapped = col / (col + vec3<f32>(0.85));
  let srgb = sqrt(clamp(mapped, vec3<f32>(0.0), vec3<f32>(1.0)));
  return vec4<f32>(srgb, 1.0);
}
