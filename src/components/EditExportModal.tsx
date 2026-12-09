import React, { useState } from 'react';
import { Download, Film, X } from 'lucide-react';
import {
  EditExportFormat,
  EditTimelineExportOptions,
} from '../exporters/editTimelineExporter';

interface EditExportModalProps {
  projectName: string;
  panelCount: number;
  fps: number;
  initialOptions: EditTimelineExportOptions;
  onExport: (options: EditTimelineExportOptions) => void;
  onClose: () => void;
}

export const EditExportModal: React.FC<EditExportModalProps> = ({
  projectName,
  panelCount,
  fps,
  initialOptions,
  onExport,
  onClose,
}) => {
  const [opts, setOpts] = useState<EditTimelineExportOptions>(initialOptions);

  const formats: { id: EditExportFormat; title: string; desc: string }[] = [
    {
      id: 'both',
      title: 'Both OTIO (.otio) + NLE XML (.xml)',
      desc: 'Recommended — exports both OpenTimelineIO and universal FCP7 XML with linked PNG frames.',
    },
    {
      id: 'otio',
      title: 'OpenTimelineIO (.otio)',
      desc: 'Modern open standard supported by DaVinci Resolve, Nuke Studio, RV, Premiere, and Avid.',
    },
    {
      id: 'xml',
      title: 'Final Cut / NLE XML (.xml)',
      desc: 'Universal xmeml v5 timeline supported by Premiere Pro, DaVinci Resolve, Final Cut Pro, and Avid.',
    },
  ];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 65,
        background: 'rgba(0,0,0,0.74)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={onClose}
    >
      <div
        className="ss-panel-bar"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(520px, 96vw)',
          borderRadius: 12,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 22px 60px rgba(0,0,0,0.75)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            background: '#222222',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Film size={16} />
            <strong style={{ fontSize: 14 }}>Export Edit (.otio / .xml)</strong>
          </div>
          <button className="ss-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            className="font-script"
            style={{
              background: '#1c1c1c',
              borderRadius: 8,
              padding: '8px 12px',
              fontSize: 11.5,
              color: '#bdbdbd',
            }}
          >
            {projectName} · {panelCount} clips · {fps} FPS
          </div>

          {/* Format selector */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {formats.map((f) => {
              const active = opts.format === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setOpts({ ...opts, format: f.id })}
                  style={{
                    textAlign: 'left',
                    padding: '9px 12px',
                    borderRadius: 8,
                    background: active ? 'rgba(255,255,255,0.14)' : '#1c1c1c',
                    border: active
                      ? '1px solid rgba(255,255,255,0.42)'
                      : '1px solid rgba(255,255,255,0.08)',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f0f0f0' }}>{f.title}</div>
                  <div style={{ fontSize: 11, color: '#999999', marginTop: 2 }}>{f.desc}</div>
                </button>
              );
            })}
          </div>

          {/* Frame options */}
          <div
            style={{
              background: '#1c1c1c',
              borderRadius: 8,
              padding: 12,
              border: '1px solid rgba(255,255,255,0.08)',
              display: 'flex',
              flexDirection: 'column',
              gap: 9,
              fontSize: 12,
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ color: '#cccccc' }}>Frame Resolution</span>
              <select
                className="ss-select"
                value={opts.resolution}
                onChange={(e) =>
                  setOpts({ ...opts, resolution: e.target.value as '720p' | '1080p' })
                }
              >
                <option value="720p">1280 × 720 (720p)</option>
                <option value="1080p">1920 × 1080 (1080p HD)</option>
              </select>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={opts.burnInTextBars}
                onChange={(e) => setOpts({ ...opts, burnInTextBars: e.target.checked })}
              />
              <span>Burn in black bars with Sequence, Shot &amp; Dialogue text</span>
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={opts.includeSketchLayer}
                onChange={(e) => setOpts({ ...opts, includeSketchLayer: e.target.checked })}
              />
              <span>Include Sketch Mode overlay layer</span>
            </label>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 16px',
            background: '#202020',
            borderTop: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          <button className="ss-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="ss-btn ss-btn-active"
            style={{ fontWeight: 600, padding: '6px 14px' }}
            onClick={() => onExport(opts)}
          >
            <Download size={14} /> Export Edit...
          </button>
        </div>
      </div>
    </div>
  );
};
