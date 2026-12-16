import React, { useState } from 'react';
import { Clock, Film, Layers, ListTree, Pin, X } from 'lucide-react';

export interface SceneTimeSlice {
  sceneId: string;
  sceneNumber: number;
  label: string;
  color: string;
  seconds: number;
  drawnPanels: number;
  totalPanels: number;
}

interface ProgressWidgetProps {
  drawnCount: number;
  totalCount: number;
  sequenceCount: number;
  sceneCount: number;
  shotCount: number;
  totalRuntimeSeconds: number;
  fps: number;
  drawingTimeSeconds: number;
  sceneSlices: SceneTimeSlice[];
  topOffset?: number;
  rightOffset?: number;
}

function formatDuration(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatRuntime(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  if (mins > 0) {
    return `${mins}m ${rem.toFixed(1)}s`;
  }
  return `${rem.toFixed(1)}s`;
}

/**
 * Helper to create an SVG pie wedge path from startAngle to endAngle (radians, -PI/2 = 12 o'clock).
 */
function describeWedge(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  const x1 = cx + r * Math.cos(startAngle);
  const y1 = cy + r * Math.sin(startAngle);
  const x2 = cx + r * Math.cos(endAngle);
  const y2 = cy + r * Math.sin(endAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

export const ProgressWidget: React.FC<ProgressWidgetProps> = ({
  drawnCount,
  totalCount,
  sequenceCount,
  sceneCount,
  shotCount,
  totalRuntimeSeconds,
  fps,
  drawingTimeSeconds,
  sceneSlices,
  topOffset = 58,
  rightOffset = 12,
}) => {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);

  const isExpanded = hovered || pinned;

  const progressFraction = totalCount > 0 ? Math.min(1, drawnCount / totalCount) : 0;
  const pct = Math.round(progressFraction * 100);

  const size = 46;
  const cx = size / 2;
  const cy = size / 2;
  const r = 21;

  // Build colored pie wedges inside the progress arc proportional to time spent in each scene
  const activeSlices = sceneSlices.filter((s) => s.seconds > 0);
  const totalSceneSeconds = activeSlices.reduce((acc, s) => acc + s.seconds, 0);

  const totalSweep = progressFraction * Math.PI * 2;
  const wedges: { key: string; color: string; start: number; end: number }[] = [];

  if (progressFraction > 0) {
    if (totalSceneSeconds > 0 && activeSlices.length > 0) {
      let angle = -Math.PI / 2;
      for (const s of activeSlices) {
        const span = (s.seconds / totalSceneSeconds) * totalSweep;
        if (span > 0.001) {
          wedges.push({
            key: s.sceneId,
            color: s.color,
            start: angle,
            end: angle + span,
          });
          angle += span;
        }
      }
    } else {
      wedges.push({
        key: 'default',
        color: pct === 100 ? '#4ade80' : '#d4d4d4',
        start: -Math.PI / 2,
        end: -Math.PI / 2 + totalSweep,
      });
    }
  }

  const avgSecPerDrawn = drawnCount > 0 ? drawingTimeSeconds / drawnCount : 0;
  const remainingPanels = Math.max(0, totalCount - drawnCount);
  const estRemainingSec = drawnCount > 0 ? remainingPanels * avgSecPerDrawn : 0;

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'fixed',
        top: `calc(${topOffset}px + var(--ss-safe-top))`,
        right: rightOffset,
        zIndex: isExpanded ? 120 : 48,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        transition: 'right 180ms ease',
      }}
    >
      {/* Compact Pie Chart button (hover to expand, click to pin open) */}
      <button
        type="button"
        onClick={() => setPinned((v) => !v)}
        className="ss-panel-bar"
        style={{
          borderRadius: '50%',
          padding: 4,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: pinned ? '0 0 0 2px rgba(255,255,255,0.45)' : 'none',
        }}
        title="Hover for Project Stats • Click to pin open"
      >
        <div style={{ position: 'relative', width: size, height: size }}>
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <circle cx={cx} cy={cy} r={r} fill="rgba(255, 255, 255, 0.1)" />

            {wedges.length === 1 && progressFraction >= 0.999 ? (
              <circle cx={cx} cy={cy} r={r} fill={wedges[0].color} />
            ) : (
              wedges.map((w) => {
                const safeEnd =
                  w.end - w.start >= Math.PI * 2 - 0.001 ? w.start + Math.PI * 2 - 0.001 : w.end;
                return (
                  <path
                    key={w.key}
                    d={describeWedge(cx, cy, r, w.start, safeEnd)}
                    fill={w.color}
                  />
                );
              })
            )}

            <circle cx={cx} cy={cy} r={12.5} fill="#181818" />
          </svg>
          <div
            className="font-script"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 9.5,
              fontWeight: 700,
              color: pct === 100 ? '#4ade80' : '#ebebeb',
            }}
          >
            {pct}%
          </div>
        </div>
      </button>

      {/* Expandable Project Stats Panel */}
      {isExpanded && (
        <div
          className="ss-panel-bar"
          style={{
            marginTop: 6,
            width: 280,
            borderRadius: 10,
            padding: '12px 13px',
            boxShadow: '0 16px 40px rgba(0,0,0,0.65)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {/* Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottom: '1px solid rgba(255,255,255,0.09)',
              paddingBottom: 6,
            }}
          >
            <strong style={{ fontSize: 12, color: '#f0f0f0', letterSpacing: '0.02em' }}>
              Project Stats
            </strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                className={`ss-btn ${pinned ? 'ss-btn-active' : ''}`}
                style={{ padding: 3 }}
                onClick={() => setPinned((v) => !v)}
                title={pinned ? 'Unpin Stats Panel' : 'Pin Stats Panel Open'}
              >
                <Pin size={11} />
              </button>
              {pinned && (
                <button
                  className="ss-btn"
                  style={{ padding: 3 }}
                  onClick={() => {
                    setPinned(false);
                    setHovered(false);
                  }}
                  title="Close"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          {/* Count Tiles: Panels, Sequences, Scenes, Shots */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: 6,
            }}
          >
            <div
              style={{
                background: '#222222',
                borderRadius: 7,
                padding: '7px 6px',
                textAlign: 'center',
                border: '1px solid rgba(255,255,255,0.07)',
              }}
            >
              <div style={{ fontSize: 10, color: '#999999', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
                <Layers size={10} /> Panels
              </div>
              <div className="font-script" style={{ fontSize: 13, fontWeight: 700, color: '#f0f0f0', marginTop: 2 }}>
                {drawnCount}/{totalCount}
              </div>
            </div>

            <div
              style={{
                background: '#222222',
                borderRadius: 7,
                padding: '7px 6px',
                textAlign: 'center',
                border: '1px solid rgba(255,255,255,0.07)',
              }}
            >
              <div style={{ fontSize: 10, color: '#999999', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
                <Film size={10} /> Sequences
              </div>
              <div className="font-script" style={{ fontSize: 13, fontWeight: 700, color: '#f0f0f0', marginTop: 2 }}>
                {sequenceCount}
              </div>
            </div>

            <div
              style={{
                background: '#222222',
                borderRadius: 7,
                padding: '7px 6px',
                textAlign: 'center',
                border: '1px solid rgba(255,255,255,0.07)',
              }}
            >
              <div style={{ fontSize: 10, color: '#999999', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
                <ListTree size={10} /> Scenes
              </div>
              <div className="font-script" style={{ fontSize: 13, fontWeight: 700, color: '#f0f0f0', marginTop: 2 }}>
                {sceneCount}
              </div>
            </div>

            <div
              style={{
                background: '#222222',
                borderRadius: 7,
                padding: '7px 6px',
                textAlign: 'center',
                border: '1px solid rgba(255,255,255,0.07)',
              }}
            >
              <div style={{ fontSize: 10, color: '#999999', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
                <Film size={10} /> Shots
              </div>
              <div className="font-script" style={{ fontSize: 13, fontWeight: 700, color: '#f0f0f0', marginTop: 2 }}>
                {shotCount}
              </div>
            </div>
          </div>

          {/* Time Data Section */}
          <div
            style={{
              background: '#202020',
              borderRadius: 7,
              padding: '8px 10px',
              border: '1px solid rgba(255,255,255,0.07)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
              fontSize: 11,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ color: '#a3a3a3', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Clock size={11} /> Drawing Time
              </span>
              <span className="font-script" style={{ color: '#ffffff', fontWeight: 700 }}>
                {formatDuration(drawingTimeSeconds)}
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ color: '#a3a3a3' }}>Animatic Runtime ({fps}fps)</span>
              <span className="font-script" style={{ color: '#d4d4d4' }}>
                {formatRuntime(totalRuntimeSeconds)}
              </span>
            </div>

            {drawnCount > 0 && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#a3a3a3' }}>Avg / Drawn Panel</span>
                  <span className="font-script" style={{ color: '#d4d4d4' }}>
                    {formatDuration(avgSecPerDrawn)}
                  </span>
                </div>
                {remainingPanels > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#a3a3a3' }}>Est. Remaining</span>
                    <span className="font-script" style={{ color: '#d4d4d4' }}>
                      ~{formatDuration(estRemainingSec)}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Per-Scene Time & Progress Breakdown */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ fontSize: 10, color: '#8c8c8c', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Time by Scene
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 160, overflowY: 'auto' }}>
              {sceneSlices.length === 0 ? (
                <div style={{ fontSize: 11, color: '#8c8c8c' }}>No scenes yet.</div>
              ) : (
                sceneSlices.map((s) => (
                  <div
                    key={s.sceneId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 11,
                      opacity: s.seconds > 0 || s.drawnPanels > 0 ? 1 : 0.55,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: s.color,
                          flexShrink: 0,
                        }}
                      />
                      <span
                        className="font-script"
                        style={{
                          color: '#d4d4d4',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={s.label}
                      >
                        SC{String(s.sceneNumber).padStart(2, '0')} {s.label}
                      </span>
                    </div>
                    <span className="font-script" style={{ color: '#999999', flexShrink: 0, fontSize: 10 }}>
                      {s.drawnPanels}/{s.totalPanels}
                    </span>
                    <span className="font-script" style={{ color: '#cccccc', flexShrink: 0, minWidth: 36, textAlign: 'right' }}>
                      {formatDuration(s.seconds)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
