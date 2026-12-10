import React, { useRef, useState } from 'react';
import { Copy, ClipboardPaste, GripHorizontal, Trash2, X } from 'lucide-react';
import { DEFAULT_ONION_SKIN, ToolType, VectorElement } from '../types';
import { VectorCanvas } from './VectorCanvas';

export interface ScratchPadRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ScratchPadProps {
  rect: ScratchPadRect;
  onRectChange: (rect: ScratchPadRect) => void;
  dockTarget?: { x: number; y: number };
  elements: VectorElement[];
  onChangeElements: (next: VectorElement[]) => void;
  tool: ToolType;
  color: string;
  brushSize: number;
  brushMinSize?: number;
  brushMaxSize?: number;
  smoothing: number;
  fillOpacity: number;
  pressureEnabled: boolean;
  onCopyFromScratch: (selectedIds: Set<string>) => void;
  onPasteToScratch: () => void;
  hasClipboard: boolean;
  onClose: () => void;
}

export const ScratchPad: React.FC<ScratchPadProps> = ({
  rect,
  onRectChange,
  dockTarget,
  elements,
  onChangeElements,
  tool,
  color,
  brushSize,
  brushMinSize,
  brushMaxSize,
  smoothing,
  fillOpacity,
  pressureEnabled,
  onCopyFromScratch,
  onPasteToScratch,
  hasClipboard,
  onClose,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [flingTransform, setFlingTransform] = useState<string | null>(null);

  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    lastX: number;
    lastY: number;
    lastTime: number;
    vx: number;
    vy: number;
  } | null>(null);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.x,
      origY: rect.y,
      lastX: e.clientX,
      lastY: e.clientY,
      lastTime: now,
      vx: 0,
      vy: 0,
    };
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const now = performance.now();
    const dt = Math.max(4, now - dragRef.current.lastTime);
    const vx = (e.clientX - dragRef.current.lastX) / dt;
    const vy = (e.clientY - dragRef.current.lastY) / dt;
    dragRef.current.vx = dragRef.current.vx * 0.4 + vx * 0.6;
    dragRef.current.vy = dragRef.current.vy * 0.4 + vy * 0.6;
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;
    dragRef.current.lastTime = now;

    const maxX = Math.max(8, window.innerWidth - 120);
    const maxY = Math.max(8, window.innerHeight - 80);
    onRectChange({
      ...rect,
      x: Math.max(8, Math.min(maxX, dragRef.current.origX + (e.clientX - dragRef.current.startX))),
      y: Math.max(8, Math.min(maxY, dragRef.current.origY + (e.clientY - dragRef.current.startY))),
    });
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;

    const dockX = dockTarget?.x ?? 32;
    const dockY = dockTarget?.y ?? window.innerHeight - 36;
    const distToDock = Math.hypot(e.clientX - dockX, e.clientY - dockY);
    const flungTowardDock =
      (d.vx < -0.55 && d.vy > 0.25) ||
      (d.vx < -0.9 && rect.x < window.innerWidth * 0.45) ||
      (d.vy > 0.9 && rect.x < window.innerWidth * 0.35) ||
      distToDock < 95;

    if (flungTowardDock) {
      const dx = dockX - (rect.x + rect.width * 0.5);
      const dy = dockY - (rect.y + rect.height * 0.5);
      setFlingTransform(`translate(${dx}px, ${dy}px) scale(0.1)`);
      window.setTimeout(() => {
        setFlingTransform(null);
        onClose();
      }, 210);
    }
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origW: rect.width,
      origH: rect.height,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    e.stopPropagation();
    const maxW = Math.max(240, window.innerWidth - rect.x - 12);
    const maxH = Math.max(180, window.innerHeight - rect.y - 12);
    const nextW = Math.max(220, Math.min(maxW, resizeRef.current.origW + (e.clientX - resizeRef.current.startX)));
    const nextH = Math.max(180, Math.min(maxH, resizeRef.current.origH + (e.clientY - resizeRef.current.startY)));
    onRectChange({
      ...rect,
      width: Math.round(nextW),
      height: Math.round(nextH),
    });
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    resizeRef.current = null;
  };

  return (
    <div
      style={{
        position: 'fixed',
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        zIndex: 48,
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 10,
        overflow: 'hidden',
        boxShadow: '0 14px 40px rgba(0,0,0,0.55)',
        transform: flingTransform || 'none',
        opacity: flingTransform ? 0 : 1,
        transition: flingTransform
          ? 'transform 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease'
          : 'none',
      }}
      className="ss-panel-bar"
    >
      {/* Draggable header */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 8px',
          background: 'rgba(30, 30, 30, 0.96)',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          cursor: 'grab',
          touchAction: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
          <GripHorizontal size={14} opacity={0.6} />
          <span>Scratch Pad</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            className="ss-btn"
            title="Copy selected (or all) from Scratch Pad"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onCopyFromScratch(selectedIds)}
            disabled={elements.length === 0}
          >
            <Copy size={13} />
          </button>
          <button
            className="ss-btn"
            title="Paste into Scratch Pad"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onPasteToScratch}
            disabled={!hasClipboard}
          >
            <ClipboardPaste size={13} />
          </button>
          <button
            className="ss-btn"
            title="Clear Scratch Pad"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              onChangeElements([]);
              setSelectedIds(new Set());
            }}
            disabled={elements.length === 0}
          >
            <Trash2 size={13} />
          </button>
          <button
            className="ss-btn"
            title="Hide Scratch Pad"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Drawable vector area */}
      <div style={{ flex: 1, position: 'relative' }}>
        <VectorCanvas
          elements={elements}
          aspectRatio={4 / 3}
          tool={tool}
          color={color}
          brushSize={brushSize}
          brushMinSize={brushMinSize}
          brushMaxSize={brushMaxSize}
          smoothing={smoothing}
          fillOpacity={fillOpacity}
          pressureEnabled={pressureEnabled}
          onionSkin={DEFAULT_ONION_SKIN}
          selectedIds={selectedIds}
          onSelectedIdsChange={setSelectedIds}
          onChangeElements={(next) => onChangeElements(next)}
          zoom={zoom}
          pan={pan}
          onZoomChange={setZoom}
          onPanChange={setPan}
          isScratchPad
        />

        {/* Bottom-right resize handle (works with mouse & Wacom pen) */}
        <div
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          title="Drag to resize Scratch Pad"
          style={{
            position: 'absolute',
            right: 0,
            bottom: 0,
            width: 18,
            height: 18,
            cursor: 'nwse-resize',
            touchAction: 'none',
            zIndex: 5,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'flex-end',
            padding: 3,
          }}
        >
          <svg width="10" height="10" viewBox="0 0 10 10">
            <line x1="2" y1="9" x2="9" y2="2" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
            <line x1="6" y1="9" x2="9" y2="6" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
          </svg>
        </div>
      </div>
    </div>
  );
};
