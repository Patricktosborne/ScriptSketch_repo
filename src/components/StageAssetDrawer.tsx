import React, { useState } from 'react';
import { Lock, Unlock, X } from 'lucide-react';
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
  assetsLocked: boolean;
  placedCount: number;
  onToggleLock: () => void;
  onAddAssetAtCenter: (def: StageAssetDef) => void;
  onAddLightAtCenter: (preset: DpLightPreset) => void;
  onClose: () => void;
}

type DrawerTab = StageAssetCategory | 'lights';

const CATEGORIES: { id: DrawerTab; label: string }[] = [
  { id: 'architecture', label: 'Rooms' },
  { id: 'furniture', label: 'Furn.' },
  { id: 'vehicles', label: 'Veh.' },
  { id: 'lights', label: 'Lights' },
];

export const StageAssetDrawer: React.FC<StageAssetDrawerProps> = ({
  open,
  assetsLocked,
  placedCount,
  onToggleLock,
  onAddAssetAtCenter,
  onAddLightAtCenter,
  onClose,
}) => {
  const [category, setCategory] = useState<DrawerTab>('architecture');

  if (!open) return null;

  const items =
    category === 'lights' ? [] : STAGE_ASSET_CATALOG.filter((a) => a.category === category);

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        top: 8,
        left: 8,
        bottom: 8,
        width: 214,
        zIndex: 45,
        background: 'rgba(28, 28, 28, 0.96)',
        border: '1px solid rgba(255,255,255,0.14)',
        borderRadius: 10,
        boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        color: '#e5e5e5',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '7px 9px',
          background: '#242424',
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="font-script" style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.03em' }}>
            SET ASSETS
          </span>
          {placedCount > 0 && (
            <span style={{ fontSize: 9.5, color: '#9a9a9a' }}>({placedCount})</span>
          )}
        </div>
        <button
          type="button"
          className="ss-btn"
          style={{ padding: '2px 4px' }}
          onClick={onClose}
          title="Close Set Assets Drawer"
        >
          <X size={13} />
        </button>
      </div>

      {/* Lock / Edit Set Toggle */}
      <div
        style={{
          padding: '6px 8px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          background: '#1e1e1e',
        }}
      >
        <button
          type="button"
          className={`ss-btn ${assetsLocked ? 'ss-btn-active' : ''}`}
          onClick={onToggleLock}
          style={{
            flex: 1,
            justifyContent: 'center',
            fontSize: 10.5,
            padding: '4px 7px',
            color: assetsLocked ? '#fde047' : '#d4d4d4',
          }}
          title={
            assetsLocked
              ? 'Set pieces are locked in the background (click-through while moving characters & lights). Click to unlock.'
              : 'Set pieces can be moved, rotated, and scaled. Click to lock into the background.'
          }
        >
          {assetsLocked ? <Lock size={11} /> : <Unlock size={11} />}
          {assetsLocked ? 'Set Locked (BG)' : 'Editing Set'}
        </button>
      </div>

      {/* Category Tabs */}
      <div
        style={{
          display: 'flex',
          gap: 3,
          padding: '6px 8px 4px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            className={`ss-btn ${category === cat.id ? 'ss-btn-active' : ''}`}
            style={{ flex: 1, justifyContent: 'center', fontSize: 10, padding: '3px 4px' }}
            onClick={() => setCategory(cat.id)}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Asset / Light Grid */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 8,
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 6,
          alignContent: 'start',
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
                title={`Drag onto map or click to add ${preset.label} — ${preset.subtitle}`}
                style={{
                  background: '#2a2a2a',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: 7,
                  padding: '5px 4px 4px',
                  cursor: 'grab',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  color: '#d4d4d4',
                }}
              >
                <div
                  style={{
                    width: '100%',
                    height: 52,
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
                    height={48}
                    viewBox="-32 -24 64 48"
                    style={{ pointerEvents: 'none' }}
                  >
                    {renderLightPresetIcon(preset)}
                  </svg>
                </div>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 600,
                    lineHeight: 1.15,
                    textAlign: 'center',
                    color: '#d4d4d4',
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
              title={`Drag onto map or click to place ${def.label} (Height ${def.defaultHeight.toFixed(2)})`}
              style={{
                background: '#2a2a2a',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: 7,
                padding: '5px 4px 4px',
                cursor: 'grab',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 4,
                color: '#d4d4d4',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: 52,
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
                  height={48}
                  viewBox={`${-vbW / 2} ${-vbH / 2} ${vbW} ${vbH}`}
                  style={{ pointerEvents: 'none' }}
                >
                  {def.renderSvg()}
                </svg>
              </div>
              <span
                style={{
                  fontSize: 9.5,
                  fontWeight: 600,
                  lineHeight: 1.15,
                  textAlign: 'center',
                  color: '#d4d4d4',
                }}
              >
                {def.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tip Footer */}
      <div
        style={{
          padding: '5px 8px',
          borderTop: '1px solid rgba(255,255,255,0.08)',
          fontSize: 9,
          color: '#8a8a8a',
          background: '#1e1e1e',
          lineHeight: 1.3,
        }}
      >
        Drag onto map or click to place. Lock Set when done so pieces stay click-through behind characters.
      </div>
    </div>
  );
};
