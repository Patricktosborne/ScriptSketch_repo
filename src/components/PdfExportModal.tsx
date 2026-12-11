import React, { useState } from 'react';
import { FileDown, X } from 'lucide-react';
import {
  DEFAULT_PDF_OPTIONS,
  getCharacterColor,
  PdfExportOptions,
  PdfOrientation,
  PdfPageFormat,
  StoryboardPanel,
} from '../types';
import { PanelThumbnail } from './PanelThumbnail';

interface PdfExportModalProps {
  projectName: string;
  fps: number;
  aspectRatio: number;
  aspectShortLabel: string;
  panels: StoryboardPanel[];
  characterColors: Record<string, string>;
  initialOptions?: PdfExportOptions;
  onExport: (options: PdfExportOptions) => void;
  onClose: () => void;
}

const PAGE_DIMS_MM: Record<PdfPageFormat, { w: number; h: number }> = {
  a4: { w: 210, h: 297 },
  letter: { w: 215.9, h: 279.4 },
  legal: { w: 215.9, h: 355.6 },
  tabloid: { w: 279.4, h: 431.8 },
  a3: { w: 297, h: 420 },
};

export const PdfExportModal: React.FC<PdfExportModalProps> = ({
  projectName,
  fps,
  aspectRatio,
  aspectShortLabel,
  panels,
  characterColors,
  initialOptions = DEFAULT_PDF_OPTIONS,
  onExport,
  onClose,
}) => {
  const [opts, setOpts] = useState<PdfExportOptions>({ ...initialOptions });

  const totalPanels = panels.length;
  const totalPages = Math.max(1, Math.ceil(totalPanels / Math.max(1, opts.panelsPerPage)));

  // Compute live visual page preview dimensions
  const baseDim = PAGE_DIMS_MM[opts.pageFormat];
  const pageMmW = opts.orientation === 'portrait' ? baseDim.w : baseDim.h;
  const pageMmH = opts.orientation === 'portrait' ? baseDim.h : baseDim.w;
  const pageAspect = pageMmW / pageMmH;

  // Fit preview sheet cleanly inside 310x380 box
  const maxPrevW = 300;
  const maxPrevH = 380;
  let prevW = maxPrevW;
  let prevH = prevW / pageAspect;
  if (prevH > maxPrevH) {
    prevH = maxPrevH;
    prevW = prevH * pageAspect;
  }

  const pxPerMm = prevW / pageMmW;
  const padPx = Math.max(6, opts.marginMm * pxPerMm);
  const leftColPct = opts.orientation === 'landscape' ? '38%' : '44%';
  const previewSlice = panels.slice(0, opts.panelsPerPage);

  // Precompute shot numbers for Page 1 preview
  const previewShotMeta: { shotNumber: number; isFirstInShot: boolean }[] = [];
  let runShot = 0;
  for (let i = 0; i < previewSlice.length; i++) {
    const currShot = previewSlice[i].shotId;
    const prevShot = i > 0 ? previewSlice[i - 1].shotId : undefined;
    const isFirstInShot = i === 0 || !currShot || currShot !== prevShot;
    if (isFirstInShot) runShot++;
    previewShotMeta.push({ shotNumber: runShot, isFirstInShot });
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(0,0,0,0.7)',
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
          width: 'min(780px, 100%)',
          borderRadius: 12,
          padding: 20,
          boxShadow: '0 20px 60px rgba(0,0,0,0.65)',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 15 }}>Miyazaki Storyboard PDF Setup</strong>
          <button className="ss-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        {/* Two-column layout: Settings on Left, Live Visual Page Preview on Right */}
        <div
          style={{
            display: 'flex',
            gap: 22,
            flexWrap: 'wrap',
            alignItems: 'stretch',
          }}
        >
          {/* LEFT: Page Setup Controls */}
          <div style={{ flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 13 }}>
            {/* Page Size */}
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ color: '#d4d4d4' }}>Page Size</span>
              <select
                className="ss-select"
                value={opts.pageFormat}
                onChange={(e) =>
                  setOpts((o) => ({ ...o, pageFormat: e.target.value as PdfPageFormat }))
                }
                style={{ width: 175 }}
              >
                <option value="a4">A4 (210 × 297 mm)</option>
                <option value="letter">US Letter (8.5 × 11 in)</option>
                <option value="legal">US Legal (8.5 × 14 in)</option>
                <option value="tabloid">Tabloid (11 × 17 in)</option>
                <option value="a3">A3 (297 × 420 mm)</option>
              </select>
            </label>

            {/* Orientation */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ color: '#d4d4d4' }}>Orientation</span>
              <div style={{ display: 'flex', gap: 6 }}>
                {(['portrait', 'landscape'] as PdfOrientation[]).map((orient) => (
                  <button
                    key={orient}
                    className={`ss-btn ${opts.orientation === orient ? 'ss-btn-active' : ''}`}
                    onClick={() => setOpts((o) => ({ ...o, orientation: orient }))}
                    style={{ textTransform: 'capitalize', minWidth: 84 }}
                  >
                    {orient}
                  </button>
                ))}
              </div>
            </div>

            {/* Panels Per Page */}
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ color: '#d4d4d4' }}>Panels per Page</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="range"
                  min={1}
                  max={8}
                  value={opts.panelsPerPage}
                  onChange={(e) =>
                    setOpts((o) => ({ ...o, panelsPerPage: Number(e.target.value) }))
                  }
                  style={{ width: 120 }}
                />
                <span className="font-script" style={{ minWidth: 20, textAlign: 'right', fontWeight: 700 }}>
                  {opts.panelsPerPage}
                </span>
              </div>
            </label>

            {/* Margins */}
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ color: '#d4d4d4' }}>Page Margins</span>
              <select
                className="ss-select"
                value={opts.marginMm}
                onChange={(e) => setOpts((o) => ({ ...o, marginMm: Number(e.target.value) }))}
                style={{ width: 175 }}
              >
                <option value={8}>Compact (8 mm)</option>
                <option value={12}>Standard (12 mm)</option>
                <option value={18}>Wide (18 mm)</option>
              </select>
            </label>

            {/* Black Letterbox Bars */}
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ color: '#d4d4d4' }}>Black Bars (Top &amp; Bottom)</span>
              <input
                type="checkbox"
                checked={opts.showBlackBars}
                onChange={(e) => setOpts((o) => ({ ...o, showBlackBars: e.target.checked }))}
              />
            </label>

            {/* Include Sketch Mode Overlay */}
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span style={{ color: '#d4d4d4' }}>Include Sketch Mode Layer</span>
              <input
                type="checkbox"
                checked={Boolean(opts.includeSketchLayer)}
                onChange={(e) => setOpts((o) => ({ ...o, includeSketchLayer: e.target.checked }))}
              />
            </label>

            {/* Summary */}
            <div
              className="font-script"
              style={{
                fontSize: 11.5,
                color: '#a3a3a3',
                background: '#222222',
                borderRadius: 7,
                padding: '9px 10px',
                textAlign: 'center',
                marginTop: 'auto',
              }}
            >
              {totalPanels} panel{totalPanels === 1 ? '' : 's'} &rarr; {totalPages} page
              {totalPages === 1 ? '' : 's'} ({opts.pageFormat.toUpperCase()} {opts.orientation})
            </div>
          </div>

          {/* RIGHT: Live Visual Page 1 Layout Preview */}
          <div
            style={{
              flex: '0 0 auto',
              width: 330,
              minHeight: 390,
              background: '#161616',
              borderRadius: 9,
              border: '1px solid rgba(255,255,255,0.08)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 12,
              gap: 6,
            }}
          >
            <div className="font-script" style={{ fontSize: 10, color: '#8c8c8c' }}>
              LIVE LAYOUT PREVIEW (PAGE 1 OF {totalPages})
            </div>

            {/* Simulated Paper Sheet */}
            <div
              style={{
                width: prevW,
                height: prevH,
                background: '#f7f7f7',
                color: '#1c1c1c',
                boxShadow: '0 8px 26px rgba(0,0,0,0.55)',
                padding: `${padPx}px`,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                borderRadius: 2,
              }}
            >
              {/* Sheet Header */}
              <div
                className="font-script"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  borderBottom: '1px solid #333333',
                  paddingBottom: 2,
                  marginBottom: 4,
                  fontSize: 7,
                  fontWeight: 700,
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '58%' }}>
                  {projectName.toUpperCase()}
                </span>
                <span style={{ fontWeight: 400, color: '#555555', fontSize: 6 }}>
                  {aspectShortLabel} | {fps}fps | 1/{totalPages}
                </span>
              </div>

              {/* Panel Rows */}
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  minHeight: 0,
                }}
              >
                {previewSlice.map((panel, slotIdx) => {
                  const nextPanel = previewSlice[slotIdx + 1];
                  const sameShot =
                    nextPanel && Boolean(panel.shotId && panel.shotId === nextPanel.shotId);
                  const charColor = getCharacterColor(panel.character, characterColors);

                  return (
                    <React.Fragment key={panel.id}>
                      <div
                        style={{
                          flex: 1,
                          minHeight: 0,
                          border: '1px solid #444444',
                          display: 'flex',
                          overflow: 'hidden',
                        }}
                      >
                        {/* Left Column: Cut #, Text */}
                        <div
                          className="font-script"
                          style={{
                            width: leftColPct,
                            borderRight: '1px solid #444444',
                            padding: '2px 3px',
                            fontSize: 5.8,
                            lineHeight: 1.25,
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              borderBottom: '0.5px solid #cccccc',
                              paddingBottom: 1,
                              marginBottom: 1.5,
                              fontWeight: 700,
                            }}
                          >
                            <span>
                              {previewShotMeta[slotIdx]?.isFirstInShot
                                ? `SH ${String(previewShotMeta[slotIdx].shotNumber).padStart(3, '0')} `
                                : ''}
                              #{String(slotIdx + 1).padStart(3, '0')}
                            </span>
                            <span style={{ fontWeight: 400, color: '#666666' }}>
                              {panel.durationSeconds.toFixed(1)}s
                            </span>
                          </div>
                          {panel.character && (
                            <div style={{ fontWeight: 700, color: charColor || '#222222' }}>
                              {panel.character}
                            </div>
                          )}
                          <div
                            style={{
                              fontWeight: panel.scriptType === 'slugline' ? 700 : 400,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              display: '-webkit-box',
                              WebkitLineClamp: opts.panelsPerPage >= 6 ? 2 : 3,
                              WebkitBoxOrient: 'vertical',
                            }}
                          >
                            {panel.text || '(Blank)'}
                          </div>
                        </div>

                        {/* Right Column: Drawing with optional Black Bars */}
                        <div
                          style={{
                            flex: 1,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 2,
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              height: '100%',
                              maxWidth: '100%',
                              aspectRatio: `${aspectRatio}`,
                              background: opts.showBlackBars ? '#101010' : 'transparent',
                              padding: opts.showBlackBars ? '3px 0' : 0,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <PanelThumbnail
                              elements={panel.elements}
                              aspectRatio={aspectRatio}
                              width={180}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Squiggly zig-zag line with "CUT" between panels not in the same shot */}
                      {nextPanel && (
                        <div style={{ position: 'relative', height: 7, display: 'flex', alignItems: 'center' }}>
                          {!sameShot && (
                            <>
                              <svg
                                width="100%"
                                height="6"
                                viewBox="0 0 200 6"
                                preserveAspectRatio="none"
                              >
                                <polyline
                                  fill="none"
                                  stroke="#333333"
                                  strokeWidth="0.9"
                                  points="0,3 5,1 10,5 15,1 20,5 25,1 30,5 35,1 40,5 45,1 50,5 55,1 60,5 65,1 70,5 75,1 80,5 85,1 90,5 95,1 100,5 105,1 110,5 115,1 120,5 125,1 130,5 135,1 140,5 145,1 150,5 155,1 160,5 165,1 170,5 175,1 180,5 185,1 190,5 195,1 200,3"
                                />
                              </svg>
                              <span
                                className="font-script"
                                style={{
                                  position: 'absolute',
                                  left: '50%',
                                  transform: 'translateX(-50%)',
                                  background: '#f7f7f7',
                                  padding: '0 3px',
                                  fontSize: 5,
                                  fontWeight: 700,
                                  color: '#222222',
                                  lineHeight: 1,
                                }}
                              >
                                CUT
                              </span>
                            </>
                          )}
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="ss-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="ss-btn ss-btn-active"
            onClick={() => onExport(opts)}
            style={{ fontWeight: 600, padding: '7px 14px' }}
          >
            <FileDown size={14} /> Export PDF
          </button>
        </div>
      </div>
    </div>
  );
};
