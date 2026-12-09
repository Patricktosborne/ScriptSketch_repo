import {
  DEFAULT_CANVAS_BG,
  getFrameBounds,
  VectorElement,
  VectorFill,
  VectorPoint,
  VectorStroke,
} from '../types';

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
  if (amount <= 0 || points.length < 3) return points;

  // Number of smoothing passes scales with slider (1..12)
  const passes = Math.max(1, Math.round(amount * 1.2));
  const weight = Math.min(0.45, 0.16 + amount * 0.025);

  let curr = points
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({
      x: p.x,
      y: p.y,
      pressure: Number.isFinite(p.pressure) && p.pressure > 0 ? p.pressure : 0.5,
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
      next.push({
        x: p.x + (avgX - p.x) * weight,
        y: p.y + (avgY - p.y) * weight,
        pressure: p.pressure + (avgP - p.pressure) * weight,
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

  return thinned;
}

/**
 * Smooth a closed lasso polygon using cyclic Chaikin corner-cutting + weighted averaging
 * so lasso & gradient shapes become silky smooth curves.
 */
export function smoothPolygonPoints(
  points: { x: number; y: number }[],
  amount: number
): { x: number; y: number }[] {
  if (amount <= 0 || points.length < 4) return points;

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

  return chaikin.length >= 3 ? chaikin : curr;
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

/**
 * Draw a soft, organic vector charcoal stroke (Moiré-free at all zoom levels).
 * Uses a continuous smooth soft under-stroke + jittered organic tooth grain so
 * there is no periodic dab spacing that can alias into Moiré patterns.
 */
function drawCharcoalStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  overrideColor?: string
) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  const color = overrideColor || stroke.color;
  const rand = seededRand(hashString(stroke.id));

  ctx.save();
  const baseAlpha = ctx.globalAlpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pass 1: Continuous soft under-body (eliminates periodic gaps & Moiré at every zoom level)
  ctx.strokeStyle = color;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) {
      continue;
    }
    const pa = stroke.pressureEnabled && Number.isFinite(a.pressure) ? Math.max(0.08, Math.min(1, a.pressure)) : 0.7;
    const pb = stroke.pressureEnabled && Number.isFinite(b.pressure) ? Math.max(0.08, Math.min(1, b.pressure)) : 0.7;
    const pMid = (pa + pb) * 0.5;
    const bodyWidth = Math.max(2.2, stroke.size * (0.45 + Math.pow(pMid, 0.55) * 1.05));

    // Soft outer halo
    ctx.globalAlpha = baseAlpha * (0.12 + pMid * 0.14);
    ctx.lineWidth = bodyWidth * 1.32;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    // Rich inner core
    ctx.globalAlpha = baseAlpha * (0.28 + pMid * 0.34);
    ctx.lineWidth = bodyWidth * 0.78;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // Pass 2: Jittered organic charcoal paper-tooth texture (aperiodic spacing = zero Moiré)
  ctx.fillStyle = color;
  let accum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const curr = pts[i];
    const next = pts[i + 1];
    if (!Number.isFinite(curr.x) || !Number.isFinite(curr.y) || !Number.isFinite(next.x) || !Number.isFinite(next.y)) {
      continue;
    }
    const segLen = Math.hypot(next.x - curr.x, next.y - curr.y);
    if (segLen < 0.01) continue;
    const p = stroke.pressureEnabled && Number.isFinite(curr.pressure)
      ? Math.max(0.08, Math.min(1, curr.pressure))
      : 0.7;
    const radius = Math.max(1.8, (stroke.size * (0.45 + Math.pow(p, 0.55) * 1.05)) / 2);

    // Aperiodic jittered spacing breaks up any regular frequency
    let cursor = accum;
    while (cursor < segLen) {
      const t = cursor / segLen;
      const x = curr.x + (next.x - curr.x) * t;
      const y = curr.y + (next.y - curr.y) * t;

      const angle = rand() * Math.PI * 2;
      const dist = Math.sqrt(rand()) * radius * 0.85;
      const gx = x + Math.cos(angle) * dist;
      const gy = y + Math.sin(angle) * dist;
      const gr = Math.max(0.9, radius * (0.18 + rand() * 0.24));
      ctx.globalAlpha = baseAlpha * (0.14 + p * 0.24) * (0.45 + rand() * 0.55);
      ctx.beginPath();
      ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.fill();

      cursor += Math.max(2.2, radius * (0.45 + rand() * 0.7));
    }
    accum = cursor - segLen;
  }

  ctx.restore();
}

/**
 * Draw a single variable-width or uniform-width vector stroke onto a 2D canvas context.
 */
export function drawVectorStroke(
  ctx: CanvasRenderingContext2D,
  stroke: VectorStroke,
  overrideColor?: string
) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  if (stroke.brushType === 'charcoal') {
    drawCharcoalStroke(ctx, stroke, overrideColor);
    return;
  }

  const color = overrideColor || stroke.color;

  if (pts.length === 1) {
    const p = pts[0];
    const r = Math.max(0.8, (stroke.size * (stroke.pressureEnabled ? 0.25 + p.pressure * 0.95 : 1)) / 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Uniform width path when pressure is disabled
  if (!stroke.pressureEnabled) {
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.size;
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

  // Pressure-sensitive variable-width smooth quadratic Bézier segments
  // Tuned with a fuller pressure curve (0.35 + p^0.55 * 1.05) so Apple Pencil & Wacom
  // produce consistent, confident line weights with zero stutter or faceting!
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const getWidth = (pressure: number) => {
    const p = Number.isFinite(pressure) ? Math.max(0.05, Math.min(1, pressure)) : 0.6;
    return Math.max(1.6, stroke.size * (0.35 + Math.pow(p, 0.55) * 1.05));
  };

  if (pts.length === 2) {
    const a = pts[0];
    const b = pts[1];
    if (Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(b.x) && Number.isFinite(b.y)) {
      ctx.lineWidth = getWidth((a.pressure + b.pressure) * 0.5);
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
    const { x1, y1, x2, y2 } = fill.gradient;
    const grad = ctx.createLinearGradient(x1, y1, x2, y2);
    grad.addColorStop(0, hexToRgba(baseColor, fillOpacity));
    grad.addColorStop(1, hexToRgba(baseColor, 0));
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
  for (const el of elements) {
    if (el.kind === 'stroke') {
      drawVectorStroke(ctx, el, options?.overrideColor);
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

/**
 * Find all element IDs that have any point inside a lasso selection polygon.
 */
export function selectElementsInLasso(
  elements: VectorElement[],
  lasso: { x: number; y: number }[]
): Set<string> {
  const result = new Set<string>();
  if (lasso.length < 3) return result;
  for (const el of elements) {
    if (el.kind === 'fill' && el.polygons && el.polygons.length > 0) {
      let matched = false;
      for (const poly of el.polygons) {
        for (const p of poly) {
          if (pointInPolygon(p.x, p.y, lasso)) {
            result.add(el.id);
            matched = true;
            break;
          }
        }
        if (matched) break;
      }
      continue;
    }
    for (const p of el.points) {
      if (pointInPolygon(p.x, p.y, lasso)) {
        result.add(el.id);
        break;
      }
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
