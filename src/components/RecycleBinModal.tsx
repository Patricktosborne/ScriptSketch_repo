import React from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { DeletedPanelItem, getCharacterColor } from '../types';
import { PanelThumbnail } from './PanelThumbnail';

interface RecycleBinModalProps {
  items: DeletedPanelItem[];
  aspectRatio: number;
  characterColors: Record<string, string>;
  onRestoreItem: (item: DeletedPanelItem) => void;
  onPermanentDeleteItem: (id: string) => void;
  onEmptyBin: () => void;
  onClose: () => void;
}

export const RecycleBinModal: React.FC<RecycleBinModalProps> = ({
  items,
  aspectRatio,
  characterColors,
  onRestoreItem,
  onPermanentDeleteItem,
  onEmptyBin,
  onClose,
}) => {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 52,
        background: 'rgba(0,0,0,0.65)',
        display: 'flex',
        justifyContent: 'flex-end',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 440,
          maxWidth: '94vw',
          height: '100%',
          background: '#1a1a1a',
          borderLeft: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <div>
            <strong style={{ fontSize: 14 }}>Recycle Bin (Deleted Panels)</strong>
            <div style={{ fontSize: 11, color: '#9ca3af' }}>
              Restore deleted panels with their script text &amp; drawings, or permanently trash them.
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {items.length > 0 && (
              <button
                className="ss-btn ss-btn-danger"
                onClick={onEmptyBin}
                title="Permanently delete all items in Recycle Bin"
              >
                Empty
              </button>
            )}
            <button className="ss-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {items.length === 0 ? (
            <div style={{ color: '#71717a', fontSize: 13, textAlign: 'center', marginTop: 48 }}>
              Recycle Bin is empty. Deleted panels and their script lines will appear here.
            </div>
          ) : (
            items.map((item) => {
              const p = item.panel;
              const charColor = getCharacterColor(p.character, characterColors);
              return (
                <div
                  key={item.id}
                  style={{
                    background: '#242424',
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,0.08)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '4px 10px',
                      fontSize: 10.5,
                      color: '#9ca3af',
                      background: '#161616',
                    }}
                  >
                    <span className="font-script">Was Panel #{item.originalIndex + 1}</span>
                    <span className="font-script">{p.scriptType.toUpperCase()}</span>
                  </div>

                  {p.elements.length > 0 && (
                    <div style={{ background: '#0d0d0d', padding: '4px 0' }}>
                      <PanelThumbnail
                        elements={p.elements}
                        aspectRatio={aspectRatio}
                        width={380}
                      />
                    </div>
                  )}

                  <div style={{ padding: 10 }}>
                    <div
                      className="font-script"
                      style={{
                        fontSize: 11.5,
                        color: p.scriptType === 'slugline' ? '#fde047' : '#e4e4e7',
                        fontWeight: p.scriptType === 'slugline' ? 700 : 400,
                        marginBottom: 10,
                        paddingLeft: 8,
                        borderLeft: charColor
                          ? `3px solid ${charColor}`
                          : '3px solid rgba(255,255,255,0.18)',
                      }}
                    >
                      {p.character && (
                        <div style={{ color: charColor || '#38bdf8', fontWeight: 700 }}>
                          {p.character}
                        </div>
                      )}
                      <div>{p.text || '(Blank panel)'}</div>
                    </div>

                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="ss-btn ss-btn-active"
                        onClick={() => onRestoreItem(item)}
                        title="Restore this panel back into the storyboard"
                      >
                        <RotateCcw size={13} /> Restore Panel
                      </button>
                      <button
                        className="ss-btn"
                        style={{ marginLeft: 'auto', color: '#f87171' }}
                        onClick={() => onPermanentDeleteItem(item.id)}
                        title="Permanently trash this panel"
                      >
                        <Trash2 size={13} /> Permanently Trash
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
