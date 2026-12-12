import React from 'react';
import { StageAssetInstance, StageWallOpening } from '../types';

export type StageAssetCategory = 'architecture' | 'furniture' | 'vehicles';

export interface StageAssetShadowEdge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Outward unit normal in local space (used for back-face culling so half-height tops stay lit!) */
  nx?: number;
  ny?: number;
}

export interface StageAssetShadowCircle {
  cx: number;
  cy: number;
  r: number;
}

export interface StageAssetDef {
  type: string;
  label: string;
  category: StageAssetCategory;
  /** Default physical 3D height (0.25 low, 0.40 half-height furniture, 0.60 car, 0.92 full wall) */
  defaultHeight: number;
  /** Default 2D width & depth in stage world units */
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
  /** Lock aspect or height? e.g. straight wall only extends width */
  lockDepth?: boolean;
  /** Default castShadow state when placed (defaults to true; e.g. Lamp sets false) */
  defaultCastShadow?: boolean;
  /** If true (Door / Window), can only be placed by dragging onto a Straight Wall */
  requiresWallHost?: boolean;
  /** Procedural shadow primitives for exact (w, h) */
  getShadows: (
    w: number,
    h: number,
    asset?: StageAssetInstance
  ) => {
    edges?: StageAssetShadowEdge[];
    circles?: StageAssetShadowCircle[];
  };
  /** Render crisp iconic architectural SVG centered at (0,0) for exact (w, h) at constant stroke weight */
  renderSvg: (w?: number, h?: number) => React.ReactNode;
  /** Render matching Canvas 2D version centered at (0,0) for exact (w, h) at constant stroke weight */
  renderCanvas: (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    asset?: StageAssetInstance
  ) => void;
}

const FILL_ARCH = '#4a4a4a';
const FILL_FURN = '#686868';
const FILL_FURN_DARK = '#545454';
const FILL_FURN_LIGHT = '#7a7a7a';
const FILL_VEHICLE = '#626262';
const FILL_INTERIOR = '#4d4d4d';
const FILL_GLASS = '#3d3d3d';
const STROKE_MAIN = '#1b1b1b';
const STROKE_DETAIL = '#2c2c2c';

function boxShadowEdges(w: number, h: number): StageAssetShadowEdge[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    { ax: -hw, ay: -hh, bx: hw, by: -hh, nx: 0, ny: -1 },
    { ax: hw, ay: -hh, bx: hw, by: hh, nx: 1, ny: 0 },
    { ax: hw, ay: hh, bx: -hw, by: hh, nx: 0, ny: 1 },
    { ax: -hw, ay: hh, bx: -hw, by: -hh, nx: -1, ny: 0 },
  ];
}

function drawRoundedRectCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/** Compute solid wall intervals along [-w/2, +w/2] after subtracting embedded doors & windows */
function computeWallSolidSegments(
  w: number,
  openings?: StageWallOpening[]
): { start: number; end: number }[] {
  const hw = w / 2;
  if (!openings || openings.length === 0) return [{ start: -hw, end: hw }];
  const sorted = [...openings]
    .map((o) => ({
      s: Math.max(-hw + 6, o.offset - o.width / 2),
      e: Math.min(hw - 6, o.offset + o.width / 2),
    }))
    .filter((o) => o.e > o.s + 4)
    .sort((a, b) => a.s - b.s);

  const segs: { start: number; end: number }[] = [];
  let cursor = -hw;
  for (const op of sorted) {
    if (op.s > cursor + 1) segs.push({ start: cursor, end: op.s });
    cursor = Math.max(cursor, op.e);
  }
  if (hw > cursor + 1) segs.push({ start: cursor, end: hw });
  return segs;
}

/** Shared procedural sofa renderer: dynamically adds cushions as width increases while keeping constant line weight */
function renderProceduralSofaSvg(w: number, h: number): React.ReactNode {
  const hw = w / 2;
  const hh = h / 2;
  const armW = Math.min(10, w * 0.17);
  const backH = Math.min(13, h * 0.27);
  const innerW = Math.max(16, w - armW * 2);
  const cushionCount = Math.max(1, Math.round(innerW / 42));
  const dividers: number[] = [];
  for (let i = 1; i < cushionCount; i++) {
    dividers.push(-hw + armW + (innerW * i) / cushionCount);
  }
  return (
    <g>
      <rect x={-hw} y={-hh} width={w} height={h} rx={6} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.6} />
      {dividers.map((x, idx) => (
        <line key={idx} x1={x} y1={-hh + backH} x2={x} y2={hh} stroke={STROKE_DETAIL} strokeWidth={1.2} />
      ))}
      <rect x={-hw} y={-hh} width={w} height={backH} rx={3.5} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.25} />
      <rect x={-hw} y={-hh + backH - 2} width={armW} height={h - backH + 2} rx={3.5} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.25} />
      <rect x={hw - armW} y={-hh + backH - 2} width={armW} height={h - backH + 2} rx={3.5} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.25} />
    </g>
  );
}

function renderProceduralSofaCanvas(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const hw = w / 2;
  const hh = h / 2;
  const armW = Math.min(10, w * 0.17);
  const backH = Math.min(13, h * 0.27);
  const innerW = Math.max(16, w - armW * 2);
  const cushionCount = Math.max(1, Math.round(innerW / 42));

  ctx.fillStyle = FILL_FURN;
  ctx.strokeStyle = STROKE_MAIN;
  ctx.lineWidth = 1.6;
  drawRoundedRectCanvas(ctx, -hw, -hh, w, h, 6);
  ctx.fill();
  ctx.stroke();

  // Procedural cushion seams
  ctx.strokeStyle = STROKE_DETAIL;
  ctx.lineWidth = 1.2;
  for (let i = 1; i < cushionCount; i++) {
    const x = -hw + armW + (innerW * i) / cushionCount;
    ctx.beginPath();
    ctx.moveTo(x, -hh + backH);
    ctx.lineTo(x, hh);
    ctx.stroke();
  }

  // Constant-thickness backrest & armrests
  ctx.fillStyle = FILL_FURN_DARK;
  ctx.strokeStyle = STROKE_MAIN;
  ctx.lineWidth = 1.25;
  drawRoundedRectCanvas(ctx, -hw, -hh, w, backH, 3.5);
  ctx.fill();
  ctx.stroke();
  drawRoundedRectCanvas(ctx, -hw, -hh + backH - 2, armW, h - backH + 2, 3.5);
  ctx.fill();
  ctx.stroke();
  drawRoundedRectCanvas(ctx, hw - armW, -hh + backH - 2, armW, h - backH + 2, 3.5);
  ctx.fill();
  ctx.stroke();
}

export const STAGE_ASSET_CATALOG: StageAssetDef[] = [
  // ==================== ARCHITECTURE / MODULAR ROOMS ====================
  {
    type: 'wall-straight',
    label: 'Wall',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 180,
    height: 12,
    minWidth: 28,
    minHeight: 10,
    lockDepth: true,
    getShadows: (w, _h, asset) => ({
      edges: computeWallSolidSegments(w, asset?.openings).map((s) => ({
        ax: s.start,
        ay: 0,
        bx: s.end,
        by: 0,
      })),
    }),
    renderSvg: (w = 180) => (
      <g>
        <rect x={-w / 2} y={-5} width={w} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
      </g>
    ),
    renderCanvas: (ctx, w, _h, asset) => {
      const segs = computeWallSolidSegments(w, asset?.openings);
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      for (const s of segs) {
        ctx.fillRect(s.start, -5, s.end - s.start, 10);
        ctx.strokeRect(s.start, -5, s.end - s.start, 10);
      }
      // Corner cap squares at both ends so snapped walls form seamless clean architectural joints!
      const hw = w / 2;
      ctx.fillStyle = FILL_ARCH;
      ctx.fillRect(-hw - 5, -5, 10, 10);
      ctx.fillRect(hw - 5, -5, 10, 10);

      // Render embedded doors & windows cleanly inside the wall!
      for (const op of asset?.openings || []) {
        const s = Math.max(-hw + 6, op.offset - op.width / 2);
        const e = Math.min(hw - 6, op.offset + op.width / 2);
        const ow = e - s;
        if (ow <= 6) continue;
        if (op.kind === 'window') {
          ctx.fillStyle = 'rgba(186, 230, 253, 0.35)';
          ctx.fillRect(s, -3, ow, 6);
          ctx.strokeStyle = STROKE_MAIN;
          ctx.lineWidth = 1.2;
          ctx.strokeRect(s, -3, ow, 6);
          ctx.beginPath();
          ctx.moveTo(s, 0);
          ctx.lineTo(e, 0);
          ctx.stroke();
        } else {
          // Embedded architectural door leaf + 90° swing arc (4-state flipState: 0=L/+Y, 1=R/+Y, 2=L/-Y, 3=R/-Y)
          const leafLen = Math.max(18, ow - 2);
          const flip = op.flipState ?? 0;
          const isRight = flip === 1 || flip === 3;
          const isBack = flip === 2 || flip === 3;
          const hingeX = isRight ? e : s;
          const leafEndY = isBack ? -leafLen : leafLen;
          const arcStart =
            flip === 0 ? 0 : flip === 1 ? Math.PI / 2 : flip === 2 ? -Math.PI / 2 : Math.PI;
          const arcEnd = arcStart + Math.PI / 2;

          ctx.strokeStyle = STROKE_MAIN;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(hingeX, 0);
          ctx.lineTo(hingeX, leafEndY);
          ctx.stroke();
          ctx.save();
          ctx.strokeStyle = STROKE_DETAIL;
          ctx.lineWidth = 1.1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(hingeX, 0, leafLen, arcStart, arcEnd, false);
          ctx.stroke();
          ctx.restore();
        }
      }
    },
  },
  {
    type: 'wall-corner',
    label: 'Corner Wall',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 110,
    height: 110,
    minWidth: 40,
    minHeight: 40,
    getShadows: (w, h) => ({
      edges: [
        { ax: -w / 2 + 5, ay: -h / 2 + 5, bx: w / 2, by: -h / 2 + 5 },
        { ax: -w / 2 + 5, ay: -h / 2 + 5, bx: -w / 2 + 5, by: h / 2 },
      ],
    }),
    renderSvg: (w = 110, h = 110) => {
      const hw = w / 2;
      const hh = h / 2;
      return (
        <g>
          <path
            d={`M ${-hw} ${-hh} H ${hw} V ${-hh + 10} H ${-hw + 10} V ${hh} H ${-hw} Z`}
            fill={FILL_ARCH}
            stroke={STROKE_MAIN}
            strokeWidth={1.6}
          />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-hw, -hh);
      ctx.lineTo(hw, -hh);
      ctx.lineTo(hw, -hh + 10);
      ctx.lineTo(-hw + 10, -hh + 10);
      ctx.lineTo(-hw + 10, hh);
      ctx.lineTo(-hw, hh);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'wall-door',
    label: 'Door (Wall)',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 140,
    height: 62,
    minWidth: 68,
    minHeight: 48,
    lockDepth: true,
    requiresWallHost: true,
    getShadows: (w) => {
      const hw = w / 2;
      const doorHalf = Math.min(24, w * 0.28);
      return {
        edges: [
          { ax: -hw, ay: 0, bx: -doorHalf, by: 0 },
          { ax: doorHalf, ay: 0, bx: hw, by: 0 },
        ],
      };
    },
    renderSvg: (w = 140) => {
      const hw = w / 2;
      const doorHalf = Math.min(24, w * 0.28);
      const sideW = Math.max(4, hw - doorHalf);
      const leafLen = doorHalf * 2 - 4;
      return (
        <g>
          <rect x={-hw} y={-5} width={sideW} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
          <rect x={doorHalf} y={-5} width={sideW} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
          <line x1={-doorHalf} y1={0} x2={-doorHalf} y2={leafLen} stroke={STROKE_MAIN} strokeWidth={2.2} />
          <path
            d={`M ${-doorHalf} ${leafLen} A ${leafLen} ${leafLen} 0 0 0 ${-doorHalf + leafLen} 0`}
            fill="none"
            stroke={STROKE_DETAIL}
            strokeWidth={1.1}
            strokeDasharray="4 3"
          />
        </g>
      );
    },
    renderCanvas: (ctx, w) => {
      const hw = w / 2;
      const doorHalf = Math.min(24, w * 0.28);
      const sideW = Math.max(4, hw - doorHalf);
      const leafLen = doorHalf * 2 - 4;
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-hw, -5, sideW, 10);
      ctx.strokeRect(-hw, -5, sideW, 10);
      ctx.fillRect(doorHalf, -5, sideW, 10);
      ctx.strokeRect(doorHalf, -5, sideW, 10);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-doorHalf, 0);
      ctx.lineTo(-doorHalf, leafLen);
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(-doorHalf, 0, leafLen, Math.PI / 2, 0, true);
      ctx.stroke();
      ctx.restore();
    },
  },
  {
    type: 'wall-window',
    label: 'Window (Wall)',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 140,
    height: 16,
    minWidth: 64,
    minHeight: 12,
    lockDepth: true,
    requiresWallHost: true,
    getShadows: (w) => {
      const hw = w / 2;
      const winHalf = Math.min(hw - 16, Math.max(20, w * 0.26));
      return {
        edges: [
          { ax: -hw, ay: 0, bx: -winHalf, by: 0 },
          { ax: winHalf, ay: 0, bx: hw, by: 0 },
        ],
      };
    },
    renderSvg: (w = 140) => {
      const hw = w / 2;
      const winHalf = Math.min(hw - 16, Math.max(20, w * 0.26));
      const sideW = Math.max(6, hw - winHalf);
      return (
        <g>
          <rect x={-hw} y={-5} width={sideW} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
          <rect x={winHalf} y={-5} width={sideW} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
          <rect x={-winHalf} y={-3} width={winHalf * 2} height={6} fill="#9ca3af" fillOpacity={0.35} stroke={STROKE_MAIN} strokeWidth={1.2} />
          <line x1={-winHalf} y1={0} x2={winHalf} y2={0} stroke={STROKE_MAIN} strokeWidth={1} />
        </g>
      );
    },
    renderCanvas: (ctx, w) => {
      const hw = w / 2;
      const winHalf = Math.min(hw - 16, Math.max(20, w * 0.26));
      const sideW = Math.max(6, hw - winHalf);
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-hw, -5, sideW, 10);
      ctx.strokeRect(-hw, -5, sideW, 10);
      ctx.fillRect(winHalf, -5, sideW, 10);
      ctx.strokeRect(winHalf, -5, sideW, 10);
      ctx.fillStyle = 'rgba(156,163,175,0.35)';
      ctx.fillRect(-winHalf, -3, winHalf * 2, 6);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-winHalf, -3, winHalf * 2, 6);
    },
  },
  {
    type: 'pillar',
    label: 'Pillar',
    category: 'architecture',
    defaultHeight: 0.95,
    width: 28,
    height: 28,
    minWidth: 14,
    minHeight: 14,
    getShadows: (w, h) => ({
      circles: [{ cx: 0, cy: 0, r: Math.max(6, Math.min(w, h) / 2 - 2) }],
    }),
    renderSvg: (w = 28, h = 28) => {
      const r = Math.max(6, Math.min(w, h) / 2 - 2);
      return (
        <g>
          <circle cx={0} cy={0} r={r} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
          <circle cx={0} cy={0} r={Math.max(2.5, r * 0.35)} fill="none" stroke={STROKE_DETAIL} strokeWidth={1} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const r = Math.max(6, Math.min(w, h) / 2 - 2);
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'stairs',
    label: 'Stairs',
    category: 'architecture',
    defaultHeight: 0.2,
    width: 72,
    height: 110,
    minWidth: 36,
    minHeight: 48,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w, h) }),
    renderSvg: (w = 72, h = 110) => {
      const hw = w / 2;
      const hh = h / 2;
      const stepCount = Math.max(3, Math.round(h / 16));
      const ys: number[] = [];
      for (let i = 1; i < stepCount; i++) ys.push(-hh + (h * i) / stepCount);
      return (
        <g>
          <rect x={-hw} y={-hh} width={w} height={h} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.5} />
          {ys.map((y, idx) => (
            <line key={idx} x1={-hw} y1={y} x2={hw} y2={y} stroke={STROKE_DETAIL} strokeWidth={1.1} />
          ))}
          <line x1={0} y1={hh - 12} x2={0} y2={-hh + 12} stroke={STROKE_MAIN} strokeWidth={1.4} />
          <polyline
            points={`-7,${-hh + 22} 0,${-hh + 12} 7,${-hh + 22}`}
            fill="none"
            stroke={STROKE_MAIN}
            strokeWidth={1.4}
          />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const stepCount = Math.max(3, Math.round(h / 16));
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      ctx.fillRect(-hw, -hh, w, h);
      ctx.strokeRect(-hw, -hh, w, h);
      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 1.1;
      for (let i = 1; i < stepCount; i++) {
        const y = -hh + (h * i) / stepCount;
        ctx.beginPath();
        ctx.moveTo(-hw, y);
        ctx.lineTo(hw, y);
        ctx.stroke();
      }
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, hh - 12);
      ctx.lineTo(0, -hh + 12);
      ctx.moveTo(-7, -hh + 22);
      ctx.lineTo(0, -hh + 12);
      ctx.lineTo(7, -hh + 22);
      ctx.stroke();
    },
  },

  // ==================== FURNITURE (PROCEDURAL HALF-HEIGHT, CHARACTER-SCALED) ====================
  {
    type: 'sofa-1',
    label: '1-Seat Chair',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 62,
    height: 54,
    minWidth: 42,
    minHeight: 40,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w, h) }),
    renderSvg: (w = 62, h = 54) => renderProceduralSofaSvg(w, h),
    renderCanvas: (ctx, w, h) => renderProceduralSofaCanvas(ctx, w, h),
  },
  {
    type: 'sofa-2',
    label: '2-Seat Sofa',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 106,
    height: 54,
    minWidth: 54,
    minHeight: 40,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w, h) }),
    renderSvg: (w = 106, h = 54) => renderProceduralSofaSvg(w, h),
    renderCanvas: (ctx, w, h) => renderProceduralSofaCanvas(ctx, w, h),
  },
  {
    type: 'sofa-3',
    label: '3-Seat Sofa',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 150,
    height: 54,
    minWidth: 54,
    minHeight: 40,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w, h) }),
    renderSvg: (w = 150, h = 54) => renderProceduralSofaSvg(w, h),
    renderCanvas: (ctx, w, h) => renderProceduralSofaCanvas(ctx, w, h),
  },
  {
    type: 'sofa-sectional',
    label: 'L-Sectional',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 156,
    height: 124,
    minWidth: 96,
    minHeight: 90,
    getShadows: (w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const armDepth = Math.min(54, Math.min(w, h) * 0.48);
      return {
        edges: [
          { ax: -hw, ay: -hh, bx: hw, by: -hh, nx: 0, ny: -1 },
          { ax: hw, ay: -hh, bx: hw, by: -hh + armDepth, nx: 1, ny: 0 },
          { ax: hw, ay: -hh + armDepth, bx: -hw + armDepth, by: -hh + armDepth, nx: 0, ny: 1 },
          { ax: -hw + armDepth, ay: -hh + armDepth, bx: -hw + armDepth, by: hh, nx: 1, ny: 0 },
          { ax: -hw + armDepth, ay: hh, bx: -hw, by: hh, nx: 0, ny: 1 },
          { ax: -hw, ay: hh, bx: -hw, by: -hh, nx: -1, ny: 0 },
        ],
      };
    },
    renderSvg: (w = 156, h = 124) => {
      const hw = w / 2;
      const hh = h / 2;
      const d = Math.min(54, Math.min(w, h) * 0.48);
      const back = 13;
      const horizLen = Math.max(14, w - d);
      const vertLen = Math.max(14, h - d);
      const hCushions = Math.max(1, Math.round(horizLen / 42));
      const vCushions = Math.max(1, Math.round(vertLen / 42));
      return (
        <g>
          <path
            d={`M ${-hw} ${-hh} H ${hw} V ${-hh + d} H ${-hw + d} V ${hh} H ${-hw} Z`}
            fill={FILL_FURN}
            stroke={STROKE_MAIN}
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
          <path
            d={`M ${-hw} ${-hh} H ${hw} V ${-hh + back} H ${-hw + back} V ${hh} H ${-hw} Z`}
            fill={FILL_FURN_DARK}
            stroke={STROKE_MAIN}
            strokeWidth={1.2}
            strokeLinejoin="round"
          />
          {/* Corner seam + procedural cushions along both arms */}
          <line x1={-hw + d} y1={-hh + back} x2={-hw + d} y2={-hh + d} stroke={STROKE_DETAIL} strokeWidth={1.15} />
          <line x1={-hw + back} y1={-hh + d} x2={-hw + d} y2={-hh + d} stroke={STROKE_DETAIL} strokeWidth={1.15} />
          {Array.from({ length: hCushions - 1 }, (_, i) => {
            const x = -hw + d + (horizLen * (i + 1)) / hCushions;
            return <line key={`hc-${i}`} x1={x} y1={-hh + back} x2={x} y2={-hh + d} stroke={STROKE_DETAIL} strokeWidth={1.15} />;
          })}
          {Array.from({ length: vCushions - 1 }, (_, i) => {
            const y = -hh + d + (vertLen * (i + 1)) / vCushions;
            return <line key={`vc-${i}`} x1={-hw + back} y1={y} x2={-hw + d} y2={y} stroke={STROKE_DETAIL} strokeWidth={1.15} />;
          })}
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const d = Math.min(54, Math.min(w, h) * 0.48);
      const back = 13;
      const horizLen = Math.max(14, w - d);
      const vertLen = Math.max(14, h - d);
      const hCushions = Math.max(1, Math.round(horizLen / 42));
      const vCushions = Math.max(1, Math.round(vertLen / 42));

      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-hw, -hh);
      ctx.lineTo(hw, -hh);
      ctx.lineTo(hw, -hh + d);
      ctx.lineTo(-hw + d, -hh + d);
      ctx.lineTo(-hw + d, hh);
      ctx.lineTo(-hw, hh);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = FILL_FURN_DARK;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-hw, -hh);
      ctx.lineTo(hw, -hh);
      ctx.lineTo(hw, -hh + back);
      ctx.lineTo(-hw + back, -hh + back);
      ctx.lineTo(-hw + back, hh);
      ctx.lineTo(-hw, hh);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(-hw + d, -hh + back);
      ctx.lineTo(-hw + d, -hh + d);
      ctx.moveTo(-hw + back, -hh + d);
      ctx.lineTo(-hw + d, -hh + d);
      for (let i = 1; i < hCushions; i++) {
        const x = -hw + d + (horizLen * i) / hCushions;
        ctx.moveTo(x, -hh + back);
        ctx.lineTo(x, -hh + d);
      }
      for (let i = 1; i < vCushions; i++) {
        const y = -hh + d + (vertLen * i) / vCushions;
        ctx.moveTo(-hw + back, y);
        ctx.lineTo(-hw + d, y);
      }
      ctx.stroke();
    },
  },
  {
    type: 'tv-console',
    label: 'TV / Console',
    category: 'furniture',
    defaultHeight: 0.48,
    width: 118,
    height: 32,
    minWidth: 56,
    minHeight: 20,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w, h) }),
    renderSvg: (w = 118, h = 32) => {
      const hw = w / 2;
      const hh = h / 2;
      const tvW = Math.max(30, w * 0.76);
      return (
        <g>
          <rect x={-hw} y={-hh} width={w} height={h} rx={2.5} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.5} />
          <rect x={-tvW / 2} y={-3.5} width={tvW} height={7} rx={1.5} fill="#181818" stroke="#0d0d0d" strokeWidth={1} />
          <rect x={-12} y={3.5} width={24} height={4} fill="#2e2e2e" />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const tvW = Math.max(30, w * 0.76);
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      ctx.fillRect(-hw, -hh, w, h);
      ctx.strokeRect(-hw, -hh, w, h);
      ctx.fillStyle = '#181818';
      ctx.fillRect(-tvW / 2, -3.5, tvW, 7);
    },
  },
  {
    type: 'table-dining-5',
    label: 'Table + Seats',
    category: 'furniture',
    defaultHeight: 0.36,
    width: 150,
    height: 104,
    minWidth: 86,
    minHeight: 74,
    getShadows: (w, h) => ({
      edges: boxShadowEdges(Math.max(48, w - 34), Math.max(38, h - 38)),
    }),
    renderSvg: (w = 150, h = 104) => {
      const tableW = Math.max(48, w - 34);
      const tableH = Math.max(38, h - 38);
      const thw = tableW / 2;
      const thh = tableH / 2;
      const sideSeats = Math.max(1, Math.round(tableW / 48));
      const xs = Array.from({ length: sideSeats }, (_, i) => -thw + (tableW * (i + 0.5)) / sideSeats);
      return (
        <g>
          {xs.map((x, idx) => (
            <React.Fragment key={idx}>
              <rect x={x - 13} y={-thh - 17} width={26} height={16} rx={4} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.25} />
              <rect x={x - 13} y={thh + 1} width={26} height={16} rx={4} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.25} />
            </React.Fragment>
          ))}
          <rect x={-thw - 17} y={-13} width={16} height={26} rx={4} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.25} />
          <rect x={-thw} y={-thh} width={tableW} height={tableH} rx={5} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.6} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const tableW = Math.max(48, w - 34);
      const tableH = Math.max(38, h - 38);
      const thw = tableW / 2;
      const thh = tableH / 2;
      const sideSeats = Math.max(1, Math.round(tableW / 48));

      ctx.fillStyle = FILL_FURN_DARK;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.25;
      for (let i = 0; i < sideSeats; i++) {
        const x = -thw + (tableW * (i + 0.5)) / sideSeats;
        drawRoundedRectCanvas(ctx, x - 13, -thh - 17, 26, 16, 4);
        ctx.fill();
        ctx.stroke();
        drawRoundedRectCanvas(ctx, x - 13, thh + 1, 26, 16, 4);
        ctx.fill();
        ctx.stroke();
      }
      drawRoundedRectCanvas(ctx, -thw - 17, -13, 16, 26, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.lineWidth = 1.6;
      drawRoundedRectCanvas(ctx, -thw, -thh, tableW, tableH, 5);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'table-round-4',
    label: 'Round Table',
    category: 'furniture',
    defaultHeight: 0.36,
    width: 98,
    height: 98,
    minWidth: 60,
    minHeight: 60,
    getShadows: (w, h) => ({
      circles: [{ cx: 0, cy: 0, r: Math.max(16, Math.min(w, h) / 2 - 18) }],
    }),
    renderSvg: (w = 98, h = 98) => {
      const r = Math.max(16, Math.min(w, h) / 2 - 18);
      const seats = Math.max(4, Math.min(8, Math.round((2 * Math.PI * r) / 44)));
      return (
        <g>
          {Array.from({ length: seats }, (_, i) => (i * 360) / seats).map((deg) => (
            <rect
              key={deg}
              x={-12}
              y={-r - 16}
              width={24}
              height={15}
              rx={4}
              transform={`rotate(${deg})`}
              fill={FILL_FURN_DARK}
              stroke={STROKE_MAIN}
              strokeWidth={1.25}
            />
          ))}
          <circle cx={0} cy={0} r={r} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.6} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const r = Math.max(16, Math.min(w, h) / 2 - 18);
      const seats = Math.max(4, Math.min(8, Math.round((2 * Math.PI * r) / 44)));
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.25;
      for (let i = 0; i < seats; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI * 2) / seats);
        drawRoundedRectCanvas(ctx, -12, -r - 16, 24, 15, 4);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'coffee-table',
    label: 'Coffee Table',
    category: 'furniture',
    defaultHeight: 0.25,
    width: 86,
    height: 46,
    minWidth: 36,
    minHeight: 26,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w, h) }),
    renderSvg: (w = 86, h = 46) => (
      <g>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.4} />
      </g>
    ),
    renderCanvas: (ctx, w, h) => {
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.4;
      drawRoundedRectCanvas(ctx, -w / 2, -h / 2, w, h, 4);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'bed-queen',
    label: 'Bed',
    category: 'furniture',
    defaultHeight: 0.32,
    width: 106,
    height: 132,
    minWidth: 56,
    minHeight: 84,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w, h) }),
    renderSvg: (w = 106, h = 132) => {
      const hw = w / 2;
      const hh = h / 2;
      const pillowCount = Math.max(1, Math.round((w - 14) / 46));
      const pad = 7;
      const gap = 6;
      const innerW = Math.max(20, w - pad * 2);
      const pillowW = Math.max(16, (innerW - gap * (pillowCount - 1)) / pillowCount);
      const foldY = -hh + Math.min(44, Math.max(34, h * 0.31));
      return (
        <g>
          <rect x={-hw} y={-hh} width={w} height={h} rx={5} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.5} />
          {Array.from({ length: pillowCount }, (_, i) => (
            <rect
              key={i}
              x={-hw + pad + i * (pillowW + gap)}
              y={-hh + 7}
              width={pillowW}
              height={22}
              rx={5}
              fill={FILL_FURN_LIGHT}
              stroke={STROKE_DETAIL}
              strokeWidth={1.15}
            />
          ))}
          <line x1={-hw} y1={foldY} x2={hw} y2={foldY} stroke={STROKE_DETAIL} strokeWidth={1.2} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const pillowCount = Math.max(1, Math.round((w - 14) / 46));
      const pad = 7;
      const gap = 6;
      const innerW = Math.max(20, w - pad * 2);
      const pillowW = Math.max(16, (innerW - gap * (pillowCount - 1)) / pillowCount);
      const foldY = -hh + Math.min(44, Math.max(34, h * 0.31));
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      drawRoundedRectCanvas(ctx, -hw, -hh, w, h, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 1.15;
      for (let i = 0; i < pillowCount; i++) {
        drawRoundedRectCanvas(ctx, -hw + pad + i * (pillowW + gap), -hh + 7, pillowW, 22, 5);
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-hw, foldY);
      ctx.lineTo(hw, foldY);
      ctx.stroke();
    },
  },
  {
    type: 'prop-lamp',
    label: 'Lamp',
    category: 'furniture',
    defaultHeight: 0.45,
    defaultCastShadow: false,
    width: 34,
    height: 34,
    minWidth: 20,
    minHeight: 20,
    // Lamp prop never casts shadows at all
    getShadows: () => ({}),
    renderSvg: (w = 34, h = 34) => {
      const r = Math.max(8, Math.min(w, h) * 0.5 - 1.5);
      const innerR = Math.max(3, r * 0.32);
      return (
        <g>
          <circle cx={0} cy={0} r={r} fill="#8a8577" stroke={STROKE_MAIN} strokeWidth={1.4} />
          <circle cx={0} cy={0} r={r * 0.72} fill="none" stroke={STROKE_DETAIL} strokeWidth={0.85} opacity={0.65} />
          <line x1={-r * 0.72} y1={0} x2={r * 0.72} y2={0} stroke={STROKE_DETAIL} strokeWidth={0.8} opacity={0.55} />
          <line x1={0} y1={-r * 0.72} x2={0} y2={r * 0.72} stroke={STROKE_DETAIL} strokeWidth={0.8} opacity={0.55} />
          <circle cx={0} cy={0} r={innerR} fill="#d6cfb8" stroke={STROKE_MAIN} strokeWidth={1.1} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const r = Math.max(8, Math.min(w, h) * 0.5 - 1.5);
      const innerR = Math.max(3, r * 0.32);
      ctx.fillStyle = '#8a8577';
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      ctx.moveTo(-r * 0.72, 0);
      ctx.lineTo(r * 0.72, 0);
      ctx.moveTo(0, -r * 0.72);
      ctx.lineTo(0, r * 0.72);
      ctx.stroke();

      ctx.fillStyle = '#d6cfb8';
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, 0, innerR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'prop-extra',
    label: 'Extra / Crowd',
    category: 'furniture',
    defaultHeight: 0.85,
    width: 34,
    height: 24,
    minWidth: 24,
    minHeight: 18,
    getShadows: (w, h) => ({
      circles: [{ cx: 0, cy: 0, r: Math.max(8, Math.min(w, h) * 0.45) }],
    }),
    renderSvg: (w = 34, h = 24) => {
      const rx = Math.max(9, w * 0.48);
      const ry = Math.max(6, h * 0.36);
      const headR = Math.max(5.5, Math.min(w, h) * 0.36);
      return (
        <g>
          {/* Top-down shoulders (neutral grey for non-speaking crowd/extra) */}
          <ellipse cx={0} cy={0} rx={rx} ry={ry} fill="#7d7d7d" stroke={STROKE_MAIN} strokeWidth={1.5} />
          {/* Subtle facing nose chevron pointing up (-Y) */}
          <polygon
            points={`0,${-headR - 4.5} ${-3.8},${-headR + 0.5} ${3.8},${-headR + 0.5}`}
            fill="#9e9e9e"
            stroke={STROKE_MAIN}
            strokeWidth={1.1}
          />
          {/* Head circle */}
          <circle cx={0} cy={0} r={headR} fill="#9a9a9a" stroke={STROKE_MAIN} strokeWidth={1.4} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const rx = Math.max(9, w * 0.48);
      const ry = Math.max(6, h * 0.36);
      const headR = Math.max(5.5, Math.min(w, h) * 0.36);
      // Shoulders
      ctx.fillStyle = '#7d7d7d';
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Facing nose chevron (-Y)
      ctx.fillStyle = '#9e9e9e';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, -headR - 4.5);
      ctx.lineTo(-3.8, -headR + 0.5);
      ctx.lineTo(3.8, -headR + 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Head
      ctx.fillStyle = '#9a9a9a';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, headR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    },
  },

  // ==================== VEHICLES (TOP-DOWN + INTERIOR, CHARACTER-SCALED) ====================
  {
    type: 'vehicle-car',
    label: 'Car',
    category: 'vehicles',
    defaultHeight: 0.6,
    width: 196,
    height: 92,
    minWidth: 112,
    minHeight: 58,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w - 2, h - 2) }),
    renderSvg: (w = 196, h = 92) => {
      const hw = w / 2;
      const hh = h / 2;
      const cabL = -hw * 0.42;
      const cabR = hw * 0.24;
      const cabH = Math.max(26, h - 22);
      return (
        <g>
          <rect x={-hw} y={-hh} width={w} height={h} rx={22} fill={FILL_VEHICLE} stroke={STROKE_MAIN} strokeWidth={1.8} />
          <path
            d={`M ${cabR} ${-cabH / 2 - 1} L ${cabR + Math.min(24, w * 0.14)} ${-cabH / 2 + 2} L ${cabR + Math.min(24, w * 0.14)} ${cabH / 2 - 2} L ${cabR} ${cabH / 2 + 1} Z`}
            fill={FILL_GLASS}
            stroke={STROKE_MAIN}
            strokeWidth={1.2}
          />
          <path
            d={`M ${cabL - Math.min(20, w * 0.11)} ${-cabH / 2 + 1} L ${cabL} ${-cabH / 2 - 1} L ${cabL} ${cabH / 2 + 1} L ${cabL - Math.min(20, w * 0.11)} ${cabH / 2 - 1} Z`}
            fill={FILL_GLASS}
            stroke={STROKE_MAIN}
            strokeWidth={1.2}
          />
          <rect x={cabL} y={-cabH / 2} width={cabR - cabL} height={cabH} rx={6} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
          <rect x={hw - 7} y={-hh + 10} width={6} height={13} rx={2} fill="#e5e5e5" />
          <rect x={hw - 7} y={hh - 23} width={6} height={13} rx={2} fill="#e5e5e5" />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const cabL = -hw * 0.42;
      const cabR = hw * 0.24;
      const cabH = Math.max(26, h - 22);
      ctx.fillStyle = FILL_VEHICLE;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.8;
      drawRoundedRectCanvas(ctx, -hw, -hh, w, h, 22);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_GLASS;
      ctx.fillRect(cabR, -cabH / 2, Math.min(24, w * 0.14), cabH);
      ctx.fillRect(cabL - Math.min(20, w * 0.11), -cabH / 2 + 1, Math.min(20, w * 0.11), cabH - 2);
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.lineWidth = 1.1;
      drawRoundedRectCanvas(ctx, cabL, -cabH / 2, cabR - cabL, cabH, 6);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'vehicle-car-interior',
    label: 'Car (Interior)',
    category: 'vehicles',
    defaultHeight: 0.45,
    width: 220,
    height: 106,
    minWidth: 146,
    minHeight: 78,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w - 2, h - 2) }),
    renderSvg: (w = 220, h = 106) => {
      const hw = w / 2;
      const hh = h / 2;
      const cabinL = -hw + 26;
      const cabinR = hw - 38;
      const cabinW = Math.max(76, cabinR - cabinL);
      const cabinH = Math.max(54, h - 16);
      const seatH = Math.max(22, cabinH * 0.39);
      const seatW = 30;
      const hasThirdRow = cabinW >= 186;
      const frontX = cabinR - 46;
      const rearX = cabinL + 10;
      const midX = (frontX + rearX) / 2 - 4;
      return (
        <g>
          <rect x={-hw} y={-hh} width={w} height={h} rx={23} fill={FILL_VEHICLE} stroke={STROKE_MAIN} strokeWidth={1.8} />
          <rect x={cabinL} y={-cabinH / 2} width={cabinW} height={cabinH} rx={8} fill={FILL_INTERIOR} stroke={STROKE_MAIN} strokeWidth={1.4} />
          {/* Dashboard & steering wheel */}
          <rect x={cabinR - 13} y={-cabinH / 2 + 4} width={12} height={cabinH - 8} rx={3} fill="#363636" stroke={STROKE_MAIN} strokeWidth={1.1} />
          <circle cx={cabinR - 19} cy={-cabinH * 0.26} r={8.5} fill="none" stroke="#d4d4d4" strokeWidth={1.9} />
          {/* Front bucket seats */}
          <rect x={frontX} y={-cabinH / 2 + 5} width={seatW} height={seatH} rx={6} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.3} />
          <rect x={frontX} y={cabinH / 2 - 5 - seatH} width={seatW} height={seatH} rx={6} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.3} />
          {/* Center console */}
          <rect x={frontX + 4} y={-5} width={22} height={10} rx={3} fill="#3a3a3a" stroke={STROKE_MAIN} strokeWidth={1} />
          {hasThirdRow && (
            <>
              <rect x={midX} y={-cabinH / 2 + 5} width={26} height={seatH} rx={5} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.3} />
              <rect x={midX} y={cabinH / 2 - 5 - seatH} width={26} height={seatH} rx={5} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.3} />
            </>
          )}
          {/* Rear bench seat (3 cushions) */}
          <rect x={rearX} y={-cabinH / 2 + 5} width={seatW} height={cabinH - 10} rx={6} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.3} />
          <line x1={rearX} y1={-cabinH / 6} x2={rearX + seatW} y2={-cabinH / 6} stroke={STROKE_DETAIL} strokeWidth={1.1} />
          <line x1={rearX} y1={cabinH / 6} x2={rearX + seatW} y2={cabinH / 6} stroke={STROKE_DETAIL} strokeWidth={1.1} />
          {/* Headlights */}
          <rect x={hw - 7} y={-hh + 11} width={6} height={13} rx={2} fill="#e5e5e5" />
          <rect x={hw - 7} y={hh - 24} width={6} height={13} rx={2} fill="#e5e5e5" />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const cabinL = -hw + 26;
      const cabinR = hw - 38;
      const cabinW = Math.max(76, cabinR - cabinL);
      const cabinH = Math.max(54, h - 16);
      const seatH = Math.max(22, cabinH * 0.39);
      const seatW = 30;
      const hasThirdRow = cabinW >= 186;
      const frontX = cabinR - 46;
      const rearX = cabinL + 10;
      const midX = (frontX + rearX) / 2 - 4;

      ctx.fillStyle = FILL_VEHICLE;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.8;
      drawRoundedRectCanvas(ctx, -hw, -hh, w, h, 23);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = FILL_INTERIOR;
      ctx.lineWidth = 1.4;
      drawRoundedRectCanvas(ctx, cabinL, -cabinH / 2, cabinW, cabinH, 8);
      ctx.fill();
      ctx.stroke();

      // Dashboard & steering wheel
      ctx.fillStyle = '#363636';
      ctx.lineWidth = 1.1;
      ctx.fillRect(cabinR - 13, -cabinH / 2 + 4, 12, cabinH - 8);
      ctx.strokeRect(cabinR - 13, -cabinH / 2 + 4, 12, cabinH - 8);
      ctx.strokeStyle = '#d4d4d4';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.arc(cabinR - 19, -cabinH * 0.26, 8.5, 0, Math.PI * 2);
      ctx.stroke();

      // Front bucket seats
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.3;
      drawRoundedRectCanvas(ctx, frontX, -cabinH / 2 + 5, seatW, seatH, 6);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, frontX, cabinH / 2 - 5 - seatH, seatW, seatH, 6);
      ctx.fill();
      ctx.stroke();

      if (hasThirdRow) {
        drawRoundedRectCanvas(ctx, midX, -cabinH / 2 + 5, 26, seatH, 5);
        ctx.fill();
        ctx.stroke();
        drawRoundedRectCanvas(ctx, midX, cabinH / 2 - 5 - seatH, 26, seatH, 5);
        ctx.fill();
        ctx.stroke();
      }

      // Rear bench
      drawRoundedRectCanvas(ctx, rearX, -cabinH / 2 + 5, seatW, cabinH - 10, 6);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(rearX, -cabinH / 6);
      ctx.lineTo(rearX + seatW, -cabinH / 6);
      ctx.moveTo(rearX, cabinH / 6);
      ctx.lineTo(rearX + seatW, cabinH / 6);
      ctx.stroke();
    },
  },
  {
    type: 'vehicle-truck',
    label: 'Truck',
    category: 'vehicles',
    defaultHeight: 0.78,
    width: 214,
    height: 86,
    minWidth: 136,
    minHeight: 58,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w - 2, h - 2) }),
    renderSvg: (w = 214, h = 86) => {
      const hw = w / 2;
      const hh = h / 2;
      const cabW = Math.min(60, w * 0.3);
      const cargoW = Math.max(54, w - cabW - 4);
      return (
        <g>
          <rect x={-hw} y={-hh} width={cargoW} height={h} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.8} />
          <rect x={-hw + cargoW + 2} y={-hh + 4} width={cabW} height={h - 8} rx={9} fill={FILL_VEHICLE} stroke={STROKE_MAIN} strokeWidth={1.8} />
          <rect x={hw - 20} y={-hh + 10} width={14} height={h - 20} rx={2.5} fill={FILL_GLASS} stroke={STROKE_MAIN} strokeWidth={1.2} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      const cabW = Math.min(60, w * 0.3);
      const cargoW = Math.max(54, w - cabW - 4);
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.8;
      drawRoundedRectCanvas(ctx, -hw, -hh, cargoW, h, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_VEHICLE;
      drawRoundedRectCanvas(ctx, -hw + cargoW + 2, -hh + 4, cabW, h - 8, 9);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_GLASS;
      ctx.fillRect(hw - 20, -hh + 10, 14, h - 20);
    },
  },
  {
    type: 'vehicle-bus',
    label: 'Bus',
    category: 'vehicles',
    defaultHeight: 0.85,
    width: 296,
    height: 88,
    minWidth: 170,
    minHeight: 62,
    getShadows: (w, h) => ({ edges: boxShadowEdges(w - 2, h - 2) }),
    renderSvg: (w = 296, h = 88) => {
      const hw = w / 2;
      const hh = h / 2;
      return (
        <g>
          <rect x={-hw} y={-hh} width={w} height={h} rx={11} fill={FILL_VEHICLE} stroke={STROKE_MAIN} strokeWidth={1.8} />
          <rect x={hw - 20} y={-hh + 8} width={14} height={h - 16} rx={2.5} fill={FILL_GLASS} stroke={STROKE_MAIN} strokeWidth={1.2} />
          <rect x={-hw * 0.62} y={-hh * 0.48} width={44} height={h * 0.48} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
          <rect x={hw * 0.12} y={-hh * 0.48} width={44} height={h * 0.48} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        </g>
      );
    },
    renderCanvas: (ctx, w, h) => {
      const hw = w / 2;
      const hh = h / 2;
      ctx.fillStyle = FILL_VEHICLE;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.8;
      drawRoundedRectCanvas(ctx, -hw, -hh, w, h, 11);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_GLASS;
      ctx.fillRect(hw - 20, -hh + 8, 14, h - 16);
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.fillRect(-hw * 0.62, -hh * 0.48, 44, h * 0.48);
      ctx.fillRect(hw * 0.12, -hh * 0.48, 44, h * 0.48);
    },
  },
];

export const STAGE_ASSET_MAP = new Map<string, StageAssetDef>(
  STAGE_ASSET_CATALOG.map((def) => [def.type, def])
);

export function getStageAssetDef(type: string): StageAssetDef | undefined {
  return STAGE_ASSET_MAP.get(type);
}

/** Resolve live procedural (w, h) for a placed StageAssetInstance (supports legacy scale fallback) */
export function getAssetDimensions(asset: StageAssetInstance, def?: StageAssetDef): { w: number; h: number } {
  const d = def || getStageAssetDef(asset.assetType);
  if (!d) return { w: 60, h: 40 };
  const sc = asset.scale || 1;
  return {
    w: Math.max(d.minWidth ?? 20, asset.w ?? d.width * sc),
    h: Math.max(d.minHeight ?? 12, d.lockDepth ? d.height : asset.h ?? d.height * sc),
  };
}

export interface DpLightPreset {
  id: string;
  label: string;
  subtitle: string;
  kind: 'point' | 'cone' | 'area';
  color: string;
  intensity: number;
  radius: number;
  height: number;
  coneAngle?: number;
  width?: number;
  sourceSize?: number;
  isRimOnly?: boolean;
}

export const DP_LIGHT_PRESETS: DpLightPreset[] = [
  {
    id: 'point',
    label: 'Practical / Point',
    subtitle: '360° point lamp / practical',
    kind: 'point',
    color: '#ffe0a3',
    intensity: 0.85,
    radius: 380,
    height: 0.85,
    sourceSize: 2,
  },
  {
    id: 'chinaball',
    label: 'China Ball',
    subtitle: '360° soft diffused globe',
    kind: 'point',
    color: '#ffe8bd',
    intensity: 0.85,
    radius: 440,
    height: 1.0,
    sourceSize: 52,
  },
  {
    id: 'fresnel',
    label: 'Fresnel Spot',
    subtitle: 'Crisp directional cone key',
    kind: 'cone',
    color: '#fff1d0',
    intensity: 0.9,
    radius: 560,
    height: 1.0,
    coneAngle: (48 * Math.PI) / 180,
    sourceSize: 6,
  },
  {
    id: 'area',
    label: 'Flat Softbox',
    subtitle: 'SkyPanel / 4×4 soft bank',
    kind: 'area',
    color: '#eef6ff',
    intensity: 0.85,
    radius: 460,
    height: 1.1,
    width: 140,
  },
  {
    id: 'hmi',
    label: 'HMI / Window',
    subtitle: 'High-output daylight beam',
    kind: 'cone',
    color: '#d8f0ff',
    intensity: 0.95,
    radius: 820,
    height: 1.85,
    coneAngle: (72 * Math.PI) / 180,
    sourceSize: 18,
  },
  {
    id: 'rim',
    label: 'Rim / Backlight',
    subtitle: 'Bright character edge rim only',
    kind: 'cone',
    color: '#bae6fd',
    intensity: 1.0,
    radius: 810,
    height: 1.05,
    coneAngle: (42 * Math.PI) / 180,
    sourceSize: 6,
    isRimOnly: true,
  },
  {
    id: 'tube',
    label: 'Astera Tube',
    subtitle: 'Linear practical LED tube',
    kind: 'area',
    color: '#fdba74',
    intensity: 0.8,
    radius: 340,
    height: 0.75,
    width: 110,
  },
];

/**
 * Iconic top-down SVG preview for each DP light preset (centered at 0,0 in a 64x48 viewBox).
 */
export function renderLightPresetIcon(preset: DpLightPreset): React.ReactNode {
  const col = preset.color;
  if (preset.isRimOnly) {
    return (
      <g>
        <rect x={-16} y={-13} width={4.5} height={26} rx={1.5} fill={col} stroke="#141414" strokeWidth={1.3} />
        <line x1={-11.5} y1={-9} x2={-4} y2={-6} stroke={col} strokeWidth={1.1} strokeDasharray="2 2" opacity={0.7} />
        <line x1={-11.5} y1={9} x2={-4} y2={6} stroke={col} strokeWidth={1.1} strokeDasharray="2 2" opacity={0.7} />
        <circle cx={6} cy={0} r={9.5} fill="#262626" stroke="#141414" strokeWidth={1.5} />
        <path d="M 3.5 -9 A 9.5 9.5 0 0 0 3.5 9" fill="none" stroke={col} strokeWidth={3.2} strokeLinecap="round" opacity={0.75} />
        <path d="M 1.5 -7 A 9.5 9.5 0 0 0 1.5 7" fill="none" stroke="#ffffff" strokeWidth={1.5} strokeLinecap="round" />
      </g>
    );
  }
  if (preset.id === 'chinaball') {
    return (
      <g>
        <circle cx={0} cy={0} r={17} fill={col} fillOpacity={0.22} stroke={col} strokeWidth={1.2} strokeDasharray="3 2.5" />
        <circle cx={0} cy={0} r={10} fill="rgba(22,22,22,0.72)" stroke={col} strokeWidth={1.8} />
        <circle cx={0} cy={0} r={4.5} fill={col} />
      </g>
    );
  }
  if (preset.kind === 'point') {
    return (
      <g>
        {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
          <line
            key={deg}
            x1={10}
            y1={0}
            x2={15.5}
            y2={0}
            transform={`rotate(${deg})`}
            stroke={col}
            strokeWidth={1.4}
            strokeLinecap="round"
            opacity={0.8}
          />
        ))}
        <circle cx={0} cy={0} r={7.5} fill="rgba(22,22,22,0.78)" stroke={col} strokeWidth={1.8} />
        <circle cx={0} cy={0} r={3.8} fill={col} />
      </g>
    );
  }
  if (preset.id === 'tube') {
    return (
      <g>
        <polygon points="-2,-16 18,-20 18,20 -2,16" fill={col} fillOpacity={0.2} />
        <rect x={-7} y={-16} width={5} height={32} rx={2.5} fill={col} stroke="#141414" strokeWidth={1.4} />
      </g>
    );
  }
  if (preset.kind === 'area') {
    return (
      <g>
        <polygon points="-1,-15 20,-21 20,21 -1,15" fill={col} fillOpacity={0.22} />
        <rect x={-11} y={-15} width={10} height={30} rx={2} fill="#1f1f1f" stroke={col} strokeWidth={1.8} />
        <line x1={-1} y1={-13} x2={-1} y2={13} stroke={col} strokeWidth={2.8} />
      </g>
    );
  }
  if (preset.id === 'hmi') {
    return (
      <g>
        <polygon points="0,-9 22,-20 22,20 0,9" fill={col} fillOpacity={0.25} />
        <rect x={-16} y={-9} width={16} height={18} rx={2} fill="#1f1f1f" stroke={col} strokeWidth={1.8} />
        <line x1={0} y1={-8} x2={0} y2={8} stroke="#ffffff" strokeWidth={2.4} />
      </g>
    );
  }
  return (
    <g>
      <polygon points="2,-6 21,-16 21,16 2,6" fill={col} fillOpacity={0.24} />
      <polygon points="-15,-9 2,-5 2,5 -15,9" fill="#1f1f1f" stroke={col} strokeWidth={1.8} />
      <line x1={2} y1={-5} x2={2} y2={5} stroke={col} strokeWidth={2.5} />
    </g>
  );
}

/**
 * Transform an asset's procedural shadow edges & circles at its live (w, h) into world space.
 */
export function getWorldAssetShadows(asset: StageAssetInstance): {
  height: number;
  edges: StageAssetShadowEdge[];
  circles: StageAssetShadowCircle[];
} {
  const def = getStageAssetDef(asset.assetType);
  if (!def || asset.castShadow === false) {
    return { height: asset.height, edges: [], circles: [] };
  }
  const { w, h } = getAssetDimensions(asset, def);
  const local = def.getShadows(w, h, asset);
  const cos = Math.cos(asset.angle);
  const sin = Math.sin(asset.angle);

  const tx = (x: number, y: number) => asset.x + (x * cos - y * sin);
  const ty = (x: number, y: number) => asset.y + (x * sin + y * cos);

  const edges: StageAssetShadowEdge[] = (local.edges || []).map((e) => {
    const out: StageAssetShadowEdge = {
      ax: tx(e.ax, e.ay),
      ay: ty(e.ax, e.ay),
      bx: tx(e.bx, e.by),
      by: ty(e.bx, e.by),
    };
    if (e.nx !== undefined && e.ny !== undefined) {
      out.nx = e.nx * cos - e.ny * sin;
      out.ny = e.nx * sin + e.ny * cos;
    }
    return out;
  });

  const circles: StageAssetShadowCircle[] = (local.circles || []).map((c) => ({
    cx: tx(c.cx, c.cy),
    cy: ty(c.cx, c.cy),
    r: c.r,
  }));

  return {
    height: asset.height ?? def.defaultHeight,
    edges,
    circles,
  };
}

// ==================== LIVE ARCHITECTURAL WALL SNAP, MERGE & DOOR/WINDOW EMBEDDING ====================

export function getWallEndpoints(wall: StageAssetInstance): {
  a: { x: number; y: number };
  b: { x: number; y: number };
  ux: number;
  uy: number;
  w: number;
} {
  const { w } = getAssetDimensions(wall);
  const ux = Math.cos(wall.angle);
  const uy = Math.sin(wall.angle);
  const hw = w * 0.5;
  return {
    a: { x: wall.x - ux * hw, y: wall.y - uy * hw },
    b: { x: wall.x + ux * hw, y: wall.y + uy * hw },
    ux,
    uy,
    w,
  };
}

/**
 * Find the closest `wall-straight` that a dragged door/window at (worldX, worldY) can embed into.
 */
export function findWallEmbedTarget(
  assets: StageAssetInstance[],
  worldX: number,
  worldY: number,
  excludeId?: string,
  maxPerpDist = 30
): { wall: StageAssetInstance; offset: number; worldSnapX: number; worldSnapY: number } | null {
  let best: { wall: StageAssetInstance; offset: number; worldSnapX: number; worldSnapY: number; dist: number } | null = null;
  for (const a of assets) {
    if (a.assetType !== 'wall-straight' || a.id === excludeId) continue;
    const { ux, uy, w } = getWallEndpoints(a);
    const dx = worldX - a.x;
    const dy = worldY - a.y;
    const along = dx * ux + dy * uy;
    const perp = Math.abs(-dx * uy + dy * ux);
    const margin = Math.min(20, w * 0.25);
    if (perp <= maxPerpDist && along >= -w * 0.5 + margin && along <= w * 0.5 - margin) {
      if (!best || perp < best.dist) {
        best = {
          wall: a,
          offset: Math.round(along),
          worldSnapX: a.x + ux * along,
          worldSnapY: a.y + uy * along,
          dist: perp,
        };
      }
    }
  }
  return best ? { wall: best.wall, offset: best.offset, worldSnapX: best.worldSnapX, worldSnapY: best.worldSnapY } : null;
}

/**
 * Live corner & T-junction snapping when moving or extending a `wall-straight`.
 * - If `fixedEnd` is omitted: translates the whole wall so either endpoint snaps to a neighbor wall corner/edge.
 * - If `fixedEnd` is `'a'` or `'b'`: keeps that endpoint anchored while snapping the moving endpoint (adjusting length & angle).
 */
export function snapWallToNeighbors(
  movingWall: StageAssetInstance,
  allAssets: StageAssetInstance[],
  snapDist = 18,
  fixedEnd?: 'a' | 'b'
): {
  x: number;
  y: number;
  w: number;
  angle: number;
  snappedPt: { x: number; y: number } | null;
} {
  const { a, b, w } = getWallEndpoints(movingWall);
  const others = allAssets.filter((other) => other.assetType === 'wall-straight' && other.id !== movingWall.id);
  if (others.length === 0) {
    return { x: movingWall.x, y: movingWall.y, w, angle: movingWall.angle, snappedPt: null };
  }

  // Collect candidate snap points (endpoints of all other walls)
  const findNearestTarget = (px: number, py: number): { x: number; y: number; d: number } | null => {
    let best: { x: number; y: number; d: number } | null = null;
    for (const o of others) {
      const ep = getWallEndpoints(o);
      // Endpoint A & B (highest priority — give tiny bonus so corners prefer endpoints over mid-wall)
      for (const cand of [ep.a, ep.b]) {
        const d = Math.hypot(cand.x - px, cand.y - py);
        if (d <= snapDist && (!best || d < best.d)) {
          best = { x: cand.x, y: cand.y, d };
        }
      }
      // T-junction projection onto other wall segment
      const dx = px - o.x;
      const dy = py - o.y;
      const along = Math.max(-ep.w * 0.5, Math.min(ep.w * 0.5, dx * ep.ux + dy * ep.uy));
      const projX = o.x + ep.ux * along;
      const projY = o.y + ep.uy * along;
      const dSeg = Math.hypot(projX - px, projY - py);
      if (dSeg <= snapDist * 0.8 && (!best || dSeg + 3 < best.d)) {
        best = { x: projX, y: projY, d: dSeg + 3 };
      }
    }
    return best;
  };

  if (fixedEnd === 'a' || fixedEnd === 'b') {
    const anchor = fixedEnd === 'a' ? a : b;
    const moving = fixedEnd === 'a' ? b : a;
    const hit = findNearestTarget(moving.x, moving.y);
    if (!hit) {
      return { x: movingWall.x, y: movingWall.y, w, angle: movingWall.angle, snappedPt: null };
    }
    const newA = fixedEnd === 'a' ? anchor : { x: hit.x, y: hit.y };
    const newB = fixedEnd === 'a' ? { x: hit.x, y: hit.y } : anchor;
    const newW = Math.max(40, Math.round(Math.hypot(newB.x - newA.x, newB.y - newA.y)));
    const newAngle = Math.atan2(newB.y - newA.y, newB.x - newA.x);
    return {
      x: Math.round((newA.x + newB.x) * 0.5),
      y: Math.round((newA.y + newB.y) * 0.5),
      w: newW,
      angle: newAngle,
      snappedPt: { x: hit.x, y: hit.y },
    };
  }

  // Whole-wall move: snap whichever endpoint is closer to a neighbor corner
  const hitA = findNearestTarget(a.x, a.y);
  const hitB = findNearestTarget(b.x, b.y);
  const chosen =
    hitA && (!hitB || hitA.d <= hitB.d)
      ? { src: a, dst: hitA }
      : hitB
      ? { src: b, dst: hitB }
      : null;

  if (!chosen) {
    return { x: movingWall.x, y: movingWall.y, w, angle: movingWall.angle, snappedPt: null };
  }

  const dx = chosen.dst.x - chosen.src.x;
  const dy = chosen.dst.y - chosen.src.y;
  return {
    x: Math.round(movingWall.x + dx),
    y: Math.round(movingWall.y + dy),
    w,
    angle: movingWall.angle,
    snappedPt: { x: chosen.dst.x, y: chosen.dst.y },
  };
}

/**
 * When two collinear `wall-straight` segments meet end-to-end (within 20px and 12°),
 * merge them into a single continuous wall while preserving all embedded doors & windows.
 */
export function mergeCollinearWalls(
  wallId: string,
  allAssets: StageAssetInstance[],
  maxGap = 20,
  maxAngleDeg = 12
): { assets: StageAssetInstance[]; mergedId: string; didMerge: boolean } {
  let list = [...allAssets];
  let currentId = wallId;
  let didMerge = false;
  const minAbsDot = Math.cos((maxAngleDeg * Math.PI) / 180);

  let keepChecking = true;
  while (keepChecking) {
    keepChecking = false;
    const cur = list.find((a) => a.id === currentId);
    if (!cur || cur.assetType !== 'wall-straight') break;
    const ep1 = getWallEndpoints(cur);

    for (const other of list) {
      if (other.id === cur.id || other.assetType !== 'wall-straight') continue;
      const ep2 = getWallEndpoints(other);
      const dot = Math.abs(ep1.ux * ep2.ux + ep1.uy * ep2.uy);
      if (dot < minAbsDot) continue;

      // Check if any pair of endpoints meet within maxGap
      const pairs = [
        Math.hypot(ep1.a.x - ep2.a.x, ep1.a.y - ep2.a.y),
        Math.hypot(ep1.a.x - ep2.b.x, ep1.a.y - ep2.b.y),
        Math.hypot(ep1.b.x - ep2.a.x, ep1.b.y - ep2.a.y),
        Math.hypot(ep1.b.x - ep2.b.x, ep1.b.y - ep2.b.y),
      ];
      if (Math.min(...pairs) > maxGap) continue;

      // Project all 4 endpoints onto cur's axis to find the combined span
      const pts = [ep1.a, ep1.b, ep2.a, ep2.b];
      let minT = Infinity;
      let maxT = -Infinity;
      for (const p of pts) {
        const t = (p.x - cur.x) * ep1.ux + (p.y - cur.y) * ep1.uy;
        if (t < minT) minT = t;
        if (t > maxT) maxT = t;
      }
      const midT = (minT + maxT) * 0.5;
      const newX = Math.round(cur.x + ep1.ux * midT);
      const newY = Math.round(cur.y + ep1.uy * midT);
      const newW = Math.max(40, Math.round(maxT - minT));

      // Re-project openings from both walls onto the new merged wall center
      const combinedOpenings = [
        ...(cur.openings || []).map((op) => {
          const wx = cur.x + ep1.ux * op.offset;
          const wy = cur.y + ep1.uy * op.offset;
          return {
            ...op,
            offset: Math.round((wx - newX) * ep1.ux + (wy - newY) * ep1.uy),
          };
        }),
        ...(other.openings || []).map((op) => {
          const wx = other.x + ep2.ux * op.offset;
          const wy = other.y + ep2.uy * op.offset;
          return {
            ...op,
            offset: Math.round((wx - newX) * ep1.ux + (wy - newY) * ep1.uy),
          };
        }),
      ];

      const merged: StageAssetInstance = {
        ...cur,
        x: newX,
        y: newY,
        w: newW,
        scale: 1,
        openings: combinedOpenings.length > 0 ? combinedOpenings : undefined,
      };
      list = list.filter((a) => a.id !== other.id).map((a) => (a.id === cur.id ? merged : a));
      didMerge = true;
      keepChecking = true;
      break;
    }
  }

  return { assets: list, mergedId: currentId, didMerge };
}
