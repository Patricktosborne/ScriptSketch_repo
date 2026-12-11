import React, { useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  ImagePlus,
  MousePointer2,
  Paintbrush,
  PenTool,
  Plus,
  RotateCcw,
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
  StageReferenceImage,
  StoryboardPanel,
} from '../types';

interface TopDownStageViewProps {
  sceneId: string;
  sceneLabel: string;
  scenePanels: StoryboardPanel[];
  allScriptCharacters: string[];
  currentPanel: StoryboardPanel;
  currentPanelIndexInProject: number;
  characterColors: Record<string, string>;
  stageData?: SceneStageData;
  onChangeStageData: (sceneId: string, next: SceneStageData) => void;
  onClose: () => void;
}

type StageTool = 'move' | 'pen' | 'lasso';

const WORLD_SIZE = 600;
const HALF = WORLD_SIZE / 2;
const PAPER_BG = '#d9d9d9'; // Light 15% neutral grey paper
const MAP_SWATCHES = ['#1a1a1a', '#525252', '#8c8c8c', '#b5b5b5', '#ffffff', '#3b82f6', '#d94646'];

function buildDefaultStage(
  sceneId: string,
  scenePanels: StoryboardPanel[],
  characterColors: Record<string, string>
): SceneStageData {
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
    referenceImages: [],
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
    charPos[c.id] = { x, y: -40, angle: Math.PI / 2 };
  });
  return {
    camera: { x: 0, y: 155, angle: -Math.PI / 2, fov: 0.85 },
    characters: charPos,
  };
}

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

function smoothPathD(points: { x: number; y: number }[], closed = false): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) * 0.5;
    const my = (points[i].y + points[i + 1].y) * 0.5;
    d += ` Q ${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  if (closed) d += ' Z';
  return d;
}

/** Resize large pasted/uploaded reference images down to max 900px so .sksk files stay light */
function compressImageFileToDataUrl(file: Blob): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const maxSide = 900;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: String(reader.result), width: w, height: h });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        resolve({ dataUrl, width: w, height: h });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const TopDownStageView: React.FC<TopDownStageViewProps> = ({
  sceneId,
  sceneLabel,
  scenePanels,
  allScriptCharacters,
  currentPanel,
  currentPanelIndexInProject,
  characterColors,
  stageData,
  onChangeStageData,
  onClose,
}) => {
  const [stageTool, setStageTool] = useState<StageTool>('move');
  const [mapColor, setMapColor] = useState<string>('#1a1a1a');
  const [lassoColor, setLassoColor] = useState<string>('#8c8c8c');
  const [newCharName, setNewCharName] = useState('');
  const [showAddCharMenu, setShowAddCharMenu] = useState(false);
  const [draftStroke, setDraftStroke] = useState<StageMapStroke | null>(null);
  const [selectedRefId, setSelectedRefId] = useState<string | null>(null);
  const [isPointerInside, setIsPointerInside] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addCharWrapRef = useRef<HTMLDivElement>(null);

  const stage: SceneStageData = useMemo(() => {
    const defaults = buildDefaultStage(sceneId, scenePanels, characterColors);
    if (!stageData) return defaults;
    const existingNames = new Set(stageData.characters.map((c) => c.name.toUpperCase()));
    const missing = defaults.characters.filter((c) => !existingNames.has(c.name.toUpperCase()));
    const syncedExisting = stageData.characters.map((c) => ({
      ...c,
      color: getCharacterColor(c.name, characterColors) || c.color,
    }));
    const refImgs = stageData.referenceImages || [];
    if (missing.length === 0) {
      return { ...stageData, characters: syncedExisting, referenceImages: refImgs };
    }
    return {
      ...stageData,
      characters: [...syncedExisting, ...missing],
      referenceImages: refImgs,
    };
  }, [sceneId, scenePanels, characterColors, stageData]);

  const stageLatestRef = useRef(stage);
  stageLatestRef.current = stage;

  const { keyframe, isExplicit, prevKeyframe } = useMemo(
    () => resolveKeyframeForPanel(stage, scenePanels, currentPanel.id),
    [stage, scenePanels, currentPanel.id]
  );

  // Script characters available to add (not already in this scene's map)
  const availableScriptCharacters = useMemo(() => {
    const inScene = new Set(stage.characters.map((c) => c.name.toUpperCase()));
    return allScriptCharacters.filter((name) => !inScene.has(name.toUpperCase()));
  }, [allScriptCharacters, stage.characters]);

  // Dismiss "+ Character" popover on outside click
  useEffect(() => {
    if (!showAddCharMenu) return;
    const onDown = (e: PointerEvent) => {
      if (addCharWrapRef.current && e.target instanceof Node && !addCharWrapRef.current.contains(e.target)) {
        setShowAddCharMenu(false);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [showAddCharMenu]);

  const addReferenceBlob = async (blob: Blob) => {
    try {
      const { dataUrl, width, height } = await compressImageFileToDataUrl(blob);
      const maxWorldW = 240;
      const ratio = height / Math.max(1, width);
      const w = maxWorldW;
      const h = Math.max(40, Math.min(340, Math.round(maxWorldW * ratio)));
      const newRef: StageReferenceImage = {
        id: `ref-${uuidv4().slice(0, 8)}`,
        dataUrl,
        x: 0,
        y: -20,
        width: w,
        height: h,
        rotation: 0,
        opacity: 0.85,
      };
      const curr = stageLatestRef.current;
      onChangeStageData(sceneId, {
        ...curr,
        referenceImages: [...(curr.referenceImages || []), newRef],
      });
      setSelectedRefId(newRef.id);
      setStageTool('move');
    } catch {
      // ignore invalid image
    }
  };

  // Support Ctrl+V / Cmd+V image paste directly into the Top-Down panel!
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!isPointerInside && !selectedRefId) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            e.stopPropagation();
            void addReferenceBlob(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isPointerInside, selectedRefId, sceneId]);

  const dragRef = useRef<{
    kind:
      | 'camera'
      | 'camera-aim'
      | 'char'
      | 'char-aim'
      | 'pen'
      | 'lasso'
      | 'ref-move'
      | 'ref-scale'
      | 'ref-rotate';
    charId?: string;
    refId?: string;
    startWorld: { x: number; y: number };
    offsetX: number;
    offsetY: number;
    origW?: number;
    origH?: number;
    origDist?: number;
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

  const addCharacterByName = (rawName: string) => {
    const clean = rawName.trim().toUpperCase();
    if (!clean) return;
    if (stage.characters.some((c) => c.name.toUpperCase() === clean)) {
      setNewCharName('');
      setShowAddCharMenu(false);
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
    setShowAddCharMenu(false);
  };

  const handleRemoveCharacter = (charId: string) => {
    onChangeStageData(sceneId, {
      ...stage,
      characters: stage.characters.filter((c) => c.id !== charId),
    });
  };

  const updateRefImage = (refId: string, patch: Partial<StageReferenceImage>) => {
    const refs = stage.referenceImages || [];
    onChangeStageData(sceneId, {
      ...stage,
      referenceImages: refs.map((r) => (r.id === refId ? { ...r, ...patch } : r)),
    });
  };

  const deleteRefImage = (refId: string) => {
    const refs = stage.referenceImages || [];
    onChangeStageData(sceneId, {
      ...stage,
      referenceImages: refs.filter((r) => r.id !== refId),
    });
    if (selectedRefId === refId) setSelectedRefId(null);
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = clientToWorld(e.clientX, e.clientY);

    if (stageTool === 'pen') {
      setSelectedRefId(null);
      dragRef.current = { kind: 'pen', startWorld: pt, offsetX: 0, offsetY: 0 };
      setDraftStroke({
        id: uuidv4(),
        kind: 'pen',
        points: [pt],
        color: mapColor,
        size: 3,
      });
      return;
    }
    if (stageTool === 'lasso') {
      setSelectedRefId(null);
      dragRef.current = { kind: 'lasso', startWorld: pt, offsetX: 0, offsetY: 0 };
      setDraftStroke({
        id: uuidv4(),
        kind: 'fill',
        points: [pt],
        color: lassoColor,
        opacity: 0.45,
      });
      return;
    }

    // Move / Stage tool:
    // 1. Check selected reference image resize / rotate handles first
    const refs = stage.referenceImages || [];
    if (selectedRefId) {
      const sel = refs.find((r) => r.id === selectedRefId);
      if (sel) {
        const rad = (sel.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const toLocal = (wx: number, wy: number) => {
          const dx = wx - sel.x;
          const dy = wy - sel.y;
          return { lx: dx * cos + dy * sin, ly: -dx * sin + dy * cos };
        };
        const { lx, ly } = toLocal(pt.x, pt.y);
        // Top rotate handle
        if (Math.hypot(lx, ly - (-sel.height / 2 - 22)) <= 13) {
          dragRef.current = { kind: 'ref-rotate', refId: sel.id, startWorld: pt, offsetX: 0, offsetY: 0 };
          return;
        }
        // Any of 4 corner resize handles
        const corners = [
          [-sel.width / 2, -sel.height / 2],
          [sel.width / 2, -sel.height / 2],
          [sel.width / 2, sel.height / 2],
          [-sel.width / 2, sel.height / 2],
        ];
        if (corners.some(([cx, cy]) => Math.hypot(lx - cx, ly - cy) <= 13)) {
          dragRef.current = {
            kind: 'ref-scale',
            refId: sel.id,
            startWorld: pt,
            offsetX: 0,
            offsetY: 0,
            origW: sel.width,
            origH: sel.height,
            origDist: Math.max(12, Math.hypot(pt.x - sel.x, pt.y - sel.y)),
          };
          return;
        }
      }
    }

    // 2. Camera aim & body
    const cam = keyframe.camera;
    const aimX = cam.x + Math.cos(cam.angle) * 72;
    const aimY = cam.y + Math.sin(cam.angle) * 72;
    if (Math.hypot(pt.x - aimX, pt.y - aimY) <= 18) {
      setSelectedRefId(null);
      dragRef.current = { kind: 'camera-aim', startWorld: pt, offsetX: 0, offsetY: 0 };
      return;
    }
    if (Math.hypot(pt.x - cam.x, pt.y - cam.y) <= 24) {
      setSelectedRefId(null);
      dragRef.current = {
        kind: 'camera',
        startWorld: pt,
        offsetX: cam.x - pt.x,
        offsetY: cam.y - pt.y,
      };
      return;
    }

    // 3. Characters aim & body
    for (const c of stage.characters) {
      const pos = keyframe.characters[c.id];
      if (!pos) continue;
      const cAimX = pos.x + Math.cos(pos.angle) * 26;
      const cAimY = pos.y + Math.sin(pos.angle) * 26;
      if (Math.hypot(pt.x - cAimX, pt.y - cAimY) <= 13) {
        setSelectedRefId(null);
        dragRef.current = { kind: 'char-aim', charId: c.id, startWorld: pt, offsetX: 0, offsetY: 0 };
        return;
      }
      if (Math.hypot(pt.x - pos.x, pt.y - pos.y) <= 20) {
        setSelectedRefId(null);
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

    // 4. Reference image body hit-test (top-most first)
    for (let i = refs.length - 1; i >= 0; i--) {
      const r = refs[i];
      const rad = (r.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = pt.x - r.x;
      const dy = pt.y - r.y;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      if (Math.abs(lx) <= r.width / 2 && Math.abs(ly) <= r.height / 2) {
        setSelectedRefId(r.id);
        dragRef.current = {
          kind: 'ref-move',
          refId: r.id,
          startWorld: pt,
          offsetX: r.x - pt.x,
          offsetY: r.y - pt.y,
        };
        return;
      }
    }

    setSelectedRefId(null);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pt = clientToWorld(e.clientX, e.clientY);

    if ((drag.kind === 'pen' || drag.kind === 'lasso') && draftStroke) {
      const last = draftStroke.points[draftStroke.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
        setDraftStroke({ ...draftStroke, points: [...draftStroke.points, pt] });
      }
      return;
    }

    if (drag.kind === 'ref-move' && drag.refId) {
      updateRefImage(drag.refId, {
        x: Math.round(pt.x + drag.offsetX),
        y: Math.round(pt.y + drag.offsetY),
      });
      return;
    }
    if (drag.kind === 'ref-scale' && drag.refId && drag.origW && drag.origH && drag.origDist) {
      const refObj = (stage.referenceImages || []).find((r) => r.id === drag.refId);
      if (!refObj) return;
      const currDist = Math.max(12, Math.hypot(pt.x - refObj.x, pt.y - refObj.y));
      const factor = Math.max(0.2, Math.min(4, currDist / drag.origDist));
      updateRefImage(drag.refId, {
        width: Math.max(40, Math.round(drag.origW * factor)),
        height: Math.max(40, Math.round(drag.origH * factor)),
      });
      return;
    }
    if (drag.kind === 'ref-rotate' && drag.refId) {
      const refObj = (stage.referenceImages || []).find((r) => r.id === drag.refId);
      if (!refObj) return;
      const deg = Math.round((Math.atan2(pt.y - refObj.y, pt.x - refObj.x) * 180) / Math.PI + 90);
      updateRefImage(drag.refId, { rotation: deg });
      return;
    }

    if (drag.kind === 'camera') {
      commitKeyframe({
        ...keyframe,
        camera: {
          ...keyframe.camera,
          x: Math.round(pt.x + drag.offsetX),
          y: Math.round(pt.y + drag.offsetY),
        },
      });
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
    if ((drag?.kind === 'pen' || drag?.kind === 'lasso') && draftStroke) {
      const minPts = drag.kind === 'lasso' ? 3 : 2;
      if (draftStroke.points.length >= minPts) {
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
      <g opacity={isGhost ? 0.28 : 1} style={{ pointerEvents: isGhost ? 'none' : 'auto' }}>
        <path
          d={`M ${cam.x} ${cam.y} L ${leftX} ${leftY} L ${rightX} ${rightY} Z`}
          fill={isGhost ? 'rgba(30,30,30,0.05)' : 'rgba(14, 116, 144, 0.12)'}
          stroke={isGhost ? 'rgba(30,30,30,0.35)' : 'rgba(14, 116, 144, 0.65)'}
          strokeWidth={1.5}
          strokeDasharray="6 4"
        />
        {!isGhost && (
          <>
            <line
              x1={cam.x}
              y1={cam.y}
              x2={aimX}
              y2={aimY}
              stroke="rgba(14, 116, 144, 0.85)"
              strokeWidth={1.5}
            />
            <circle
              cx={aimX}
              cy={aimY}
              r={6}
              fill="#0ea5e9"
              stroke="#141414"
              strokeWidth={1.6}
              style={{ cursor: 'grab' }}
            />
          </>
        )}
        <g transform={`translate(${cam.x}, ${cam.y}) rotate(${deg})`} style={{ cursor: isGhost ? 'default' : 'grab' }}>
          <rect
            x={-14}
            y={-10}
            width={22}
            height={20}
            rx={3}
            fill={isGhost ? '#737373' : '#262626'}
            stroke="#111111"
            strokeWidth={1.5}
          />
          <polygon
            points="8,-6 17,-10 17,10 8,6"
            fill={isGhost ? '#737373' : '#0ea5e9'}
            stroke="#111111"
            strokeWidth={1.5}
          />
        </g>
      </g>
    );
  };

  const renderMapStroke = (s: StageMapStroke, isDraft = false) => {
    if (s.kind === 'fill') {
      return (
        <path
          key={s.id}
          d={smoothPathD(s.points, true)}
          fill={s.color || '#8c8c8c'}
          fillOpacity={s.opacity ?? 0.45}
          stroke={isDraft ? 'rgba(20,20,20,0.35)' : 'none'}
          strokeWidth={1}
        />
      );
    }
    if (s.kind === 'box' && s.points.length >= 2) {
      const [a, b] = s.points;
      return (
        <rect
          key={s.id}
          x={Math.min(a.x, b.x)}
          y={Math.min(a.y, b.y)}
          width={Math.abs(b.x - a.x)}
          height={Math.abs(b.y - a.y)}
          fill="rgba(0,0,0,0.08)"
          stroke={s.color || '#222222'}
          strokeWidth={2.5}
        />
      );
    }
    return (
      <path
        key={s.id}
        d={smoothPathD(s.points, false)}
        fill="none"
        stroke={s.color || '#1a1a1a'}
        strokeWidth={s.size || 3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  };

  const fovDegrees = Math.round((keyframe.camera.fov * 180) / Math.PI);
  const selectedRefObj = (stage.referenceImages || []).find((r) => r.id === selectedRefId) || null;
  const activeDrawColor = stageTool === 'lasso' ? lassoColor : mapColor;
  const mapFills = stage.mapStrokes.filter((s) => s.kind === 'fill');
  const mapLines = stage.mapStrokes.filter((s) => s.kind !== 'fill');

  return (
    <div
      onMouseEnter={() => setIsPointerInside(true)}
      onMouseLeave={() => setIsPointerInside(false)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
        if (file) void addReferenceBlob(file);
      }}
      style={{
        height: '100%',
        width: '100%',
        background: '#1c1c1c',
        borderRight: '1px solid rgba(255,255,255,0.12)',
        display: 'flex',
        flexDirection: 'column',
        paddingTop: 52,
        paddingBottom: 64,
        boxSizing: 'border-box',
        userSelect: 'none',
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void addReferenceBlob(f);
          e.target.value = '';
        }}
      />

      {/* Scene Slugline Header at the very top of this shot */}
      <div
        style={{
          padding: '8px 12px',
          background: '#222222',
          borderBottom: '1px solid rgba(255,255,255,0.09)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <div
            className="font-script"
            style={{
              fontSize: 12.5,
              fontWeight: 800,
              color: '#fde047',
              letterSpacing: '0.02em',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={sceneLabel}
          >
            {sceneLabel}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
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
              Panel #{currentPanelIndexInProject + 1} · {isExplicit ? 'Keyframed' : 'Inherited'}
            </span>
            <span style={{ fontSize: 9.5, color: '#8f8f8f' }}>
              Ctrl+V or drop image for reference
            </span>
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

      {/* Minimalist Tool Bar: Stage + Pen + Lasso Paint + Color Swatches + Reference Image */}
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
          title="Move & aim Camera, Characters, and Reference Images"
        >
          <MousePointer2 size={12} /> Stage
        </button>
        <button
          type="button"
          className={`ss-btn ${stageTool === 'pen' ? 'ss-btn-active' : ''}`}
          style={{ fontSize: 10.5, padding: '3px 7px' }}
          onClick={() => setStageTool('pen')}
          title="Freehand Pen — sketch room & blocking notes"
        >
          <PenTool size={12} /> Pen
        </button>
        <button
          type="button"
          className={`ss-btn ${stageTool === 'lasso' ? 'ss-btn-active' : ''}`}
          style={{ fontSize: 10.5, padding: '3px 7px' }}
          onClick={() => setStageTool('lasso')}
          title="Lasso Paint — block out shapes behind lines"
        >
          <Paintbrush size={12} /> Lasso
        </button>

        {/* Compact Color Swatches when Pen or Lasso is active */}
        {(stageTool === 'pen' || stageTool === 'lasso') && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 2 }}>
            {MAP_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => {
                  if (stageTool === 'lasso') setLassoColor(hex);
                  else setMapColor(hex);
                }}
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: hex,
                  border:
                    activeDrawColor === hex
                      ? '2px solid #38bdf8'
                      : '1px solid rgba(255,255,255,0.35)',
                  padding: 0,
                  cursor: 'pointer',
                }}
                title={hex}
              />
            ))}
          </div>
        )}

        <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.12)' }} />

        <button
          type="button"
          className="ss-btn"
          style={{ fontSize: 10.5, padding: '3px 7px' }}
          onClick={() => fileInputRef.current?.click()}
          title="Add Reference Image (or press Ctrl+V / drag-and-drop image)"
        >
          <ImagePlus size={12} /> Ref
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
          title="Undo last map stroke/fill"
        >
          <Undo2 size={12} />
        </button>
        <button
          type="button"
          className="ss-btn"
          style={{ fontSize: 10.5, padding: '3px 6px', color: '#fca5a5' }}
          disabled={stage.mapStrokes.length === 0}
          onClick={() => onChangeStageData(sceneId, { ...stage, mapStrokes: [] })}
          title="Clear drawn floorplan"
        >
          <Trash2 size={12} />
        </button>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#bdbdbd', marginLeft: 'auto' }}>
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
            style={{ width: 58 }}
          />
        </label>

        {isExplicit && (
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 6px' }}
            onClick={handleClearCurrentKeyframe}
            title="Reset this panel's keyframe back to previous panel"
          >
            <RotateCcw size={11} /> Reset Key
          </button>
        )}
      </div>

      {/* Selected Reference Image quick controls (Opacity + Remove) */}
      {selectedRefObj && (
        <div
          style={{
            padding: '4px 10px',
            background: '#242424',
            borderBottom: '1px solid rgba(56,189,248,0.28)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 10.5,
            color: '#d4d4d4',
          }}
        >
          <span style={{ color: '#38bdf8', fontWeight: 700 }}>Reference Image</span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>Opacity {Math.round(selectedRefObj.opacity * 100)}%</span>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={selectedRefObj.opacity}
              onChange={(e) => updateRefImage(selectedRefObj.id, { opacity: Number(e.target.value) })}
              style={{ width: 72 }}
            />
          </label>
          <span style={{ fontSize: 9.5, color: '#999999' }}>Drag corners to scale · Top dot to rotate</span>
          <button
            type="button"
            className="ss-btn"
            style={{ marginLeft: 'auto', fontSize: 10, padding: '2px 7px', color: '#f87171' }}
            onClick={() => deleteRefImage(selectedRefObj.id)}
          >
            <Trash2 size={11} /> Remove
          </button>
        </div>
      )}

      {/* Clean Light 15% Grey Paper Surface (NO Grid!) */}
      <div style={{ flex: 1, position: 'relative', overflow: 'hidden', background: PAPER_BG }}>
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
          {/* 1. Pasted / Uploaded Reference Images (underneath floorplan ink, camera & characters) */}
          {(stage.referenceImages || []).map((r) => {
            const isSel = selectedRefId === r.id;
            return (
              <g
                key={r.id}
                transform={`translate(${r.x}, ${r.y}) rotate(${r.rotation})`}
                style={{ cursor: stageTool === 'move' ? 'move' : 'crosshair' }}
              >
                <image
                  href={r.dataUrl}
                  x={-r.width / 2}
                  y={-r.height / 2}
                  width={r.width}
                  height={r.height}
                  opacity={r.opacity}
                  preserveAspectRatio="none"
                />
                {isSel && stageTool === 'move' && (
                  <>
                    <rect
                      x={-r.width / 2}
                      y={-r.height / 2}
                      width={r.width}
                      height={r.height}
                      fill="none"
                      stroke="#0ea5e9"
                      strokeWidth={2}
                      strokeDasharray="5 3"
                    />
                    {/* Top Rotate Handle */}
                    <line
                      x1={0}
                      y1={-r.height / 2}
                      x2={0}
                      y2={-r.height / 2 - 22}
                      stroke="#0ea5e9"
                      strokeWidth={1.6}
                    />
                    <circle
                      cx={0}
                      cy={-r.height / 2 - 22}
                      r={6}
                      fill="#0ea5e9"
                      stroke="#ffffff"
                      strokeWidth={1.6}
                      style={{ cursor: 'grab' }}
                    />
                    {/* 4 Corner Resize Handles */}
                    {[
                      [-r.width / 2, -r.height / 2],
                      [r.width / 2, -r.height / 2],
                      [r.width / 2, r.height / 2],
                      [-r.width / 2, r.height / 2],
                    ].map(([cx, cy], idx) => (
                      <rect
                        key={idx}
                        x={cx - 5.5}
                        y={cy - 5.5}
                        width={11}
                        height={11}
                        rx={2}
                        fill="#ffffff"
                        stroke="#0ea5e9"
                        strokeWidth={1.8}
                        style={{ cursor: 'nwse-resize' }}
                      />
                    ))}
                  </>
                )}
              </g>
            );
          })}

          {/* 2. Drawn Lasso Fills (strictly behind lines!) */}
          {mapFills.map((s) => renderMapStroke(s))}
          {draftStroke && draftStroke.kind === 'fill' && renderMapStroke(draftStroke, true)}

          {/* 3. Drawn Pen Lines */}
          {mapLines.map((s) => renderMapStroke(s))}
          {draftStroke && draftStroke.kind !== 'fill' && renderMapStroke(draftStroke, true)}

          {/* 4. Previous Panel Ghost Camera & Characters */}
          {prevKeyframe && (
            <g>
              {renderCamera(prevKeyframe.camera, true)}
              {stage.characters.map((c) => {
                const pPos = prevKeyframe.characters[c.id];
                const cPos = keyframe.characters[c.id];
                if (!pPos) return null;
                return (
                  <g key={`ghost-${c.id}`} opacity={0.32} style={{ pointerEvents: 'none' }}>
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
                    <circle
                      cx={pPos.x}
                      cy={pPos.y}
                      r={11}
                      fill="none"
                      stroke={c.color}
                      strokeWidth={1.5}
                      strokeDasharray="3 3"
                    />
                  </g>
                );
              })}
            </g>
          )}

          {/* 5. Active Camera + FOV Cone */}
          {renderCamera(keyframe.camera, false)}

          {/* 6. Scene Characters */}
          {stage.characters.map((c) => {
            const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
            const deg = (pos.angle * 180) / Math.PI;
            const aimX = pos.x + Math.cos(pos.angle) * 26;
            const aimY = pos.y + Math.sin(pos.angle) * 26;
            return (
              <g key={c.id}>
                <line
                  x1={pos.x}
                  y1={pos.y}
                  x2={aimX}
                  y2={aimY}
                  stroke="#222222"
                  strokeWidth={1.4}
                  opacity={0.65}
                />
                <circle
                  cx={aimX}
                  cy={aimY}
                  r={4.5}
                  fill="#ffffff"
                  stroke="#1a1a1a"
                  strokeWidth={1.6}
                  style={{ cursor: 'grab' }}
                />
                <g transform={`translate(${pos.x}, ${pos.y}) rotate(${deg})`} style={{ cursor: 'grab' }}>
                  <ellipse
                    cx={0}
                    cy={0}
                    rx={10}
                    ry={17}
                    fill="#1f1f1f"
                    stroke={c.color}
                    strokeWidth={2.4}
                  />
                  <polygon points="10,-4 17,0 10,4" fill={c.color} />
                  <circle cx={1} cy={0} r={7.5} fill={c.color} stroke="#141414" strokeWidth={1.5} />
                </g>
                {/* Crisp readable name tag on light 15% grey paper */}
                <rect
                  x={pos.x - Math.max(24, c.name.length * 3.6 + 8)}
                  y={pos.y + 18}
                  width={Math.max(48, c.name.length * 7.2 + 16)}
                  height={16}
                  rx={4}
                  fill="rgba(22, 22, 22, 0.84)"
                  style={{ pointerEvents: 'none' }}
                />
                <text
                  x={pos.x}
                  y={pos.y + 29}
                  textAnchor="middle"
                  fill={c.color}
                  fontSize={10}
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

      {/* Scene Cast Roster Footer + Script Character Picker & Invent New Character */}
      <div
        style={{
          padding: '6px 10px',
          background: '#1c1c1c',
          borderTop: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 5,
          position: 'relative',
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

        {/* "+ Character" Picker Popover: Script Characters first (proper script colors!) + Invent New */}
        <div ref={addCharWrapRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className={`ss-btn ${showAddCharMenu ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => setShowAddCharMenu((v) => !v)}
          >
            <Plus size={11} /> Character
          </button>

          {showAddCharMenu && (
            <div
              className="ss-panel-bar"
              style={{
                position: 'absolute',
                bottom: 'calc(100% + 8px)',
                left: 0,
                width: 248,
                maxHeight: 280,
                borderRadius: 9,
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                boxShadow: '0 14px 36px rgba(0,0,0,0.65)',
                zIndex: 65,
              }}
            >
              {availableScriptCharacters.length > 0 && (
                <>
                  <div style={{ fontSize: 9.5, fontWeight: 700, color: '#999999', textTransform: 'uppercase' }}>
                    From Script
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 4,
                      maxHeight: 130,
                      overflowY: 'auto',
                    }}
                  >
                    {availableScriptCharacters.map((name) => {
                      const col = getCharacterColor(name, characterColors) || '#38bdf8';
                      return (
                        <button
                          key={name}
                          type="button"
                          className="ss-btn font-script"
                          onClick={() => addCharacterByName(name)}
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            color: col,
                            borderColor: `${col}55`,
                            padding: '2px 7px',
                          }}
                        >
                          + {name}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <div
                style={{
                  borderTop:
                    availableScriptCharacters.length > 0
                      ? '1px solid rgba(255,255,255,0.08)'
                      : 'none',
                  paddingTop: availableScriptCharacters.length > 0 ? 7 : 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <div style={{ fontSize: 9.5, fontWeight: 700, color: '#999999', textTransform: 'uppercase' }}>
                  Invent New Character
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    type="text"
                    className="ss-input font-script"
                    value={newCharName}
                    onChange={(e) => setNewCharName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addCharacterByName(newCharName);
                      else if (e.key === 'Escape') setShowAddCharMenu(false);
                    }}
                    placeholder="CHARACTER NAME"
                    style={{ flex: 1, fontSize: 10.5, padding: '3px 7px' }}
                  />
                  <button
                    type="button"
                    className="ss-btn ss-btn-active"
                    style={{ fontSize: 10.5, padding: '3px 8px' }}
                    disabled={!newCharName.trim()}
                    onClick={() => addCharacterByName(newCharName)}
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
