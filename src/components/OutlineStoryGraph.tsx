import React, { useEffect, useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import { getCharacterColor, StoryboardPanel } from '../types';
import { WorkingSectionRange } from './ScriptModeView';

export interface StoryGraphScene {
  sceneNumber: number;
  panelIndex: number;
  endPanelIndex: number;
  slugline: string;
  sequenceCode?: string;
  totalPanelsInScene: number;
  drawnPanelsInScene: number;
  containsCurrent: boolean;
}

interface OutlineStoryGraphProps {
  panels: StoryboardPanel[];
  scenes: StoryGraphScene[];
  currentIndex: number;
  workingSection: WorkingSectionRange | null;
  characterColors: Record<string, string>;
  onSetWorkingSection: (range: WorkingSectionRange | null) => void;
  onJumpToPanel: (index: number) => void;
  onClose: () => void;
}

const LOCATION_PALETTE = [
  '#2563eb', // cobalt
  '#d97706', // amber
  '#059669', // emerald
  '#dc2626', // crimson
  '#7c3aed', // violet
  '#0891b2', // cyan
  '#db2777', // rose
  '#65a30d', // lime
  '#ea580c', // orange
  '#4f46e5', // indigo
  '#0d9488', // teal
  '#9333ea', // purple
  '#ca8a04', // gold
  '#be123c', // ruby
];

const TIME_OF_DAY_SUFFIX =
  /\s*[-–—]\s*(DAY|NIGHT|DAWN|DUSK|SUNSET|SUNRISE|MORNING|EVENING|LATER|CONTINUOUS|SAME|MOMENTS LATER|FLASHBACK|PRESENT|MONTAGE|INTERCUT|TIMECUT|ESTABLISHING SHOT|VARIOUS|A LITTLE LATER|THE NEXT NIGHT|RESUMING|CONT'D)(\b.*)?$/i;

/**
 * Normalize a screenplay slugline into a canonical location name so returning
 * to the same place (e.g. "INT. CASINO - NIGHT" & "INT. CASINO - DAY - MONTAGE")
 * always shares the same location color.
 */
function extractCanonicalLocation(slugline: string): string {
  let s = (slugline || '').toUpperCase().trim();
  s = s.replace(/^(INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?|INT\.?|EXT\.?)\s+/i, '');
  // Strip parentheticals like (MONTHS EARLIER), (PRESENT)
  s = s.replace(/\([^)]*\)/g, '').trim();
  // Iteratively strip trailing time-of-day / continuity tags
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s.replace(TIME_OF_DAY_SUFFIX, '').trim();
  }
  s = s.replace(/[-–—:\s]+$/g, '').replace(/\s+/g, ' ').trim();
  return s || 'UNTITLED LOCATION';
}

function normalizeCharacterName(raw?: string): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\([^)]*\)/g, '')
    .replace(/\^$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  if (!cleaned || cleaned.length < 2) return null;
  return cleaned;
}

export const OutlineStoryGraph: React.FC<OutlineStoryGraphProps> = ({
  panels,
  scenes,
  currentIndex,
  workingSection,
  characterColors,
  onSetWorkingSection,
  onJumpToPanel,
  onClose,
}) => {
  const [showCharacters, setShowCharacters] = useState(true);
  const [showLocations, setShowLocations] = useState(true);
  const [animRunId, setAnimRunId] = useState(0);
  const [revealProgress, setRevealProgress] = useState(false);
  const [hoveredInfo, setHoveredInfo] = useState<{
    scene: StoryGraphScene;
    label?: string;
    detail?: string;
  } | null>(null);

  // Trigger smooth left-to-right sweep animation whenever opened, toggled, or replayed
  useEffect(() => {
    setRevealProgress(false);
    const raf1 = requestAnimationFrame(() => {
      const raf2 = requestAnimationFrame(() => {
        setRevealProgress(true);
      });
      return () => cancelAnimationFrame(raf2);
    });
    return () => cancelAnimationFrame(raf1);
  }, [animRunId, showCharacters, showLocations, scenes.length]);

  const totalPanels = Math.max(1, panels.length);
  const approxPages = Math.max(1, Math.round(totalPanels / 14));

  // Build sequence vertical bands across the episode
  const sequenceBands = useMemo(() => {
    const bands: {
      code: string;
      startPanel: number;
      endPanel: number;
      index: number;
    }[] = [];
    for (const sc of scenes) {
      const code = sc.sequenceCode || '';
      const last = bands[bands.length - 1];
      if (last && last.code === code) {
        last.endPanel = sc.endPanelIndex;
      } else {
        bands.push({
          code,
          startPanel: sc.panelIndex,
          endPanel: sc.endPanelIndex,
          index: bands.length,
        });
      }
    }
    return bands;
  }, [scenes]);

  // Compute character appearances per scene (speaking dialogue + mentioned in action lines)
  const { characterLanes, sceneCharactersMap } = useMemo(() => {
    const totalCounts = new Map<string, number>();
    const perSceneChars = new Map<number, Set<string>>();

    // First pass: gather all speaking characters
    const knownSpeakers = new Set<string>();
    for (const p of panels) {
      const ch = normalizeCharacterName(p.character);
      if (ch) knownSpeakers.add(ch);
    }

    // Escape regex helper for matching known character names in action lines
    const speakerPatterns: { name: string; re: RegExp }[] = Array.from(knownSpeakers)
      .filter((name) => name.length >= 3 && !/^(VOICE|GUARD|MAN|WOMAN|KID|BOSS|GOON|DRIVER|PATRON|PARTIER|OGRE)/.test(name))
      .map((name) => ({
        name,
        re: new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'),
      }));

    for (const sc of scenes) {
      const charsInScene = new Set<string>();
      for (let i = sc.panelIndex; i <= sc.endPanelIndex; i++) {
        const p = panels[i];
        if (!p) continue;
        const speaker = normalizeCharacterName(p.character);
        if (speaker) {
          charsInScene.add(speaker);
          totalCounts.set(speaker, (totalCounts.get(speaker) || 0) + 1);
        } else if (p.scriptType === 'action' && p.text) {
          for (const sp of speakerPatterns) {
            if (sp.re.test(p.text)) {
              charsInScene.add(sp.name);
              totalCounts.set(sp.name, (totalCounts.get(sp.name) || 0) + 0.5);
            }
          }
        }
      }
      perSceneChars.set(sc.sceneNumber, charsInScene);
    }

    // Build contiguous horizontal spans per character
    const sortedNames = Array.from(totalCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 18) // Top 18 characters keep graph clean & legible
      .map(([name]) => name);

    const lanes = sortedNames.map((name) => {
      const color = getCharacterColor(name, characterColors);
      const spans: { startPanel: number; endPanel: number; scenes: StoryGraphScene[] }[] = [];
      for (const sc of scenes) {
        if (!perSceneChars.get(sc.sceneNumber)?.has(name)) continue;
        const prev = spans[spans.length - 1];
        if (prev && prev.endPanel + 1 === sc.panelIndex) {
          prev.endPanel = sc.endPanelIndex;
          prev.scenes.push(sc);
        } else {
          spans.push({ startPanel: sc.panelIndex, endPanel: sc.endPanelIndex, scenes: [sc] });
        }
      }
      return { name, color, spans };
    });

    return { characterLanes: lanes, sceneCharactersMap: perSceneChars };
  }, [panels, scenes, characterColors]);

  // Compute canonical locations & consistent colors across the episode
  const { locationLanes, locationColorMap, sceneLocationMap } = useMemo(() => {
    const locCounts = new Map<string, number>();
    const scLoc = new Map<number, string>();
    for (const sc of scenes) {
      const loc = extractCanonicalLocation(sc.slugline);
      scLoc.set(sc.sceneNumber, loc);
      locCounts.set(loc, (locCounts.get(loc) || 0) + sc.totalPanelsInScene);
    }

    const sortedLocs = Array.from(locCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([loc]) => loc);

    const colorMap = new Map<string, string>();
    sortedLocs.forEach((loc, idx) => {
      colorMap.set(loc, LOCATION_PALETTE[idx % LOCATION_PALETTE.length]);
    });

    const lanes = sortedLocs.slice(0, 18).map((loc) => {
      const color = colorMap.get(loc) || LOCATION_PALETTE[0];
      const spans: { startPanel: number; endPanel: number; scenes: StoryGraphScene[] }[] = [];
      for (const sc of scenes) {
        if (scLoc.get(sc.sceneNumber) !== loc) continue;
        const prev = spans[spans.length - 1];
        if (prev && prev.endPanel + 1 === sc.panelIndex) {
          prev.endPanel = sc.endPanelIndex;
          prev.scenes.push(sc);
        } else {
          spans.push({ startPanel: sc.panelIndex, endPanel: sc.endPanelIndex, scenes: [sc] });
        }
      }
      return { location: loc, color, spans };
    });

    return { locationLanes: lanes, locationColorMap: colorMap, sceneLocationMap: scLoc };
  }, [scenes]);

  const toPct = (panelIdx: number) => `${(panelIdx / totalPanels) * 100}%`;
  const widthPct = (startIdx: number, endIdx: number) =>
    `${Math.max(0.35, ((endIdx - startIdx + 1) / totalPanels) * 100)}%`;

  const playheadPct = `${((currentIndex + 0.5) / totalPanels) * 100}%`;

  const handleSceneClick = (sc: StoryGraphScene) => {
    onSetWorkingSection({ startIndex: sc.panelIndex, endIndex: sc.endPanelIndex });
  };

  const handleSceneDoubleClick = (sc: StoryGraphScene) => {
    onSetWorkingSection({ startIndex: sc.panelIndex, endIndex: sc.endPanelIndex });
    onJumpToPanel(sc.panelIndex);
    onClose();
  };

  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        padding: '14px 18px 18px',
        gap: 10,
        overflow: 'hidden',
      }}
    >
      {/* Top Graph Controls & Checkboxes */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          background: '#1e1e1e',
          border: '1px solid rgba(255,255,255,0.1)',
          borderRadius: 9,
          padding: '8px 12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <span className="font-script" style={{ fontSize: 12, fontWeight: 700, color: '#e5e5e5' }}>
            EPISODE STORY GRAPH
          </span>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: showCharacters ? '#f0f0f0' : '#8a8a8a',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={showCharacters}
              onChange={(e) => setShowCharacters(e.target.checked)}
            />
            Characters ({characterLanes.length})
          </label>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: showLocations ? '#f0f0f0' : '#8a8a8a',
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={showLocations}
              onChange={(e) => setShowLocations(e.target.checked)}
            />
            Locations ({locationLanes.length})
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {hoveredInfo ? (
            <div
              className="font-script"
              style={{
                fontSize: 11,
                color: '#d4d4d4',
                maxWidth: 420,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {hoveredInfo.scene.sequenceCode ? `SEQ ${hoveredInfo.scene.sequenceCode} · ` : ''}
              SC {hoveredInfo.scene.sceneNumber}: {hoveredInfo.scene.slugline}
              {hoveredInfo.detail ? ` — ${hoveredInfo.detail}` : ''}
            </div>
          ) : (
            <span style={{ fontSize: 10.5, color: '#8a8a8a' }}>
              Click any band to set Working Area · Double-click to open scene
            </span>
          )}
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 11, padding: '3px 8px' }}
            onClick={() => setAnimRunId((n) => n + 1)}
            title="Replay left-to-right timeline sweep animation"
          >
            <Play size={11} /> Replay
          </button>
        </div>
      </div>

      {/* Main Light-Grey Horizontal Story Graph */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          background: '#d6d6d6',
          borderRadius: 10,
          border: '1px solid rgba(255,255,255,0.16)',
          display: 'flex',
          flexDirection: 'column',
          color: '#1e1e1e',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.4)',
        }}
      >
        {/* Top Sequence Header Strip */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(0,0,0,0.16)',
            background: '#c9c9c9',
            position: 'sticky',
            top: 0,
            zIndex: 10,
          }}
        >
          <div
            className="font-script"
            style={{
              width: 150,
              flexShrink: 0,
              padding: '6px 10px',
              fontSize: 10,
              fontWeight: 800,
              color: '#3a3a3a',
              borderRight: '1px solid rgba(0,0,0,0.18)',
              letterSpacing: '0.04em',
            }}
          >
            TIMELINE ({scenes.length} SC)
          </div>
          <div style={{ flex: 1, position: 'relative', height: 26, overflow: 'hidden' }}>
            {sequenceBands.map((band, bIdx) => (
              <div
                key={`seq-hdr-${bIdx}`}
                style={{
                  position: 'absolute',
                  left: toPct(band.startPanel),
                  width: widthPct(band.startPanel, band.endPanel),
                  top: 0,
                  bottom: 0,
                  borderLeft: bIdx > 0 ? '1.5px solid rgba(0,0,0,0.26)' : 'none',
                  background: bIdx % 2 === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.05)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'hidden',
                  padding: '0 2px',
                }}
                title={band.code ? `SEQ ${band.code}` : 'Unsequenced'}
              >
                <span
                  className="font-script"
                  style={{
                    fontSize: 9,
                    fontWeight: 800,
                    color: '#2e2e2e',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {band.code ? `${band.code}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Graph Body with Light-Grey Alternating Scene/Sequence Vertical Backdrop */}
        <div style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column' }}>
          {/* Shared Vertical Backdrop Layer (aligned strictly to the right of the 150px label column) */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: 150,
              right: 0,
              pointerEvents: 'none',
              zIndex: 0,
            }}
          >
            {/* Alternating light-grey scene bands */}
            {scenes.map((sc, sIdx) => (
              <div
                key={`bg-sc-${sc.sceneNumber}`}
                style={{
                  position: 'absolute',
                  left: toPct(sc.panelIndex),
                  width: widthPct(sc.panelIndex, sc.endPanelIndex),
                  top: 0,
                  bottom: 0,
                  background: sIdx % 2 === 0 ? '#dcdcdc' : '#cecece',
                  borderLeft: sIdx > 0 ? '1px solid rgba(0,0,0,0.08)' : 'none',
                }}
              />
            ))}
            {/* Crisp vertical sequence dividers */}
            {sequenceBands.map((band, bIdx) =>
              bIdx > 0 ? (
                <div
                  key={`seq-div-${bIdx}`}
                  style={{
                    position: 'absolute',
                    left: toPct(band.startPanel),
                    top: 0,
                    bottom: 0,
                    width: 1.5,
                    background: 'rgba(0,0,0,0.24)',
                  }}
                />
              ) : null
            )}
            {/* Active Working Area highlight frame */}
            {workingSection && (
              <div
                style={{
                  position: 'absolute',
                  left: toPct(workingSection.startIndex),
                  width: widthPct(workingSection.startIndex, workingSection.endIndex),
                  top: 0,
                  bottom: 0,
                  borderTop: '3px solid #262626',
                  background: 'rgba(255,255,255,0.12)',
                }}
              />
            )}
            {/* Current Panel Playhead */}
            <div
              style={{
                position: 'absolute',
                left: playheadPct,
                top: 0,
                bottom: 0,
                width: 2,
                background: 'rgba(20, 20, 20, 0.72)',
                zIndex: 5,
              }}
            />
          </div>

          {/* LOCATION OVERVIEW RIBBON (when Locations is checked) */}
          {showLocations && (
            <div
              style={{
                display: 'flex',
                borderBottom: '1.5px solid rgba(0,0,0,0.18)',
                position: 'relative',
                zIndex: 2,
                background: 'rgba(255,255,255,0.14)',
              }}
            >
              <div
                className="font-script"
                style={{
                  width: 150,
                  flexShrink: 0,
                  padding: '7px 10px',
                  fontSize: 10,
                  fontWeight: 800,
                  color: '#2a2a2a',
                  background: '#cccccc',
                  borderRight: '1px solid rgba(0,0,0,0.18)',
                }}
              >
                LOCATION FLOW
              </div>
              <div
                style={{
                  flex: 1,
                  position: 'relative',
                  height: 26,
                  clipPath: revealProgress ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)',
                  transition: 'clip-path 850ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                {scenes.map((sc) => {
                  const loc = sceneLocationMap.get(sc.sceneNumber) || '';
                  const col = locationColorMap.get(loc) || '#525252';
                  return (
                    <div
                      key={`loc-ribbon-${sc.sceneNumber}`}
                      onMouseEnter={() => setHoveredInfo({ scene: sc, detail: loc })}
                      onMouseLeave={() => setHoveredInfo(null)}
                      onClick={() => handleSceneClick(sc)}
                      onDoubleClick={() => handleSceneDoubleClick(sc)}
                      style={{
                        position: 'absolute',
                        left: toPct(sc.panelIndex),
                        width: widthPct(sc.panelIndex, sc.endPanelIndex),
                        top: 4,
                        bottom: 4,
                        background: col,
                        opacity: 0.88,
                        borderRight: '1px solid rgba(255,255,255,0.45)',
                        cursor: 'pointer',
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* CHARACTER LANES */}
          {showCharacters && (
            <div style={{ position: 'relative', zIndex: 2 }}>
              <div
                style={{
                  display: 'flex',
                  borderBottom: '1px solid rgba(0,0,0,0.14)',
                  background: 'rgba(0,0,0,0.06)',
                }}
              >
                <div
                  className="font-script"
                  style={{
                    width: 150,
                    flexShrink: 0,
                    padding: '4px 10px',
                    fontSize: 9.5,
                    fontWeight: 800,
                    color: '#404040',
                    background: '#c4c4c4',
                    borderRight: '1px solid rgba(0,0,0,0.18)',
                    letterSpacing: '0.05em',
                  }}
                >
                  CHARACTERS
                </div>
                <div style={{ flex: 1 }} />
              </div>

              {characterLanes.length === 0 ? (
                <div style={{ padding: 14, fontSize: 12, color: '#525252', textAlign: 'center' }}>
                  No speaking characters detected in this script.
                </div>
              ) : (
                characterLanes.map((lane, laneIdx) => (
                  <div
                    key={`char-lane-${lane.name}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      borderBottom: '1px solid rgba(0,0,0,0.08)',
                      height: 26,
                    }}
                  >
                    <div
                      className="font-script"
                      style={{
                        width: 150,
                        flexShrink: 0,
                        height: '100%',
                        padding: '0 8px',
                        background: '#cfcfcf',
                        borderRight: '1px solid rgba(0,0,0,0.18)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        overflow: 'hidden',
                      }}
                    >
                      <span
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: '50%',
                          background: lane.color,
                          border: '1px solid rgba(0,0,0,0.35)',
                          flexShrink: 0,
                        }}
                      />
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          color: '#1e1e1e',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {lane.name}
                      </span>
                    </div>

                    <div
                      style={{
                        flex: 1,
                        position: 'relative',
                        height: '100%',
                        clipPath: revealProgress ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)',
                        transition: `clip-path ${760 + Math.min(480, laneIdx * 45)}ms cubic-bezier(0.22, 1, 0.36, 1)`,
                      }}
                    >
                      {lane.spans.map((span, spIdx) => (
                        <div
                          key={`cs-${lane.name}-${spIdx}`}
                          onMouseEnter={() =>
                            setHoveredInfo({
                              scene: span.scenes[0],
                              detail: `${lane.name} (${span.scenes.length} sc)`,
                            })
                          }
                          onMouseLeave={() => setHoveredInfo(null)}
                          onClick={() => handleSceneClick(span.scenes[0])}
                          onDoubleClick={() => handleSceneDoubleClick(span.scenes[0])}
                          style={{
                            position: 'absolute',
                            left: toPct(span.startPanel),
                            width: widthPct(span.startPanel, span.endPanel),
                            top: 5,
                            bottom: 5,
                            background: lane.color,
                            borderRadius: 4,
                            border: '1px solid rgba(0,0,0,0.28)',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.18)',
                            cursor: 'pointer',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* LOCATION LANES */}
          {showLocations && (
            <div style={{ position: 'relative', zIndex: 2 }}>
              <div
                style={{
                  display: 'flex',
                  borderBottom: '1px solid rgba(0,0,0,0.14)',
                  background: 'rgba(0,0,0,0.06)',
                }}
              >
                <div
                  className="font-script"
                  style={{
                    width: 150,
                    flexShrink: 0,
                    padding: '4px 10px',
                    fontSize: 9.5,
                    fontWeight: 800,
                    color: '#404040',
                    background: '#c4c4c4',
                    borderRight: '1px solid rgba(0,0,0,0.18)',
                    letterSpacing: '0.05em',
                  }}
                >
                  LOCATIONS
                </div>
                <div style={{ flex: 1 }} />
              </div>

              {locationLanes.map((lane, laneIdx) => (
                <div
                  key={`loc-lane-${lane.location}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    borderBottom: '1px solid rgba(0,0,0,0.08)',
                    height: 24,
                  }}
                >
                  <div
                    className="font-script"
                    title={lane.location}
                    style={{
                      width: 150,
                      flexShrink: 0,
                      height: '100%',
                      padding: '0 8px',
                      background: '#cfcfcf',
                      borderRight: '1px solid rgba(0,0,0,0.18)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      overflow: 'hidden',
                    }}
                  >
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: 2,
                        background: lane.color,
                        border: '1px solid rgba(0,0,0,0.3)',
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        color: '#262626',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {lane.location}
                    </span>
                  </div>

                  <div
                    style={{
                      flex: 1,
                      position: 'relative',
                      height: '100%',
                      clipPath: revealProgress ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)',
                      transition: `clip-path ${820 + Math.min(500, laneIdx * 40)}ms cubic-bezier(0.22, 1, 0.36, 1)`,
                    }}
                  >
                    {lane.spans.map((span, spIdx) => (
                      <div
                        key={`ls-${lane.location}-${spIdx}`}
                        onMouseEnter={() => {
                          const chars = Array.from(
                            sceneCharactersMap.get(span.scenes[0].sceneNumber) || []
                          ).slice(0, 4);
                          setHoveredInfo({
                            scene: span.scenes[0],
                            detail: chars.length > 0 ? chars.join(', ') : lane.location,
                          });
                        }}
                        onMouseLeave={() => setHoveredInfo(null)}
                        onClick={() => handleSceneClick(span.scenes[0])}
                        onDoubleClick={() => handleSceneDoubleClick(span.scenes[0])}
                        style={{
                          position: 'absolute',
                          left: toPct(span.startPanel),
                          width: widthPct(span.startPanel, span.endPanel),
                          top: 4,
                          bottom: 4,
                          background: lane.color,
                          borderRadius: 3,
                          border: '1px solid rgba(0,0,0,0.22)',
                          cursor: 'pointer',
                        }}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!showCharacters && !showLocations && (
            <div style={{ padding: 36, textAlign: 'center', fontSize: 12.5, color: '#525252', position: 'relative', zIndex: 2 }}>
              Check <strong>Characters</strong> or <strong>Locations</strong> above to visualize the episode timeline.
            </div>
          )}
        </div>

        {/* Bottom Page / Progress Axis (0 -> End) */}
        <div
          style={{
            display: 'flex',
            borderTop: '1px solid rgba(0,0,0,0.18)',
            background: '#c9c9c9',
            position: 'sticky',
            bottom: 0,
            zIndex: 10,
          }}
        >
          <div
            className="font-script"
            style={{
              width: 150,
              flexShrink: 0,
              padding: '5px 10px',
              fontSize: 9.5,
              fontWeight: 700,
              color: '#404040',
              borderRight: '1px solid rgba(0,0,0,0.18)',
            }}
          >
            ~{approxPages} PAGES · {totalPanels}p
          </div>
          <div
            className="font-script"
            style={{
              flex: 1,
              position: 'relative',
              height: 22,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0 8px',
              fontSize: 9.5,
              fontWeight: 700,
              color: '#3a3a3a',
            }}
          >
            <span>P.1 (Start)</span>
            <span>P.{Math.max(1, Math.round(approxPages * 0.25))}</span>
            <span>P.{Math.max(1, Math.round(approxPages * 0.5))}</span>
            <span>P.{Math.max(1, Math.round(approxPages * 0.75))}</span>
            <span>P.{approxPages} (End)</span>
          </div>
        </div>
      </div>
    </div>
  );
};
