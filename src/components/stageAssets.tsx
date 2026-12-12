import React from 'react';
import { StageAssetInstance } from '../types';

export type StageAssetCategory = 'architecture' | 'furniture' | 'vehicles';

export interface StageAssetShadowEdge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Outward unit normal in local space (when present, used for back-face culling so top stays lit when light is above!) */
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
  /** Default physical height (0.25 low, 0.40 half-height furniture, 0.65 car, 0.92 full wall) */
  defaultHeight: number;
  /** Default bounding width/height in stage world units (used for selection box & preview viewBox) */
  width: number;
  height: number;
  /** Local shadow edges (in world units centered at 0,0) */
  shadowEdges?: StageAssetShadowEdge[];
  /** Local shadow circles (for round columns/trees/tables) */
  shadowCircles?: StageAssetShadowCircle[];
  /** Render crisp iconic architectural SVG centered at (0,0) */
  renderSvg: () => React.ReactNode;
  /** Render matching Canvas 2D version centered at (0,0) for 2x PNG export */
  renderCanvas: (ctx: CanvasRenderingContext2D) => void;
}

const FILL_ARCH = '#4a4a4a';
const FILL_FURN = '#686868';
const FILL_FURN_DARK = '#545454';
const FILL_FURN_LIGHT = '#7a7a7a';
const FILL_VEHICLE = '#626262';
const FILL_GLASS = '#3d3d3d';
const STROKE_MAIN = '#1b1b1b';
const STROKE_DETAIL = '#2c2c2c';

function boxShadowEdges(w: number, h: number): StageAssetShadowEdge[] {
  const hw = w / 2;
  const hh = h / 2;
  return [
    { ax: -hw, ay: -hh, bx: hw, by: -hh, nx: 0, ny: -1 }, // top
    { ax: hw, ay: -hh, bx: hw, by: hh, nx: 1, ny: 0 }, // right
    { ax: hw, ay: hh, bx: -hw, by: hh, nx: 0, ny: 1 }, // bottom
    { ax: -hw, ay: hh, bx: -hw, by: -hh, nx: -1, ny: 0 }, // left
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
  const rad = Math.min(r, w / 2, h / 2);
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

export const STAGE_ASSET_CATALOG: StageAssetDef[] = [
  // ==================== ARCHITECTURE / MODULAR ROOMS ====================
  {
    type: 'wall-straight',
    label: 'Wall',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 140,
    height: 14,
    shadowEdges: [{ ax: -70, ay: 0, bx: 70, by: 0 }],
    renderSvg: () => (
      <g>
        <rect x={-70} y={-5} width={140} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-70, -5, 140, 10);
      ctx.strokeRect(-70, -5, 140, 10);
    },
  },
  {
    type: 'wall-corner',
    label: 'Corner Wall',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 110,
    height: 110,
    shadowEdges: [
      { ax: -50, ay: -50, bx: 50, by: -50 },
      { ax: -50, ay: -50, bx: -50, by: 50 },
    ],
    renderSvg: () => (
      <g>
        <path
          d="M -55 -55 H 50 V -45 H -45 V 50 H -55 Z"
          fill={FILL_ARCH}
          stroke={STROKE_MAIN}
          strokeWidth={1.6}
        />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-55, -55);
      ctx.lineTo(50, -55);
      ctx.lineTo(50, -45);
      ctx.lineTo(-45, -45);
      ctx.lineTo(-45, 50);
      ctx.lineTo(-55, 50);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'wall-door',
    label: 'Doorway',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 140,
    height: 62,
    // Leaves the doorway opening clear so light spills through the doorway!
    shadowEdges: [
      { ax: -70, ay: 0, bx: -24, by: 0 },
      { ax: 24, ay: 0, bx: 70, by: 0 },
    ],
    renderSvg: () => (
      <g>
        <rect x={-70} y={-5} width={46} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
        <rect x={24} y={-5} width={46} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
        {/* Architectural 90° door leaf + swing arc */}
        <line x1={-24} y1={0} x2={-24} y2={44} stroke={STROKE_MAIN} strokeWidth={2.2} />
        <path
          d="M -24 44 A 44 44 0 0 0 20 0"
          fill="none"
          stroke={STROKE_DETAIL}
          strokeWidth={1.1}
          strokeDasharray="4 3"
        />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-70, -5, 46, 10);
      ctx.strokeRect(-70, -5, 46, 10);
      ctx.fillRect(24, -5, 46, 10);
      ctx.strokeRect(24, -5, 46, 10);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(-24, 44);
      ctx.stroke();
      ctx.save();
      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(-24, 0, 44, Math.PI / 2, 0, true);
      ctx.stroke();
      ctx.restore();
    },
  },
  {
    type: 'wall-window',
    label: 'Window Wall',
    category: 'architecture',
    defaultHeight: 0.92,
    width: 140,
    height: 16,
    // Leaves window glass open so exterior light beams through the window!
    shadowEdges: [
      { ax: -70, ay: 0, bx: -32, by: 0 },
      { ax: 32, ay: 0, bx: 70, by: 0 },
    ],
    renderSvg: () => (
      <g>
        <rect x={-70} y={-5} width={38} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
        <rect x={32} y={-5} width={38} height={10} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
        <rect x={-32} y={-3} width={64} height={6} fill="#9ca3af" fillOpacity={0.35} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <line x1={-32} y1={0} x2={32} y2={0} stroke={STROKE_MAIN} strokeWidth={1} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.fillRect(-70, -5, 38, 10);
      ctx.strokeRect(-70, -5, 38, 10);
      ctx.fillRect(32, -5, 38, 10);
      ctx.strokeRect(32, -5, 38, 10);
      ctx.fillStyle = 'rgba(156,163,175,0.35)';
      ctx.fillRect(-32, -3, 64, 6);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-32, -3, 64, 6);
    },
  },
  {
    type: 'pillar',
    label: 'Pillar',
    category: 'architecture',
    defaultHeight: 0.95,
    width: 30,
    height: 30,
    shadowCircles: [{ cx: 0, cy: 0, r: 12 }],
    renderSvg: () => (
      <g>
        <circle cx={0} cy={0} r={12} fill={FILL_ARCH} stroke={STROKE_MAIN} strokeWidth={1.6} />
        <circle cx={0} cy={0} r={4} fill="none" stroke={STROKE_DETAIL} strokeWidth={1} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_ARCH;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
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
    shadowEdges: boxShadowEdges(72, 110),
    renderSvg: () => (
      <g>
        <rect x={-36} y={-55} width={72} height={110} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.5} />
        {[-40, -24, -8, 8, 24, 40].map((y) => (
          <line key={y} x1={-36} y1={y} x2={36} y2={y} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        ))}
        <line x1={0} y1={42} x2={0} y2={-42} stroke={STROKE_MAIN} strokeWidth={1.4} />
        <polyline points="-7,-32 0,-42 7,-32" fill="none" stroke={STROKE_MAIN} strokeWidth={1.4} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      ctx.fillRect(-36, -55, 72, 110);
      ctx.strokeRect(-36, -55, 72, 110);
      ctx.strokeStyle = STROKE_DETAIL;
      ctx.lineWidth = 1.1;
      for (const y of [-40, -24, -8, 8, 24, 40]) {
        ctx.beginPath();
        ctx.moveTo(-36, y);
        ctx.lineTo(36, y);
        ctx.stroke();
      }
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 42);
      ctx.lineTo(0, -42);
      ctx.moveTo(-7, -32);
      ctx.lineTo(0, -42);
      ctx.lineTo(7, -32);
      ctx.stroke();
    },
  },

  // ==================== FURNITURE (HALF-HEIGHT) ====================
  {
    type: 'sofa-1',
    label: '1-Seat Chair',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 44,
    height: 40,
    shadowEdges: boxShadowEdges(44, 40),
    renderSvg: () => (
      <g>
        <rect x={-22} y={-20} width={44} height={40} rx={5} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.5} />
        {/* Backrest + armrests */}
        <rect x={-22} y={-20} width={44} height={10} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <rect x={-22} y={-12} width={8} height={32} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <rect x={14} y={-12} width={8} height={32} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      drawRoundedRectCanvas(ctx, -22, -20, 44, 40, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.lineWidth = 1.2;
      drawRoundedRectCanvas(ctx, -22, -20, 44, 10, 3);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, -22, -12, 8, 32, 3);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, 14, -12, 8, 32, 3);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'sofa-2',
    label: '2-Seat Sofa',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 78,
    height: 40,
    shadowEdges: boxShadowEdges(78, 40),
    renderSvg: () => (
      <g>
        <rect x={-39} y={-20} width={78} height={40} rx={5} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.5} />
        <line x1={0} y1={-10} x2={0} y2={20} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <rect x={-39} y={-20} width={78} height={10} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <rect x={-39} y={-12} width={8} height={32} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <rect x={31} y={-12} width={8} height={32} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      drawRoundedRectCanvas(ctx, -39, -20, 78, 40, 5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(0, 20);
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.lineWidth = 1.2;
      drawRoundedRectCanvas(ctx, -39, -20, 78, 10, 3);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, -39, -12, 8, 32, 3);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, 31, -12, 8, 32, 3);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'sofa-3',
    label: '3-Seat Sofa',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 112,
    height: 40,
    shadowEdges: boxShadowEdges(112, 40),
    renderSvg: () => (
      <g>
        <rect x={-56} y={-20} width={112} height={40} rx={5} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.5} />
        <line x1={-16} y1={-10} x2={-16} y2={20} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <line x1={16} y1={-10} x2={16} y2={20} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <rect x={-56} y={-20} width={112} height={10} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <rect x={-56} y={-12} width={8} height={32} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <rect x={48} y={-12} width={8} height={32} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      drawRoundedRectCanvas(ctx, -56, -20, 112, 40, 5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-16, -10);
      ctx.lineTo(-16, 20);
      ctx.moveTo(16, -10);
      ctx.lineTo(16, 20);
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.lineWidth = 1.2;
      drawRoundedRectCanvas(ctx, -56, -20, 112, 10, 3);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, -56, -12, 8, 32, 3);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, 48, -12, 8, 32, 3);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'sofa-sectional',
    label: 'L-Sectional',
    category: 'furniture',
    defaultHeight: 0.4,
    width: 116,
    height: 92,
    shadowEdges: [
      { ax: -58, ay: -46, bx: 58, by: -46, nx: 0, ny: -1 },
      { ax: 58, ay: -46, bx: 58, by: -6, nx: 1, ny: 0 },
      { ax: 58, ay: -6, bx: -18, by: -6, nx: 0, ny: 1 },
      { ax: -18, ay: -6, bx: -18, by: 46, nx: 1, ny: 0 },
      { ax: -18, ay: 46, bx: -58, by: 46, nx: 0, ny: 1 },
      { ax: -58, ay: 46, bx: -58, by: -46, nx: -1, ny: 0 },
    ],
    renderSvg: () => (
      <g>
        <path
          d="M -58 -46 H 58 V -6 H -18 V 46 H -58 Z"
          fill={FILL_FURN}
          stroke={STROKE_MAIN}
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
        {/* Backrests */}
        <path
          d="M -58 -46 H 58 V -36 H -48 V 46 H -58 Z"
          fill={FILL_FURN_DARK}
          stroke={STROKE_MAIN}
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
        <line x1={-18} y1={-36} x2={-18} y2={-6} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <line x1={20} y1={-36} x2={20} y2={-6} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <line x1={-48} y1={18} x2={-18} y2={18} stroke={STROKE_DETAIL} strokeWidth={1.1} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-58, -46);
      ctx.lineTo(58, -46);
      ctx.lineTo(58, -6);
      ctx.lineTo(-18, -6);
      ctx.lineTo(-18, 46);
      ctx.lineTo(-58, 46);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-58, -46);
      ctx.lineTo(58, -46);
      ctx.lineTo(58, -36);
      ctx.lineTo(-48, -36);
      ctx.lineTo(-48, 46);
      ctx.lineTo(-58, 46);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'tv-console',
    label: 'TV / Console',
    category: 'furniture',
    defaultHeight: 0.48,
    width: 90,
    height: 24,
    shadowEdges: boxShadowEdges(90, 24),
    renderSvg: () => (
      <g>
        <rect x={-45} y={-12} width={90} height={24} rx={2} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.4} />
        {/* Flatscreen TV slab */}
        <rect x={-34} y={-6} width={68} height={6} rx={1.5} fill="#181818" stroke="#0d0d0d" strokeWidth={1} />
        <rect x={-12} y={0} width={24} height={4} fill="#2e2e2e" />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.4;
      ctx.fillRect(-45, -12, 90, 24);
      ctx.strokeRect(-45, -12, 90, 24);
      ctx.fillStyle = '#181818';
      ctx.fillRect(-34, -6, 68, 6);
    },
  },
  {
    type: 'table-dining-5',
    label: 'Table + 5 Seats',
    category: 'furniture',
    defaultHeight: 0.36,
    width: 112,
    height: 76,
    shadowEdges: boxShadowEdges(84, 46),
    renderSvg: () => (
      <g>
        {/* 5 chairs tucked around table */}
        {[-24, 24].map((x) => (
          <React.Fragment key={x}>
            <rect x={x - 10} y={-36} width={20} height={12} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
            <rect x={x - 10} y={24} width={20} height={12} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
          </React.Fragment>
        ))}
        <rect x={-55} y={-10} width={12} height={20} rx={3} fill={FILL_FURN_DARK} stroke={STROKE_MAIN} strokeWidth={1.2} />
        {/* Main tabletop */}
        <rect x={-42} y={-23} width={84} height={46} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.6} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.2;
      for (const x of [-24, 24]) {
        drawRoundedRectCanvas(ctx, x - 10, -36, 20, 12, 3);
        ctx.fill();
        ctx.stroke();
        drawRoundedRectCanvas(ctx, x - 10, 24, 20, 12, 3);
        ctx.fill();
        ctx.stroke();
      }
      drawRoundedRectCanvas(ctx, -55, -10, 12, 20, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.lineWidth = 1.6;
      drawRoundedRectCanvas(ctx, -42, -23, 84, 46, 4);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'table-round-4',
    label: 'Round Table',
    category: 'furniture',
    defaultHeight: 0.36,
    width: 72,
    height: 72,
    shadowCircles: [{ cx: 0, cy: 0, r: 22 }],
    renderSvg: () => (
      <g>
        {[0, 90, 180, 270].map((deg) => (
          <rect
            key={deg}
            x={-9}
            y={-34}
            width={18}
            height={11}
            rx={3}
            transform={`rotate(${deg})`}
            fill={FILL_FURN_DARK}
            stroke={STROKE_MAIN}
            strokeWidth={1.2}
          />
        ))}
        <circle cx={0} cy={0} r={22} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.6} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN_DARK;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.2;
      for (const deg of [0, 90, 180, 270]) {
        ctx.save();
        ctx.rotate((deg * Math.PI) / 180);
        drawRoundedRectCanvas(ctx, -9, -34, 18, 11, 3);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'coffee-table',
    label: 'Coffee Table',
    category: 'furniture',
    defaultHeight: 0.25,
    width: 64,
    height: 34,
    shadowEdges: boxShadowEdges(64, 34),
    renderSvg: () => (
      <g>
        <rect x={-32} y={-17} width={64} height={34} rx={3} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.4} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.4;
      drawRoundedRectCanvas(ctx, -32, -17, 64, 34, 3);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'bed-queen',
    label: 'Bed',
    category: 'furniture',
    defaultHeight: 0.32,
    width: 78,
    height: 98,
    shadowEdges: boxShadowEdges(78, 98),
    renderSvg: () => (
      <g>
        <rect x={-39} y={-49} width={78} height={98} rx={4} fill={FILL_FURN} stroke={STROKE_MAIN} strokeWidth={1.5} />
        <rect x={-33} y={-43} width={28} height={18} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <rect x={5} y={-43} width={28} height={18} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <line x1={-39} y1={-16} x2={39} y2={-16} stroke={STROKE_DETAIL} strokeWidth={1.2} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.5;
      drawRoundedRectCanvas(ctx, -39, -49, 78, 98, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.lineWidth = 1.1;
      drawRoundedRectCanvas(ctx, -33, -43, 28, 18, 4);
      ctx.fill();
      ctx.stroke();
      drawRoundedRectCanvas(ctx, 5, -43, 28, 18, 4);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-39, -16);
      ctx.lineTo(39, -16);
      ctx.stroke();
    },
  },

  // ==================== VEHICLES (TOP-DOWN) ====================
  {
    type: 'vehicle-car',
    label: 'Car',
    category: 'vehicles',
    defaultHeight: 0.6,
    width: 118,
    height: 54,
    shadowEdges: boxShadowEdges(116, 52),
    renderSvg: () => (
      <g>
        {/* Body (pointing right -> +X) */}
        <rect x={-58} y={-26} width={116} height={52} rx={14} fill={FILL_VEHICLE} stroke={STROKE_MAIN} strokeWidth={1.8} />
        {/* Front windshield & rear window */}
        <path d="M 14 -20 L 30 -17 L 30 17 L 14 20 Z" fill={FILL_GLASS} stroke={STROKE_MAIN} strokeWidth={1.2} />
        <path d="M -36 -18 L -24 -20 L -24 20 L -36 18 Z" fill={FILL_GLASS} stroke={STROKE_MAIN} strokeWidth={1.2} />
        {/* Cabin roof */}
        <rect x={-24} y={-19} width={38} height={38} rx={4} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        {/* Headlights */}
        <rect x={53} y={-20} width={4} height={9} rx={1} fill="#e5e5e5" />
        <rect x={53} y={11} width={4} height={9} rx={1} fill="#e5e5e5" />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_VEHICLE;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.8;
      drawRoundedRectCanvas(ctx, -58, -26, 116, 52, 14);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_GLASS;
      ctx.fillRect(14, -19, 16, 38);
      ctx.fillRect(-36, -18, 12, 36);
      ctx.fillStyle = FILL_FURN_LIGHT;
      drawRoundedRectCanvas(ctx, -24, -19, 38, 38, 4);
      ctx.fill();
      ctx.stroke();
    },
  },
  {
    type: 'vehicle-truck',
    label: 'Truck',
    category: 'vehicles',
    defaultHeight: 0.78,
    width: 162,
    height: 64,
    shadowEdges: boxShadowEdges(160, 62),
    renderSvg: () => (
      <g>
        {/* Cargo box */}
        <rect x={-80} y={-31} width={114} height={62} rx={3} fill={FILL_FURN_LIGHT} stroke={STROKE_MAIN} strokeWidth={1.8} />
        {/* Cab */}
        <rect x={36} y={-28} width={44} height={56} rx={7} fill={FILL_VEHICLE} stroke={STROKE_MAIN} strokeWidth={1.8} />
        {/* Windshield */}
        <rect x={62} y={-23} width={12} height={46} rx={2} fill={FILL_GLASS} stroke={STROKE_MAIN} strokeWidth={1.2} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.8;
      drawRoundedRectCanvas(ctx, -80, -31, 114, 62, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_VEHICLE;
      drawRoundedRectCanvas(ctx, 36, -28, 44, 56, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_GLASS;
      ctx.fillRect(62, -23, 12, 46);
    },
  },
  {
    type: 'vehicle-bus',
    label: 'Bus',
    category: 'vehicles',
    defaultHeight: 0.85,
    width: 224,
    height: 66,
    shadowEdges: boxShadowEdges(222, 64),
    renderSvg: () => (
      <g>
        <rect x={-111} y={-32} width={222} height={64} rx={9} fill={FILL_VEHICLE} stroke={STROKE_MAIN} strokeWidth={1.8} />
        {/* Windshield */}
        <rect x={95} y={-26} width={11} height={52} rx={2} fill={FILL_GLASS} stroke={STROKE_MAIN} strokeWidth={1.2} />
        {/* Roof AC units */}
        <rect x={-70} y={-16} width={34} height={32} rx={3} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
        <rect x={14} y={-16} width={34} height={32} rx={3} fill={FILL_FURN_LIGHT} stroke={STROKE_DETAIL} strokeWidth={1.1} />
      </g>
    ),
    renderCanvas: (ctx) => {
      ctx.fillStyle = FILL_VEHICLE;
      ctx.strokeStyle = STROKE_MAIN;
      ctx.lineWidth = 1.8;
      drawRoundedRectCanvas(ctx, -111, -32, 222, 64, 9);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = FILL_GLASS;
      ctx.fillRect(95, -26, 11, 52);
      ctx.fillStyle = FILL_FURN_LIGHT;
      ctx.fillRect(-70, -16, 34, 32);
      ctx.fillRect(14, -16, 34, 32);
    },
  },
];

export const STAGE_ASSET_MAP = new Map<string, StageAssetDef>(
  STAGE_ASSET_CATALOG.map((def) => [def.type, def])
);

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
    // Rim / Backlight: little circle with a bright rim crescent + bar
    return (
      <g>
        <rect x={-16} y={-13} width={4.5} height={26} rx={1.5} fill={col} stroke="#141414" strokeWidth={1.3} />
        <line x1={-11.5} y1={-9} x2={-4} y2={-6} stroke={col} strokeWidth={1.1} strokeDasharray="2 2" opacity={0.7} />
        <line x1={-11.5} y1={9} x2={-4} y2={6} stroke={col} strokeWidth={1.1} strokeDasharray="2 2" opacity={0.7} />
        <circle cx={6} cy={0} r={9.5} fill="#262626" stroke="#141414" strokeWidth={1.5} />
        {/* Bright rim edge on the circle facing the bar */}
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
  // Fresnel Spot
  return (
    <g>
      <polygon points="2,-6 21,-16 21,16 2,6" fill={col} fillOpacity={0.24} />
      <polygon points="-15,-9 2,-5 2,5 -15,9" fill="#1f1f1f" stroke={col} strokeWidth={1.8} />
      <line x1={2} y1={-5} x2={2} y2={5} stroke={col} strokeWidth={2.5} />
    </g>
  );
}

export function getStageAssetDef(type: string): StageAssetDef | undefined {
  return STAGE_ASSET_MAP.get(type);
}

/**
 * Transform an asset's local shadow edges & circles into world space for stageLighting.ts.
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
  const cos = Math.cos(asset.angle);
  const sin = Math.sin(asset.angle);
  const sc = asset.scale || 1;

  const tx = (x: number, y: number) => asset.x + (x * cos - y * sin) * sc;
  const ty = (x: number, y: number) => asset.y + (x * sin + y * cos) * sc;

  const edges: StageAssetShadowEdge[] = (def.shadowEdges || []).map((e) => {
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

  const circles: StageAssetShadowCircle[] = (def.shadowCircles || []).map((c) => ({
    cx: tx(c.cx, c.cy),
    cy: ty(c.cx, c.cy),
    r: c.r * sc,
  }));

  return {
    height: asset.height ?? def.defaultHeight,
    edges,
    circles,
  };
}
