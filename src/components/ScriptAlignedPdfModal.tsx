import React, { useMemo, useRef, useState } from 'react';
import { Download, FileText, Upload, X } from 'lucide-react';
import { ScriptSketchProject } from '../types';
import {
  DEFAULT_SCRIPT_ALIGNED_PDF_OPTIONS,
  exportScriptAlignedPdf,
  ScriptAlignedPdfOptions,
  ScriptAlignedThumbSize,
} from '../exporters/scriptAlignedPdfExporter';

interface ScriptAlignedPdfModalProps {
  project: ScriptSketchProject;
  cachedOriginalPdf?: { bytes: Uint8Array; fileName: string } | null;
  onComplete: (msg: string) => void;
  onClose: () => void;
}

export const ScriptAlignedPdfModal: React.FC<ScriptAlignedPdfModalProps> = ({
  project,
  cachedOriginalPdf,
  onComplete,
  onClose,
}) => {
  const drawnCount = useMemo(
    () =>
      project.panels.filter(
        (p) => p.elements.length > 0 || (p.backgroundElements?.length || 0) > 0
      ).length,
    [project.panels]
  );

  const [thumbSize, setThumbSize] = useState<ScriptAlignedThumbSize>(
    DEFAULT_SCRIPT_ALIGNED_PDF_OPTIONS.thumbSize
  );
  const [drawnPanelsOnly, setDrawnPanelsOnly] = useState<boolean>(drawnCount > 0);
  const [includeSketchLayer, setIncludeSketchLayer] = useState<boolean>(
    Boolean(project.sketchModeEnabled)
  );
  const [showPanelLabels, setShowPanelLabels] = useState<boolean>(true);
  const [useOriginalPdf, setUseOriginalPdf] = useState<boolean>(Boolean(cachedOriginalPdf));
  const [attachedPdf, setAttachedPdf] = useState<{ bytes: Uint8Array; fileName: string } | null>(
    cachedOriginalPdf || null
  );

  const [isExporting, setIsExporting] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pdfFileInputRef = useRef<HTMLInputElement>(null);

  const handleAttachPdfFile = async (file: File) => {
    try {
      const buf = await file.arrayBuffer();
      setAttachedPdf({ bytes: new Uint8Array(buf), fileName: file.name });
      setUseOriginalPdf(true);
      setErrorMsg(null);
    } catch {
      setErrorMsg('Could not read selected PDF file.');
    }
  };

  const handleExport = async () => {
    if (isExporting) return;
    setIsExporting(true);
    setErrorMsg(null);
    setStatusText('Preparing 17" × 11" Script + Thumbnails PDF...');
    try {
      const opts: ScriptAlignedPdfOptions = {
        thumbSize,
        drawnPanelsOnly,
        includeSketchLayer,
        showPanelLabels,
        originalPdfBytes: useOriginalPdf && attachedPdf ? attachedPdf.bytes : null,
        originalPdfName: attachedPdf?.fileName,
      };
      const res = await exportScriptAlignedPdf(project, opts, (msg) => setStatusText(msg));
      if (res.filePath) {
        onComplete(
          `Exported 11×17 Script PDF (${res.pageCount} pages · ${res.thumbCount} thumbs): ${res.filePath
            .split(/[\\/]/)
            .pop()}`
        );
      } else {
        onComplete(
          `Exported 11×17 Script + Thumbs PDF (${res.pageCount} pages · ${res.thumbCount} thumbnails)`
        );
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'PDF export failed.');
      setIsExporting(false);
      setStatusText(null);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 66,
        background: 'rgba(0, 0, 0, 0.75)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={() => {
        if (!isExporting) onClose();
      }}
    >
      <div
        className="ss-panel-bar"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 580,
          maxWidth: '96vw',
          maxHeight: '90vh',
          borderRadius: 12,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '0 22px 60px rgba(0,0,0,0.75)',
        }}
      >
        <input
          ref={pdfFileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleAttachPdfFile(f);
            e.target.value = '';
          }}
        />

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
            <FileText size={16} color="#e5e5e5" />
            <strong style={{ fontSize: 14 }}>Export 17" × 11" Script + Aligned Thumbs PDF</strong>
          </div>
          <button className="ss-btn" onClick={onClose} disabled={isExporting}>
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
            gap: 15,
          }}
        >
          {/* Mini 17x11 Layout Diagram */}
          <div
            style={{
              background: '#1a1a1a',
              border: '1px solid rgba(255,255,255,0.09)',
              borderRadius: 8,
              padding: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 14,
            }}
          >
            <div
              style={{
                width: 136,
                height: 88,
                background: '#ffffff',
                borderRadius: 4,
                display: 'flex',
                flexShrink: 0,
                overflow: 'hidden',
                border: '1px solid rgba(255,255,255,0.2)',
              }}
            >
              <div
                style={{
                  width: '50%',
                  borderRight: '1px solid #d4d4d4',
                  padding: '8px 6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ height: 3, width: '70%', background: '#333' }} />
                <div style={{ height: 2, width: '90%', background: '#999' }} />
                <div style={{ height: 2, width: '80%', background: '#999' }} />
                <div style={{ height: 3, width: '45%', background: '#333', margin: '4px auto 0' }} />
                <div style={{ height: 2, width: '65%', background: '#999', margin: '0 auto' }} />
                <div style={{ height: 2, width: '85%', background: '#999', marginTop: 4 }} />
              </div>
              <div
                style={{
                  width: '50%',
                  padding: '8px 5px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', gap: 3 }}>
                  <div style={{ width: 18, height: 11, background: '#9a9a9a', border: '1px solid #555' }} />
                  <div style={{ width: 18, height: 11, background: '#9a9a9a', border: '1px solid #555' }} />
                </div>
                <div style={{ display: 'flex', gap: 3 }}>
                  <div style={{ width: 18, height: 11, background: '#9a9a9a', border: '1px solid #555' }} />
                  <div style={{ width: 18, height: 11, background: '#9a9a9a', border: '1px solid #555' }} />
                  <div style={{ width: 18, height: 11, background: '#9a9a9a', border: '1px solid #555' }} />
                </div>
                <div style={{ display: 'flex', gap: 3 }}>
                  <div style={{ width: 18, height: 11, background: '#9a9a9a', border: '1px solid #555' }} />
                </div>
              </div>
            </div>
            <div style={{ fontSize: 12, color: '#cccccc', lineHeight: 1.45 }}>
              <strong>17" wide × 11" tall (Ledger Landscape)</strong>
              <br />
              Original script on the left 8.5" × 11" half; storyboard thumbnails aligned to their
              script lines in left-justified columns on the right half.
            </div>
          </div>

          {/* Left-Side Script Source */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#a3a3a3', textTransform: 'uppercase' }}>
              Left-Side Script Source
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12,
                  color: '#e5e5e5',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="scriptSource"
                  disabled={isExporting}
                  checked={!useOriginalPdf}
                  onChange={() => setUseOriginalPdf(false)}
                />
                <span>Formatted Courier Screenplay (FDX / Fountain / Project Script)</span>
              </label>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: attachedPdf ? '#e5e5e5' : '#8a8a8a',
                    cursor: attachedPdf ? 'pointer' : 'default',
                  }}
                >
                  <input
                    type="radio"
                    name="scriptSource"
                    disabled={isExporting || !attachedPdf}
                    checked={useOriginalPdf && Boolean(attachedPdf)}
                    onChange={() => setUseOriginalPdf(true)}
                  />
                  <span>
                    Verbatim Original PDF Pages
                    {attachedPdf ? ` (${attachedPdf.fileName})` : ' (none attached)'}
                  </span>
                </label>
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 11, padding: '3px 8px' }}
                  disabled={isExporting}
                  onClick={() => pdfFileInputRef.current?.click()}
                >
                  <Upload size={12} /> {attachedPdf ? 'Change PDF...' : 'Attach Original PDF...'}
                </button>
              </div>
            </div>
          </div>

          {/* Right-Side Thumbnail Column Density */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#a3a3a3', textTransform: 'uppercase' }}>
              Thumbnail Size (Left-Justified Columns)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              {(
                [
                  ['small', 'Small', 'Up to 4 cols'],
                  ['medium', 'Medium', 'Up to 3 cols'],
                  ['large', 'Large', 'Up to 2 cols'],
                ] as const
              ).map(([val, title, sub]) => (
                <button
                  key={val}
                  type="button"
                  disabled={isExporting}
                  className={`ss-btn ${thumbSize === val ? 'ss-btn-active' : ''}`}
                  onClick={() => setThumbSize(val)}
                  style={{
                    flexDirection: 'column',
                    alignItems: 'flex-start',
                    padding: '7px 10px',
                    gap: 2,
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700 }}>{title}</span>
                  <span className="font-script" style={{ fontSize: 10.5, color: '#a3a3a3' }}>
                    {sub}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Options */}
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12, color: '#d4d4d4' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                disabled={isExporting}
                checked={drawnPanelsOnly}
                onChange={(e) => setDrawnPanelsOnly(e.target.checked)}
              />
              <span>Drawn panels only ({drawnCount} / {project.panels.length})</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                disabled={isExporting}
                checked={showPanelLabels}
                onChange={(e) => setShowPanelLabels(e.target.checked)}
              />
              <span>Panel # &amp; duration labels</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                disabled={isExporting}
                checked={includeSketchLayer}
                onChange={(e) => setIncludeSketchLayer(e.target.checked)}
              />
              <span>Include Sketch Layer</span>
            </label>
          </div>

          {statusText && (
            <div
              className="font-script"
              style={{
                fontSize: 11.5,
                color: '#38bdf8',
                background: '#1a1a1a',
                padding: '8px 10px',
                borderRadius: 6,
                border: '1px solid rgba(56,189,248,0.3)',
              }}
            >
              {statusText}
            </div>
          )}

          {errorMsg && <div style={{ fontSize: 12, color: '#f87171' }}>{errorMsg}</div>}
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '11px 16px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            background: '#222222',
          }}
        >
          <button type="button" className="ss-btn" onClick={onClose} disabled={isExporting}>
            Cancel
          </button>
          <button
            type="button"
            className="ss-btn ss-btn-active"
            disabled={isExporting}
            onClick={handleExport}
            style={{ fontWeight: 700 }}
          >
            <Download size={14} /> {isExporting ? 'Exporting...' : 'Export 11×17 PDF'}
          </button>
        </div>
      </div>
    </div>
  );
};
