import React, { useRef, useState } from 'react';
import {
  DEFAULT_OPACITY_PRESSURE_CURVE,
  DEFAULT_PRESSURE_CURVE,
  DEFAULT_SIZE_PRESSURE_CURVE,
  PressureCurve,
} from '../types';

interface PressureCurveEditorProps {
  enabled: boolean;
  /** When true (Charcoal/Brush), show dual Opacity + Size curve tabs; when false (Pen), show single Size curve */
  dualMode?: boolean;
  sizeCurve: PressureCurve;
  opacityCurve?: PressureCurve;
  onChangeSizeCurve: (next: PressureCurve) => void;
  onChangeOpacityCurve?: (next: PressureCurve) => void;
}

const PRESETS: { id: string; label: string; curve: PressureCurve }[] = [
  {
    id: 'flat',
    label: 'Flat',
    curve: { x1: 0.33, y1: 0.5, x2: 0.67, y2: 0.5, minOutput: 0.5, maxOutput: 0.5 },
  },
  {
    id: 'linear',
    label: 'Linear',
    curve: { x1: 0.33, y1: 0.33, x2: 0.67, y2: 0.67, minOutput: 0, maxOutput: 1 },
  },
  {
    id: 'soft',
    label: 'Soft',
    curve: { x1: 0.15, y1: 0.55, x2: 0.45, y2: 0.9, minOutput: 0, maxOutput: 1 },
  },
  {
    id: 'firm',
    label: 'Firm',
    curve: { x1: 0.55, y1: 0.1, x2: 0.85, y2: 0.45, minOutput: 0, maxOutput: 1 },
  },
  {
    id: 's-curve',
    label: 'S-Curve',
    curve: { x1: 0.45, y1: 0.08, x2: 0.55, y2: 0.92, minOutput: 0, maxOutput: 1 },
  },
];

const W = 196;
const H = 148;
const PAD = 12;
const INNER_W = W - PAD * 2;
const INNER_H = H - PAD * 2;

function toSvgX(nx: number): number {
  return PAD + nx * INNER_W;
}

function toSvgY(ny: number): number {
  return PAD + (1 - ny) * INNER_H;
}

function isFlatCurve(c: PressureCurve): boolean {
  const minOut = c.minOutput ?? 0;
  const maxOut = c.maxOutput ?? 1;
  return Math.abs(maxOut - minOut) < 0.01;
}

export const PressureCurveEditor: React.FC<PressureCurveEditorProps> = ({
  enabled,
  dualMode = false,
  sizeCurve,
  opacityCurve = DEFAULT_OPACITY_PRESSURE_CURVE,
  onChangeSizeCurve,
  onChangeOpacityCurve,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const [activeTab, setActiveTab] = useState<'opacity' | 'size'>(dualMode ? 'opacity' : 'size');
  const [draggingHandle, setDraggingHandle] = useState<'p1' | 'p2' | null>(null);

  const effectiveTab: 'opacity' | 'size' = dualMode ? activeTab : 'size';
  const curve = effectiveTab === 'size' ? sizeCurve : opacityCurve;
  const onChangeCurve =
    effectiveTab === 'size' ? onChangeSizeCurve : onChangeOpacityCurve || onChangeSizeCurve;

  const minOut = curve.minOutput ?? 0;
  const maxOut = curve.maxOutput ?? 1;

  const clientToNormalized = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5 };
    const rect = svg.getBoundingClientRect();
    const sx = ((clientX - rect.left) / Math.max(1, rect.width)) * W;
    const sy = ((clientY - rect.top) / Math.max(1, rect.height)) * H;
    const nx = Math.max(0.02, Math.min(0.98, (sx - PAD) / INNER_W));
    const ny = Math.max(0, Math.min(1, 1 - (sy - PAD) / INNER_H));
    return {
      x: Math.round(nx * 100) / 100,
      y: Math.round(ny * 100) / 100,
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!enabled) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = clientToNormalized(e.clientX, e.clientY);
    // If curve is currently Flat and user drags on the graph, unlock Min/Max so dragging immediately shapes the curve!
    const baseCurve = isFlatCurve(curve)
      ? {
          ...curve,
          minOutput: effectiveTab === 'opacity' ? 0.12 : 0,
          maxOutput: 1,
        }
      : curve;
    const d1 = Math.hypot(x - baseCurve.x1, y - baseCurve.y1);
    const d2 = Math.hypot(x - baseCurve.x2, y - baseCurve.y2);
    const target: 'p1' | 'p2' = d1 <= d2 ? 'p1' : 'p2';
    setDraggingHandle(target);
    if (target === 'p1') {
      onChangeCurve({ ...baseCurve, x1: x, y1: y });
    } else {
      onChangeCurve({ ...baseCurve, x2: x, y2: y });
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingHandle || !enabled) return;
    e.stopPropagation();
    const { x, y } = clientToNormalized(e.clientX, e.clientY);
    if (draggingHandle === 'p1') {
      onChangeCurve({ ...curve, x1: x, y1: y });
    } else {
      onChangeCurve({ ...curve, x2: x, y2: y });
    }
  };

  const handleSvgPointerUp = () => {
    setDraggingHandle(null);
  };

  // Visual Bézier path mapped into [minOut, maxOut] so the graph matches the actual output
  const mapY = (ny: number) => minOut + ny * (maxOut - minOut);
  const startX = toSvgX(0);
  const startY = toSvgY(mapY(0));
  const c1X = toSvgX(curve.x1);
  const c1Y = toSvgY(mapY(curve.y1));
  const c2X = toSvgX(curve.x2);
  const c2Y = toSvgY(mapY(curve.y2));
  const endX = toSvgX(1);
  const endY = toSvgY(mapY(1));

  const sizeFlat = isFlatCurve(sizeCurve);
  const opacityFlat = isFlatCurve(opacityCurve);

  return (
    <div
      className="ss-panel-bar"
      style={{
        position: 'absolute',
        right: 'calc(100% + 10px)',
        top: '50%',
        transform: 'translateY(-50%)',
        width: 234,
        borderRadius: 9,
        padding: 11,
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        boxShadow: '0 14px 36px rgba(0,0,0,0.62)',
        zIndex: 60,
        fontSize: 11.5,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontWeight: 700,
          fontSize: 11,
          color: '#e5e5e5',
        }}
      >
        <span>{dualMode ? 'Brush Pressure' : 'Pen Pressure Curve'}</span>
        <span style={{ fontSize: 9.5, color: '#38bdf8' }}>ON</span>
      </div>

      {/* Dual Curve Tabs (Brush/Charcoal only): Opacity | Size */}
      {dualMode && (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 3,
          background: '#141414',
          padding: 2,
          borderRadius: 7,
          border: '1px solid rgba(255,255,255,0.09)',
        }}
      >
        <button
          type="button"
          className={`ss-btn ${effectiveTab === 'opacity' ? 'ss-btn-active' : ''}`}
          onClick={() => setActiveTab('opacity')}
          style={{
            justifyContent: 'center',
            fontSize: 10.5,
            padding: '4px 6px',
            fontWeight: 600,
          }}
        >
          Opacity
          <span style={{ fontSize: 8.5, opacity: 0.7 }}>
            {opacityFlat ? 'Flat' : 'On'}
          </span>
        </button>
        <button
          type="button"
          className={`ss-btn ${effectiveTab === 'size' ? 'ss-btn-active' : ''}`}
          onClick={() => setActiveTab('size')}
          style={{
            justifyContent: 'center',
            fontSize: 10.5,
            padding: '4px 6px',
            fontWeight: 600,
          }}
        >
          Size
          <span style={{ fontSize: 8.5, opacity: 0.7 }}>
            {sizeFlat ? 'Flat' : 'On'}
          </span>
        </button>
      </div>
      )}

      {/* Interactive 2D Pressure Curve Graph */}
      <svg
        ref={svgRef}
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        onPointerDown={handleSvgPointerDown}
        onPointerMove={handleSvgPointerMove}
        onPointerUp={handleSvgPointerUp}
        onPointerCancel={handleSvgPointerUp}
        style={{
          width: '100%',
          height: 'auto',
          borderRadius: 7,
          background: '#141414',
          border: '1px solid rgba(255,255,255,0.12)',
          touchAction: 'none',
          cursor: enabled ? (draggingHandle ? 'grabbing' : 'crosshair') : 'default',
          opacity: enabled ? 1 : 0.42,
        }}
      >
        {/* Subtle 4x4 grid */}
        {[0.25, 0.5, 0.75].map((g) => (
          <g key={g}>
            <line
              x1={toSvgX(g)}
              y1={PAD}
              x2={toSvgX(g)}
              y2={H - PAD}
              stroke="rgba(255,255,255,0.07)"
              strokeWidth={1}
            />
            <line
              x1={PAD}
              y1={toSvgY(g)}
              x2={W - PAD}
              y2={toSvgY(g)}
              stroke="rgba(255,255,255,0.07)"
              strokeWidth={1}
            />
          </g>
        ))}

        {/* Linear reference diagonal */}
        <line
          x1={toSvgX(0)}
          y1={toSvgY(0)}
          x2={toSvgX(1)}
          y2={toSvgY(1)}
          stroke="rgba(255,255,255,0.16)"
          strokeDasharray="3 3"
          strokeWidth={1}
        />

        {/* Control handle tangents */}
        <line
          x1={startX}
          y1={startY}
          x2={c1X}
          y2={c1Y}
          stroke="rgba(56, 189, 248, 0.45)"
          strokeWidth={1}
        />
        <line
          x1={endX}
          y1={endY}
          x2={c2X}
          y2={c2Y}
          stroke="rgba(56, 189, 248, 0.45)"
          strokeWidth={1}
        />

        {/* Active cubic Bézier response curve */}
        <path
          d={`M ${startX} ${startY} C ${c1X} ${c1Y}, ${c2X} ${c2Y}, ${endX} ${endY}`}
          fill="none"
          stroke="#38bdf8"
          strokeWidth={2.2}
          strokeLinecap="round"
        />

        {/* Endpoints */}
        <circle cx={startX} cy={startY} r={3} fill="#d4d4d4" />
        <circle cx={endX} cy={endY} r={3} fill="#d4d4d4" />

        {/* Draggable control handles */}
        <circle
          cx={c1X}
          cy={c1Y}
          r={draggingHandle === 'p1' ? 6.5 : 5.5}
          fill="#38bdf8"
          stroke="#111111"
          strokeWidth={1.6}
        />
        <circle
          cx={c2X}
          cy={c2Y}
          r={draggingHandle === 'p2' ? 6.5 : 5.5}
          fill="#38bdf8"
          stroke="#111111"
          strokeWidth={1.6}
        />
      </svg>

      {/* Quick Presets */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 2 }}>
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="ss-btn"
            disabled={!enabled}
            onClick={() => {
              if (p.id === 'flat') {
                const flatVal = effectiveTab === 'opacity' ? 1 : 0.5;
                onChangeCurve({
                  x1: 0.33,
                  y1: 0.5,
                  x2: 0.67,
                  y2: 0.5,
                  minOutput: flatVal,
                  maxOutput: flatVal,
                });
                return;
              }
              const wasFlat = isFlatCurve(curve);
              onChangeCurve({
                ...p.curve,
                minOutput: wasFlat ? (effectiveTab === 'opacity' ? 0.12 : 0) : minOut,
                maxOutput: wasFlat ? 1 : maxOut,
              });
            }}
            style={{
              justifyContent: 'center',
              fontSize: 9,
              padding: '3px 1px',
              opacity: enabled ? 1 : 0.45,
            }}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Min / Max Output Clamp */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          opacity: enabled ? 1 : 0.45,
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: '#bdbdbd' }}>
          <span>Min%</span>
          <input
            type="number"
            className="ss-input"
            disabled={!enabled}
            min={0}
            max={Math.round(maxOut * 100)}
            step={5}
            value={Math.round(minOut * 100)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isNaN(v)) {
                const clamped = Math.max(0, Math.min(maxOut, v / 100));
                onChangeCurve({ ...curve, minOutput: clamped });
              }
            }}
            style={{ width: 44, textAlign: 'right', padding: '2px 4px', fontSize: 10.5 }}
          />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: '#bdbdbd' }}>
          <span>Max%</span>
          <input
            type="number"
            className="ss-input"
            disabled={!enabled}
            min={Math.round(minOut * 100)}
            max={100}
            step={5}
            value={Math.round(maxOut * 100)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isNaN(v)) {
                const clamped = Math.max(minOut, Math.min(1, v / 100));
                onChangeCurve({ ...curve, maxOutput: clamped });
              }
            }}
            style={{ width: 44, textAlign: 'right', padding: '2px 4px', fontSize: 10.5 }}
          />
        </label>
      </div>

      <button
        type="button"
        className="ss-btn"
        style={{ justifyContent: 'center', fontSize: 10.5, padding: '3px 6px' }}
        onClick={() =>
          onChangeCurve(
            !dualMode
              ? { ...DEFAULT_PRESSURE_CURVE }
              : effectiveTab === 'size'
              ? { ...DEFAULT_SIZE_PRESSURE_CURVE }
              : { ...DEFAULT_OPACITY_PRESSURE_CURVE }
          )
        }
      >
        Reset {dualMode ? (effectiveTab === 'size' ? 'Size' : 'Opacity') : ''} Curve
      </button>
    </div>
  );
};
