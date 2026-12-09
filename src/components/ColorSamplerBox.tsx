import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pipette } from 'lucide-react';

interface ColorSamplerBoxProps {
  color: string;
  label?: string;
  isEyedropping: boolean;
  onChangeColor: (hex: string) => void;
  onToggleEyedropper: () => void;
  onClose: () => void;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const clean = (hex || '#111111').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  const r = Number.isNaN(num) ? 0 : ((num >> 16) & 255) / 255;
  const g = Number.isNaN(num) ? 0 : ((num >> 8) & 255) / 255;
  const b = Number.isNaN(num) ? 0 : (num & 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  const v = max;
  return { h, s, v };
}

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const toHex = (n: number) =>
    Math.round(clamp(n + m, 0, 1) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export const ColorSamplerBox: React.FC<ColorSamplerBoxProps> = ({
  color,
  label,
  isEyedropping,
  onChangeColor,
  onToggleEyedropper,
  onClose,
}) => {
  const [hsv, setHsv] = useState(() => hexToHsv(color));
  const [hexDraft, setHexDraft] = useState(color);
  const svBoxRef = useRef<HTMLDivElement>(null);
  const hueBarRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<'sv' | 'hue' | null>(null);

  useEffect(() => {
    setHexDraft(color);
    const next = hexToHsv(color);
    setHsv((prev) => ({
      // Preserve hue when sampling neutral grey/white/black so the hue bar doesn't jump to red
      h: next.s < 0.005 ? prev.h : next.h,
      s: next.s,
      v: next.v,
    }));
  }, [color]);

  const updateSvFromPointer = useCallback(
    (clientX: number, clientY: number, currentH: number) => {
      const el = svBoxRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const s = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      const v = clamp(1 - (clientY - rect.top) / Math.max(1, rect.height), 0, 1);
      setHsv({ h: currentH, s, v });
      const nextHex = hsvToHex(currentH, s, v);
      setHexDraft(nextHex);
      onChangeColor(nextHex);
    },
    [onChangeColor]
  );

  const updateHueFromPointer = useCallback(
    (clientX: number, currentS: number, currentV: number) => {
      const el = hueBarRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const h = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 0.9999) * 360;
      setHsv({ h, s: currentS, v: currentV });
      const nextHex = hsvToHex(h, currentS, currentV);
      setHexDraft(nextHex);
      onChangeColor(nextHex);
    },
    [onChangeColor]
  );

  const hueHex = hsvToHex(hsv.h, 1, 1);

  return (
    <div
      className="ss-panel-bar"
      style={{
        position: 'absolute',
        right: 'calc(100% + 10px)',
        top: 0,
        width: 204,
        borderRadius: 10,
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        boxShadow: '0 14px 36px rgba(0,0,0,0.65)',
        zIndex: 65,
        userSelect: 'none',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 11,
          color: '#d4d4d4',
          fontWeight: 600,
        }}
      >
        <span>{label || 'Color Sampler'}</span>
        <button
          type="button"
          className="ss-btn"
          style={{ padding: '1px 5px', fontSize: 10 }}
          onClick={onClose}
        >
          Done
        </button>
      </div>

      {/* 2D Saturation / Brightness Sampling Square */}
      <div
        ref={svBoxRef}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          draggingRef.current = 'sv';
          updateSvFromPointer(e.clientX, e.clientY, hsv.h);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current === 'sv') {
            updateSvFromPointer(e.clientX, e.clientY, hsv.h);
          }
        }}
        onPointerUp={() => {
          draggingRef.current = null;
        }}
        style={{
          position: 'relative',
          width: '100%',
          height: 126,
          borderRadius: 6,
          backgroundColor: hueHex,
          backgroundImage:
            'linear-gradient(to top, #000000, rgba(0,0,0,0)), linear-gradient(to right, #ffffff, rgba(255,255,255,0))',
          border: '1px solid rgba(255,255,255,0.18)',
          cursor: 'crosshair',
          touchAction: 'none',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            width: 12,
            height: 12,
            borderRadius: '50%',
            border: '2px solid #ffffff',
            boxShadow: '0 0 0 1px rgba(0,0,0,0.85)',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none',
          }}
        />
      </div>

      {/* Hue Strip */}
      <div
        ref={hueBarRef}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          draggingRef.current = 'hue';
          updateHueFromPointer(e.clientX, hsv.s, hsv.v);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current === 'hue') {
            updateHueFromPointer(e.clientX, hsv.s, hsv.v);
          }
        }}
        onPointerUp={() => {
          draggingRef.current = null;
        }}
        style={{
          position: 'relative',
          width: '100%',
          height: 14,
          borderRadius: 7,
          background:
            'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
          border: '1px solid rgba(255,255,255,0.18)',
          cursor: 'ew-resize',
          touchAction: 'none',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: `${(hsv.h / 360) * 100}%`,
            top: '50%',
            width: 10,
            height: 16,
            borderRadius: 3,
            background: '#ffffff',
            border: '1.5px solid #141414',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none',
          }}
        />
      </div>

      {/* Preview + Hex + Canvas Eyedropper */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div
          style={{
            width: 24,
            height: 24,
            borderRadius: 5,
            background: color,
            border: '1px solid rgba(255,255,255,0.28)',
            flexShrink: 0,
          }}
        />
        <input
          className="ss-input font-script"
          value={hexDraft}
          onChange={(e) => {
            const val = e.target.value;
            setHexDraft(val);
            if (/^#[0-9a-fA-F]{6}$/.test(val)) {
              onChangeColor(val.toLowerCase());
            }
          }}
          style={{ flex: 1, minWidth: 0, fontSize: 11, padding: '3px 6px' }}
          title="Hex color"
        />
        <button
          type="button"
          className={`ss-btn ${isEyedropping ? 'ss-btn-active' : ''}`}
          style={{ padding: '4px 6px' }}
          onClick={onToggleEyedropper}
          title="Sample color from canvas"
        >
          <Pipette size={13} />
        </button>
      </div>
    </div>
  );
};
