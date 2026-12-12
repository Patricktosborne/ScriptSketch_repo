import React, { useRef, useState } from 'react';
import { GripHorizontal, Lock, Unlock } from 'lucide-react';
import {
  DP_LIGHT_PRESETS,
  DpLightPreset,
  renderLightPresetIcon,
  STAGE_ASSET_CATALOG,
  StageAssetCategory,
  StageAssetDef,
} from './stageAssets';

interface StageAssetDrawerProps {
  open: boolean;
  onSetOpen: (open: boolean) => void;
  assetsLocked: boolean;
  placedCount: number;
  onToggleLock: () => void;
  onAddAssetAtCenter: (def: StageAssetDef) => void;
  onAddLightAtCenter: (preset: DpLightPreset) => void;
}

type DrawerTab = StageAssetCategory | 'lights';

const CATEGORIES: { id: DrawerTab; label: string }[] = [
  { id: 'architecture', label: 'Rooms' },
  { id: 'furniture', label: 'Furniture' },
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'lights', label: 'Lights' },
];

const SHELF_OPEN_HEIGHT = 128;

export const StageAssetDrawer: React.FC<StageAssetDrawerProps> = ({
  open,
  onSetOpen,
  assetsLocked,
  placedCount,
  onToggleLock,
  onAddAssetAtCenter,
  onAddLightAtCenter,
}) => {
  const [category, setCategory] = useState<DrawerTab>('architecture');
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const pullRef = useRef<{
    startY: number;
    startH: number;
    moved: boolean;
  } | null>(null);

  const items =
    category === 'lights' ? [] : STAGE_ASSET_CATALOG.filter((a) => a.category === category);

  const currentHeight = dragHeight !== null ? dragHeight : open ? SHELF_OPEN_HEIGHT : 0;

  const handleGripPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pullRef.current = {
      startY: e.clientY,
      startH: open ? SHELF_OPEN_HEIGHT : 0,
      moved: false,
    };
  };

  const handleGripPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pullRef.current) return;
    e.stopPropagation();
    const dy = e.clientY - pullRef.current.startY;
    if (Math.abs(dy) > 5) pullRef.current.moved = true;
    if (pullRef.current.moved) {
      const nextH = Math.max(0, Math.min(SHELF_OPEN_HEIGHT + 36, pullRef.current.startH + dy));
      setDragHeight(nextH);
    }
  };

  const handleGripPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pullRef.current) return;
    e.stopPropagation();
    const { moved } = pullRef.current;
    const finalH = dragHeight ?? (open ? SHELF_OPEN_HEIGHT : 0);
    pullRef.current = null;
    setDragHeight(null);
    if (!moved) {
      onSetOpen(!open);
    } else {
      onSetOpen(finalH >= SHELF_OPEN_HEIGHT * 0.42);
    }
  };

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 45,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      {/* Collapsible Top Shelf Body */}
      <div
        style={{
          width: '100%',
          height: currentHeight,
          overflow: 'hidden',
          background: 'rgba(26, 26, 26, 0.96)',
          borderBottom: currentHeight > 2 ? '1px solid rgba(255,255,255,0.16)' : 'none',
          boxShadow: currentHeight > 2 ? '0 10px 28px rgba(0,0,0,0.48)' : 'none',
          transition: dragHeight !== null ? 'none' : 'height 200ms cubic-bezier(0.22, 1, 0.36, 1)',
          pointerEvents: currentHeight > 2 ? 'auto' : 'none',
          display: 'flex',
          flexDirection: 'column',
          color: '#e5e5e5',
        }}
      >
        {/* Shelf Top Strip: Category Tabs + Lock Set Toggle */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '5px 10px 4px',
            background: '#222222',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`ss-btn ${category === cat.id ? 'ss-btn-active' : ''}`}
                style={{ fontSize: 10, padding: '2px 8px' }}
                onClick={() => setCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 9.5, color: '#8a8a8a' }}>
              Drag into map · Pull edges to extend
            </span>
            <button
              type="button"
              className={`ss-btn ${assetsLocked ? 'ss-btn-active' : ''}`}
              onClick={onToggleLock}
              style={{
                fontSize: 10,
                padding: '2px 8px',
                color: assetsLocked ? '#fde047' : '#d4d4d4',
              }}
              title={
                assetsLocked
                  ? 'Set pieces are locked in background (click-through). Click to unlock.'
                  : 'Lock set pieces into background so they never get clicked while moving characters.'
              }
            >
              {assetsLocked ? <Lock size={10} /> : <Unlock size={10} />}
              {assetsLocked ? `Locked (${placedCount})` : `Editing Set (${placedCount})`}
            </button>
          </div>
        </div>

        {/* Horizontal Live-Draggable Shelf Strip */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            padding: '6px 10px',
            overflowX: 'auto',
            overflowY: 'hidden',
          }}
        >
          {category === 'lights'
            ? DP_LIGHT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-scriptsketch-light', preset.id);
                    e.dataTransfer.setData('text/plain', preset.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => onAddLightAtCenter(preset)}
                  title={`Drag into map or click to add ${preset.label} — ${preset.subtitle}`}
                  style={{
                    width: 84,
                    flexShrink: 0,
                    background: '#2a2a2a',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: 7,
                    padding: '4px 4px 3px',
                    cursor: 'grab',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 3,
                    color: '#d4d4d4',
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      height: 48,
                      background: '#484848',
                      borderRadius: 4,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    <svg
                      width={64}
                      height={44}
                      viewBox="-32 -24 64 48"
                      style={{ pointerEvents: 'none' }}
                    >
                      {renderLightPresetIcon(preset)}
                    </svg>
                  </div>
                  <span
                    style={{
                      fontSize: 9,
                      fontWeight: 600,
                      lineHeight: 1.1,
                      textAlign: 'center',
                      color: '#d4d4d4',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      width: '100%',
                    }}
                  >
                    {preset.label}
                  </span>
                </button>
              ))
            : items.map((def) => {
                const pad = 14;
                const vbW = Math.max(def.width, def.height) + pad * 2;
                const vbH = vbW;
                return (
                  <button
                    key={def.type}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-scriptsketch-asset', def.type);
                      e.dataTransfer.setData('text/plain', def.type);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => onAddAssetAtCenter(def)}
                    title={`Drag into map or click to place ${def.label} (Height ${def.defaultHeight.toFixed(2)})`}
                    style={{
                      width: 84,
                      flexShrink: 0,
                      background: '#2a2a2a',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: 7,
                      padding: '4px 4px 3px',
                      cursor: 'grab',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 3,
                      color: '#d4d4d4',
                    }}
                  >
                    <div
                      style={{
                        width: '100%',
                        height: 48,
                        background: '#808080',
                        borderRadius: 4,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                      }}
                    >
                      <svg
                        width={68}
                        height={44}
                        viewBox={`${-vbW / 2} ${-vbH / 2} ${vbW} ${vbH}`}
                        style={{ pointerEvents: 'none' }}
                      >
                        {def.renderSvg(def.width, def.height)}
                      </svg>
                    </div>
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 600,
                        lineHeight: 1.1,
                        textAlign: 'center',
                        color: '#d4d4d4',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        width: '100%',
                      }}
                    >
                      {def.label}
                    </span>
                  </button>
                );
              })}
        </div>
      </div>

      {/* Tactile Pull-Down Handle Tab (drag down to pull shelf open, or click to toggle!) */}
      <div
        onPointerDown={handleGripPointerDown}
        onPointerMove={handleGripPointerMove}
        onPointerUp={handleGripPointerUp}
        onPointerCancel={handleGripPointerUp}
        title={open ? 'Drag up or click to tuck Asset Shelf away' : 'Pull down or click to open Assets & Lights Shelf'}
        style={{
          pointerEvents: 'auto',
          cursor: 'ns-resize',
          userSelect: 'none',
          touchAction: 'none',
          background: open ? '#2a2a2a' : 'rgba(30, 30, 30, 0.92)',
          border: '1px solid rgba(255,255,255,0.16)',
          borderTop: 'none',
          borderBottomLeftRadius: 9,
          borderBottomRightRadius: 9,
          padding: '2px 14px 3px',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          color: '#cccccc',
          fontSize: 9.5,
          fontWeight: 700,
          boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
        }}
      >
        <GripHorizontal size={12} color="#9a9a9a" />
        <span className="font-script" style={{ letterSpacing: '0.04em' }}>
          {open ? 'SHELF' : 'ASSETS & LIGHTS'}
        </span>
      </div>
    </div>
  );
};
