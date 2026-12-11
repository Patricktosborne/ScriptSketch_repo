import React, { useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  Camera,
  MousePointer2,
  PenTool,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  getCharacterColor,
  SceneStageData,
  StageCameraPose,
  StageCharacter,
  StageKeyframe,
  StageMapStroke,
  StoryboardPanel,
} from '../types';

interface TopDownStageViewProps {
  sceneId: string;
  sceneLabel: string;
  scenePanels: StoryboardPanel[];
  currentPanel: StoryboardPanel;
  currentPanelIndexInProject: number;
  characterColors: Record<string, string>;
  stageData?: SceneStageData;
  onChangeStageData: (sceneId: string, next: SceneStageData) => void;
  onClose: () => void;
}

type StageTool = 'move' | 'wall' | 'box';

const WORLD_SIZE = 600;
const HALF = WORLD_SIZE / 2;

function buildDefaultStage(
  sceneId: string,
  scenePanels: StoryboardPanel[],
  characterColors: Record<string, string>
): SceneStageData {
  // Auto-populate unique speaking characters in this scene with their canonical colors
  const seen = new Set<string>();
  const characters: StageCharacter[] = [];
  for (const p of scenePanels) {
    if (!p.character) continue;
    const norm = p.character
      .replace(/\([^)]*\)/g, '')
      .replace(/\^$/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    characters.push({
      id: `char-${norm.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: norm,
      color: getCharacterColor(norm, characterColors) || '#38bdf8',
    });
  }
  return {
    sceneId,
    mapStrokes: [],
    characters,
    keyframes: {},
  };
}

function buildDefaultKeyframe(characters: StageCharacter[]): StageKeyframe {
  const charPos: Record<string, { x: number; y: number; angle: number }> = {};
  const count = characters.length;
  characters.forEach((c, i) => {
    const spread = Math.min(260, Math.max(80, (count - 1) * 85));
    const x = count <= 1 ? 0 : -spread / 2 + (spread * i) / Math.max(1, count - 1);
    charPos[c.id] = { x, y: -40, angle: Math.PI / 2 }; // facing camera (downward)
  });
  return {
    camera: { x: 0, y: 155, angle: -Math.PI / 2, fov: 0.85 },
    characters: charPos,
  };
}

/**
 * Resolve the effective keyframe for a panel in this scene by walking backward
 * to the nearest earlier keyframed panel (or default staging if none yet).
 */
function resolveKeyframeForPanel(
  stage: SceneStageData,
  scenePanels: StoryboardPanel[],
  panelId: string
): { keyframe: StageKeyframe; isExplicit: boolean; prevKeyframe: StageKeyframe | null } {
  const idx = scenePanels.findIndex((p) => p.id === panelId);
  const fallback = buildDefaultKeyframe(stage.characters);

  let prevKeyframe: StageKeyframe | null = null;
  for (let i = idx - 1; i >= 0; i--) {
    const kf = stage.keyframes[scenePanels[i].id];
    if (kf) {
      prevKeyframe = kf;
      break;
    }
  }

  const explicit = stage.keyframes[panelId];
  const base = explicit || prevKeyframe || fallback;

  // Ensure every current scene character has a valid position entry
  const mergedChars: Record<string, { x: number; y: number; angle: number }> = {
    ...fallback.characters,
    ...base.characters,
  };

  return {
    keyframe: {
      camera: { ...base.camera },
      characters: mergedChars,
    },
    isExplicit: Boolean(explicit),
    prevKeyframe,
  };
}

export const TopDownStageView: React.FC<TopDownStageViewProps> = ({
  sceneId,
  sceneLabel,
  scenePanels,
  currentPanel,
  currentPanelIndexInProject,
  characterColors,
  stageData,
  onChangeStageData,
  onClose,
}) => {
  const [stageTool, setStageTool] = useState<StageTool>('move');
  const [newCharName, setNewCharName] = useState('');
  const [showAddChar, setShowAddChar] = useState(false);
  const [draftStroke, setDraftStroke] = useState<StageMapStroke | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Merge existing stageData with any newly added speaking characters in this scene
  const stage: SceneStageData = useMemo(() => {
    const defaults = buildDefaultStage(sceneId, scenePanels, characterColors);
    if (!stageData) return defaults;
    const existingNames = new Set(stageData.characters.map((c) => c.name.toUpperCase()));
    const missing = defaults.characters.filter((c) => !existingNames.has(c.name.toUpperCase()));
    // Always keep character colors synced with canonical characterColors
    const syncedExisting = stageData.characters.map((c) => ({
      ...c,
      color: getCharacterColor(c.name, characterColors) || c.color,
    }));
    if (missing.length === 0) {
      return { ...stageData, characters: syncedExisting };
    }
    return {
      ...stageData,
      characters: [...syncedExisting, ...missing],
    };
  }, [sceneId, scenePanels, characterColors, stageData]);

  const { keyframe, isExplicit, prevKeyframe } = useMemo(
    () => resolveKeyframeForPanel(stage, scenePanels, currentPanel.id),
    [stage, scenePanels, currentPanel.id]
  );

  const dragRef = useRef<{
    kind: 'camera' | 'camera-aim' | 'char' | 'char-aim' | 'wall' | 'box';
    charId?: string;
    startWorld: { x: number; y: number };
    offsetX: number;
    offsetY: number;
  } | null>(null);

  const clientToWorld = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const scale = WORLD_SIZE / Math.min(rect.width, rect.height);
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return {
      x: Math.max(-HALF + 12, Math.min(HALF - 12, (clientX - cx) * scale)),
      y: Math.max(-HALF + 12, Math.min(HALF - 12, (clientY - cy) * scale)),
    };
  };

  const commitKeyframe = (nextKf: StageKeyframe) => {
    onChangeStageData(sceneId, {
      ...stage,
      keyframes: {
        ...stage.keyframes,
        [currentPanel.id]: nextKf,
      },
    });
  };

  const handleClearCurrentKeyframe = () => {
    const nextKfs = { ...stage.keyframes };
    delete nextKfs[currentPanel.id];
    onChangeStageData(sceneId, {
      ...stage,
      keyframes: nextKfs,
    });
  };

  const handleAddCharacter = () => {
    const clean = newCharName.trim().toUpperCase();
    if (!clean) return;
    if (stage.characters.some((c) => c.name.toUpperCase() === clean)) {
      setNewCharName('');
      setShowAddChar(false);
      return;
    }
    const newChar: StageCharacter = {
      id: `char-${uuidv4().slice(0, 8)}`,
      name: clean,
      color: getCharacterColor(clean, characterColors) || '#38bdf8',
    };
    const nextChars = [...stage.characters, newChar];
    const nextKf: StageKeyframe = {
      ...keyframe,
      characters: {
        ...keyframe.characters,
        [newChar.id]: { x: 0, y: 0, angle: Math.PI / 2 },
      },
    };
    onChangeStageData(sceneId, {
      ...stage,
      characters: nextChars,
      keyframes: {
        ...stage.keyframes,
        [currentPanel.id]: nextKf,
      },
    });
    setNewCharName('');
    setShowAddChar(false);
  };

  const handleRemoveCharacter = (charId: string) => {
    const nextChars = stage.characters.filter((c) => c.id !== charId);
    onChangeStageData(sceneId, {
      ...stage,
      characters: nextChars,
    });
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = clientToWorld(e.clientX, e.clientY);

    if (stageTool === 'wall') {
      dragRef.current = { kind: 'wall', startWorld: pt, offsetX: 0, offsetY: 0 };
      setDraftStroke({ id: uuidv4(), kind: 'wall', points: [pt] });
      return;
    }
    if (stageTool === 'box') {
      dragRef.current = { kind: 'box', startWorld: pt, offsetX: 0, offsetY: 0 };
      setDraftStroke({ id: uuidv4(), kind: 'box', points: [pt, pt] });
      return;
    }

    // Move tool: hit-test handles (camera aim -> camera body -> character aim -> character body)
    const cam = keyframe.camera;
    const aimDist = 72;
    const aimX = cam.x + Math.cos(cam.angle) * aimDist;
    const aimY = cam.y + Math.sin(cam.angle) * aimDist;
    if (Math.hypot(pt.x - aimX, pt.y - aimY) <= 18) {
      dragRef.current = { kind: 'camera-aim', startWorld: pt, offsetX: 0, offsetY: 0 };
      return;
    }
    if (Math.hypot(pt.x - cam.x, pt.y - cam.y) <= 24) {
      dragRef.current = {
        kind: 'camera',
        startWorld: pt,
        offsetX: cam.x - pt.x,
        offsetY: cam.y - pt.y,
      };
      return;
    }

    for (const c of stage.characters) {
      const pos = keyframe.characters[c.id];
      if (!pos) continue;
      const cAimX = pos.x + Math.cos(pos.angle) * 26;
      const cAimY = pos.y + Math.sin(pos.angle) * 26;
      if (Math.hypot(pt.x - cAimX, pt.y - cAimY) <= 13) {
        dragRef.current = { kind: 'char-aim', charId: c.id, startWorld: pt, offsetX: 0, offsetY: 0 };
        return;
      }
      if (Math.hypot(pt.x - pos.x, pt.y - pos.y) <= 20) {
        dragRef.current = {
          kind: 'char',
          charId: c.id,
          startWorld: pt,
          offsetX: pos.x - pt.x,
          offsetY: pos.y - pt.y,
        };
        return;
      }
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pt = clientToWorld(e.clientX, e.clientY);

    if (drag.kind === 'wall' && draftStroke) {
      const last = draftStroke.points[draftStroke.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 4) {
        setDraftStroke({ ...draftStroke, points: [...draftStroke.points, pt] });
      }
      return;
    }
    if (drag.kind === 'box' && draftStroke) {
      setDraftStroke({ ...draftStroke, points: [drag.startWorld, pt] });
      return;
    }

    if (drag.kind === 'camera') {
      const nextCam: StageCameraPose = {
        ...keyframe.camera,
        x: Math.round(pt.x + drag.offsetX),
        y: Math.round(pt.y + drag.offsetY),
      };
      commitKeyframe({ ...keyframe, camera: nextCam });
      return;
    }
    if (drag.kind === 'camera-aim') {
      const angle = Math.atan2(pt.y - keyframe.camera.y, pt.x - keyframe.camera.x);
      commitKeyframe({ ...keyframe, camera: { ...keyframe.camera, angle } });
      return;
    }
    if (drag.kind === 'char' && drag.charId) {
      const prev = keyframe.characters[drag.charId] || { x: 0, y: 0, angle: Math.PI / 2 };
      commitKeyframe({
        ...keyframe,
        characters: {
          ...keyframe.characters,
          [drag.charId]: {
            ...prev,
            x: Math.round(pt.x + drag.offsetX),
            y: Math.round(pt.y + drag.offsetY),
          },
        },
      });
      return;
    }
    if (drag.kind === 'char-aim' && drag.charId) {
      const prev = keyframe.characters[drag.charId] || { x: 0, y: 0, angle: Math.PI / 2 };
      const angle = Math.atan2(pt.y - prev.y, pt.x - prev.x);
      commitKeyframe({
        ...keyframe,
        characters: {
          ...keyframe.characters,
          [drag.charId]: { ...prev, angle },
        },
      });
    }
  };

  const handleSvgPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if ((drag?.kind === 'wall' || drag?.kind === 'box') && draftStroke) {
      if (draftStroke.points.length >= 2) {
        onChangeStageData(sceneId, {
          ...stage,
          mapStrokes: [...stage.mapStrokes, draftStroke],
        });
      }
      setDraftStroke(null);
    }
  };

  const renderCamera = (cam: StageCameraPose, isGhost: boolean) => {
    const frustumLen = 210;
    const halfFov = cam.fov * 0.5;
    const leftX = cam.x + Math.cos(cam.angle - halfFov) * frustumLen;
    const leftY = cam.y + Math.sin(cam.angle - halfFov) * frustumLen;
    const rightX = cam.x + Math.cos(cam.angle + halfFov) * frustumLen;
    const rightY = cam.y + Math.sin(cam.angle + halfFov) * frustumLen;
    const aimX = cam.x + Math.cos(cam.angle) * 72;
    const aimY = cam.y + Math.sin(cam.angle) * 72;
    const deg = (cam.angle * 180) / Math.PI;

    return (
      <g opacity={isGhost ? 0.25 : 1} style={{ pointerEvents: isGhost ? 'none' : 'auto' }}>
        {/* FOV Frustum Cone */}
        <path
          d={`M ${cam.x} ${cam.y} L ${leftX} ${leftY} L ${rightX} ${rightY} Z`}
          fill={isGhost ? 'rgba(255,255,255,0.06)' : 'rgba(56, 189, 248, 0.14)'}
          stroke={isGhost ? 'rgba(255,255,255,0.3)' : 'rgba(56, 189, 248, 0.65)'}
          strokeWidth={1.5}
          strokeDasharray={isGhost ? '5 4' : '6 4'}
        />
        {/* Center sightline + draggable aim handle */}
        {!isGhost && (
          <>
            <line
              x1={cam.x}
              y1={cam.y}
              x2={aimX}
              y2={aimY}
              stroke="rgba(56, 189, 248, 0.8)"
              strokeWidth={1.5}
            />
            <circle
              cx={aimX}
              cy={aimY}
              r={6.5}
              fill="#38bdf8"
              stroke="#111111"
              strokeWidth={1.8}
              style={{ cursor: 'grab' }}
            />
          </>
        )}
        {/* Top-down Camera body + lens trapezoid */}
        <g transform={`translate(${cam.x}, ${cam.y}) rotate(${deg})`} style={{ cursor: isGhost ? 'default' : 'grab' }}>
          <rect
            x={-14}
            y={-10}
            width={22}
            height={20}
            rx={3}
            fill={isGhost ? '#555555' : '#e5e5e5'}
            stroke="#111111"
            strokeWidth={1.8}
          />
          <polygon
            points="8,-6 17,-10 17,10 8,6"
            fill={isGhost ? '#555555' : '#38bdf8'}
            stroke="#111111"
            strokeWidth={1.5}
          />
        </g>
      </g>
    );
  };

  const renderMapStroke = (s: StageMapStroke, isDraft = false) => {
    if (s.kind === 'box' && s.points.length >= 2) {
      const [a, b] = s.points;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      return (
        <rect
          key={s.id}
          x={x}
          y={y}
          width={w}
          height={h}
          rx={2}
          fill="rgba(255,255,255,0.06)"
          stroke={isDraft ? '#38bdf8' : '#b8b8b8'}
          strokeWidth={2.5}
        />
      );
    }
    const d = s.points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    return (
      <path
        key={s.id}
        d={d}
        fill="none"
        stroke={isDraft ? '#38bdf8' : '#d4d4d4'}
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  };

  const fovDegrees = Math.round((keyframe.camera.fov * 180) / Math.PI);

  return (
    <div
      style={{
        height: '100%',
        width: '100%',
        background: '#171717',
        borderRight: '1px solid rgba(255,255,255,0.12)',
        display: 'flex',
        flexDirection: 'column',
        paddingTop: 52,
        paddingBottom: 64,
        boxSizing: 'border-box',
        userSelect: 'none',
      }}
    >
      {/* Top-Down Stage Header */}
      <div
        style={{
          padding: '7px 12px',
          background: '#1f1f1f',
          borderBottom: '1px solid rgba(255,255,255,0.09)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Camera size={13} color="#38bdf8" />
            <span style={{ fontSize: 11.5, fontWeight: 700, color: '#f0f0f0' }}>
              Top-Down Stage Map
            </span>
            <span
              className="font-script"
              style={{
                fontSize: 9.5,
                padding: '1px 6px',
                borderRadius: 99,
                background: isExplicit ? 'rgba(56,189,248,0.2)' : 'rgba(255,255,255,0.08)',
                color: isExplicit ? '#38bdf8' : '#a3a3a3',
                fontWeight: 700,
              }}
            >
              #{currentPanelIndexInProject + 1} · {isExplicit ? 'Keyframed' : 'Inherited'}
            </span>
          </div>
          <div
            className="font-script"
            style={{
              fontSize: 10,
              color: '#999999',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {sceneLabel}
          </div>
        </div>
        <button
          type="button"
          className="ss-btn"
          style={{ padding: 4 }}
          onClick={onClose}
          title="Close Top-Down Split View"
        >
          <X size={14} />
        </button>
      </div>

      {/* Stage Controls Strip */}
      <div
        style={{
          padding: '6px 10px',
          background: '#1b1b1b',
          borderBottom: '1px solid rgba(255,255,255,0.07)',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 5,
        }}
      >
        <button
          type="button"
          className={`ss-btn ${stageTool === 'move' ? 'ss-btn-active' : ''}`}
          style={{ fontSize: 10.5, padding: '3px 7px' }}
          onClick={() => setStageTool('move')}
          title="Move & aim Camera and Characters"
        >
          <MousePointer2 size={12} /> Stage
        </button>
        <button
          type="button"
          className={`ss-btn ${stageTool === 'wall' ? 'ss-btn-active' : ''}`}
          style={{ fontSize: 10.5, padding: '3px 7px' }}
          onClick={() => setStageTool('wall')}
          title="Draw walls / set lines"
        >
          <PenTool size={12} /> Wall
        </button>
        <button
          type="button"
          className={`ss-btn ${stageTool === 'box' ? 'ss-btn-active' : ''}`}
          style={{ fontSize: 10.5, padding: '3px 7px' }}
          onClick={() => setStageTool('box')}
          title="Draw rectangular props / furniture"
        >
          <Square size={12} /> Prop
        </button>
        <button
          type="button"
          className="ss-btn"
          style={{ fontSize: 10.5, padding: '3px 6px' }}
          disabled={stage.mapStrokes.length === 0}
          onClick={() =>
            onChangeStageData(sceneId, {
              ...stage,
              mapStrokes: stage.mapStrokes.slice(0, -1),
            })
          }
          title="Undo last set wall/prop"
        >
          <Undo2 size={12} />
        </button>
        <button
          type="button"
          className="ss-btn"
          style={{ fontSize: 10.5, padding: '3px 6px', color: '#fca5a5' }}
          disabled={stage.mapStrokes.length === 0}
          onClick={() => onChangeStageData(sceneId, { ...stage, mapStrokes: [] })}
          title="Clear set floorplan"
        >
          <Trash2 size={12} />
        </button>

        <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.12)' }} />

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#bdbdbd' }}>
          <span>FOV {fovDegrees}°</span>
          <input
            type="range"
            min={25}
            max={105}
            step={5}
            value={fovDegrees}
            onChange={(e) => {
              const rad = (Number(e.target.value) * Math.PI) / 180;
              commitKeyframe({ ...keyframe, camera: { ...keyframe.camera, fov: rad } });
            }}
            style={{ width: 64 }}
          />
        </label>

        {isExplicit && (
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 6px', marginLeft: 'auto' }}
            onClick={handleClearCurrentKeyframe}
            title="Remove this panel's keyframe and inherit from previous panel"
          >
            <RotateCcw size={11} /> Reset Key
          </button>
        )}
      </div>

      {/* Interactive Top-Down Architectural Floorplan & Staging Map */}
      <div style={{ flex: 1, position: 'relative', overflow: 'hidden', background: '#141414' }}>
        <svg
          ref={svgRef}
          viewBox={`${-HALF} ${-HALF} ${WORLD_SIZE} ${WORLD_SIZE}`}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            touchAction: 'none',
            cursor: stageTool === 'move' ? 'default' : 'crosshair',
          }}
        >
          {/* Architectural Grid */}
          <defs>
            <pattern id="ss-stage-grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path
                d="M 40 0 L 0 0 0 40"
                fill="none"
                stroke="rgba(255,255,255,0.06)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect x={-HALF} y={-HALF} width={WORLD_SIZE} height={WORLD_SIZE} fill="url(#ss-stage-grid)" />
          {/* Subtle Center Crosshair */}
          <line x1={-HALF} y1={0} x2={HALF} y2={0} stroke="rgba(255,255,255,0.09)" strokeWidth={1} />
          <line x1={0} y1={-HALF} x2={0} y2={HALF} stroke="rgba(255,255,255,0.09)" strokeWidth={1} />

          {/* Floorplan Set Walls & Props */}
          {stage.mapStrokes.map((s) => renderMapStroke(s))}
          {draftStroke && renderMapStroke(draftStroke, true)}

          {/* Previous Panel Ghost Camera & Characters (Onion-Skin Continuity) */}
          {prevKeyframe && (
            <g>
              {renderCamera(prevKeyframe.camera, true)}
              {stage.characters.map((c) => {
                const pPos = prevKeyframe.characters[c.id];
                const cPos = keyframe.characters[c.id];
                if (!pPos) return null;
                return (
                  <g key={`ghost-${c.id}`} opacity={0.28} style={{ pointerEvents: 'none' }}>
                    {cPos && Math.hypot(cPos.x - pPos.x, cPos.y - pPos.y) > 8 && (
                      <line
                        x1={pPos.x}
                        y1={pPos.y}
                        x2={cPos.x}
                        y2={cPos.y}
                        stroke={c.color}
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                      />
                    )}
                    <circle cx={pPos.x} cy={pPos.y} r={11} fill="none" stroke={c.color} strokeWidth={1.5} strokeDasharray="3 3" />
                  </g>
                );
              })}
            </g>
          )}

          {/* Active Camera + FOV Cone */}
          {renderCamera(keyframe.camera, false)}

          {/* Scene Characters (Top-Down Shoulders + Head + Facing Cone) */}
          {stage.characters.map((c) => {
            const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
            const deg = (pos.angle * 180) / Math.PI;
            const aimX = pos.x + Math.cos(pos.angle) * 26;
            const aimY = pos.y + Math.sin(pos.angle) * 26;
            return (
              <g key={c.id}>
                {/* Subtle eyeline */}
                <line
                  x1={pos.x}
                  y1={pos.y}
                  x2={aimX}
                  y2={aimY}
                  stroke={c.color}
                  strokeWidth={1.5}
                  opacity={0.7}
                />
                {/* Draggable facing handle */}
                <circle
                  cx={aimX}
                  cy={aimY}
                  r={4.5}
                  fill="#ffffff"
                  stroke={c.color}
                  strokeWidth={1.8}
                  style={{ cursor: 'grab' }}
                />
                {/* Top-down shoulders + head + nose pointer */}
                <g transform={`translate(${pos.x}, ${pos.y}) rotate(${deg})`} style={{ cursor: 'grab' }}>
                  <ellipse
                    cx={0}
                    cy={0}
                    rx={10}
                    ry={17}
                    fill="#262626"
                    stroke={c.color}
                    strokeWidth={2.2}
                  />
                  <polygon points="10,-4 17,0 10,4" fill={c.color} />
                  <circle cx={1} cy={0} r={7.5} fill={c.color} stroke="#141414" strokeWidth={1.5} />
                </g>
                {/* Character Name Label */}
                <text
                  x={pos.x}
                  y={pos.y + 28}
                  textAnchor="middle"
                  fill={c.color}
                  fontSize={10.5}
                  fontWeight={700}
                  fontFamily="'Courier New', Courier, monospace"
                  style={{ pointerEvents: 'none' }}
                >
                  {c.name}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Scene Cast Roster Footer */}
      <div
        style={{
          padding: '6px 10px',
          background: '#1c1c1c',
          borderTop: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 5,
        }}
      >
        <span style={{ fontSize: 9.5, fontWeight: 700, color: '#8f8f8f', textTransform: 'uppercase' }}>
          Cast:
        </span>
        {stage.characters.map((c) => (
          <span
            key={c.id}
            className="font-script"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 10,
              fontWeight: 700,
              color: c.color,
              background: 'rgba(255,255,255,0.06)',
              border: `1px solid ${c.color}55`,
              borderRadius: 99,
              padding: '1px 7px',
            }}
          >
            {c.name}
            <button
              type="button"
              onClick={() => handleRemoveCharacter(c.id)}
              style={{
                background: 'none',
                border: 'none',
                color: '#888',
                cursor: 'pointer',
                padding: 0,
                fontSize: 11,
                lineHeight: 1,
              }}
              title={`Remove ${c.name} from scene map`}
            >
              ×
            </button>
          </span>
        ))}
        {showAddChar ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <input
              type="text"
              className="ss-input font-script"
              value={newCharName}
              onChange={(e) => setNewCharName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddCharacter();
                else if (e.key === 'Escape') setShowAddChar(false);
              }}
              placeholder="NAME"
              autoFocus
              style={{ width: 92, fontSize: 10.5, padding: '2px 6px' }}
            />
            <button
              type="button"
              className="ss-btn ss-btn-active"
              style={{ fontSize: 10, padding: '2px 6px' }}
              onClick={handleAddCharacter}
            >
              Add
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => setShowAddChar(true)}
          >
            <Plus size={11} /> Character
          </button>
        )}
      </div>
    </div>
  );
};
