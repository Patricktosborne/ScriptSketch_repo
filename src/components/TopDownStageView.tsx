import React, { useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  ImagePlus,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  CHARACTER_COLOR_SWATCHES,
  getCharacterColor,
  SceneStageData,
  StageCameraPose,
  StageCharacter,
  StageKeyframe,
  StageMapStroke,
  StageReferenceImage,
  StoryboardPanel,
  ToolType,
} from '../types';

interface TopDownStageViewProps {
  sceneId: string;
  sceneLabel: string;
  scenePanels: StoryboardPanel[];
  allScriptCharacters: string[];
  currentPanel: StoryboardPanel;
  currentPanelIndexInProject: number;
  characterColors: Record<string, string>;
  /** Shared active drawing tools from the main Right Tool Dock & Left Palette Dock */
  tool: ToolType;
  color: string;
  brushSize: number;
  fillOpacity: number;
  stageData?: SceneStageData;
  onChangeStageData: (sceneId: string, next: SceneStageData) => void;
  /** Updates canonical character color project-wide (translates to Script, Draw, Grid, Pitch & all stages) */
  onChangeCharacterColor?: (characterName: string, nextColor: string) => void;
  onClose: () => void;
}

const PAPER_BG = '#d9d9d9'; // Light 15% neutral grey endless paper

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

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 0.0001) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInPolygon(px: number, py: number, pts: { x: number; y: number }[]): boolean {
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

function hitTestStageStroke(stroke: StageMapStroke, wx: number, wy: number, tol: number): boolean {
  if (stroke.kind === 'fill' && stroke.points.length >= 3) {
    if (pointInPolygon(wx, wy, stroke.points)) return true;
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
  fillOpacity,
  stageData,
  onChangeStageData,
  onChangeCharacterColor,
  onClose,
}) => {
  // Endless stage camera viewport: pan (screen px), zoom, and rotation (degrees)
  const [stagePan, setStagePan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stageZoom, setStageZoom] = useState<number>(1);
  const [stageRotation, setStageRotation] = useState<number>(0);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 500, h: 500 });

  const [newCharName, setNewCharName] = useState('');
  const [showAddCharMenu, setShowAddCharMenu] = useState(false);
  const [draftStroke, setDraftStroke] = useState<StageMapStroke | null>(null);
  const [selectedRefId, setSelectedRefId] = useState<string | null>(null);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  const [isPointerInside, setIsPointerInside] = useState(false);

  const stageWrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addCharWrapRef = useRef<HTMLDivElement>(null);
  const spaceHeldRef = useRef(false);

  // Multi-touch state for iPad 2-finger pan, pinch-zoom & twist-rotate!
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
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setViewportSize({ w: Math.round(width), h: Math.round(height) });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Track Spacebar for temporary pan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        spaceHeldRef.current = true;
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

  const availableScriptCharacters = useMemo(() => {
    const inScene = new Set(stage.characters.map((c) => c.name.toUpperCase()));
    return allScriptCharacters.filter((name) => !inScene.has(name.toUpperCase()));
  }, [allScriptCharacters, stage.characters]);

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

  // Exact inverse of the SVG viewport transform: screen (clientX, clientY) -> endless world (wx, wy)
  const clientToWorld = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const sx = clientX - rect.left - (rect.width / 2 + stagePan.x);
    const sy = clientY - rect.top - (rect.height / 2 + stagePan.y);
    const invScale = 1 / Math.max(0.05, stageZoom);
    const rad = (-stageRotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = sx * cos - sy * sin;
    const ry = sx * sin + sy * cos;
    return {
      x: rx * invScale,
      y: ry * invScale,
    };
  };

  const addReferenceBlob = async (blob: Blob) => {
    try {
      const { dataUrl, width, height } = await compressImageFileToDataUrl(blob);
      const maxWorldW = 240;
      const ratio = height / Math.max(1, width);
      const w = maxWorldW;
      const h = Math.max(40, Math.min(340, Math.round(maxWorldW * ratio)));
      // Drop right at the center of the current viewport in world coordinates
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
        width: w,
        height: h,
        rotation: -stageRotation,
        opacity: 0.85,
      };
      const curr = stageLatestRef.current;
      onChangeStageData(sceneId, {
        ...curr,
        referenceImages: [...(curr.referenceImages || []), newRef],
      });
      setSelectedRefId(newRef.id);
    } catch {
      // ignore invalid image
    }
  };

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
  }, [isPointerInside, selectedRefId, sceneId, stagePan, stageZoom, stageRotation]);

  const dragRef = useRef<{
    kind:
      | 'stage-pan'
      | 'stage-rotate'
      | 'camera'
      | 'camera-aim'
      | 'char'
      | 'char-aim'
      | 'pen'
      | 'lasso'
      | 'eraser'
      | 'ref-move'
      | 'ref-scale'
      | 'ref-rotate';
    charId?: string;
    refId?: string;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    startRot: number;
    startAngle?: number;
    offsetX: number;
    offsetY: number;
    origW?: number;
    origH?: number;
    origDist?: number;
  } | null>(null);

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
    if (selectedCharId === charId) setSelectedCharId(null);
  };

  const handleChangeActorColor = (charId: string, charName: string, nextColor: string) => {
    onChangeStageData(sceneId, {
      ...stage,
      characters: stage.characters.map((c) => (c.id === charId ? { ...c, color: nextColor } : c)),
    });
    onChangeCharacterColor?.(charName, nextColor);
  };

  useEffect(() => {
    setSelectedCharId(null);
  }, [sceneId]);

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

  const eraseAtWorld = (wx: number, wy: number) => {
    const tol = 14 / Math.max(0.2, stageZoom);
    const curr = stageLatestRef.current;
    const hit = curr.mapStrokes.find((s) => hitTestStageStroke(s, wx, wy, tol));
    if (hit) {
      onChangeStageData(sceneId, {
        ...curr,
        mapStrokes: curr.mapStrokes.filter((s) => s.id !== hit.id),
      });
    }
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);

    // 2-finger touch gesture (pan + pinch zoom + twist rotate!)
    if (e.pointerType === 'touch') {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchesRef.current.size === 2) {
        dragRef.current = null;
        setDraftStroke(null);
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

    // Alt + Drag (or Shift + Right-Drag) -> Rotate the endless stage!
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

    // 1. ALWAYS allow grabbing Camera & Actors FIRST — even when in Pen or Lasso tool!
    const cam = keyframe.camera;
    const aimX = cam.x + Math.cos(cam.angle) * 72;
    const aimY = cam.y + Math.sin(cam.angle) * 72;
    if (Math.hypot(pt.x - aimX, pt.y - aimY) <= 18 * hitScale) {
      setSelectedRefId(null);
      setSelectedCharId(null);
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

    // Rotate handle is ONLY visible & interactive for the currently selected actor
    if (selectedCharId) {
      const selChar = stage.characters.find((c) => c.id === selectedCharId);
      const selPos = selChar ? keyframe.characters[selChar.id] : undefined;
      if (selChar && selPos) {
        const cAimX = selPos.x + Math.cos(selPos.angle) * 26;
        const cAimY = selPos.y + Math.sin(selPos.angle) * 26;
        if (Math.hypot(pt.x - cAimX, pt.y - cAimY) <= 13 * hitScale) {
          setSelectedRefId(null);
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

    for (const c of stage.characters) {
      const pos = keyframe.characters[c.id];
      if (!pos) continue;
      if (Math.hypot(pt.x - pos.x, pt.y - pos.y) <= 20 * hitScale) {
        setSelectedRefId(null);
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

    // 3. Shared main tool actions on the endless stage!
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
      // Hit-test reference images to move/select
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
      return;
    }

    if (tool === 'eraser') {
      setSelectedRefId(null);
      setSelectedCharId(null);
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
      setDraftStroke({
        id: uuidv4(),
        kind: 'fill',
        points: [pt],
        color,
        opacity: fillOpacity,
      });
      return;
    }

    // Default: Pen / Charcoal drawing using the main brush color & size!
    setSelectedRefId(null);
    setSelectedCharId(null);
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
    setDraftStroke({
      id: uuidv4(),
      kind: 'pen',
      points: [pt],
      color,
      size: Math.max(1.5, brushSize * 0.5),
      opacity: tool === 'charcoal' ? 0.72 : 1,
    });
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

    if ((drag.kind === 'pen' || drag.kind === 'lasso') && draftStroke) {
      const last = draftStroke.points[draftStroke.points.length - 1];
      const minStep = 2.5 / Math.max(0.25, stageZoom);
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minStep) {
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

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') {
      touchesRef.current.delete(e.pointerId);
      if (touchesRef.current.size < 2) pinchRef.current = null;
    }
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

  const handleSvgWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    if (e.altKey) {
      // Alt + Wheel rotates the stage smoothly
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
    // Extend FOV far into the endless stage and fade smoothly to 0 so it never hits a hard stop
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
    const strokeGradId = `topdown-fov-stroke-${suffix}`;
    const baseColor = isGhost ? '#1e1e1e' : '#0e7490';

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
          <radialGradient
            id={strokeGradId}
            cx={cam.x}
            cy={cam.y}
            r={fadeRadius}
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor={baseColor} stopOpacity={isGhost ? 0.36 : 0.72} />
            <stop offset="45%" stopColor={baseColor} stopOpacity={isGhost ? 0.16 : 0.32} />
            <stop offset="80%" stopColor={baseColor} stopOpacity={isGhost ? 0.04 : 0.07} />
            <stop offset="100%" stopColor={baseColor} stopOpacity={0} />
          </radialGradient>
        </defs>
        {/* Seamless fading FOV cone fill (no closing far-edge line) */}
        <path
          d={`M ${cam.x} ${cam.y} L ${leftX} ${leftY} L ${rightX} ${rightY} Z`}
          fill={`url(#${fillGradId})`}
          stroke="none"
          style={{ pointerEvents: 'none' }}
        />
        {/* Fading left & right FOV boundary rays */}
        <line
          x1={cam.x}
          y1={cam.y}
          x2={leftX}
          y2={leftY}
          stroke={`url(#${strokeGradId})`}
          strokeWidth={1.5}
          strokeDasharray="6 4"
          style={{ pointerEvents: 'none' }}
        />
        <line
          x1={cam.x}
          y1={cam.y}
          x2={rightX}
          y2={rightY}
          stroke={`url(#${strokeGradId})`}
          strokeWidth={1.5}
          strokeDasharray="6 4"
          style={{ pointerEvents: 'none' }}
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
  const mapFills = stage.mapStrokes.filter((s) => s.kind === 'fill');
  const mapLines = stage.mapStrokes.filter((s) => s.kind !== 'fill');

  const stageCursor =
    tool === 'pan'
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

      {/* Scene Slugline Header + Slim Stage-Only Controls (uses shared main drawing tools!) */}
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
            title="Close Top-Down Split View"
          >
            <X size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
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
            disabled={stage.mapStrokes.length === 0}
            onClick={() =>
              onChangeStageData(sceneId, {
                ...stage,
                mapStrokes: stage.mapStrokes.slice(0, -1),
              })
            }
            title="Undo last map stroke/fill"
          >
            <Undo2 size={11} />
          </button>

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 5px', color: '#fca5a5' }}
            disabled={stage.mapStrokes.length === 0}
            onClick={() => onChangeStageData(sceneId, { ...stage, mapStrokes: [] })}
            title="Clear drawn floorplan"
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
              onChange={(e) => {
                const rad = (Number(e.target.value) * Math.PI) / 180;
                commitKeyframe({ ...keyframe, camera: { ...keyframe.camera, fov: rad } });
              }}
              style={{ width: 56 }}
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

      {/* Endless Light 15% Grey Paper Surface (Pan, Zoom, Rotate, NO arbitrary borders, NO grid!) */}
      <div
        ref={stageWrapRef}
        style={{ flex: 1, position: 'relative', overflow: 'hidden', background: PAPER_BG }}
        onContextMenu={(e) => e.preventDefault()}
      >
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
                        stroke="#0ea5e9"
                        strokeWidth={2 / Math.max(0.25, stageZoom)}
                        strokeDasharray="5 3"
                      />
                      <line
                        x1={0}
                        y1={-r.height / 2}
                        x2={0}
                        y2={-r.height / 2 - 22}
                        stroke="#0ea5e9"
                        strokeWidth={1.6 / Math.max(0.25, stageZoom)}
                      />
                      <circle
                        cx={0}
                        cy={-r.height / 2 - 22}
                        r={6 / Math.max(0.35, stageZoom)}
                        fill="#0ea5e9"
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
                            stroke="#0ea5e9"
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

            {/* 5. Active Camera + FOV Cone */}
            {renderCamera(keyframe.camera, false)}

            {/* 6. Scene Characters (rotate handle hidden unless selected; labels stay upright!) */}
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
                        opacity={0.8}
                        style={{ pointerEvents: 'none' }}
                      />
                      <line
                        x1={pos.x}
                        y1={pos.y}
                        x2={aimX}
                        y2={aimY}
                        stroke="#222222"
                        strokeWidth={1.4}
                        opacity={0.75}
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
                      fill="rgba(22, 22, 22, 0.84)"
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
