import React, { useEffect, useRef, useState } from 'react';
import { Download, Images, X } from 'lucide-react';
import { ScriptSketchProject } from '../types';
import {
  BarSlotField,
  ImageSequenceExportOptions,
  renderImageSequenceFrame,
} from '../exporters/imageSequenceExporter';

interface ImageSequenceExportModalProps {
  project: ScriptSketchProject;
  currentIndex: number;
  initialOptions: ImageSequenceExportOptions;
  onExport: (options: ImageSequenceExportOptions) => void;
  onClose: () => void;
}

const SLOT_OPTIONS: { value: BarSlotField; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'sequence', label: 'Sequence (SEQ ####)' },
  { value: 'scene', label: 'Scene Slugline' },
  { value: 'shot-panel', label: 'Shot & Panel #' },
  { value: 'project', label: 'Project Name' },
  { value: 'duration', label: 'Duration (sec / frames)' },
  { value: 'timecode', label: 'Timecode (HH:MM:SS:FF)' },
];

export const ImageSequenceExportModal: React.FC<ImageSequenceExportModalProps> = ({
  project,
  currentIndex,
  initialOptions,
  onExport,
  onClose,
}) => {
  const [opts, setOpts] = useState<ImageSequenceExportOptions>(initialOptions);
  const [previewIdx, setPreviewIdx] = useState<number>(
    Math.max(0, Math.min(currentIndex, Math.max(0, project.panels.length - 1)))
  );
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    renderImageSequenceFrame(canvas, project, previewIdx, opts, { w: 720, h: 405 });
  }, [project, previewIdx, opts]);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 62,
        background: 'rgba(0, 0, 0, 0.75)',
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
          width: 820,
          maxWidth: '96vw',
          maxHeight: '92vh',
          borderRadius: 12,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 22px 60px rgba(0,0,0,0.75)',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            background: '#222222',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Images size={16} color="#e5e5e5" />
            <strong style={{ fontSize: 14 }}>Export PNG Image Sequence</strong>
            <span className="font-script" style={{ fontSize: 11.5, color: '#9a9a9a' }}>
              ({project.panels.length} frame{project.panels.length === 1 ? '' : 's'})
            </span>
          </div>
          <button className="ss-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: 18,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          {/* Live Black-Bar Frame Preview */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
            <canvas
              ref={previewCanvasRef}
              style={{
                width: '100%',
                maxWidth: 680,
                aspectRatio: '16 / 9',
                borderRadius: 8,
                border: '1px solid rgba(255,255,255,0.14)',
                background: '#000000',
              }}
            />
            {project.panels.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11.5 }}>
                <span className="font-script" style={{ color: '#a3a3a3' }}>
                  Preview Panel #{previewIdx + 1} / {project.panels.length}
                </span>
                <input
                  type="range"
                  min={0}
                  max={project.panels.length - 1}
                  value={previewIdx}
                  onChange={(e) => setPreviewIdx(Number(e.target.value))}
                  style={{ width: 180 }}
                />
              </div>
            )}
          </div>

          {/* Top Black Bar Options */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: 12,
              background: '#1c1c1c',
              padding: 12,
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11.5 }}>
              <span style={{ color: '#a3a3a3' }}>Top-Left Black Bar</span>
              <select
                className="ss-select"
                value={opts.topLeft}
                onChange={(e) => setOpts({ ...opts, topLeft: e.target.value as BarSlotField })}
              >
                {SLOT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11.5 }}>
              <span style={{ color: '#a3a3a3' }}>Top-Center Black Bar</span>
              <select
                className="ss-select"
                value={opts.topCenter}
                onChange={(e) => setOpts({ ...opts, topCenter: e.target.value as BarSlotField })}
              >
                {SLOT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11.5 }}>
              <span style={{ color: '#a3a3a3' }}>Top-Right Black Bar</span>
              <select
                className="ss-select"
                value={opts.topRight}
                onChange={(e) => setOpts({ ...opts, topRight: e.target.value as BarSlotField })}
              >
                {SLOT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Bottom Bar & Resolution Options */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 12,
              background: '#1c1c1c',
              padding: 12,
              borderRadius: 8,
              border: '1px solid rgba(255,255,255,0.08)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={opts.showDialogueInBottomBar}
                  onChange={(e) =>
                    setOpts({ ...opts, showDialogueInBottomBar: e.target.checked })
                  }
                />
                <span>Dialogue / Action text in bottom black bar</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={opts.showDurationInBottomRight}
                  onChange={(e) =>
                    setOpts({ ...opts, showDurationInBottomRight: e.target.checked })
                  }
                />
                <span>Duration &amp; frames in bottom-right corner</span>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={opts.includeSketchLayer}
                  onChange={(e) =>
                    setOpts({ ...opts, includeSketchLayer: e.target.checked })
                  }
                />
                <span>Include Sketch Mode overlay layer</span>
              </label>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: '#a3a3a3' }}>Resolution</span>
                <select
                  className="ss-select"
                  value={opts.resolution}
                  onChange={(e) =>
                    setOpts({
                      ...opts,
                      resolution: e.target.value as ImageSequenceExportOptions['resolution'],
                    })
                  }
                >
                  <option value="720p">1280 × 720 (720p)</option>
                  <option value="1080p">1920 × 1080 (1080p HD)</option>
                  <option value="2k">2048 × 1152 (2K)</option>
                </select>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: '#a3a3a3' }}>Black Bar Height ({opts.barHeightPercent}%)</span>
                <input
                  type="range"
                  min={8}
                  max={20}
                  value={opts.barHeightPercent}
                  onChange={(e) => setOpts({ ...opts, barHeightPercent: Number(e.target.value) })}
                  style={{ width: 130 }}
                />
              </label>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 16px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            background: '#202020',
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
            <Download size={14} /> Export {project.panels.length} PNGs...
          </button>
        </div>
      </div>
    </div>
  );
};
