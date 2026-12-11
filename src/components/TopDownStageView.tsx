import React, { useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  ImagePlus,
  Lightbulb,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Sun,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  CHARACTER_COLOR_SWATCHES,
  DEFAULT_PRESSURE_CURVE,
  evaluatePressureCurve,
  getCharacterColor,
  PressureCurve,
  SceneStageData,
  StageCameraPose,
  StageCharacter,
  StageKeyframe,
  StageLight,
  StageLightPose,
  StageMapStroke,
  StageReferenceImage,
  StageWall,
  StoryboardPanel,
  ToolType,
  VectorElement,
  VectorFill,
  VectorPoint,
  VectorStroke,
} from '../types';
import {
  drawVectorElements,
  hitTestVectorElement,
  optimizeVectorElement,
  smoothPolygonPoints,
  smoothStrokePoints,
} from '../drawing/vectorRenderer';
import { renderStageLighting } from './stageLighting';

interface TopDownStageViewProps {
  sceneId: string;
  sceneLabel: string;
  scenePanels: StoryboardPanel[];
  allScriptCharacters: string[];
  currentPanel: StoryboardPanel;
  currentPanelIndexInProject: number;
  characterColors: Record<string, string>;
  /** Shared active drawing tools & pressure settings from the main Right Tool Dock & Left Palette Dock */
  tool: ToolType;
  color: string;
  brushSize: number;
  brushMinSize?: number;
  brushMaxSize?: number;
  smoothing?: number;
  fillOpacity: number;
  pressureEnabled?: boolean;
  pressureCurve?: PressureCurve;
  gradientEndColor?: string | null;
  stageData?: SceneStageData;
  onChangeStageData: (sceneId: string, next: SceneStageData) => void;
  /** Updates canonical character color project-wide (translates to Script, Draw, Grid, Pitch & all stages) */
  onChangeCharacterColor?: (characterName: string, nextColor: string) => void;
  onClose: () => void;
}

const PAPER_BG = '#808080'; // 50% neutral grey endless stage surface

const LIGHT_COLOR_PRESETS = [
  { label: 'Tungsten', color: '#ffe0a3' },
  { label: 'Daylight', color: '#e2f3ff' },
  { label: 'Moonlight', color: '#8ec5ff' },
  { label: 'Amber', color: '#fb923c' },
  { label: 'Crimson', color: '#f87171' },
  { label: 'Pure White', color: '#ffffff' },
];

function buildDefaultStage(
  sceneId: string,
  scenePanels: StoryboardPanel[],
  characterColors: Record<string, string>
): SceneStageData {
  const seen = new Set<string>();
  const characters: StageCharacter[] = [];
  for (const p of scenePanels) {
    const raw = (p.character || '').trim();
    if (!raw) continue;
    const norm = raw.replace(/\([^)]*\)/g, '').trim().toUpperCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    characters.push({
      id: `char-${norm.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: norm,
      color: getCharacterColor(norm, characterColors) || '#38bdf8',
    });
  }

  const charPos: Record<string, { x: number; y: number; angle: number }> = {};
  const count = characters.length;
  characters.forEach((c, idx) => {
    const spread = Math.min(260, Math.max(80, (count - 1) * 76));
    const x = count <= 1 ? 0 : -spread / 2 + (idx / Math.max(1, count - 1)) * spread;
    charPos[c.id] = { x: Math.round(x), y: -55, angle: Math.PI / 2 };
  });

  const firstPanelId = scenePanels[0]?.id;
  const initialKeyframe: StageKeyframe = {
    camera: { x: 0, y: 120, angle: -Math.PI / 2, fov: (52 * Math.PI) / 180 },
    characters: charPos,
    lights: {},
  };

  return {
    sceneId,
    mapStrokes: [],
    mapElements: [],
    walls: [],
    lights: [],
    referenceImages: [],
    characters,
    keyframes: firstPanelId ? { [firstPanelId]: initialKeyframe } : {},
  };
}

function resolveKeyframeForPanel(
  stage: SceneStageData,
  scenePanels: StoryboardPanel[],
  panelId: string
): { keyframe: StageKeyframe; isExplicit: boolean; prevKeyframe: StageKeyframe | null } {
  const idx = scenePanels.findIndex((p) => p.id === panelId);
  const direct = stage.keyframes[panelId];

  let prevKeyframe: StageKeyframe | null = null;
  for (let i = idx - 1; i >= 0; i--) {
    const kf = stage.keyframes[scenePanels[i].id];
    if (kf) {
      prevKeyframe = kf;
      break;
    }
  }

  let effective: StageKeyframe | null = direct || prevKeyframe;
  if (!effective) {
    const anyKey = Object.keys(stage.keyframes)[0];
    effective = anyKey ? stage.keyframes[anyKey] : null;
  }
  if (!effective) {
    effective = {
      camera: { x: 0, y: 120, angle: -Math.PI / 2, fov: (52 * Math.PI) / 180 },
      characters: {},
      lights: {},
    };
  }

  const characters: Record<string, { x: number; y: number; angle: number }> = {
    ...effective.characters,
  };
  stage.characters.forEach((c, i) => {
    if (!characters[c.id]) {
      characters[c.id] = { x: -80 + i * 64, y: -40, angle: Math.PI / 2 };
    }
  });

  const lights: Record<string, StageLightPose> = {
    ...(effective.lights || {}),
  };
  (stage.lights || []).forEach((l, i) => {
    if (!lights[l.id]) {
      lights[l.id] = { x: -90 + i * 70, y: -110, angle: Math.PI / 2 };
    }
  });

  return {
    keyframe: {
      camera: { ...effective.camera },
      characters,
      lights,
    },
    isExplicit: Boolean(direct),
    prevKeyframe,
  };
}

function smoothPathD(pts: { x: number; y: number }[], closed = false): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}`;
  }
  if (closed) d += ' Z';
  return d;
}

function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInPoly(px: number, py: number, pts: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function hitTestLegacyStroke(stroke: StageMapStroke, wx: number, wy: number, tol: number): boolean {
  if (stroke.kind === 'fill' && stroke.points.length >= 3) {
    if (pointInPoly(wx, wy, stroke.points)) return true;
  }
  for (let i = 0; i < stroke.points.length - 1; i++) {
    const a = stroke.points[i];
    const b = stroke.points[i + 1];
    if (pointToSegmentDist(wx, wy, a.x, a.y, b.x, b.y) <= tol + (stroke.size || 3) * 0.5) {
      return true;
    }
  }
  return false;
}

function hitTestWall(wall: StageWall, wx: number, wy: number, tol: number): boolean {
  const halfThick = (wall.thickness ?? 8) * 0.5;
  for (let i = 0; i < wall.points.length - 1; i++) {
    const a = wall.points[i];
    const b = wall.points[i + 1];
    if (pointToSegmentDist(wx, wy, a.x, a.y, b.x, b.y) <= tol + halfThick) {
      return true;
    }
  }
  return false;
}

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
  tool,
  color,
  brushSize,
  brushMinSize,
  brushMaxSize,
  smoothing = 3,
  fillOpacity,
  pressureEnabled = true,
  pressureCurve = DEFAULT_PRESSURE_CURVE,
  gradientEndColor = null,
  stageData,
  onChangeStageData,
  onChangeCharacterColor,
  onClose,
}) => {
  // Endless stage viewport: pan (screen px), zoom, and rotation (degrees)
  const [stagePan, setStagePan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stageZoom, setStageZoom] = useState<number>(1);
  const [stageRotation, setStageRotation] = useState<number>(0);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 500, h: 500 });

  const [wallMode, setWallMode] = useState(false);
  const [newCharName, setNewCharName] = useState('');
  const [showAddCharMenu, setShowAddCharMenu] = useState(false);
  const [draftElement, setDraftElement] = useState<VectorElement | null>(null);
  const [draftWall, setDraftWall] = useState<StageWall | null>(null);
  const [selectedRefId, setSelectedRefId] = useState<string | null>(null);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  const [selectedLightId, setSelectedLightId] = useState<string | null>(null);
  const [isPointerInside, setIsPointerInside] = useState(false);
  const [undoStack, setUndoStack] = useState<SceneStageData[]>([]);
  const [redoStack, setRedoStack] = useState<SceneStageData[]>([]);
  const dragUndoPushedRef = useRef(false);

  const stageWrapRef = useRef<HTMLDivElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const lightCanvasRef = useRef<HTMLCanvasElement>(null);
  const lightOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addCharWrapRef = useRef<HTMLDivElement>(null);
  const spaceHeldRef = useRef(false);

  // Auto-exit Wall mode when user picks a different main tool
  const prevToolRef = useRef<ToolType>(tool);
  useEffect(() => {
    if (prevToolRef.current !== tool) {
      prevToolRef.current = tool;
      setWallMode(false);
    }
  }, [tool]);

  // Multi-touch state for iPad 2-finger pan, pinch-zoom & twist-rotate
  const touchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    prevDist: number;
    prevAngle: number;
    prevMidX: number;
    prevMidY: number;
  } | null>(null);

  // Observe endless stage container size
  useEffect(() => {
    const el = stageWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(120, Math.round(entry.contentRect.width));
        const h = Math.max(120, Math.round(entry.contentRect.height));
        setViewportSize({ w, h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Track Spacebar for quick stage panning
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeldRef.current = true;
      if (e.key === 'Escape') {
        setWallMode(false);
        setSelectedCharId(null);
        setSelectedLightId(null);
        setSelectedRefId(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeldRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const stage = useMemo<SceneStageData>(() => {
    if (stageData) return stageData;
    return buildDefaultStage(sceneId, scenePanels, characterColors);
  }, [stageData, sceneId, scenePanels, characterColors]);

  const stageLatestRef = useRef(stage);
  stageLatestRef.current = stage;

  const { keyframe, isExplicit, prevKeyframe } = useMemo(
    () => resolveKeyframeForPanel(stage, scenePanels, currentPanel.id),
    [stage, scenePanels, currentPanel.id]
  );

  useEffect(() => {
    setSelectedCharId(null);
    setSelectedLightId(null);
    setSelectedRefId(null);
    setUndoStack([]);
    setRedoStack([]);
  }, [sceneId]);

  const cloneStageSnapshot = (s: SceneStageData): SceneStageData =>
    JSON.parse(JSON.stringify(s)) as SceneStageData;

  const pushStageUndo = () => {
    const snap = cloneStageSnapshot(stageLatestRef.current);
    setUndoStack((prev) => [...prev.slice(-59), snap]);
    setRedoStack([]);
  };

  const handleStageUndo = () => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1];
      const currSnap = cloneStageSnapshot(stageLatestRef.current);
      setRedoStack((r) => [...r.slice(-59), currSnap]);
      onChangeStageData(sceneId, target);
      return prev.slice(0, -1);
    });
  };

  const handleStageRedo = () => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const target = prev[prev.length - 1];
      const currSnap = cloneStageSnapshot(stageLatestRef.current);
      setUndoStack((u) => [...u.slice(-59), currSnap]);
      onChangeStageData(sceneId, target);
      return prev.slice(0, -1);
    });
  };

  // Capture Ctrl+Z / Cmd+Z / Ctrl+Shift+Z / Ctrl+Y when hovering inside the Map view
  useEffect(() => {
    const onUndoRedoKey = (e: KeyboardEvent) => {
      if (!isPointerInside) return;
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA'
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        handleStageUndo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        e.stopPropagation();
        handleStageRedo();
      }
    };
    window.addEventListener('keydown', onUndoRedoKey, true);
    return () => window.removeEventListener('keydown', onUndoRedoKey, true);
  }, [isPointerInside, sceneId]);

  const availableScriptCharacters = useMemo(() => {
    const existing = new Set(stage.characters.map((c) => c.name.trim().toUpperCase()));
    return allScriptCharacters.filter((name) => !existing.has(name.trim().toUpperCase()));
  }, [allScriptCharacters, stage.characters]);

  // Close Add Character popover on outside click
  useEffect(() => {
    if (!showAddCharMenu) return;
    const onDown = (e: MouseEvent) => {
      if (addCharWrapRef.current && !addCharWrapRef.current.contains(e.target as Node)) {
        setShowAddCharMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showAddCharMenu]);

  // Exact inverse transform: screen client (cx, cy) -> endless stage world (wx, wy)
  const clientToWorld = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const dx = sx - (rect.width / 2 + stagePan.x);
    const dy = sy - (rect.height / 2 + stagePan.y);
    const rad = (-stageRotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      x: (dx * cos - dy * sin) / stageZoom,
      y: (dx * sin + dy * cos) / stageZoom,
    };
  };

  // Paste reference images when hovering inside the Top-Down Map panel
  const addReferenceBlob = async (blob: Blob) => {
    try {
      const { dataUrl, width, height } = await compressImageFileToDataUrl(blob);
      const maxInitial = 260;
      const scale = Math.min(1, maxInitial / Math.max(width, height, 1));
      const svg = svgRef.current;
      const rect = svg ? svg.getBoundingClientRect() : null;
      const centerWorld = rect
        ? clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
        : { x: 0, y: 0 };
      const newRef: StageReferenceImage = {
        id: `ref-${uuidv4().slice(0, 8)}`,
        dataUrl,
        x: Math.round(centerWorld.x),
        y: Math.round(centerWorld.y),
        width: Math.max(50, Math.round(width * scale)),
        height: Math.max(50, Math.round(height * scale)),
        rotation: 0,
        opacity: 0.9,
      };
      const curr = stageLatestRef.current;
      pushStageUndo();
      onChangeStageData(sceneId, {
        ...curr,
        referenceImages: [...(curr.referenceImages || []), newRef],
      });
      setSelectedRefId(newRef.id);
      setSelectedCharId(null);
      setSelectedLightId(null);
    } catch {
      // ignore invalid image
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!isPointerInside) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) {
            e.preventDefault();
            void addReferenceBlob(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isPointerInside, sceneId]);

  // Render HiDPI Vector Drawing Canvas (100% identical brush/charcoal/pressure/gradient engine!)
  useEffect(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(viewportSize.w * dpr));
    const ph = Math.max(1, Math.round(viewportSize.h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);

    ctx.scale(dpr, dpr);
    ctx.translate(viewportSize.w / 2 + stagePan.x, viewportSize.h / 2 + stagePan.y);
    ctx.rotate((stageRotation * Math.PI) / 180);
    ctx.scale(stageZoom, stageZoom);

    const elements: VectorElement[] = [...(stage.mapElements || [])];
    if (draftElement) elements.push(draftElement);
    if (elements.length > 0) {
      drawVectorElements(ctx, elements);
    }
    ctx.restore();
  }, [stage.mapElements, draftElement, viewportSize, stagePan, stageZoom, stageRotation]);

  // Render HiDPI Real-Time 2D Ray-Cast Lighting & Shadows Canvas
  useEffect(() => {
    const canvas = lightCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(viewportSize.w * dpr));
    const ph = Math.max(1, Math.round(viewportSize.h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (!lightOffscreenRef.current) {
      lightOffscreenRef.current = document.createElement('canvas');
    }

    const activeLights = (stage.lights || []).map((light) => ({
      light,
      pose: keyframe.lights?.[light.id] || { x: 0, y: -110, angle: Math.PI / 2 },
    }));

    const activeWalls: StageWall[] = [...(stage.walls || [])];
    if (draftWall && draftWall.points.length >= 2) activeWalls.push(draftWall);

    const shadowActors = stage.characters.map((c) => {
      const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
      return { x: pos.x, y: pos.y, radius: 13 };
    });

    const shadowProps: VectorElement[] = [...(stage.mapElements || [])];
    if (draftElement) shadowProps.push(draftElement);

    renderStageLighting({
      ctx,
      offscreen: lightOffscreenRef.current,
      width: viewportSize.w,
      height: viewportSize.h,
      dpr,
      pan: stagePan,
      zoom: stageZoom,
      rotationDeg: stageRotation,
      lights: activeLights,
      walls: activeWalls,
      actors: shadowActors,
      props: shadowProps,
    });
  }, [
    stage.lights,
    stage.walls,
    stage.characters,
    stage.mapElements,
    draftWall,
    draftElement,
    keyframe,
    viewportSize,
    stagePan,
    stageZoom,
    stageRotation,
  ]);

  const dragRef = useRef<{
    kind:
      | 'camera'
      | 'camera-aim'
      | 'char'
      | 'char-aim'
      | 'light'
      | 'light-aim'
      | 'pen'
      | 'lasso'
      | 'wall'
      | 'eraser'
      | 'ref-move'
      | 'ref-scale'
      | 'ref-rotate'
      | 'stage-pan'
      | 'stage-rotate';
    charId?: string;
    lightId?: string;
    refId?: string;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    startRot: number;
    startAngle?: number;
    startWorldX?: number;
    startWorldY?: number;
    offsetX: number;
    offsetY: number;
    origW?: number;
    origH?: number;
    origDist?: number;
  } | null>(null);

  const commitKeyframe = (nextKf: StageKeyframe) => {
    const curr = stageLatestRef.current;
    onChangeStageData(sceneId, {
      ...curr,
      keyframes: {
        ...curr.keyframes,
        [currentPanel.id]: nextKf,
      },
    });
  };

  const handleClearCurrentKeyframe = () => {
    pushStageUndo();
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
    const svg = svgRef.current;
    const rect = svg ? svg.getBoundingClientRect() : null;
    const centerWorld = rect
      ? clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
      : { x: 0, y: 0 };
    const nextChars = [...stage.characters, newChar];
    const nextKf: StageKeyframe = {
      ...keyframe,
      characters: {
        ...keyframe.characters,
        [newChar.id]: { x: Math.round(centerWorld.x), y: Math.round(centerWorld.y), angle: Math.PI / 2 },
      },
    };
    pushStageUndo();
    onChangeStageData(sceneId, {
      ...stage,
      characters: nextChars,
      keyframes: {
        ...stage.keyframes,
        [currentPanel.id]: nextKf,
      },
    });
    setSelectedCharId(newChar.id);
    setSelectedLightId(null);
    setSelectedRefId(null);
    setNewCharName('');
    setShowAddCharMenu(false);
  };

  const handleRemoveCharacter = (charId: string) => {
    pushStageUndo();
    onChangeStageData(sceneId, {
      ...stage,
      characters: stage.characters.filter((c) => c.id !== charId),
    });
    if (selectedCharId === charId) setSelectedCharId(null);
  };

  const handleChangeActorColor = (charId: string, charName: string, nextColor: string) => {
    pushStageUndo();
    onChangeStageData(sceneId, {
      ...stage,
      characters: stage.characters.map((c) => (c.id === charId ? { ...c, color: nextColor } : c)),
    });
    onChangeCharacterColor?.(charName, nextColor);
  };

  const handleAddLight = (kind: 'point' | 'cone') => {
    const svg = svgRef.current;
    const rect = svg ? svg.getBoundingClientRect() : null;
    const centerWorld = rect
      ? clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
      : { x: 0, y: -110 };

    const newLight: StageLight = {
      id: `light-${uuidv4().slice(0, 8)}`,
      kind,
      color: kind === 'cone' ? '#e2f3ff' : '#ffe0a3',
      intensity: 0.85,
      radius: kind === 'cone' ? 560 : 420,
      height: 0.95,
      coneAngle: kind === 'cone' ? (58 * Math.PI) / 180 : undefined,
    };

    const nextKf: StageKeyframe = {
      ...keyframe,
      lights: {
        ...(keyframe.lights || {}),
        [newLight.id]: {
          x: Math.round(centerWorld.x),
          y: Math.round(centerWorld.y - 40),
          angle: Math.PI / 2,
        },
      },
    };

    pushStageUndo();
    onChangeStageData(sceneId, {
      ...stage,
      lights: [...(stage.lights || []), newLight],
      keyframes: {
        ...stage.keyframes,
        [currentPanel.id]: nextKf,
      },
    });
    setSelectedLightId(newLight.id);
    setSelectedCharId(null);
    setSelectedRefId(null);
    setWallMode(false);
  };

  const handleUpdateLight = (lightId: string, patch: Partial<StageLight>, recordUndo = false) => {
    if (recordUndo) pushStageUndo();
    const curr = stageLatestRef.current;
    onChangeStageData(sceneId, {
      ...curr,
      lights: (curr.lights || []).map((l) => (l.id === lightId ? { ...l, ...patch } : l)),
    });
  };

  const handleRemoveLight = (lightId: string) => {
    pushStageUndo();
    const curr = stageLatestRef.current;
    onChangeStageData(sceneId, {
      ...curr,
      lights: (curr.lights || []).filter((l) => l.id !== lightId),
    });
    if (selectedLightId === lightId) setSelectedLightId(null);
  };

  const updateRefImage = (refId: string, patch: Partial<StageReferenceImage>) => {
    const refs = stage.referenceImages || [];
    onChangeStageData(sceneId, {
      ...stage,
      referenceImages: refs.map((r) => (r.id === refId ? { ...r, ...patch } : r)),
    });
  };

  const deleteRefImage = (refId: string) => {
    pushStageUndo();
    const refs = stage.referenceImages || [];
    onChangeStageData(sceneId, {
      ...stage,
      referenceImages: refs.filter((r) => r.id !== refId),
    });
    if (selectedRefId === refId) setSelectedRefId(null);
  };

  const eraseAtWorld = (wx: number, wy: number) => {
    const tol = 14 / Math.max(0.2, stageZoom);
    const curr = stageLatestRef.current;

    const hitWall = (curr.walls || []).find((w) => hitTestWall(w, wx, wy, tol));
    if (hitWall) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      onChangeStageData(sceneId, {
        ...curr,
        walls: (curr.walls || []).filter((w) => w.id !== hitWall.id),
      });
      return;
    }

    const hitElId = hitTestVectorElement(curr.mapElements || [], wx, wy, tol);
    if (hitElId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      onChangeStageData(sceneId, {
        ...curr,
        mapElements: (curr.mapElements || []).filter((el) => el.id !== hitElId),
      });
      return;
    }

    const hitLegacy = curr.mapStrokes.find((s) => hitTestLegacyStroke(s, wx, wy, tol));
    if (hitLegacy) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      onChangeStageData(sceneId, {
        ...curr,
        mapStrokes: curr.mapStrokes.filter((s) => s.id !== hitLegacy.id),
      });
    }
  };

  const handleClearStageDrawings = () => {
    pushStageUndo();
    const curr = stageLatestRef.current;
    onChangeStageData(sceneId, {
      ...curr,
      mapStrokes: [],
      mapElements: [],
      walls: [],
    });
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragUndoPushedRef.current = false;

    // 2-finger touch gesture (pan + pinch zoom + twist rotate)
    if (e.pointerType === 'touch') {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2) {
        dragRef.current = null;
        setDraftElement(null);
        setDraftWall(null);
        const pts = Array.from(touchesRef.current.values());
        pinchRef.current = {
          prevDist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
          prevAngle: Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x),
          prevMidX: (pts[0].x + pts[1].x) * 0.5,
          prevMidY: (pts[0].y + pts[1].y) * 0.5,
        };
        return;
      }
      if (touchesRef.current.size > 2) return;
    }

    // Alt + Drag (or Shift + Right-Drag) -> Rotate the endless stage
    if ((e.altKey && e.button === 0) || (e.shiftKey && e.button === 2)) {
      const rect = svgRef.current?.getBoundingClientRect();
      const cx = rect ? rect.left + rect.width / 2 + stagePan.x : 0;
      const cy = rect ? rect.top + rect.height / 2 + stagePan.y : 0;
      dragRef.current = {
        kind: 'stage-rotate',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        startAngle: Math.atan2(e.clientY - cy, e.clientX - cx),
        offsetX: 0,
        offsetY: 0,
      };
      return;
    }

    // Middle-mouse, right-click, or Spacebar+drag -> Pan the endless stage
    if (e.button === 1 || e.button === 2 || spaceHeldRef.current) {
      dragRef.current = {
        kind: 'stage-pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        offsetX: 0,
        offsetY: 0,
      };
      return;
    }

    if (e.button !== 0) return;

    const pt = clientToWorld(e.clientX, e.clientY);
    const hitScale = 1 / Math.max(0.25, stageZoom);

    // 1. ALWAYS allow grabbing Lights, Camera & Actors FIRST — even when in Pen, Lasso, or Wall tool!
    // 1a. Selected Cone light aim handle
    if (selectedLightId) {
      const selLight = (stage.lights || []).find((l) => l.id === selectedLightId);
      const selPose = selLight ? keyframe.lights?.[selLight.id] : undefined;
      if (selLight && selLight.kind === 'cone' && selPose) {
        const lAimX = selPose.x + Math.cos(selPose.angle) * 56;
        const lAimY = selPose.y + Math.sin(selPose.angle) * 56;
        if (Math.hypot(pt.x - lAimX, pt.y - lAimY) <= 15 * hitScale) {
          dragRef.current = {
            kind: 'light-aim',
            lightId: selLight.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: stagePan.x,
            startPanY: stagePan.y,
            startRot: stageRotation,
            offsetX: 0,
            offsetY: 0,
          };
          return;
        }
      }
    }

    // 1b. Light bodies
    for (const l of stage.lights || []) {
      const pose = keyframe.lights?.[l.id];
      if (!pose) continue;
      if (Math.hypot(pt.x - pose.x, pt.y - pose.y) <= 18 * hitScale) {
        setSelectedLightId(l.id);
        setSelectedCharId(null);
        setSelectedRefId(null);
        dragRef.current = {
          kind: 'light',
          lightId: l.id,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: stagePan.x,
          startPanY: stagePan.y,
          startRot: stageRotation,
          offsetX: pose.x - pt.x,
          offsetY: pose.y - pt.y,
        };
        return;
      }
    }

    // 1c. Camera aim handle & body
    const cam = keyframe.camera;
    const aimX = cam.x + Math.cos(cam.angle) * 72;
    const aimY = cam.y + Math.sin(cam.angle) * 72;
    if (Math.hypot(pt.x - aimX, pt.y - aimY) <= 18 * hitScale) {
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      dragRef.current = {
        kind: 'camera-aim',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        offsetX: 0,
        offsetY: 0,
      };
      return;
    }
    if (Math.hypot(pt.x - cam.x, pt.y - cam.y) <= 24 * hitScale) {
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      dragRef.current = {
        kind: 'camera',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        offsetX: cam.x - pt.x,
        offsetY: cam.y - pt.y,
      };
      return;
    }

    // 1d. Rotate handle is ONLY visible & interactive for the currently selected actor
    if (selectedCharId) {
      const selChar = stage.characters.find((c) => c.id === selectedCharId);
      const selPos = selChar ? keyframe.characters[selChar.id] : undefined;
      if (selChar && selPos) {
        const cAimX = selPos.x + Math.cos(selPos.angle) * 26;
        const cAimY = selPos.y + Math.sin(selPos.angle) * 26;
        if (Math.hypot(pt.x - cAimX, pt.y - cAimY) <= 13 * hitScale) {
          setSelectedRefId(null);
          setSelectedLightId(null);
          dragRef.current = {
            kind: 'char-aim',
            charId: selChar.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: stagePan.x,
            startPanY: stagePan.y,
            startRot: stageRotation,
            offsetX: 0,
            offsetY: 0,
          };
          return;
        }
      }
    }

    // 1e. Actor bodies
    for (const c of stage.characters) {
      const pos = keyframe.characters[c.id];
      if (!pos) continue;
      if (Math.hypot(pt.x - pos.x, pt.y - pos.y) <= 20 * hitScale) {
        setSelectedRefId(null);
        setSelectedLightId(null);
        setSelectedCharId(c.id);
        dragRef.current = {
          kind: 'char',
          charId: c.id,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: stagePan.x,
          startPanY: stagePan.y,
          startRot: stageRotation,
          offsetX: pos.x - pt.x,
          offsetY: pos.y - pt.y,
        };
        return;
      }
    }

    // 2. Check selected Reference Image resize/rotate handles
    const refs = stage.referenceImages || [];
    if (selectedRefId) {
      const sel = refs.find((r) => r.id === selectedRefId);
      if (sel) {
        const rad = (sel.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dx = pt.x - sel.x;
        const dy = pt.y - sel.y;
        const lx = dx * cos + dy * sin;
        const ly = -dx * sin + dy * cos;
        if (Math.hypot(lx, ly - (-sel.height / 2 - 22)) <= 14 * hitScale) {
          dragRef.current = {
            kind: 'ref-rotate',
            refId: sel.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: stagePan.x,
            startPanY: stagePan.y,
            startRot: stageRotation,
            offsetX: 0,
            offsetY: 0,
          };
          return;
        }
        const corners = [
          [-sel.width / 2, -sel.height / 2],
          [sel.width / 2, -sel.height / 2],
          [sel.width / 2, sel.height / 2],
          [-sel.width / 2, sel.height / 2],
        ];
        if (corners.some(([cx, cy]) => Math.hypot(lx - cx, ly - cy) <= 14 * hitScale)) {
          dragRef.current = {
            kind: 'ref-scale',
            refId: sel.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: stagePan.x,
            startPanY: stagePan.y,
            startRot: stageRotation,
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

    // 3. Dedicated WALL drawing tool (freehand or hold Shift for straight wall!)
    if (wallMode) {
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      dragRef.current = {
        kind: 'wall',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        startWorldX: pt.x,
        startWorldY: pt.y,
        offsetX: 0,
        offsetY: 0,
      };
      setDraftWall({
        id: `wall-${uuidv4().slice(0, 8)}`,
        points: [pt, pt],
        thickness: 8,
        height: 0.85,
      });
      return;
    }

    // 4. Shared main tool actions on the endless stage (exact drawing plane parity!)
    if (tool === 'pan') {
      dragRef.current = {
        kind: 'stage-pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        offsetX: 0,
        offsetY: 0,
      };
      return;
    }

    if (tool === 'select') {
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
          setSelectedCharId(null);
          setSelectedLightId(null);
          dragRef.current = {
            kind: 'ref-move',
            refId: r.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: stagePan.x,
            startPanY: stagePan.y,
            startRot: stageRotation,
            offsetX: r.x - pt.x,
            offsetY: r.y - pt.y,
          };
          return;
        }
      }
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      return;
    }

    if (tool === 'eraser') {
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      dragRef.current = {
        kind: 'eraser',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        offsetX: 0,
        offsetY: 0,
      };
      eraseAtWorld(pt.x, pt.y);
      return;
    }

    if (tool === 'lasso-fill' || tool === 'gradient-lasso') {
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      dragRef.current = {
        kind: 'lasso',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: stagePan.x,
        startPanY: stagePan.y,
        startRot: stageRotation,
        offsetX: 0,
        offsetY: 0,
      };
      const newFill: VectorFill = {
        id: uuidv4(),
        kind: 'fill',
        color,
        opacity: fillOpacity,
        points: [{ x: pt.x, y: pt.y }],
        gradient:
          tool === 'gradient-lasso'
            ? {
                x1: pt.x,
                y1: pt.y,
                x2: pt.x + 1,
                y2: pt.y,
                endColor: gradientEndColor || undefined,
              }
            : undefined,
      };
      setDraftElement(newFill);
      return;
    }

    // Default: Pen / Charcoal drawing obeying pressure, pressure curve, min/max size, and smoothing!
    setSelectedRefId(null);
    setSelectedCharId(null);
    setSelectedLightId(null);
    dragRef.current = {
      kind: 'pen',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: stagePan.x,
      startPanY: stagePan.y,
      startRot: stageRotation,
      offsetX: 0,
      offsetY: 0,
    };
    const rawP = e.pointerType === 'pen' ? Math.max(0.05, Math.min(1, e.pressure || 0.5)) : 0.5;
    const mappedP = pressureEnabled ? evaluatePressureCurve(rawP, pressureCurve) : 0.5;
    const firstPt: VectorPoint = { x: pt.x, y: pt.y, pressure: mappedP };
    const newStroke: VectorStroke = {
      id: uuidv4(),
      kind: 'stroke',
      brushType: tool === 'charcoal' ? 'charcoal' : 'pen',
      color,
      size: brushSize,
      minSize: brushMinSize,
      maxSize: brushMaxSize,
      pressureEnabled,
      points: [firstPt],
    };
    setDraftElement(newStroke);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    // 2-finger touch pan, pinch-zoom & twist-rotate
    if (e.pointerType === 'touch' && touchesRef.current.has(e.pointerId)) {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2 && pinchRef.current) {
        const pts = Array.from(touchesRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const angle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const p = pinchRef.current;
        const scaleRatio = dist / Math.max(12, p.prevDist);
        const deltaDeg = ((angle - p.prevAngle) * 180) / Math.PI;
        const dx = midX - p.prevMidX;
        const dy = midY - p.prevMidY;
        setStageZoom((z) => Math.max(0.15, Math.min(6, z * scaleRatio)));
        setStageRotation((r) => (r + deltaDeg + 360) % 360);
        setStagePan((pan) => ({ x: pan.x + dx, y: pan.y + dy }));
        p.prevDist = dist;
        p.prevAngle = angle;
        p.prevMidX = midX;
        p.prevMidY = midY;
        return;
      }
    }

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.kind === 'stage-pan') {
      setStagePan({
        x: drag.startPanX + (e.clientX - drag.startClientX),
        y: drag.startPanY + (e.clientY - drag.startClientY),
      });
      return;
    }

    if (drag.kind === 'stage-rotate' && drag.startAngle !== undefined) {
      const rect = svgRef.current?.getBoundingClientRect();
      const cx = rect ? rect.left + rect.width / 2 + stagePan.x : 0;
      const cy = rect ? rect.top + rect.height / 2 + stagePan.y : 0;
      const currAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
      const deltaDeg = ((currAngle - drag.startAngle) * 180) / Math.PI;
      setStageRotation(Math.round(drag.startRot + deltaDeg));
      return;
    }

    const pt = clientToWorld(e.clientX, e.clientY);

    if (drag.kind === 'eraser') {
      eraseAtWorld(pt.x, pt.y);
      return;
    }

    if (drag.kind === 'wall' && draftWall) {
      if (e.shiftKey && drag.startWorldX !== undefined && drag.startWorldY !== undefined) {
        // Hold Shift -> crisp straight wall segment!
        setDraftWall({
          ...draftWall,
          points: [{ x: drag.startWorldX, y: drag.startWorldY }, pt],
        });
      } else {
        const last = draftWall.points[draftWall.points.length - 1];
        const minStep = 4 / Math.max(0.25, stageZoom);
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minStep) {
          setDraftWall({ ...draftWall, points: [...draftWall.points, pt] });
        }
      }
      return;
    }

    if (drag.kind === 'pen' && draftElement && draftElement.kind === 'stroke') {
      const last = draftElement.points[draftElement.points.length - 1];
      const minStep = 2.2 / Math.max(0.25, stageZoom);
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minStep) {
        const rawP = e.pointerType === 'pen' ? Math.max(0.05, Math.min(1, e.pressure || 0.5)) : 0.5;
        const mappedP = pressureEnabled ? evaluatePressureCurve(rawP, pressureCurve) : 0.5;
        setDraftElement({
          ...draftElement,
          points: [...draftElement.points, { x: pt.x, y: pt.y, pressure: mappedP }],
        });
      }
      return;
    }

    if (drag.kind === 'lasso' && draftElement && draftElement.kind === 'fill') {
      const last = draftElement.points[draftElement.points.length - 1];
      const minStep = 2.5 / Math.max(0.25, stageZoom);
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minStep) {
        const nextPts = [...draftElement.points, { x: pt.x, y: pt.y }];
        let nextGrad = draftElement.gradient;
        if (nextGrad) {
          let maxD = 0;
          let gx2 = nextGrad.x2;
          let gy2 = nextGrad.y2;
          for (const q of nextPts) {
            const d = Math.hypot(q.x - nextGrad.x1, q.y - nextGrad.y1);
            if (d > maxD) {
              maxD = d;
              gx2 = q.x;
              gy2 = q.y;
            }
          }
          nextGrad = { ...nextGrad, x2: gx2, y2: gy2 };
        }
        setDraftElement({ ...draftElement, points: nextPts, gradient: nextGrad });
      }
      return;
    }

    if (drag.kind === 'ref-move' && drag.refId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      updateRefImage(drag.refId, {
        x: Math.round(pt.x + drag.offsetX),
        y: Math.round(pt.y + drag.offsetY),
      });
      return;
    }
    if (drag.kind === 'ref-scale' && drag.refId && drag.origW && drag.origH && drag.origDist) {
      const refObj = (stage.referenceImages || []).find((r) => r.id === drag.refId);
      if (!refObj) return;
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const currDist = Math.max(12, Math.hypot(pt.x - refObj.x, pt.y - refObj.y));
      const factor = Math.max(0.15, Math.min(6, currDist / drag.origDist));
      updateRefImage(drag.refId, {
        width: Math.max(30, Math.round(drag.origW * factor)),
        height: Math.max(30, Math.round(drag.origH * factor)),
      });
      return;
    }
    if (drag.kind === 'ref-rotate' && drag.refId) {
      const refObj = (stage.referenceImages || []).find((r) => r.id === drag.refId);
      if (!refObj) return;
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const deg = Math.round((Math.atan2(pt.y - refObj.y, pt.x - refObj.x) * 180) / Math.PI + 90);
      updateRefImage(drag.refId, { rotation: deg });
      return;
    }

    if (drag.kind === 'light' && drag.lightId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const prev = keyframe.lights?.[drag.lightId] || { x: 0, y: -110, angle: Math.PI / 2 };
      commitKeyframe({
        ...keyframe,
        lights: {
          ...(keyframe.lights || {}),
          [drag.lightId]: {
            ...prev,
            x: Math.round(pt.x + drag.offsetX),
            y: Math.round(pt.y + drag.offsetY),
          },
        },
      });
      return;
    }
    if (drag.kind === 'light-aim' && drag.lightId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const prev = keyframe.lights?.[drag.lightId] || { x: 0, y: -110, angle: Math.PI / 2 };
      const angle = Math.atan2(pt.y - prev.y, pt.x - prev.x);
      commitKeyframe({
        ...keyframe,
        lights: {
          ...(keyframe.lights || {}),
          [drag.lightId]: { ...prev, angle },
        },
      });
      return;
    }

    if (drag.kind === 'camera') {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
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
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const angle = Math.atan2(pt.y - keyframe.camera.y, pt.x - keyframe.camera.x);
      commitKeyframe({ ...keyframe, camera: { ...keyframe.camera, angle } });
      return;
    }
    if (drag.kind === 'char' && drag.charId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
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
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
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

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      touchesRef.current.delete(e.pointerId);
      if (touchesRef.current.size < 2) pinchRef.current = null;
    }
    const drag = dragRef.current;
    dragRef.current = null;

    if (drag?.kind === 'wall' && draftWall) {
      const pts = draftWall.points;
      const totalLen = pts.reduce(
        (acc, p, i) => (i === 0 ? 0 : acc + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y)),
        0
      );
      if (pts.length >= 2 && totalLen >= 6) {
        pushStageUndo();
        const curr = stageLatestRef.current;
        onChangeStageData(sceneId, {
          ...curr,
          walls: [...(curr.walls || []), draftWall],
        });
      }
      setDraftWall(null);
      return;
    }

    if ((drag?.kind === 'pen' || drag?.kind === 'lasso') && draftElement) {
      const curr = stageLatestRef.current;
      if (draftElement.kind === 'stroke' && draftElement.points.length >= 2) {
        pushStageUndo();
        const smoothed =
          smoothing > 0 ? smoothStrokePoints(draftElement.points, smoothing) : draftElement.points;
        const finalized = optimizeVectorElement({ ...draftElement, points: smoothed });
        onChangeStageData(sceneId, {
          ...curr,
          mapElements: [...(curr.mapElements || []), finalized],
        });
      } else if (draftElement.kind === 'fill' && draftElement.points.length >= 3) {
        pushStageUndo();
        const smoothed =
          smoothing > 0 ? smoothPolygonPoints(draftElement.points, smoothing) : draftElement.points;
        const finalized = optimizeVectorElement({ ...draftElement, points: smoothed });
        onChangeStageData(sceneId, {
          ...curr,
          mapElements: [...(curr.mapElements || []), finalized],
        });
      }
      setDraftElement(null);
    }
  };

  const handleSvgWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    if (e.altKey) {
      setStageRotation((r) => Math.round(r + (e.deltaY > 0 ? 8 : -8)));
      return;
    }
    const rect = svgRef.current?.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.15, Math.min(6, stageZoom * factor));
    if (rect) {
      const ratio = nextZoom / stageZoom;
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;
      setStagePan((p) => ({
        x: mx - (mx - p.x) * ratio,
        y: my - (my - p.y) * ratio,
      }));
    }
    setStageZoom(nextZoom);
  };

  const renderCamera = (cam: StageCameraPose, isGhost: boolean) => {
    const fadeRadius = Math.max(520, Math.round(520 / Math.max(0.25, stageZoom)));
    const frustumLen = fadeRadius * 1.45;
    const halfFov = cam.fov * 0.5;
    const leftX = cam.x + Math.cos(cam.angle - halfFov) * frustumLen;
    const leftY = cam.y + Math.sin(cam.angle - halfFov) * frustumLen;
    const rightX = cam.x + Math.cos(cam.angle + halfFov) * frustumLen;
    const rightY = cam.y + Math.sin(cam.angle + halfFov) * frustumLen;
    const aimX = cam.x + Math.cos(cam.angle) * 72;
    const aimY = cam.y + Math.sin(cam.angle) * 72;
    const deg = (cam.angle * 180) / Math.PI;
    const suffix = isGhost ? 'ghost' : 'active';
    const fillGradId = `topdown-fov-fill-${suffix}`;
    const baseColor = isGhost ? '#e5e5e5' : '#38bdf8';

    return (
      <g opacity={isGhost ? 0.34 : 1} style={{ pointerEvents: isGhost ? 'none' : 'auto' }}>
        <defs>
          <radialGradient
            id={fillGradId}
            cx={cam.x}
            cy={cam.y}
            r={fadeRadius}
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor={baseColor} stopOpacity={isGhost ? 0.08 : 0.22} />
            <stop offset="32%" stopColor={baseColor} stopOpacity={isGhost ? 0.04 : 0.11} />
            <stop offset="70%" stopColor={baseColor} stopOpacity={isGhost ? 0.012 : 0.03} />
            <stop offset="100%" stopColor={baseColor} stopOpacity={0} />
          </radialGradient>
        </defs>
        <path
          d={`M ${cam.x} ${cam.y} L ${leftX} ${leftY} L ${rightX} ${rightY} Z`}
          fill={`url(#${fillGradId})`}
          stroke="none"
          style={{ pointerEvents: 'none' }}
        />
        {!isGhost && (
          <>
            <line
              x1={cam.x}
              y1={cam.y}
              x2={aimX}
              y2={aimY}
              stroke="rgba(56, 189, 248, 0.9)"
              strokeWidth={1.6}
            />
            <circle
              cx={aimX}
              cy={aimY}
              r={6}
              fill="#38bdf8"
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
            fill={isGhost ? '#737373' : '#38bdf8'}
            stroke="#111111"
            strokeWidth={1.5}
          />
        </g>
      </g>
    );
  };

  const renderLegacyStroke = (s: StageMapStroke) => {
    if (s.kind === 'fill') {
      return (
        <path
          key={s.id}
          d={smoothPathD(s.points, true)}
          fill={s.color || '#8c8c8c'}
          fillOpacity={s.opacity ?? 0.45}
          stroke="none"
        />
      );
    }
    return (
      <path
        key={s.id}
        d={smoothPathD(s.points, false)}
        fill="none"
        stroke={s.color || '#1a1a1a'}
        strokeOpacity={s.opacity ?? 1}
        strokeWidth={s.size || 3}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  };

  const fovDegrees = Math.round((keyframe.camera.fov * 180) / Math.PI);
  const selectedRefObj = (stage.referenceImages || []).find((r) => r.id === selectedRefId) || null;
  const selectedCharObj = stage.characters.find((c) => c.id === selectedCharId) || null;
  const selectedCharColor = selectedCharObj
    ? getCharacterColor(selectedCharObj.name, characterColors) || selectedCharObj.color
    : '#38bdf8';
  const selectedLightObj = (stage.lights || []).find((l) => l.id === selectedLightId) || null;

  const hasDrawingsToUndo =
    (stage.mapElements?.length || 0) > 0 ||
    (stage.walls?.length || 0) > 0 ||
    stage.mapStrokes.length > 0;

  const stageCursor = wallMode
    ? 'crosshair'
    : tool === 'pan'
    ? 'grab'
    : tool === 'eraser'
    ? 'cell'
    : tool === 'select'
    ? 'default'
    : 'crosshair';

  const worldTransform = `translate(${viewportSize.w / 2 + stagePan.x}, ${
    viewportSize.h / 2 + stagePan.y
  }) rotate(${stageRotation}) scale(${stageZoom})`;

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

      {/* Scene Slugline Header + Wall, Lights, FOV & View Controls */}
      <div
        style={{
          padding: '7px 12px',
          background: '#222222',
          borderBottom: '1px solid rgba(255,255,255,0.09)',
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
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
          <button
            type="button"
            className="ss-btn"
            style={{ padding: 4, flexShrink: 0 }}
            onClick={onClose}
            title="Close Top-Down Map View"
          >
            <X size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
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

          {/* New WALL drawing tool (freehand or Shift for straight wall) */}
          <button
            type="button"
            className={`ss-btn ${wallMode ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => setWallMode((v) => !v)}
            title="Draw Shadow-Casting Walls (Freehand, or hold Shift for straight walls)"
          >
            <Minus size={11} strokeWidth={3} /> Wall
          </button>

          {/* Add Point Light & Cone Light */}
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px', color: '#fde68a' }}
            onClick={() => handleAddLight('point')}
            title="Add Point Light (casts 360° ray-cast shadows)"
          >
            <Sun size={11} /> +Point
          </button>
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px', color: '#bae6fd' }}
            onClick={() => handleAddLight('cone')}
            title="Add Directional Cone Light (casts aimed ray-cast shadows)"
          >
            <Lightbulb size={11} /> +Cone
          </button>

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => fileInputRef.current?.click()}
            title="Add Reference Image (or Ctrl+V / drag-and-drop image)"
          >
            <ImagePlus size={11} /> Ref
          </button>

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 5px' }}
            disabled={undoStack.length === 0}
            onClick={handleStageUndo}
            title="Undo Map action (Ctrl+Z while over Map)"
          >
            <Undo2 size={11} />
          </button>

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 5px' }}
            disabled={redoStack.length === 0}
            onClick={handleStageRedo}
            title="Redo Map action (Ctrl+Shift+Z while over Map)"
          >
            <Redo2 size={11} />
          </button>

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 5px', color: '#fca5a5' }}
            disabled={!hasDrawingsToUndo}
            onClick={handleClearStageDrawings}
            title="Clear drawn floorplan & walls"
          >
            <Trash2 size={11} />
          </button>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#bdbdbd' }}>
            <span>FOV {fovDegrees}°</span>
            <input
              type="range"
              min={25}
              max={105}
              step={5}
              value={fovDegrees}
              onPointerDown={() => pushStageUndo()}
              onChange={(e) => {
                const rad = (Number(e.target.value) * Math.PI) / 180;
                commitKeyframe({ ...keyframe, camera: { ...keyframe.camera, fov: rad } });
              }}
              style={{ width: 52 }}
            />
          </label>

          {/* Compact Rotate & Reset View controls */}
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 5px' }}
            onClick={() => setStageRotation((r) => (r - 15 + 360) % 360)}
            title="Rotate stage counter-clockwise (or Alt+Drag / 2-finger twist)"
          >
            <RotateCcw size={11} />
          </button>
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 5px' }}
            onClick={() => setStageRotation((r) => (r + 15) % 360)}
            title="Rotate stage clockwise (or Alt+Drag / 2-finger twist)"
          >
            <RotateCw size={11} />
          </button>
          {(stagePan.x !== 0 || stagePan.y !== 0 || stageZoom !== 1 || stageRotation !== 0) && (
            <button
              type="button"
              className="ss-btn font-script"
              style={{ fontSize: 9.5, padding: '2px 6px' }}
              onClick={() => {
                setStagePan({ x: 0, y: 0 });
                setStageZoom(1);
                setStageRotation(0);
              }}
              title="Reset stage pan, zoom & rotation"
            >
              {Math.round(stageZoom * 100)}% · {Math.round(((stageRotation % 360) + 360) % 360)}°
            </button>
          )}

          {isExplicit && (
            <button
              type="button"
              className="ss-btn"
              style={{ fontSize: 10, padding: '2px 6px', marginLeft: 'auto' }}
              onClick={handleClearCurrentKeyframe}
              title="Reset this panel's keyframe back to previous panel"
            >
              Reset Key
            </button>
          )}
        </div>
      </div>

      {/* Selected Light Inspector Bar (Height -> Shadow Cast Length, Reach, Spread, Intensity, Color) */}
      {selectedLightObj && (
        <div
          style={{
            padding: '5px 10px',
            background: '#242424',
            borderBottom: `1px solid ${selectedLightObj.color}55`,
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            fontSize: 10,
            color: '#d4d4d4',
          }}
        >
          <span style={{ color: selectedLightObj.color, fontWeight: 800, textTransform: 'uppercase' }}>
            {selectedLightObj.kind === 'cone' ? 'Cone Light' : 'Point Light'}
          </span>

          <label
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            title="Light Height: Low casts long dramatic shadows, High casts short overhead shadows"
          >
            <span>Height {selectedLightObj.height.toFixed(1)}</span>
            <input
              type="range"
              min={0.2}
              max={2.8}
              step={0.05}
              value={selectedLightObj.height}
              onPointerDown={() => pushStageUndo()}
              onChange={(e) => handleUpdateLight(selectedLightObj.id, { height: Number(e.target.value) })}
              style={{ width: 62 }}
            />
          </label>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title="Light Reach">
            <span>Reach</span>
            <input
              type="range"
              min={160}
              max={1100}
              step={20}
              value={selectedLightObj.radius}
              onPointerDown={() => pushStageUndo()}
              onChange={(e) => handleUpdateLight(selectedLightObj.id, { radius: Number(e.target.value) })}
              style={{ width: 54 }}
            />
          </label>

          {selectedLightObj.kind === 'cone' && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title="Cone Spread Angle">
              <span>{Math.round(((selectedLightObj.coneAngle ?? Math.PI / 3) * 180) / Math.PI)}°</span>
              <input
                type="range"
                min={15}
                max={150}
                step={5}
                value={Math.round(((selectedLightObj.coneAngle ?? Math.PI / 3) * 180) / Math.PI)}
                onPointerDown={() => pushStageUndo()}
                onChange={(e) =>
                  handleUpdateLight(selectedLightObj.id, {
                    coneAngle: (Number(e.target.value) * Math.PI) / 180,
                  })
                }
                style={{ width: 50 }}
              />
            </label>
          )}

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} title="Light Intensity">
            <span>Int {Math.round(selectedLightObj.intensity * 100)}%</span>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={selectedLightObj.intensity}
              onPointerDown={() => pushStageUndo()}
              onChange={(e) => handleUpdateLight(selectedLightObj.id, { intensity: Number(e.target.value) })}
              style={{ width: 48 }}
            />
          </label>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            {LIGHT_COLOR_PRESETS.map((pr) => (
              <button
                key={pr.color}
                type="button"
                title={pr.label}
                onClick={() => handleUpdateLight(selectedLightObj.id, { color: pr.color }, true)}
                style={{
                  width: 13,
                  height: 13,
                  borderRadius: '50%',
                  background: pr.color,
                  border:
                    selectedLightObj.color.toLowerCase() === pr.color.toLowerCase()
                      ? '2px solid #ffffff'
                      : '1px solid rgba(0,0,0,0.6)',
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            ))}
            <label
              title="Custom light color"
              style={{
                width: 15,
                height: 15,
                borderRadius: '50%',
                border: '1px dashed rgba(255,255,255,0.45)',
                background: selectedLightObj.color,
                position: 'relative',
                overflow: 'hidden',
                cursor: 'pointer',
              }}
            >
              <input
                type="color"
                value={selectedLightObj.color}
                onChange={(e) => handleUpdateLight(selectedLightObj.id, { color: e.target.value })}
                style={{ position: 'absolute', inset: -4, width: 22, height: 22, opacity: 0, cursor: 'pointer' }}
              />
            </label>
          </div>

          <button
            type="button"
            className="ss-btn"
            style={{ marginLeft: 'auto', fontSize: 10, padding: '2px 7px', color: '#f87171' }}
            onClick={() => handleRemoveLight(selectedLightObj.id)}
            title="Delete this light"
          >
            <Trash2 size={11} /> Remove
          </button>
        </div>
      )}

      {/* Selected Actor quick color picker bar (syncs to Script & all views!) */}
      {selectedCharObj && (
        <div
          style={{
            padding: '5px 10px',
            background: '#242424',
            borderBottom: `1px solid ${selectedCharColor}55`,
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 6,
            fontSize: 10.5,
            color: '#d4d4d4',
          }}
        >
          <span className="font-script" style={{ color: selectedCharColor, fontWeight: 800 }}>
            {selectedCharObj.name}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {CHARACTER_COLOR_SWATCHES.map((sw) => {
              const isCurrent = selectedCharColor.toLowerCase() === sw.toLowerCase();
              return (
                <button
                  key={sw}
                  type="button"
                  onClick={() => handleChangeActorColor(selectedCharObj.id, selectedCharObj.name, sw)}
                  title={`Set ${selectedCharObj.name} color (${sw}) — updates script too`}
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: '50%',
                    background: sw,
                    border: isCurrent ? '2px solid #ffffff' : '1px solid rgba(0,0,0,0.55)',
                    boxShadow: isCurrent ? '0 0 0 1px rgba(0,0,0,0.85)' : 'none',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              );
            })}
            <label
              title="Custom character color (updates script too)"
              style={{
                width: 16,
                height: 16,
                borderRadius: '50%',
                border: '1px dashed rgba(255,255,255,0.45)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                overflow: 'hidden',
                position: 'relative',
                background: selectedCharColor,
              }}
            >
              <input
                type="color"
                value={selectedCharColor}
                onChange={(e) =>
                  handleChangeActorColor(selectedCharObj.id, selectedCharObj.name, e.target.value)
                }
                style={{
                  position: 'absolute',
                  inset: -4,
                  width: 24,
                  height: 24,
                  opacity: 0,
                  cursor: 'pointer',
                }}
              />
            </label>
          </div>
          <button
            type="button"
            className="ss-btn"
            style={{ marginLeft: 'auto', fontSize: 10, padding: '2px 7px', color: '#f87171' }}
            onClick={() => handleRemoveCharacter(selectedCharObj.id)}
            title={`Remove ${selectedCharObj.name} from scene map`}
          >
            <Trash2 size={11} /> Remove
          </button>
        </div>
      )}

      {/* Selected Reference Image quick controls */}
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
          <span style={{ color: '#38bdf8', fontWeight: 700 }}>Reference</span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>Opacity {Math.round(selectedRefObj.opacity * 100)}%</span>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={selectedRefObj.opacity}
              onChange={(e) => updateRefImage(selectedRefObj.id, { opacity: Number(e.target.value) })}
              style={{ width: 70 }}
            />
          </label>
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

      {/* Endless 50% Neutral Grey Paper Surface: Vector Canvas + Ray-Cast Lighting Canvas + Interactive SVG */}
      <div
        ref={stageWrapRef}
        style={{ flex: 1, position: 'relative', overflow: 'hidden', background: PAPER_BG }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {/* Layer 1: HiDPI Vector Drawing Canvas (exact pen/charcoal/pressure/gradient engine!) */}
        <canvas
          ref={drawCanvasRef}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />

        {/* Layer 2: HiDPI Real-Time 2D Ray-Cast Lighting & Shadows Canvas */}
        <canvas
          ref={lightCanvasRef}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            zIndex: 2,
          }}
        />

        {/* Layer 3: Interactive Endless SVG (References, Legacy Strokes, Walls, Camera, Actors, Lights) */}
        <svg
          ref={svgRef}
          width={viewportSize.w}
          height={viewportSize.h}
          viewBox={`0 0 ${viewportSize.w} ${viewportSize.h}`}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
          onWheel={handleSvgWheel}
          style={{
            position: 'relative',
            zIndex: 3,
            width: '100%',
            height: '100%',
            display: 'block',
            touchAction: 'none',
            cursor: stageCursor,
          }}
        >
          <g transform={worldTransform}>
            {/* 1. Reference Images */}
            {(stage.referenceImages || []).map((r) => {
              const isSel = selectedRefId === r.id;
              return (
                <g
                  key={r.id}
                  transform={`translate(${r.x}, ${r.y}) rotate(${r.rotation})`}
                  style={{ cursor: tool === 'select' ? 'move' : stageCursor }}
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
                  {isSel && (
                    <>
                      <rect
                        x={-r.width / 2}
                        y={-r.height / 2}
                        width={r.width}
                        height={r.height}
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth={2 / Math.max(0.25, stageZoom)}
                        strokeDasharray="5 3"
                      />
                      <line
                        x1={0}
                        y1={-r.height / 2}
                        x2={0}
                        y2={-r.height / 2 - 22}
                        stroke="#38bdf8"
                        strokeWidth={1.6 / Math.max(0.25, stageZoom)}
                      />
                      <circle
                        cx={0}
                        cy={-r.height / 2 - 22}
                        r={6 / Math.max(0.35, stageZoom)}
                        fill="#38bdf8"
                        stroke="#ffffff"
                        strokeWidth={1.6 / Math.max(0.35, stageZoom)}
                        style={{ cursor: 'grab' }}
                      />
                      {[
                        [-r.width / 2, -r.height / 2],
                        [r.width / 2, -r.height / 2],
                        [r.width / 2, r.height / 2],
                        [-r.width / 2, r.height / 2],
                      ].map(([cx, cy], idx) => {
                        const hs = 5.5 / Math.max(0.35, stageZoom);
                        return (
                          <rect
                            key={idx}
                            x={cx - hs}
                            y={cy - hs}
                            width={hs * 2}
                            height={hs * 2}
                            rx={2}
                            fill="#ffffff"
                            stroke="#38bdf8"
                            strokeWidth={1.8 / Math.max(0.35, stageZoom)}
                            style={{ cursor: 'nwse-resize' }}
                          />
                        );
                      })}
                    </>
                  )}
                </g>
              );
            })}

            {/* 2. Legacy stage mapStrokes (backwards compatibility) */}
            {stage.mapStrokes.map((s) => renderLegacyStroke(s))}

            {/* 3. Architectural Shadow-Casting Walls (solid dark wall, no centerline) */}
            {(stage.walls || []).map((w) => (
              <path
                key={w.id}
                d={smoothPathD(w.points, false)}
                fill="none"
                stroke="#181818"
                strokeWidth={w.thickness ?? 8}
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ pointerEvents: 'none' }}
              />
            ))}
            {draftWall && draftWall.points.length >= 2 && (
              <path
                d={smoothPathD(draftWall.points, false)}
                fill="none"
                stroke="#181818"
                strokeWidth={draftWall.thickness ?? 8}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.78}
                style={{ pointerEvents: 'none' }}
              />
            )}

            {/* 4. Previous Panel Ghost Camera & Characters */}
            {prevKeyframe && (
              <g>
                {renderCamera(prevKeyframe.camera, true)}
                {stage.characters.map((c) => {
                  const pPos = prevKeyframe.characters[c.id];
                  const cPos = keyframe.characters[c.id];
                  if (!pPos) return null;
                  const actorColor = getCharacterColor(c.name, characterColors) || c.color;
                  return (
                    <g key={`ghost-${c.id}`} opacity={0.32} style={{ pointerEvents: 'none' }}>
                      {cPos && Math.hypot(cPos.x - pPos.x, cPos.y - pPos.y) > 8 && (
                        <line
                          x1={pPos.x}
                          y1={pPos.y}
                          x2={cPos.x}
                          y2={cPos.y}
                          stroke={actorColor}
                          strokeWidth={1.5}
                          strokeDasharray="4 3"
                        />
                      )}
                      <circle
                        cx={pPos.x}
                        cy={pPos.y}
                        r={11}
                        fill="none"
                        stroke={actorColor}
                        strokeWidth={1.5}
                        strokeDasharray="3 3"
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {/* 5. Active Camera + Fading Infinite FOV Cone */}
            {renderCamera(keyframe.camera, false)}

            {/* 6. Scene Lights (Point & Cone — always draggable, aim handle when selected) */}
            {(stage.lights || []).map((l) => {
              const pose = keyframe.lights?.[l.id] || { x: 0, y: -110, angle: Math.PI / 2 };
              const isSel = selectedLightId === l.id;
              const deg = (pose.angle * 180) / Math.PI;
              const aimX = pose.x + Math.cos(pose.angle) * 56;
              const aimY = pose.y + Math.sin(pose.angle) * 56;
              return (
                <g key={l.id}>
                  {isSel && l.kind === 'cone' && (
                    <>
                      <line
                        x1={pose.x}
                        y1={pose.y}
                        x2={aimX}
                        y2={aimY}
                        stroke={l.color}
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                      />
                      <circle
                        cx={aimX}
                        cy={aimY}
                        r={5.5}
                        fill={l.color}
                        stroke="#141414"
                        strokeWidth={1.6}
                        style={{ cursor: 'grab' }}
                      />
                    </>
                  )}
                  {isSel && (
                    <circle
                      cx={pose.x}
                      cy={pose.y}
                      r={18}
                      fill="none"
                      stroke={l.color}
                      strokeWidth={1.4}
                      strokeDasharray="3 3"
                      opacity={0.85}
                      style={{ pointerEvents: 'none' }}
                    />
                  )}
                  {l.kind === 'point' ? (
                    <g transform={`translate(${pose.x}, ${pose.y})`} style={{ cursor: 'grab' }}>
                      <circle r={11} fill="rgba(20,20,20,0.72)" stroke={l.color} strokeWidth={2} />
                      <circle r={5} fill={l.color} />
                    </g>
                  ) : (
                    <g transform={`translate(${pose.x}, ${pose.y}) rotate(${deg})`} style={{ cursor: 'grab' }}>
                      <polygon
                        points="-9,-8 10,-4 10,4 -9,8"
                        fill="#1f1f1f"
                        stroke={l.color}
                        strokeWidth={2}
                      />
                      <line x1={10} y1={-4} x2={10} y2={4} stroke={l.color} strokeWidth={2.5} />
                    </g>
                  )}
                </g>
              );
            })}

            {/* 7. Scene Characters (rotate handle hidden unless selected; labels stay upright!) */}
            {stage.characters.map((c) => {
              const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
              const deg = (pos.angle * 180) / Math.PI;
              const aimX = pos.x + Math.cos(pos.angle) * 26;
              const aimY = pos.y + Math.sin(pos.angle) * 26;
              const isSelected = selectedCharId === c.id;
              const actorColor = getCharacterColor(c.name, characterColors) || c.color;
              return (
                <g key={c.id}>
                  {isSelected && (
                    <>
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r={21}
                        fill="none"
                        stroke={actorColor}
                        strokeWidth={1.4}
                        strokeDasharray="3 3"
                        opacity={0.85}
                        style={{ pointerEvents: 'none' }}
                      />
                      <line
                        x1={pos.x}
                        y1={pos.y}
                        x2={aimX}
                        y2={aimY}
                        stroke="#ffffff"
                        strokeWidth={1.5}
                        opacity={0.8}
                      />
                      <circle
                        cx={aimX}
                        cy={aimY}
                        r={4.8}
                        fill="#ffffff"
                        stroke="#1a1a1a"
                        strokeWidth={1.6}
                        style={{ cursor: 'grab' }}
                      />
                    </>
                  )}
                  <g transform={`translate(${pos.x}, ${pos.y}) rotate(${deg})`} style={{ cursor: 'grab' }}>
                    <ellipse
                      cx={0}
                      cy={0}
                      rx={10}
                      ry={17}
                      fill="#1f1f1f"
                      stroke={actorColor}
                      strokeWidth={2.4}
                    />
                    <polygon points="10,-4 17,0 10,4" fill={actorColor} />
                    <circle cx={1} cy={0} r={7.5} fill={actorColor} stroke="#141414" strokeWidth={1.5} />
                  </g>
                  <g
                    transform={`translate(${pos.x}, ${pos.y}) rotate(${-stageRotation})`}
                    style={{ pointerEvents: 'none' }}
                  >
                    <rect
                      x={-Math.max(24, c.name.length * 3.6 + 8)}
                      y={20}
                      width={Math.max(48, c.name.length * 7.2 + 16)}
                      height={16}
                      rx={4}
                      fill="rgba(22, 22, 22, 0.88)"
                    />
                    <text
                      x={0}
                      y={31}
                      textAnchor="middle"
                      fill={actorColor}
                      fontSize={10}
                      fontWeight={700}
                      fontFamily="'Courier New', Courier, monospace"
                    >
                      {c.name}
                    </text>
                  </g>
                </g>
              );
            })}
          </g>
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
        {stage.characters.map((c) => {
          const actorColor = getCharacterColor(c.name, characterColors) || c.color;
          const isSelected = selectedCharId === c.id;
          return (
            <span
              key={c.id}
              className="font-script"
              onClick={() => {
                setSelectedRefId(null);
                setSelectedLightId(null);
                setSelectedCharId(isSelected ? null : c.id);
              }}
              title={`Click to select ${c.name} (rotate & change color)`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 10,
                fontWeight: 700,
                color: actorColor,
                background: isSelected ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.06)',
                border: `1px solid ${isSelected ? actorColor : `${actorColor}55`}`,
                borderRadius: 99,
                padding: '1px 7px',
                cursor: 'pointer',
              }}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: actorColor,
                  flexShrink: 0,
                }}
              />
              {c.name}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveCharacter(c.id);
                }}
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
          );
        })}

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
