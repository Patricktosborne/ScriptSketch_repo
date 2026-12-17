import {
  DEFAULT_CANVAS_BG,
  getFrameBounds,
  ScriptSketchProject,
  VectorElement,
  VectorFill,
  VectorPoint,
  VectorStroke,
} from '../types';

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Pressure-aware Ramer-Douglas-Peucker simplification for vector strokes.
 * Removes redundant collinear/dense 240Hz points within sub-pixel tolerance (default 0.85px on a 1920px frame)
 * while preserving curves, sharp corners, and pen pressure transitions, and rounds coords cleanly.
 */
export function simplifyStrokePoints(
  points: VectorPoint[],
  epsilon = 0.85,
  pressureTolerance = 0.06
): VectorPoint[] {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length <= 2) {
    return valid.map((p) => ({
      x: round1(p.x),
      y: round1(p.y),
      pressure: round2(Number.isFinite(p.pressure) && p.pressure > 0 ? Math.min(1, p.pressure) : 0.5),
      ...(p.opacity !== undefined && Number.isFinite(p.opacity)
        ? { opacity: round2(Math.max(0.02, Math.min(1, p.opacity))) }
        : {}),
    }));
  }

  const keep = new Uint8Array(valid.length);
  keep[0] = 1;
  keep[valid.length - 1] = 1;

  const stack: [number, number][] = [[0, valid.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;

    const a = valid[start];
    const b = valid[end];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const len = Math.sqrt(lenSq);
    const pa = Number.isFinite(a.pressure) ? a.pressure : 0.5;
    const pb = Number.isFinite(b.pressure) ? b.pressure : 0.5;

    let maxErr = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const p = valid[i];
      let perpDist: number;
      let t: number;
      if (lenSq < 1e-6) {
        perpDist = Math.hypot(p.x - a.x, p.y - a.y);
        t = (i - start) / (end - start);
      } else {
        t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
        const projX = a.x + t * dx;
        const projY = a.y + t * dy;
        perpDist = Math.hypot(p.x - projX, p.y - projY);
      }

      const pp = Number.isFinite(p.pressure) ? p.pressure : 0.5;
      const interpP = pa + (pb - pa) * t;
      const pDiff = Math.abs(pp - interpP);

      // Keep point if either spatial error exceeds epsilon OR pressure deviates meaningfully
      const normErr = Math.max(perpDist / epsilon, pDiff / pressureTolerance);
      if (normErr > maxErr) {
        maxErr = normErr;
        maxIdx = i;
      }
    }

    // Also preserve curvature if segment is very long (> 90px) and pressure/curve could shift
    if (maxErr > 1.0 && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    } else if (len > 140 && end - start > 2) {
      const mid = (start + end) >> 1;
      keep[mid] = 1;
      stack.push([start, mid], [mid, end]);
    }
  }

  const out: VectorPoint[] = [];
  for (let i = 0; i < valid.length; i++) {
    if (keep[i]) {
      const p = valid[i];
      out.push({
        x: round1(p.x),
        y: round1(p.y),
        pressure: round2(Number.isFinite(p.pressure) && p.pressure > 0 ? Math.min(1, p.pressure) : 0.5),
        ...(p.opacity !== undefined && Number.isFinite(p.opacity)
          ? { opacity: round2(Math.max(0.02, Math.min(1, p.opacity))) }
          : {}),
      });
    }
  }
  return out;
}

/**
 * Ramer-Douglas-Peucker simplification for closed lasso/gradient fill polygons.
 */
export function simplifyPolygonPoints(
  points: { x: number; y: number }[],
  epsilon = 1.2
): { x: number; y: number }[] {
  const valid = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (valid.length <= 3) {
    return valid.map((p) => ({ x: round1(p.x), y: round1(p.y) }));
  }

  const keep = new Uint8Array(valid.length);
  keep[0] = 1;
  keep[valid.length - 1] = 1;

  const stack: [number, number][] = [[0, valid.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;

    const a = valid[start];
    const b = valid[end];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;

    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const p = valid[i];
      let d: number;
      if (lenSq < 1e-6) {
        d = Math.hypot(p.x - a.x, p.y - a.y);
      } else {
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
        d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
      }
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }

    if (maxDist > epsilon && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < valid.length; i++) {
    if (keep[i]) out.push({ x: round1(valid[i].x), y: round1(valid[i].y) });
  }
  return out.length >= 3 ? out : valid.slice(0, 3).map((p) => ({ x: round1(p.x), y: round1(p.y) }));
}

export function optimizeVectorElement(el: VectorElement, epsilon?: number): VectorElement {
  if (el.kind === 'stroke') {
    return {
      ...el,
      size: round1(el.size),
      points: epsilon !== undefined ? simplifyStrokePoints(el.points, epsilon) : simplifyStrokePoints(el.points),
    };
  }
  return {
    ...el,
    points: epsilon !== undefined ? simplifyPolygonPoints(el.points, epsilon) : simplifyPolygonPoints(el.points),
    polygons: el.polygons
      ? el.polygons.map((poly) =>
          epsilon !== undefined ? simplifyPolygonPoints(poly, epsilon) : simplifyPolygonPoints(poly)
        )
      : undefined,
    gradient: el.gradient
      ? {
          x1: round1(el.gradient.x1),
          y1: round1(el.gradient.y1),
          x2: round1(el.gradient.x2),
          y2: round1(el.gradient.y2),
          ...(el.gradient.endColor ? { endColor: el.gradient.endColor } : {}),
        }
      : undefined,
  };
}

/**
 * Optimize all vector drawings across a ScriptSketchProject (panels, all 3 layers, alt panels, scratch pad)
 * so saved `.sksk` files are dramatically smaller without losing visible detail.
 */
export function optimizeProjectVectors(project: ScriptSketchProject): ScriptSketchProject {
  const optList = (list?: VectorElement[], eps?: number) =>
    list && list.length > 0 ? list.map((el) => optimizeVectorElement(el, eps)) : list;
  return {
    ...project,
    panels: project.panels.map((p) => ({
      ...p,
      elements: p.elements.map((el) => optimizeVectorElement(el)),
      backgroundElements: optList(p.backgroundElements),
      sketchElements: optList(p.sketchElements),
      scriptMarkupElements: optList(p.scriptMarkupElements, 0.15),
      altPanels: p.altPanels
        ? p.altPanels.map((alt) => ({
            ...alt,
            elements: alt.elements.map((el) => optimizeVectorElement(el)),
            backgroundElements: optList(alt.backgroundElements),
            sketchElements: optList(alt.sketchElements),
          }))
        : undefined,
    })),
    scratchPadElements: project.scratchPadElements.map((el) => optimizeVectorElement(el)),
  };
}

/**
 * Smooth a vector stroke's points using iterative weighted averaging while
 * keeping the start and end endpoints anchored.
 * @param points Raw captured stroke points
 * @param amount Smoothing strength from 0 (off) to 10 (strong)
 */
export function smoothStrokePoints(
  points: VectorPoint[],
  amount: number
): VectorPoint[] {
  if (amount <= 0 || points.length < 3) return simplifyStrokePoints(points);

  // Number of smoothing passes scales with slider (1..12)
  const passes = Math.max(1, Math.round(amount * 1.2));
  const weight = Math.min(0.45, 0.16 + amount * 0.025);

  let curr = points
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({
      x: p.x,
      y: p.y,
      pressure: Number.isFinite(p.pressure) && p.pressure > 0 ? p.pressure : 0.5,
      ...(p.opacity !== undefined && Number.isFinite(p.opacity) ? { opacity: p.opacity } : {}),
    }));
  if (curr.length < 3) return curr;

  for (let pass = 0; pass < passes; pass++) {
    const next: VectorPoint[] = [curr[0]];
    for (let i = 1; i < curr.length - 1; i++) {
      const prev = curr[i - 1];
      const p = curr[i];
      const nxt = curr[i + 1];
      const avgX = (prev.x + nxt.x) * 0.5;
      const avgY = (prev.y + nxt.y) * 0.5;
      const avgP = (prev.pressure + nxt.pressure) * 0.5;
      const hasOp = p.opacity !== undefined;
      const avgOp = hasOp
        ? ((prev.opacity ?? p.opacity!) + (nxt.opacity ?? p.opacity!)) * 0.5
        : undefined;
      next.push({
        x: p.x + (avgX - p.x) * weight,
        y: p.y + (avgY - p.y) * weight,
        pressure: p.pressure + (avgP - p.pressure) * weight,
        ...(hasOp && avgOp !== undefined
          ? { opacity: p.opacity! + (avgOp - p.opacity!) * weight }
          : {}),
      });
    }
    next.push(curr[curr.length - 1]);
    curr = next;
  }

  // Lightly thin redundant ultra-close points while preserving smooth curvature
  const minDist = 0.8 + amount * 0.22;
  const thinned: VectorPoint[] = [curr[0]];
  for (let i = 1; i < curr.length - 1; i++) {
    const last = thinned[thinned.length - 1];
    if (Math.hypot(curr[i].x - last.x, curr[i].y - last.y) >= minDist) {
      thinned.push(curr[i]);
    }
  }
  thinned.push(curr[curr.length - 1]);

  return simplifyStrokePoints(thinned);
}

/**
 * Smooth a closed lasso polygon using cyclic Chaikin corner-cutting + weighted averaging
 * so lasso & gradient shapes become silky smooth curves.
 */
export function smoothPolygonPoints(
  points: { x: number; y: number }[],
  amount: number
): { x: number; y: number }[] {
  if (amount <= 0 || points.length < 4) return simplifyPolygonPoints(points);

  // Step 1: pre-thin dense raw pointer samples so smoothing has meaningful span
  const preDist = 2 + amount * 1.1;
  let curr: { x: number; y: number }[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const last = curr[curr.length - 1];
    if (Math.hypot(points[i].x - last.x, points[i].y - last.y) >= preDist) {
      curr.push({ x: points[i].x, y: points[i].y });
    }
  }
  if (curr.length < 4) curr = points.map((p) => ({ x: p.x, y: p.y }));

  // Step 2: cyclic Laplacian smoothing passes
  const passes = Math.max(2, Math.round(amount * 1.5));
  const weight = Math.min(0.48, 0.24 + amount * 0.025);

  for (let pass = 0; pass < passes; pass++) {
    const n = curr.length;
    const next: { x: number; y: number }[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = curr[(i - 1 + n) % n];
      const p = curr[i];
      const nxt = curr[(i + 1) % n];
      const avgX = (prev.x + nxt.x) * 0.5;
      const avgY = (prev.y + nxt.y) * 0.5;
      next[i] = {
        x: p.x + (avgX - p.x) * weight,
        y: p.y + (avgY - p.y) * weight,
      };
    }
    curr = next;
  }

  // Step 3: one Chaikin subdivision pass for smooth rounded corners
  const chaikin: { x: number; y: number }[] = [];
  const n = curr.length;
  for (let i = 0; i < n; i++) {
    const a = curr[i];
    const b = curr[(i + 1) % n];
    chaikin.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
    chaikin.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
  }

  return simplifyPolygonPoints(chaikin.length >= 3 ? chaikin : curr);
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRand(seed: number): () => number {
  let s = seed || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return `rgba(20, 20, 20, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Cached procedural cold-press paper-tooth noise map (256x256 seamless value noise)
let cachedPaperNoise: Float32Array | null = null;
const PAPER_TILE_SIZE = 256;

function getPaperToothNoise(): Float32Array {
  if (cachedPaperNoise) return cachedPaperNoise;
  const size = PAPER_TILE_SIZE;
  const rand = seededRand(48271);

  // Coarse 32x32 and medium 64x64 tileable grids for multi-octave cold-press paper tooth
  const makeGrid = (n: number) => {
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    return g;
  };
  const g16 = makeGrid(16);
  const g32 = makeGrid(32);
  const g64 = makeGrid(64);
  const g128 = makeGrid(128);

  const sampleBilinear = (grid: Float32Array, n: number, u: number, v: number) => {
    const gx = u * n;
    const gy = v * n;
    const x0 = Math.floor(gx) % n;
    const y0 = Math.floor(gy) % n;
    const x1 = (x0 + 1) % n;
    const y1 = (y0 + 1) % n;
    const fx = gx - Math.floor(gx);
    const fy = gy - Math.floor(gy);
    const a = grid[y0 * n + x0];
    const b = grid[y0 * n + x1];
    const c = grid[y1 * n + x0];
    const d = grid[y1 * n + x1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };

  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Blend coarse paper bumps + medium tooth + fine grain + tiny organic fiber
      const n1 = sampleBilinear(g16, 16, u, v);
      const n2 = sampleBilinear(g32, 32, u, v);
      const n3 = sampleBilinear(g64, 64, u, v);
      const n4 = sampleBilinear(g128, 128, u, v);
      const fine = rand();
      out[y * size + x] = n1 * 0.18 + n2 * 0.28 + n3 * 0.28 + n4 * 0.18 + fine * 0.08;
    }
  }
  cachedPaperNoise = out;
  return out;
}

const charcoalPatternCache = new Map<string, CanvasPattern>();

function getCharcoalPaperPattern(
  ctx: CanvasRenderingContext2D,
  hexColor: string,
  densityTier: number
): CanvasPattern | null {
  const key = `${hexColor}|${densityTier}`;
  const cached = charcoalPatternCache.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') return null;

  const clean = hexColor.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = Number.isNaN(num) ? 20 : (num >> 16) & 255;
  const g = Number.isNaN(num) ? 20 : (num >> 8) & 255;
  const b = Number.isNaN(num) ? 20 : num & 255;

  const size = PAPER_TILE_SIZE;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const tCtx = tile.getContext('2d');
  if (!tCtx) return null;

  const noise = getPaperToothNoise();
  const imgData = tCtx.createImageData(size, size);
  const data = imgData.data;

  // Higher pressure tier fills deeper into the paper valleys; lighter tier catches only paper peaks
  const threshold = densityTier === 0 ? 0.56 : densityTier === 1 ? 0.44 : 0.32;
  const gain = densityTier === 0 ? 2.1 : densityTier === 1 ? 2.5 : 3.0;

  for (let i = 0; i < noise.length; i++) {
    const val = noise[i];
    const alpha = Math.max(0, Math.min(1, (val - threshold) * gain + 0.38));
    const idx = i * 4;
    data[idx] = r;
    data[idx + 1] = g;
    data[idx + 2] = b;
    data[idx + 3] = Math.round(alpha * 255);
  }
  tCtx.putImageData(imgData, 0, 0);

  const pat = ctx.createPattern(tile, 'repeat');
  if (pat) {
    // Keep cache bounded
    if (charcoalPatternCache.size > 60) charcoalPatternCache.clear();
    charcoalPatternCache.set(key, pat);
  }
  return pat;
}

interface CharcoalOpacityBin {
  alpha: number;
  corePath: Path2D;
  rimPath: Path2D;
}

interface CachedCharcoalMesh {
  pointCount: number;
  size: number;
  pressureEnabled: boolean;
  densityTier: number;
  bins: CharcoalOpacityBin[];
}

const charcoalMeshCache = new WeakMap<VectorStroke, CachedCharcoalMesh>();

function buildCharcoalBins(stroke: VectorStroke): CachedCharcoalMesh | null {
  const pts = stroke.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (pts.length < 2) return null;

  // 1. Build smoothly spaced spine samples (~9px spacing for fast, smooth ribbons)
  const samples: { x: number; y: number; pressure: number; opacity?: number }[] = [];
  const getP = (idx: number) => {
    const raw = pts[idx].pressure;
    return Number.isFinite(raw) ? Math.max(0.05, Math.min(1, raw)) : 0.6;
  };
  const getOp = (idx: number) => {
    const raw = pts[idx].opacity;
    return raw !== undefined && Number.isFinite(raw) ? Math.max(0.04, Math.min(1, raw)) : undefined;
  };

  samples.push({ x: pts[0].x, y: pts[0].y, pressure: getP(0), opacity: getOp(0) });
  const minStep = Math.max(7, Math.min(14, stroke.size * 0.55));

  for (let i = 1; i < pts.length; i++) {
    const prev = samples[samples.length - 1];
    const curr = pts[i];
    const currP = getP(i);
    const currOp = getOp(i);
    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    if (dist < minStep && i < pts.length - 1) continue;

    if (dist > minStep * 2.4) {
      const steps = Math.min(12, Math.ceil(dist / minStep));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const interpOp =
          prev.opacity !== undefined || currOp !== undefined
            ? (prev.opacity ?? 1) + ((currOp ?? 1) - (prev.opacity ?? 1)) * t
            : undefined;
        samples.push({
          x: prev.x + (curr.x - prev.x) * t,
          y: prev.y + (curr.y - prev.y) * t,
          pressure: prev.pressure + (currP - prev.pressure) * t,
          opacity: interpOp,
        });
      }
    } else if (dist > 0.25) {
      samples.push({ x: curr.x, y: curr.y, pressure: currP, opacity: currOp });
    }
  }

  if (samples.length < 2) {
    samples.push({
      x: samples[0].x + 0.5,
      y: samples[0].y + 0.5,
      pressure: samples[0].pressure,
      opacity: samples[0].opacity,
    });
  }

  // 2. Smooth pressure along spine (2 passes of [0.25, 0.5, 0.25])
  for (let pass = 0; pass < 2; pass++) {
    const smoothedP = samples.map((s) => s.pressure);
    for (let i = 1; i < samples.length - 1; i++) {
      smoothedP[i] =
        samples[i - 1].pressure * 0.25 +
        samples[i].pressure * 0.5 +
        samples[i + 1].pressure * 0.25;
    }
    for (let i = 1; i < samples.length - 1; i++) {
      samples[i].pressure = smoothedP[i];
    }
  }

  // 3. Compute perpendicular unit normals, half-widths, and per-vertex opacities
  const n = samples.length;
  const nxArr = new Float32Array(n);
  const nyArr = new Float32Array(n);
  const hwArr = new Float32Array(n);
  const alphaArr = new Float32Array(n);

  let sumP = 0;
  for (let i = 0; i < n; i++) {
    const p = samples[i].pressure;
    sumP += p;
    const w = computePressureStrokeWidth(stroke, p, 3.0, true);
    hwArr[i] = w * 0.5;
    alphaArr[i] =
      samples[i].opacity !== undefined
        ? Math.max(0.05, Math.min(1, samples[i].opacity!))
        : Math.max(0.08, Math.min(1, 0.08 + Math.pow(p, 0.95) * 0.92));

    let tx = 0;
    let ty = 0;
    if (i === 0) {
      tx = samples[1].x - samples[0].x;
      ty = samples[1].y - samples[0].y;
    } else if (i === n - 1) {
      tx = samples[n - 1].x - samples[n - 2].x;
      ty = samples[n - 1].y - samples[n - 2].y;
    } else {
      const dx1 = samples[i].x - samples[i - 1].x;
      const dy1 = samples[i].y - samples[i - 1].y;
      const l1 = Math.hypot(dx1, dy1) || 1;
      const dx2 = samples[i + 1].x - samples[i].x;
      const dy2 = samples[i + 1].y - samples[i].y;
      const l2 = Math.hypot(dx2, dy2) || 1;
      tx = dx1 / l1 + dx2 / l2;
      ty = dy1 / l1 + dy2 / l2;
      if (Math.hypot(tx, ty) < 0.01) {
        tx = dx2 / l2;
        ty = dy2 / l2;
      }
    }
    const tLen = Math.hypot(tx, ty) || 1;
    nxArr[i] = -ty / tLen;
    nyArr[i] = tx / tLen;
  }

  // 4. Batch quads into 12 discrete opacity bins using Path2D (zero createLinearGradient calls!)
  const NUM_BINS = 12;
  const binMap = new Map<number, CharcoalOpacityBin>();
  const coreFrac = 0.72;
  const outerInnerFrac = 0.70;
  const outerMaxFrac = 1.10;

  for (let i = 0; i < n - 1; i++) {
    const p0 = samples[i];
    const p1 = samples[i + 1];
    const segDx = p1.x - p0.x;
    const segDy = p1.y - p0.y;
    const segLen = Math.hypot(segDx, segDy);
    if (segLen < 0.05) continue;

    const ext = i < n - 2 ? 0.28 : 0;
    const x1 = p1.x + (segDx / segLen) * ext;
    const y1 = p1.y + (segDy / segLen) * ext;

    const nx0 = nxArr[i];
    const ny0 = nyArr[i];
    const nx1 = nxArr[i + 1];
    const ny1 = nyArr[i + 1];
    const hw0 = hwArr[i];
    const hw1 = hwArr[i + 1];

    const midAlpha = (alphaArr[i] + alphaArr[i + 1]) * 0.5;
    const binIdx = Math.max(0, Math.min(NUM_BINS - 1, Math.round(midAlpha * (NUM_BINS - 1))));
    let bin = binMap.get(binIdx);
    if (!bin) {
      bin = {
        alpha: Math.max(0.08, (binIdx + 1) / NUM_BINS),
        corePath: new Path2D(),
        rimPath: new Path2D(),
      };
      binMap.set(binIdx, bin);
    }

    // Center core quad
    const c0 = hw0 * coreFrac;
    const c1 = hw1 * coreFrac;
    bin.corePath.moveTo(p0.x + nx0 * c0, p0.y + ny0 * c0);
    bin.corePath.lineTo(x1 + nx1 * c1, y1 + ny1 * c1);
    bin.corePath.lineTo(x1 - nx1 * c1, y1 - ny1 * c1);
    bin.corePath.lineTo(p0.x - nx0 * c0, p0.y - ny0 * c0);
    bin.corePath.closePath();

    // Left & right paper-tooth outer edge strips
    const in0 = hw0 * outerInnerFrac;
    const in1 = hw1 * outerInnerFrac;
    const out0 = hw0 * outerMaxFrac;
    const out1 = hw1 * outerMaxFrac;

    bin.rimPath.moveTo(p0.x + nx0 * in0, p0.y + ny0 * in0);
    bin.rimPath.lineTo(x1 + nx1 * in1, y1 + ny1 * in1);
    bin.rimPath.lineTo(x1 + nx1 * out1, y1 + ny1 * out1);
    bin.rimPath.lineTo(p0.x + nx0 * out0, p0.y + ny0 * out0);
    bin.rimPath.closePath();

    bin.rimPath.moveTo(p0.x - nx0 * in0, p0.y - ny0 * in0);
    bin.rimPath.lineTo(x1 - nx1 * in1, y1 - ny1 * in1);
    bin.rimPath.lineTo(x1 - nx1 * out1, y1 - ny1 * out1);
    bin.rimPath.lineTo(p0.x - nx0 * out0, p0.y - ny0 * out0);
    bin.rimPath.closePath();
  }

  const avgP = sumP / n;
  const densityTier = avgP < 0.38 ? 0 : avgP < 0.7 ? 1 : 2;
  return {
    pointCount: stroke.points.length,
    size: stroke.size,
    pressureEnabled: stroke.pressureEnabled,
    densityTier,
    bins: Array.from(binMap.values()),
  };
}

/**
 * Draw a squared-off flat charcoal stick stroke with world-anchored cold-press paper tooth.
 * Uses WeakMap-cached Path2D opacity bins (zero createLinearGradient calls) for 60-120fps on iPad!
 */
function drawCharcoalStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  overrideColor?: string
) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  const color = overrideColor || stroke.color;

  // Fast uniform-opacity path when pressure is OFF or single-point dab
  if (!stroke.pressureEnabled || pts.length === 1 || typeof Path2D === 'undefined') {
    const validPts = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (validPts.length === 0) return;
    const p0 =
      stroke.pressureEnabled && Number.isFinite(validPts[0].pressure)
        ? Math.max(0.08, Math.min(1, validPts[0].pressure))
        : 0.7;
    const baseW = Math.max(
      3.0,
      stroke.size * (stroke.pressureEnabled ? 0.48 + Math.pow(p0, 0.55) * 1.1 : 1.0)
    );
    const singleAlpha = stroke.pressureEnabled
      ? validPts[0].opacity !== undefined && Number.isFinite(validPts[0].opacity)
        ? Math.max(0.05, Math.min(1, validPts[0].opacity))
        : Math.max(0.1, Math.min(1, 0.1 + Math.pow(p0, 0.9) * 0.9))
      : 1;
    const pattern = getCharcoalPaperPattern(ctx, color, 1);

    ctx.save();
    const prevAlpha = ctx.globalAlpha;
    ctx.lineCap = 'square';
    ctx.lineJoin = 'bevel';

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(validPts[0].x, validPts[0].y);
      if (validPts.length === 1) {
        ctx.lineTo(validPts[0].x + 0.2, validPts[0].y + 0.2);
      } else {
        for (let i = 1; i < validPts.length - 1; i++) {
          const mx = (validPts[i].x + validPts[i + 1].x) * 0.5;
          const my = (validPts[i].y + validPts[i + 1].y) * 0.5;
          ctx.quadraticCurveTo(validPts[i].x, validPts[i].y, mx, my);
        }
        const last = validPts[validPts.length - 1];
        ctx.lineTo(last.x, last.y);
      }
    };

    ctx.globalAlpha = prevAlpha * singleAlpha * 0.85;
    ctx.strokeStyle = pattern || color;
    ctx.lineWidth = baseW * 1.08;
    tracePath();
    ctx.stroke();

    ctx.globalAlpha = prevAlpha * singleAlpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, baseW * 0.72);
    tracePath();
    ctx.stroke();

    ctx.restore();
    return;
  }

  let mesh = charcoalMeshCache.get(stroke);
  if (
    !mesh ||
    mesh.pointCount !== stroke.points.length ||
    mesh.size !== stroke.size ||
    mesh.pressureEnabled !== stroke.pressureEnabled
  ) {
    const built = buildCharcoalBins(stroke);
    if (!built) return;
    charcoalMeshCache.set(stroke, built);
    mesh = built;
  }

  const pattern = getCharcoalPaperPattern(ctx, color, mesh.densityTier);

  ctx.save();
  const prevAlpha = ctx.globalAlpha;

  // Replay cached Path2D bins (typically only 4-10 GPU fill calls for the entire stroke!)
  ctx.fillStyle = color;
  for (let i = 0; i < mesh.bins.length; i++) {
    const bin = mesh.bins[i];
    ctx.globalAlpha = prevAlpha * bin.alpha;
    ctx.fill(bin.corePath);
  }

  if (pattern) {
    ctx.fillStyle = pattern;
    for (let i = 0; i < mesh.bins.length; i++) {
      const bin = mesh.bins[i];
      ctx.globalAlpha = prevAlpha * bin.alpha * 0.9;
      ctx.fill(bin.rimPath);
    }
  }

  ctx.restore();
}

/**
 * Compute stroke width for a given pen pressure in [0, 1].
 * When minSize & maxSize are defined, p=0 -> minSize, p=0.5 -> base size (middle), p=1 -> maxSize.
 */
function computePressureStrokeWidth(
  stroke: VectorStroke,
  pressure: number,
  minFloor: number,
  isCharcoal = false
): number {
  const p = Number.isFinite(pressure) ? Math.max(0, Math.min(1, pressure)) : 0.5;
  if (stroke.minSize !== undefined && stroke.maxSize !== undefined) {
    const minS = Math.max(0.5, stroke.minSize);
    const baseS = Math.max(minS, stroke.size);
    const maxS = Math.max(baseS, stroke.maxSize);
    const w =
      p <= 0.5
        ? minS + (baseS - minS) * (p * 2)
        : baseS + (maxS - baseS) * ((p - 0.5) * 2);
    return Math.max(0.5, w);
  }
  const safeP = Math.max(0.05, p);
  return isCharcoal
    ? Math.max(minFloor, stroke.size * (0.48 + Math.pow(safeP, 0.55) * 1.1))
    : Math.max(minFloor, stroke.size * (0.35 + Math.pow(safeP, 0.55) * 1.05));
}

/**
 * Draw a single variable-width or uniform-width vector stroke onto a 2D canvas context.
 */
export function drawVectorStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  overrideColor?: string,
  strokeBoost = 0
) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  if (stroke.brushType === 'charcoal') {
    if (strokeBoost > 0) {
      drawCharcoalStroke(
        ctx,
        {
          ...stroke,
          size: stroke.size + strokeBoost,
          minSize: stroke.minSize !== undefined ? stroke.minSize + strokeBoost * 0.6 : undefined,
          maxSize: stroke.maxSize !== undefined ? stroke.maxSize + strokeBoost : undefined,
        },
        overrideColor
      );
    } else {
      drawCharcoalStroke(ctx, stroke, overrideColor);
    }
    return;
  }

  const color = overrideColor || stroke.color;

  if (pts.length === 1) {
    const p = pts[0];
    const w =
      (stroke.pressureEnabled ? computePressureStrokeWidth(stroke, p.pressure, 1.6) : stroke.size) +
      strokeBoost;
    const r = Math.max(0.8, w / 2);
    ctx.save();
    if (stroke.pressureEnabled && p.opacity !== undefined && Number.isFinite(p.opacity)) {
      ctx.globalAlpha *= Math.max(0.02, Math.min(1, p.opacity));
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Uniform width path when pressure is disabled
  if (!stroke.pressureEnabled) {
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.size + strokeBoost;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    return;
  }

  // Pressure-sensitive variable-width & variable-opacity smooth quadratic Bézier segments
  ctx.save();
  const baseAlpha = ctx.globalAlpha;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const getWidth = (pressure: number) => computePressureStrokeWidth(stroke, pressure, 1.6) + strokeBoost;

  if (pts.length === 2) {
    const a = pts[0];
    const b = pts[1];
    if (Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(b.x) && Number.isFinite(b.y)) {
      ctx.lineWidth = getWidth((a.pressure + b.pressure) * 0.5);
      if (a.opacity !== undefined || b.opacity !== undefined) {
        const op = ((a.opacity ?? 1) + (b.opacity ?? 1)) * 0.5;
        ctx.globalAlpha = baseAlpha * Math.max(0.02, Math.min(1, op));
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  let prevMidX = pts[0].x;
  let prevMidY = pts[0].y;

  for (let i = 1; i < pts.length; i++) {
    const curr = pts[i];
    const next = i < pts.length - 1 ? pts[i + 1] : curr;
    if (!Number.isFinite(curr.x) || !Number.isFinite(curr.y) || !Number.isFinite(next.x) || !Number.isFinite(next.y)) {
      continue;
    }
    const midX = i < pts.length - 1 ? (curr.x + next.x) * 0.5 : curr.x;
    const midY = i < pts.length - 1 ? (curr.y + next.y) * 0.5 : curr.y;

    ctx.lineWidth = getWidth(curr.pressure);
    if (curr.opacity !== undefined && Number.isFinite(curr.opacity)) {
      ctx.globalAlpha = baseAlpha * Math.max(0.02, Math.min(1, curr.opacity));
    } else {
      ctx.globalAlpha = baseAlpha;
    }
    ctx.beginPath();
    ctx.moveTo(prevMidX, prevMidY);
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
    ctx.stroke();

    prevMidX = midX;
    prevMidY = midY;
  }
  ctx.restore();
}

/**
 * Ensure a polygon has consistent (clockwise) winding order so Canvas2D
 * `ctx.fill('nonzero')` ALWAYS produces a clean union with no holes or
 * overlapping alpha compounding regardless of stroke direction.
 */
export function ensureClockwise(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  if (pts.length < 3) return pts;
  let area2 = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area2 += a.x * b.y - b.x * a.y;
  }
  return area2 < 0 ? [...pts].reverse() : pts;
}

export function drawVectorFill(
  ctx: CanvasRenderingContext2D,
  fill: VectorFill,
  overrideColor?: string
) {
  const polyList = fill.polygons && fill.polygons.length > 0 ? fill.polygons : [fill.points];
  const validPolys = polyList.filter((pts) => pts.length >= 3);
  if (validPolys.length === 0) return;

  const baseColor = overrideColor || fill.color;
  const fillOpacity = fill.opacity !== undefined ? Math.max(0.02, Math.min(1, fill.opacity)) : 1;

  if (fill.gradient) {
    const { x1, y1, x2, y2, endColor } = fill.gradient;
    const grad = ctx.createLinearGradient(x1, y1, x2, y2);
    grad.addColorStop(0, hexToRgba(baseColor, fillOpacity));
    if (endColor && !overrideColor) {
      grad.addColorStop(1, hexToRgba(endColor, fillOpacity));
    } else {
      grad.addColorStop(1, hexToRgba(baseColor, 0));
    }
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = fillOpacity < 1 ? hexToRgba(baseColor, fillOpacity) : baseColor;
  }

  // Single beginPath + consistent winding + nonzero fill => pure union, zero overlapping darkness!
  ctx.beginPath();
  for (const rawPts of validPolys) {
    const pts = ensureClockwise(rawPts);
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
  }
  ctx.fill('nonzero');
}

/**
 * Render a list of VectorElements.
 * CRITICAL RULE: Fills ALWAYS render behind lines (strokes).
 */
export function drawVectorElements(
  ctx: CanvasRenderingContext2D,
  elements: VectorElement[],
  options?: {
    overrideColor?: string;
    alpha?: number;
    selectedIds?: Set<string>;
    /** Extra logical stroke width (world px) to keep lines legible on dense multi-column thumbnails */
    strokeBoost?: number;
  }
) {
  ctx.save();
  if (options?.alpha !== undefined) {
    ctx.globalAlpha = options.alpha;
  }

  // Pass 1: ALL Fills (always behind lines)
  for (const el of elements) {
    if (el.kind === 'fill') {
      drawVectorFill(ctx, el, options?.overrideColor);
    }
  }

  // Pass 2: ALL Strokes (always on top of fills)
  const boost = options?.strokeBoost || 0;
  for (const el of elements) {
    if (el.kind === 'stroke') {
      drawVectorStroke(ctx, el, options?.overrideColor, boost);
    }
  }

  // Optional selection highlight
  if (options?.selectedIds && options.selectedIds.size > 0) {
    const selected = elements.filter((e) => options.selectedIds!.has(e.id));
    if (selected.length > 0) {
      const bounds = getElementsBoundingBox(selected);
      if (bounds) {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 4;
        ctx.setLineDash([12, 8]);
        ctx.strokeRect(
          bounds.minX - 10,
          bounds.minY - 10,
          bounds.maxX - bounds.minX + 20,
          bounds.maxY - bounds.minY + 20
        );
        ctx.restore();
      }
    }
  }

  ctx.restore();
}

export function getElementsBoundingBox(elements: VectorElement[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let found = false;

  for (const el of elements) {
    if (el.kind === 'fill' && el.polygons && el.polygons.length > 0) {
      for (const poly of el.polygons) {
        for (const p of poly) {
          found = true;
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
      continue;
    }
    for (const p of el.points) {
      found = true;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }

  return found ? { minX, minY, maxX, maxY } : null;
}

/**
 * Hit-test a world point against vector elements for the Whole-Vector Eraser.
 * Checks strokes first (on top), then fills (behind). Returns the topmost hit element ID.
 */
export function hitTestVectorElement(
  elements: VectorElement[],
  x: number,
  y: number,
  tolerance = 14
): string | null {
  // Check strokes in reverse order (topmost first)
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (el.kind !== 'stroke') continue;
    const hitDist = Math.max(tolerance, el.size * 0.75);
    const pts = el.points;
    if (pts.length === 1) {
      if (Math.hypot(x - pts[0].x, y - pts[0].y) <= hitDist) return el.id;
      continue;
    }
    for (let j = 0; j < pts.length - 1; j++) {
      if (distToSegment(x, y, pts[j].x, pts[j].y, pts[j + 1].x, pts[j + 1].y) <= hitDist) {
        return el.id;
      }
    }
  }

  // Check fills in reverse order
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (el.kind !== 'fill') continue;
    const polys = el.polygons && el.polygons.length > 0 ? el.polygons : [el.points];
    for (const poly of polys) {
      if (pointInPolygon(x, y, poly)) {
        return el.id;
      }
    }
  }

  return null;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

/**
 * Find all element IDs that have any vertex inside, segment midpoint inside,
 * or segment crossing a lasso selection polygon.
 */
export function selectElementsInLasso(
  elements: VectorElement[],
  lasso: { x: number; y: number }[]
): Set<string> {
  const result = new Set<string>();
  if (lasso.length < 2) return result;
  const isPolygon = lasso.length >= 3;

  // Quick bounding box of lasso for fast rejection
  let lMinX = Infinity;
  let lMinY = Infinity;
  let lMaxX = -Infinity;
  let lMaxY = -Infinity;
  for (const lp of lasso) {
    if (lp.x < lMinX) lMinX = lp.x;
    if (lp.y < lMinY) lMinY = lp.y;
    if (lp.x > lMaxX) lMaxX = lp.x;
    if (lp.y > lMaxY) lMaxY = lp.y;
  }

  const lassoSegCount = isPolygon ? lasso.length : 1;

  const polylineHitsLasso = (pts: { x: number; y: number }[], closed: boolean): boolean => {
    if (isPolygon) {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p.x >= lMinX && p.x <= lMaxX && p.y >= lMinY && p.y <= lMaxY) {
          if (pointInPolygon(p.x, p.y, lasso)) return true;
        }
      }
    }
    const segCount = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const segMinX = Math.min(a.x, b.x);
      const segMaxX = Math.max(a.x, b.x);
      const segMinY = Math.min(a.y, b.y);
      const segMaxY = Math.max(a.y, b.y);
      if (segMaxX < lMinX || segMinX > lMaxX || segMaxY < lMinY || segMinY > lMaxY) continue;
      if (isPolygon && pointInPolygon((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, lasso)) return true;
      for (let j = 0; j < lassoSegCount; j++) {
        const c = lasso[j];
        const d = lasso[(j + 1) % lasso.length];
        if (segmentsIntersect(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)) return true;
      }
    }
    return false;
  };

  for (const el of elements) {
    if (el.kind === 'fill') {
      const polys = el.polygons && el.polygons.length > 0 ? el.polygons : [el.points];
      for (const poly of polys) {
        if (
          polylineHitsLasso(poly, true) ||
          (poly.length >= 3 && pointInPolygon(lasso[0].x, lasso[0].y, poly))
        ) {
          result.add(el.id);
          break;
        }
      }
      continue;
    }
    if (polylineHitsLasso(el.points, false)) {
      result.add(el.id);
    }
  }
  return result;
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function pointInPolygon(
  x: number,
  y: number,
  polygon: { x: number; y: number }[]
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Translate a cloned list of vector elements by (dx, dy) with fresh IDs.
 */
export function cloneVectorElements(
  elements: VectorElement[],
  idFactory: () => string,
  offsetX = 0,
  offsetY = 0
): VectorElement[] {
  return elements.map((el) => {
    if (el.kind === 'stroke') {
      return {
        ...el,
        id: idFactory(),
        points: el.points.map((p: VectorPoint) => ({
          x: p.x + offsetX,
          y: p.y + offsetY,
          pressure: p.pressure,
          ...(p.opacity !== undefined ? { opacity: p.opacity } : {}),
        })),
      };
    }
    return {
      ...el,
      id: idFactory(),
      points: el.points.map((p) => ({
        x: p.x + offsetX,
        y: p.y + offsetY,
      })),
      polygons: el.polygons
        ? el.polygons.map((poly) =>
            poly.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }))
          )
        : undefined,
      gradient: el.gradient
        ? {
            x1: el.gradient.x1 + offsetX,
            y1: el.gradient.y1 + offsetY,
            x2: el.gradient.x2 + offsetX,
            y2: el.gradient.y2 + offsetY,
            ...(el.gradient.endColor ? { endColor: el.gradient.endColor } : {}),
          }
        : undefined,
    };
  });
}

/**
 * Render a panel's vector artwork cropped cleanly to the active aspect ratio frame
 * onto an offscreen canvas (used for thumbnails, Miyazaki PDF export, and Blender export).
 */
export function renderPanelToCanvas(
  elements: VectorElement[],
  aspectRatio: number,
  pixelWidth: number,
  pixelHeight: number,
  backgroundColor = DEFAULT_CANVAS_BG
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext('2d')!;

  if (backgroundColor !== 'transparent') {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  }

  const frame = getFrameBounds(aspectRatio);
  const scaleX = pixelWidth / frame.width;
  const scaleY = pixelHeight / frame.height;

  ctx.save();
  ctx.translate(pixelWidth / 2, pixelHeight / 2);
  ctx.scale(scaleX, scaleY);
  drawVectorElements(ctx, elements);
  ctx.restore();

  return canvas;
}

/**
 * Trace the outer boundary contour of a binary flood-fill mask using Moore-Neighbor tracing.
 */
export function traceMaskOuterContour(
  mask: Uint8Array,
  w: number,
  h: number
): { x: number; y: number }[] {
  // Find topmost-leftmost filled pixel
  let startX = -1;
  let startY = -1;
  outer: for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[rowOff + x] === 1) {
        startX = x;
        startY = y;
        break outer;
      }
    }
  }
  if (startX === -1) return [];

  // 8-connected clockwise neighbor offsets starting from West (0:W, 1:NW, 2:N, 3:NE, 4:E, 5:SE, 6:S, 7:SW)
  const dx = [-1, -1, 0, 1, 1, 1, 0, -1];
  const dy = [0, -1, -1, -1, 0, 1, 1, 1];

  const contour: { x: number; y: number }[] = [{ x: startX, y: startY }];
  let cx = startX;
  let cy = startY;
  // Came from West (since startX, startY is leftmost on topmost row)
  let backDir = 0;
  const maxSteps = w * h * 2;

  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    for (let i = 1; i <= 8; i++) {
      const dir = (backDir + i) & 7;
      const nx = cx + dx[dir];
      const ny = cy + dy[dir];
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && mask[ny * w + nx] === 1) {
        cx = nx;
        cy = ny;
        // Backtrack direction is opposite of entry direction
        backDir = (dir + 4) & 7;
        found = true;
        break;
      }
    }
    if (!found) break;
    if (cx === startX && cy === startY && contour.length > 2) break;
    contour.push({ x: cx, y: cy });
  }

  return contour;
}

/**
 * Literal Vector Paint Bucket (flood-fill) tool:
 * Rasterizes visible linework onto an offscreen grid, flood-fills from (worldX, worldY),
 * traces the enclosed region's outer contour, and returns a clean simplified VectorFill
 * that tucks neatly behind lines.
 */
export function computeVectorPaintBucketFill(
  boundaryElements: VectorElement[],
  aspectRatio: number,
  worldX: number,
  worldY: number,
  color: string,
  opacity: number,
  id: string,
  gapSensitivity = 4
): VectorFill | null {
  if (typeof document === 'undefined') return null;
  const frame = getFrameBounds(aspectRatio);

  // Include a small overscan margin around the cinema frame
  const padX = frame.width * 0.08;
  const padY = frame.height * 0.08;
  const worldLeft = frame.left - padX;
  const worldTop = frame.top - padY;
  const worldW = frame.width + padX * 2;
  const worldH = frame.height + padY * 2;

  const gridW = 960;
  const gridH = Math.max(240, Math.round(gridW * (worldH / worldW)));
  const sx = gridW / worldW;
  const sy = gridH / worldH;

  const seedX = Math.round((worldX - worldLeft) * sx);
  const seedY = Math.round((worldY - worldTop) * sy);
  if (seedX < 1 || seedX >= gridW - 1 || seedY < 1 || seedY >= gridH - 1) return null;

  const canvas = document.createElement('canvas');
  canvas.width = gridW;
  canvas.height = gridH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  // Draw all visible strokes in solid black as flood-fill barriers
  ctx.save();
  ctx.scale(sx, sy);
  ctx.translate(-worldLeft, -worldTop);
  for (const el of boundaryElements) {
    if (el.kind === 'stroke') {
      drawVectorStroke(ctx, el, '#000000');
    }
  }
  // Draw cinema frame border so filling sky/ground inside the frame stops cleanly at the frame edge
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = Math.max(2, 2 / sx);
  ctx.strokeRect(frame.left, frame.top, frame.width, frame.height);
  ctx.restore();

  const img = ctx.getImageData(0, 0, gridW, gridH).data;
  const totalPx = gridW * gridH;
  const origBarrier = new Uint8Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    if (img[i * 4 + 3] > 128) origBarrier[i] = 1;
  }

  // If clicked directly on a stroke line, abort cleanly
  if (origBarrier[seedY * gridW + seedX] === 1) return null;

  const gapR = Math.max(0, Math.min(18, Math.round(gapSensitivity)));
  let activeBarrier = origBarrier;
  let actualSeedX = seedX;
  let actualSeedY = seedY;
  let usedGapClosing = false;

  if (gapR > 0) {
    // Fast 2-pass Chebyshev distance transform from origBarrier to seal gaps of width <= 2 * gapR
    const INF = 255;
    const dist = new Uint8Array(totalPx);
    for (let i = 0; i < totalPx; i++) {
      dist[i] = origBarrier[i] === 1 ? 0 : INF;
    }
    // Forward pass (top-left -> bottom-right)
    for (let y = 0; y < gridH; y++) {
      const ro = y * gridW;
      for (let x = 0; x < gridW; x++) {
        const idx = ro + x;
        let d = dist[idx];
        if (d === 0) continue;
        if (x > 0 && dist[idx - 1] + 1 < d) d = dist[idx - 1] + 1;
        if (y > 0) {
          const up = idx - gridW;
          if (dist[up] + 1 < d) d = dist[up] + 1;
          if (x > 0 && dist[up - 1] + 1 < d) d = dist[up - 1] + 1;
          if (x < gridW - 1 && dist[up + 1] + 1 < d) d = dist[up + 1] + 1;
        }
        dist[idx] = d;
      }
    }
    // Backward pass (bottom-right -> top-left)
    for (let y = gridH - 1; y >= 0; y--) {
      const ro = y * gridW;
      for (let x = gridW - 1; x >= 0; x--) {
        const idx = ro + x;
        let d = dist[idx];
        if (d === 0) continue;
        if (x < gridW - 1 && dist[idx + 1] + 1 < d) d = dist[idx + 1] + 1;
        if (y < gridH - 1) {
          const dn = idx + gridW;
          if (dist[dn] + 1 < d) d = dist[dn] + 1;
          if (x > 0 && dist[dn - 1] + 1 < d) d = dist[dn - 1] + 1;
          if (x < gridW - 1 && dist[dn + 1] + 1 < d) d = dist[dn + 1] + 1;
        }
        dist[idx] = d;
      }
    }

    const closedBarrier = new Uint8Array(totalPx);
    for (let i = 0; i < totalPx; i++) {
      if (dist[i] <= gapR) closedBarrier[i] = 1;
    }

    // If the seed clicked near a stroke (inside the temporary gap halo), nudge to nearest open core pixel
    if (closedBarrier[seedY * gridW + seedX] === 1) {
      let bestDist2 = Infinity;
      let foundX = -1;
      let foundY = -1;
      const searchR = gapR + 2;
      const minX = Math.max(1, seedX - searchR);
      const maxX = Math.min(gridW - 2, seedX + searchR);
      const minY = Math.max(1, seedY - searchR);
      const maxY = Math.min(gridH - 2, seedY + searchR);
      for (let y = minY; y <= maxY; y++) {
        const ro = y * gridW;
        for (let x = minX; x <= maxX; x++) {
          if (closedBarrier[ro + x] === 0) {
            const d2 = (x - seedX) * (x - seedX) + (y - seedY) * (y - seedY);
            if (d2 < bestDist2) {
              bestDist2 = d2;
              foundX = x;
              foundY = y;
            }
          }
        }
      }
      if (foundX >= 0) {
        actualSeedX = foundX;
        actualSeedY = foundY;
        activeBarrier = closedBarrier;
        usedGapClosing = true;
      }
      // If no open core pixel exists (very tiny enclosed shape), fall back cleanly to origBarrier
    } else {
      activeBarrier = closedBarrier;
      usedGapClosing = true;
    }
  }

  const isBarrier = (idx: number) => activeBarrier[idx] === 1;

  // Fast iterative scanline flood-fill
  const mask = new Uint8Array(totalPx);
  const stack: number[] = [actualSeedX, actualSeedY];
  let filledCount = 0;

  while (stack.length > 0) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    const rowOff = y * gridW;

    while (x >= 0 && !isBarrier(rowOff + x) && mask[rowOff + x] === 0) x--;
    x++;

    let spanAbove = false;
    let spanBelow = false;

    while (x < gridW && !isBarrier(rowOff + x) && mask[rowOff + x] === 0) {
      mask[rowOff + x] = 1;
      filledCount++;

      if (y > 0) {
        const upOpen = !isBarrier((y - 1) * gridW + x) && mask[(y - 1) * gridW + x] === 0;
        if (!spanAbove && upOpen) {
          stack.push(x, y - 1);
          spanAbove = true;
        } else if (spanAbove && !upOpen) {
          spanAbove = false;
        }
      }
      if (y < gridH - 1) {
        const downOpen = !isBarrier((y + 1) * gridW + x) && mask[(y + 1) * gridW + x] === 0;
        if (!spanBelow && downOpen) {
          stack.push(x, y + 1);
          spanBelow = true;
        } else if (spanBelow && !downOpen) {
          spanBelow = false;
        }
      }
      x++;
    }
  }

  if (filledCount < 12) return null;

  // If gap-closing dilated the barrier by gapR, expand the filled region back out by gapR steps
  // stopping strictly at origBarrier so the fill touches the original strokes with zero halo!
  let expandedMask = mask;
  if (usedGapClosing && gapR > 0) {
    const stepDist = new Int16Array(totalPx).fill(-1);
    const queue = new Int32Array(totalPx);
    let qHead = 0;
    let qTail = 0;

    for (let y = 1; y < gridH - 1; y++) {
      const ro = y * gridW;
      for (let x = 1; x < gridW - 1; x++) {
        const idx = ro + x;
        if (mask[idx] === 1) {
          stepDist[idx] = 0;
          // Only seed boundary pixels of mask into the expansion queue
          if (
            mask[idx - 1] === 0 ||
            mask[idx + 1] === 0 ||
            mask[idx - gridW] === 0 ||
            mask[idx + gridW] === 0
          ) {
            queue[qTail++] = idx;
          }
        }
      }
    }

    const dirs = [-1, 1, -gridW, gridW, -gridW - 1, -gridW + 1, gridW - 1, gridW + 1];
    while (qHead < qTail) {
      const idx = queue[qHead++];
      const d = stepDist[idx];
      if (d >= gapR) continue;
      const x = idx % gridW;
      const y = (idx - x) / gridW;
      if (x <= 0 || x >= gridW - 1 || y <= 0 || y >= gridH - 1) continue;
      for (let k = 0; k < 8; k++) {
        const nIdx = idx + dirs[k];
        if (stepDist[nIdx] === -1 && origBarrier[nIdx] === 0) {
          stepDist[nIdx] = d + 1;
          mask[nIdx] = 1;
          queue[qTail++] = nIdx;
        }
      }
    }
    expandedMask = mask;
  }

  // Single 1px 8-connected dilation on the 960px grid (~2 world units) tucks the fill neatly
  // underneath the center of ink lines WITHOUT bleeding outside the stroke!
  const dilated = new Uint8Array(expandedMask);
  for (let y = 1; y < gridH - 1; y++) {
    const ro = y * gridW;
    for (let x = 1; x < gridW - 1; x++) {
      if (expandedMask[ro + x] === 1) {
        dilated[ro - gridW + x - 1] = 1;
        dilated[ro - gridW + x] = 1;
        dilated[ro - gridW + x + 1] = 1;
        dilated[ro + x - 1] = 1;
        dilated[ro + x + 1] = 1;
        dilated[ro + gridW + x - 1] = 1;
        dilated[ro + gridW + x] = 1;
        dilated[ro + gridW + x + 1] = 1;
      }
    }
  }

  const contourPx = traceMaskOuterContour(dilated, gridW, gridH);
  if (contourPx.length < 3) return null;

  // Map to world coordinates and apply 2 light cyclic Laplacian smoothing passes to remove pixel staircases
  let worldContour = contourPx.map((p) => ({
    x: worldLeft + p.x / sx,
    y: worldTop + p.y / sy,
  }));

  if (worldContour.length >= 6) {
    for (let pass = 0; pass < 2; pass++) {
      const n = worldContour.length;
      const next = new Array<{ x: number; y: number }>(n);
      for (let i = 0; i < n; i++) {
        const prev = worldContour[(i - 1 + n) % n];
        const curr = worldContour[i];
        const nxt = worldContour[(i + 1) % n];
        next[i] = {
          x: curr.x * 0.5 + (prev.x + nxt.x) * 0.25,
          y: curr.y * 0.5 + (prev.y + nxt.y) * 0.25,
        };
      }
      worldContour = next;
    }
  }

  const simplified = simplifyPolygonPoints(worldContour, 0.9);
  if (simplified.length < 3) return null;

  return {
    id,
    kind: 'fill',
    points: simplified,
    color,
    opacity,
  };
}
