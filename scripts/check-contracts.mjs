#!/usr/bin/env node
/**
 * Fast fail-early contract & pitfall guard (< 100ms).
 * Catches ABI drift, WGSL reserved keywords, double-gamma regressions,
 * accidental visual spoilers, broken relative PWA paths, i18n key drift,
 * Worker seed-bounds drift, and Release Please version parity.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const errors = [];

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractConst(src, name) {
  const m = src.match(new RegExp(`\\b${name}\\s*=\\s*(\\d+)`));
  return m ? Number(m[1]) : null;
}

// 1. Go <-> TypeScript <-> WGSL SceneData Float Count ABI Parity
const goEngine = readText('sim/engine.go');
const tsMain = readText('src/main.ts');
const wgsl = readText('src/renderer/raytrace.wgsl');

const goHeader = extractConst(goEngine, 'SceneHeaderFloats');
const goNumColors = extractConst(goEngine, 'NumPaletteColors');
const goMaxGridSide = extractConst(goEngine, 'MaxGridSide');
const goCellFloats = extractConst(goEngine, 'CellSceneFloats');

if ([goHeader, goNumColors, goMaxGridSide, goCellFloats].some((v) => v === null)) {
  errors.push('ABI check failed: missing Go scene layout constants in sim/engine.go.');
} else {
  const goMaxCells = goMaxGridSide * goMaxGridSide;
  const goSceneFloats = goHeader + goNumColors * 4 + goMaxCells * goCellFloats;
  const tsBufMatch = tsMain.match(/SCENE_BUFFER_BYTES\s*=\s*(\d+)\s*\*\s*4/);
  if (!tsBufMatch) {
    errors.push('ABI check failed: SCENE_BUFFER_BYTES = N * 4 not found in src/main.ts.');
  } else {
    const tsSceneFloats = Number(tsBufMatch[1]);
    if (tsSceneFloats !== goSceneFloats) {
      errors.push(`ABI mismatch: sim/engine.go packs ${goSceneFloats} floats, src/main.ts allocates ${tsSceneFloats}.`);
    }
  }

  const structMatch = wgsl.match(/struct\s+SceneData\s*\{([\s\S]*?)\};/);
  if (!structMatch) {
    errors.push('ABI check failed: struct SceneData not found in src/renderer/raytrace.wgsl.');
  } else {
    let wgslFloats = 0;
    for (const rawLine of structMatch[1].split('\n')) {
      const line = rawLine.replace(/\/\/.*$/, '').trim();
      if (!line) continue;
      if (/:\s*vec4<f32>/.test(line)) {
        wgslFloats += 4;
      } else {
        const arrVec4 = line.match(/:\s*array<vec4<f32>,\s*(\d+)>/);
        const arrNode = line.match(/:\s*array<CellNode,\s*(\d+)>/);
        if (arrVec4) wgslFloats += 4 * Number(arrVec4[1]);
        else if (arrNode) wgslFloats += 8 * Number(arrNode[1]);
      }
    }
    if (wgslFloats !== goSceneFloats) {
      errors.push(`ABI mismatch: sim/engine.go packs ${goSceneFloats} floats, raytrace.wgsl SceneData sums to ${wgslFloats}.`);
    }
  }
}

// 2. WGSL Reserved Keywords & Color-Space Pitfall Guard
const wgslNoComments = wgsl.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
const reservedKeywords = [
  'meta', 'ref', 'self', 'type', 'using', 'virtual', 'yield',
  'abstract', 'async', 'await', 'class', 'final', 'namespace',
  'null', 'private', 'protected', 'public', 'static', 'super', 'this',
];
for (const kw of reservedKeywords) {
  const re = new RegExp(`(?:\\b(?:let|var|fn)\\s+${kw}\\b|\\b${kw}\\s*:)`);
  if (re.test(wgslNoComments)) {
    errors.push(`WGSL reserved keyword "${kw}" used as identifier in src/renderer/raytrace.wgsl.`);
  }
}
if (!/fn\s+toLinear\s*\(/.test(wgslNoComments) || !/toLinear\s*\(/.test(wgslNoComments)) {
  errors.push('Shader check failed: toLinear() must be defined and applied in src/renderer/raytrace.wgsl.');
}
if (!/sqrt\s*\(/.test(wgslNoComments)) {
  errors.push('Shader check failed: final sqrt() gamma encode missing in src/renderer/raytrace.wgsl.');
}

// 3. Zero Visual Spoiler Guard (no automatic SolveOptimal in render_sync)
const goRenderSync = readText('sim/render_sync.go');
if (/SolveOptimal/.test(goRenderSync)) {
  errors.push('Spoiler guard failed: sim/render_sync.go must never invoke SolveOptimal on resting tiles.');
}

// 4. Relative PWA / Vite Portability
const viteConfig = readText('vite.config.ts');
if (!/base:\s*['"]\.\/['"]/.test(viteConfig)) {
  errors.push('Portability check failed: vite.config.ts must keep base: "./".');
}
const indexHtml = readText('index.html');
for (const asset of ['./manifest.webmanifest', './icon.svg', './apple-touch-icon.png']) {
  if (!indexHtml.includes(asset)) {
    errors.push(`Portability check failed: index.html missing relative link to ${asset}.`);
  }
}
const swJs = readText('public/sw.js');
if (!swJs.includes("'./game.wasm'") && !swJs.includes('"./game.wasm"')) {
  errors.push('Portability check failed: public/sw.js must precache "./game.wasm".');
}

// 5. i18n Locale Key Parity (ready for additional locales)
const i18nSrc = readText('src/i18n.ts');
const enMatch = i18nSrc.match(/const EN_TRANSLATIONS\s*=\s*\{([\s\S]*?)\}\s*as const;/);
if (!enMatch) {
  errors.push('i18n check failed: EN_TRANSLATIONS not found in src/i18n.ts.');
} else {
  const enKeys = new Set(Array.from(enMatch[1].matchAll(/['"]([^'"]+)['"]\s*:/g), (m) => m[1]));
  const dictMatches = i18nSrc.matchAll(/const ([A-Z]{2})_TRANSLATIONS(?:\s*:[^=]*)?\s*=\s*\{([\s\S]*?)\}(?:\s*as const)?;/g);
  for (const dm of dictMatches) {
    const code = dm[1];
    if (code === 'EN') continue;
    const keys = new Set(Array.from(dm[2].matchAll(/['"]([^'"]+)['"]\s*:/g), (m) => m[1]));
    for (const k of enKeys) {
      if (!keys.has(k)) errors.push(`i18n parity failed: ${code}_TRANSLATIONS missing key "${k}".`);
    }
    for (const k of keys) {
      if (!enKeys.has(k)) errors.push(`i18n parity failed: ${code}_TRANSLATIONS has extra key "${k}".`);
    }
  }
}

// 6. Worker API Seed Bounds & Curated Level Count Parity
const goGenerator = readText('sim/generator.go');
const curatedMatch = goGenerator.match(/var CuratedLevels\s*=\s*\[(\d+)\]CuratedLevel/);
const seedBounds = readText('workers/api/seed-bounds.sql');
const boundRows = Array.from(seedBounds.matchAll(/'curated:(\d+)'/g), (m) => Number(m[1]));
if (!curatedMatch) {
  errors.push('Worker bounds check failed: CuratedLevels array size not found in sim/generator.go.');
} else {
  const expectedCount = Number(curatedMatch[1]);
  if (boundRows.length !== expectedCount) {
    errors.push(`Bounds drift: sim/generator.go defines ${expectedCount} curated levels, workers/api/seed-bounds.sql has ${boundRows.length}.`);
  }
}

// 7. Release Please Cross-File Version Parity
const rootPkg = JSON.parse(readText('package.json'));
const workerPkg = JSON.parse(readText('workers/api/package.json'));
const manifest = JSON.parse(readText('.release-please-manifest.json'));
const rpConfig = JSON.parse(readText('release-please-config.json'));
const swVerMatch = swJs.match(/CACHE_NAME\s*=\s*['"][^'"]+-v(\d+\.\d+\.\d+)['"];\s*\/\/\s*x-release-please-version/);

if (rootPkg.version !== workerPkg.version) {
  errors.push(`Version drift: package.json (${rootPkg.version}) != workers/api/package.json (${workerPkg.version}).`);
}
if (manifest['.'] !== rootPkg.version) {
  errors.push(`Version drift: .release-please-manifest.json (${manifest['.']}) != package.json (${rootPkg.version}).`);
}
if (!swVerMatch) {
  errors.push('Release Please guard: public/sw.js CACHE_NAME missing `// x-release-please-version` marker.');
} else if (swVerMatch[1] !== rootPkg.version) {
  errors.push(`Version drift: public/sw.js (v${swVerMatch[1]}) != package.json (${rootPkg.version}).`);
}
if (!Array.isArray(rpConfig.packages?.['.']?.['extra-files'])) {
  errors.push('Release Please guard: release-please-config.json missing extra-files.');
}

// 8. Client <-> Worker API Route Parity
const backendTs = readText('src/backend.ts');
const reporterTs = readText('src/errorReporter.ts');
const clockTs = readText('src/clock.ts');
const workerTs = readText('workers/api/src/index.ts');
const clientApiPaths = new Set();
for (const src of [backendTs, reporterTs, clockTs]) {
  for (const m of src.matchAll(/['"`](\/api\/[a-z0-9/-]+)/g)) {
    clientApiPaths.add(m[1]);
  }
}
for (const route of clientApiPaths) {
  if (!workerTs.includes(route)) {
    errors.push(`API parity drift: client calls "${route}" which is not handled in workers/api/src/index.ts.`);
  }
}

// 9. Token-Efficiency Guard: large source files (>600 lines) must be documented in docs/REPO_MAP.md
const repoMap = readText('docs/REPO_MAP.md');
function walkFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.wrangler') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}
for (const rootSub of ['src', 'sim', 'workers/api/src']) {
  for (const file of walkFiles(path.join(ROOT, rootSub), ['.ts', '.go', '.wgsl'])) {
    const lines = fs.readFileSync(file, 'utf8').split('\n').length;
    if (lines > 600) {
      const base = path.basename(file);
      if (!repoMap.includes(base)) {
        errors.push(`Token-efficiency guard: ${path.relative(ROOT, file)} is ${lines} lines (>600) — split it or document it in docs/REPO_MAP.md.`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error('✗ Contract guard failed:\n' + errors.map((e) => `  - ${e}`).join('\n'));
  process.exit(1);
}
console.log('✓ All contracts passed (ABI, WGSL, spoilers, PWA paths, i18n, bounds, release parity, API routes, file sizes).');
