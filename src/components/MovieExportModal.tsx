import React, { useMemo, useRef, useState } from 'react';
import { Clapperboard, Download, X } from 'lucide-react';
import { ScriptSketchProject } from '../types';
import {
  collectMovieSegments,
  DEFAULT_MOVIE_EXPORT_OPTIONS,
  exportMovie,
  getMovieDimensions,
  MovieExportOptions,
  MovieExportProgress,
  MovieResolution,
  MovieScopeMode,
  resolveMoviePanels,
} from '../exporters/movieExporter';

interface MovieExportModalProps {
  project: ScriptSketchProject;
  onComplete: (message: string) => void;
  onClose: () => void;
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export const MovieExportModal: React.FC<MovieExportModalProps> = ({
  project,
  onComplete,
  onClose,
}) => {
  const { sequences, scenes } = useMemo(() => collectMovieSegments(project), [project]);

  const [resolution, setResolution] = useState<MovieResolution>(
    DEFAULT_MOVIE_EXPORT_OPTIONS.resolution
  );
  const [scopeMode, setScopeMode] = useState<MovieScopeMode>('all');
  const [selectedSeqs, setSelectedSeqs] = useState<Set<string>>(
    () => new Set(sequences.map((s) => s.code))
  );
  const [selectedScenes, setSelectedScenes] = useState<Set<string>>(
    () => new Set(scenes.map((s) => s.id))
  );
  const [includeDialogueCaptions, setIncludeDialogueCaptions] = useState(false);
  const [includeSketchLayer, setIncludeSketchLayer] = useState(
    Boolean(project.sketchModeEnabled)
  );

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<MovieExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fullDims = useMemo(() => getMovieDimensions(project, 'full'), [project]);
  const halfDims = useMemo(() => getMovieDimensions(project, 'half'), [project]);

  const currentOptions = useMemo<MovieExportOptions>(
    () => ({
      resolution,
      scopeMode,
      selectedSequenceCodes: Array.from(selectedSeqs),
      selectedSceneIds: Array.from(selectedScenes),
      includeDialogueCaptions,
      includeSketchLayer,
    }),
    [
      resolution,
      scopeMode,
      selectedSeqs,
      selectedScenes,
      includeDialogueCaptions,
      includeSketchLayer,
    ]
  );

  const targetPanels = useMemo(
    () => resolveMoviePanels(project, currentOptions),
    [project, currentOptions]
  );

  const totalRuntimeSec = useMemo(
    () =>
      targetPanels.reduce(
        (acc, p) => acc + Math.max(0.1, Number(p.durationSeconds) || 2.0),
        0
      ),
    [targetPanels]
  );

  const toggleSeq = (code: string) => {
    setSelectedSeqs((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const toggleScene = (id: string) => {
    setSelectedScenes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleStartExport = async () => {
    if (targetPanels.length === 0 || isExporting) return;
    setErrorMsg(null);
    setIsExporting(true);
    setProgress({
      currentPanel: 1,
      totalPanels: targetPanels.length,
      elapsedSeconds: 0,
      totalSeconds: totalRuntimeSec,
    });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await exportMovie(
        project,
        currentOptions,
        (prog) => setProgress(prog),
        controller.signal
      );
      if (res.cancelled) {
        setIsExporting(false);
        setProgress(null);
        return;
      }
      onComplete(
        `Exported movie "${res.fileName}" (${res.panelCount} panels · ${formatDuration(
          res.durationSeconds
        )})`
      );
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Movie export failed.');
      setIsExporting(false);
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    if (isExporting && abortRef.current) {
      abortRef.current.abort();
      return;
    }
    onClose();
  };

  const pct =
    progress && progress.totalSeconds > 0
      ? Math.min(100, Math.round((progress.elapsedSeconds / progress.totalSeconds) * 100))
      : 0;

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
          width: 620,
          maxWidth: '96vw',
          maxHeight: '90vh',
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
            <Clapperboard size={16} color="#e5e5e5" />
            <strong style={{ fontSize: 14 }}>Export Timed Movie</strong>
            <span className="font-script" style={{ fontSize: 11, color: '#9a9a9a' }}>
              ({targetPanels.length} panel{targetPanels.length === 1 ? '' : 's'} ·{' '}
              {formatDuration(totalRuntimeSec)})
            </span>
          </div>
          <button className="ss-btn" onClick={handleCancel} disabled={isExporting}>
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
          {/* 1. Resolution: Full vs Half */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#a3a3a3', textTransform: 'uppercase' }}>
              Resolution
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                disabled={isExporting}
                className={`ss-btn ${resolution === 'full' ? 'ss-btn-active' : ''}`}
                onClick={() => setResolution('full')}
                style={{
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '9px 12px',
                  gap: 2,
                }}
              >
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>Full Resolution</span>
                <span className="font-script" style={{ fontSize: 11, color: '#a3a3a3' }}>
                  {fullDims.width} × {fullDims.height} px
                </span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                className={`ss-btn ${resolution === 'half' ? 'ss-btn-active' : ''}`}
                onClick={() => setResolution('half')}
                style={{
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '9px 12px',
                  gap: 2,
                }}
              >
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>Half Resolution</span>
                <span className="font-script" style={{ fontSize: 11, color: '#a3a3a3' }}>
                  {halfDims.width} × {halfDims.height} px (faster / smaller)
                </span>
              </button>
            </div>
          </div>

          {/* 2. Scope: All, Sequences, or Scenes */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#a3a3a3', textTransform: 'uppercase' }}>
              Include in Movie
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={isExporting}
                className={`ss-btn ${scopeMode === 'all' ? 'ss-btn-active' : ''}`}
                onClick={() => setScopeMode('all')}
              >
                Entire Script ({project.panels.length})
              </button>
              {sequences.length > 0 && (
                <button
                  type="button"
                  disabled={isExporting}
                  className={`ss-btn ${scopeMode === 'sequences' ? 'ss-btn-active' : ''}`}
                  onClick={() => setScopeMode('sequences')}
                >
                  Choose Sequences ({sequences.length})
                </button>
              )}
              <button
                type="button"
                disabled={isExporting}
                className={`ss-btn ${scopeMode === 'scenes' ? 'ss-btn-active' : ''}`}
                onClick={() => setScopeMode('scenes')}
              >
                Choose Scenes ({scenes.length})
              </button>
            </div>

            {scopeMode === 'sequences' && sequences.length > 0 && (
              <div
                style={{
                  background: '#1a1a1a',
                  border: '1px solid rgba(255,255,255,0.09)',
                  borderRadius: 8,
                  padding: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: '#a3a3a3' }}>
                    {selectedSeqs.size} of {sequences.length} sequences selected
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="ss-btn"
                      style={{ fontSize: 10.5, padding: '2px 7px' }}
                      disabled={isExporting}
                      onClick={() => setSelectedSeqs(new Set(sequences.map((s) => s.code)))}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="ss-btn"
                      style={{ fontSize: 10.5, padding: '2px 7px' }}
                      disabled={isExporting}
                      onClick={() => setSelectedSeqs(new Set())}
                    >
                      None
                    </button>
                  </div>
                </div>
                <div
                  style={{
                    maxHeight: 190,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  {sequences.map((seq) => (
                    <label
                      key={seq.code}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '5px 8px',
                        borderRadius: 6,
                        background: selectedSeqs.has(seq.code)
                          ? 'rgba(255,255,255,0.08)'
                          : 'transparent',
                        cursor: isExporting ? 'default' : 'pointer',
                        fontSize: 12,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <input
                          type="checkbox"
                          disabled={isExporting}
                          checked={selectedSeqs.has(seq.code)}
                          onChange={() => toggleSeq(seq.code)}
                        />
                        <span className="font-script" style={{ fontWeight: 700, color: '#fde047' }}>
                          {seq.label}
                        </span>
                      </span>
                      <span className="font-script" style={{ fontSize: 11, color: '#9a9a9a' }}>
                        {seq.panelCount} panels · {formatDuration(seq.durationSeconds)}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {scopeMode === 'scenes' && (
              <div
                style={{
                  background: '#1a1a1a',
                  border: '1px solid rgba(255,255,255,0.09)',
                  borderRadius: 8,
                  padding: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: '#a3a3a3' }}>
                    {selectedScenes.size} of {scenes.length} scenes selected
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="ss-btn"
                      style={{ fontSize: 10.5, padding: '2px 7px' }}
                      disabled={isExporting}
                      onClick={() => setSelectedScenes(new Set(scenes.map((s) => s.id)))}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="ss-btn"
                      style={{ fontSize: 10.5, padding: '2px 7px' }}
                      disabled={isExporting}
                      onClick={() => setSelectedScenes(new Set())}
                    >
                      None
                    </button>
                  </div>
                </div>
                <div
                  style={{
                    maxHeight: 200,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  {scenes.map((sc) => (
                    <label
                      key={sc.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '5px 8px',
                        borderRadius: 6,
                        background: selectedScenes.has(sc.id)
                          ? 'rgba(255,255,255,0.08)'
                          : 'transparent',
                        cursor: isExporting ? 'default' : 'pointer',
                        fontSize: 11.5,
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 8,
                          minWidth: 0,
                        }}
                      >
                        <input
                          type="checkbox"
                          disabled={isExporting}
                          checked={selectedScenes.has(sc.id)}
                          onChange={() => toggleScene(sc.id)}
                        />
                        {sc.sequenceCode && (
                          <span
                            className="font-script"
                            style={{
                              fontSize: 9.5,
                              padding: '1px 5px',
                              borderRadius: 4,
                              background: 'rgba(255,255,255,0.1)',
                              color: '#d4d4d4',
                              flexShrink: 0,
                            }}
                          >
                            SEQ {sc.sequenceCode}
                          </span>
                        )}
                        <span
                          className="font-script"
                          style={{
                            fontWeight: 700,
                            color: '#e5e5e5',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {sc.label}
                        </span>
                      </span>
                      <span
                        className="font-script"
                        style={{ fontSize: 10.5, color: '#9a9a9a', flexShrink: 0 }}
                      >
                        {sc.panelCount}p · {formatDuration(sc.durationSeconds)}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 3. Optional Overlays */}
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 12, color: '#d4d4d4' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                disabled={isExporting}
                checked={includeDialogueCaptions}
                onChange={(e) => setIncludeDialogueCaptions(e.target.checked)}
              />
              <span>Burn in script captions</span>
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

          {/* Live Recording Progress */}
          {isExporting && progress && (
            <div
              style={{
                background: '#1a1a1a',
                border: '1px solid rgba(56,189,248,0.35)',
                borderRadius: 8,
                padding: '10px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 11.5,
                  color: '#e5e5e5',
                }}
              >
                <span>
                  Recording panel {progress.currentPanel} / {progress.totalPanels}...
                </span>
                <span className="font-script" style={{ color: '#38bdf8' }}>
                  {formatDuration(progress.elapsedSeconds)} / {formatDuration(progress.totalSeconds)} ({pct}%)
                </span>
              </div>
              <div
                style={{
                  height: 6,
                  borderRadius: 99,
                  background: 'rgba(255,255,255,0.1)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    background: '#38bdf8',
                    transition: 'width 120ms linear',
                  }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div style={{ fontSize: 12, color: '#f87171' }}>{errorMsg}</div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '11px 16px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            background: '#222222',
          }}
        >
          <span style={{ fontSize: 11, color: '#9a9a9a' }}>
            Follows panel timing ({project.fps || 24} fps)
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="ss-btn" onClick={handleCancel}>
              {isExporting ? 'Cancel Recording' : 'Close'}
            </button>
            <button
              type="button"
              className="ss-btn ss-btn-active"
              disabled={isExporting || targetPanels.length === 0}
              onClick={handleStartExport}
              style={{ fontWeight: 700 }}
            >
              <Download size={14} /> {isExporting ? 'Recording...' : 'Export Movie'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
