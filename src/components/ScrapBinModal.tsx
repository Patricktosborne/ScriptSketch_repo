import React from 'react';
import { ArchiveRestore, Copy, Trash2, X } from 'lucide-react';
import { ScrapItem } from '../types';
import { PanelThumbnail } from './PanelThumbnail';

interface ScrapBinModalProps {
  items: ScrapItem[];
  aspectRatio: number;
  onCopyItem: (item: ScrapItem) => void;
  onRestoreToCurrentPanel: (item: ScrapItem) => void;
  onDeleteItem: (id: string) => void;
  onEmptyBin: () => void;
  onClose: () => void;
}

export const ScrapBinModal: React.FC<ScrapBinModalProps> = ({
  items,
  aspectRatio,
  onCopyItem,
  onRestoreToCurrentPanel,
  onDeleteItem,
  onEmptyBin,
  onClose,
}) => {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        background: 'rgba(0,0,0,0.65)',
        display: 'flex',
        justifyContent: 'flex-end',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 420,
          maxWidth: '92vw',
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
            <strong style={{ fontSize: 14 }}>Scrap Bin</strong>
            <div style={{ fontSize: 11, color: '#9ca3af' }}>
              Drawings from lines removed during script revisions
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {items.length > 0 && (
              <button
                className="ss-btn ss-btn-danger"
                onClick={onEmptyBin}
                title="Permanently throw away all scrapped drawings"
              >
                Empty
              </button>
            )}
            <button className="ss-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {items.length === 0 ? (
            <div style={{ color: '#71717a', fontSize: 13, textAlign: 'center', marginTop: 48 }}>
              Scrap Bin is empty. When you import a revised script, any drawings whose lines were removed will appear here safely.
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                style={{
                  background: '#242424',
                  borderRadius: 8,
                  border: '1px solid rgba(255,255,255,0.08)',
                  overflow: 'hidden',
                }}
              >
                <div style={{ background: '#0d0d0d', padding: '4px 0' }}>
                  <PanelThumbnail
                    elements={item.elements}
                    aspectRatio={aspectRatio}
                    width={360}
                    className="w-full block"
                  />
                </div>
                <div style={{ padding: 10 }}>
                  <div className="font-script" style={{ fontSize: 11, color: '#d4d4d8', marginBottom: 8 }}>
                    {item.originalCharacter && (
                      <span style={{ color: '#38bdf8', fontWeight: 700 }}>
                        {item.originalCharacter}:{' '}
                      </span>
                    )}
                    {item.originalText}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="ss-btn ss-btn-active"
                      onClick={() => onRestoreToCurrentPanel(item)}
                      title="Paste this drawing onto the current panel"
                    >
                      <ArchiveRestore size={13} /> Paste to Panel
                    </button>
                    <button
                      className="ss-btn"
                      onClick={() => onCopyItem(item)}
                      title="Copy vectors to clipboard"
                    >
                      <Copy size={13} /> Copy
                    </button>
                    <button
                      className="ss-btn"
                      style={{ marginLeft: 'auto', color: '#f87171' }}
                      onClick={() => onDeleteItem(item.id)}
                      title="Delete permanently"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
