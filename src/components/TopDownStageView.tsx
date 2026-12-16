import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  ClipboardPaste,
  Copy,
  Crop,
  Download,
  ImagePlus,
  Lasso,
  LayoutGrid,
  Lightbulb,
  Lock,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Sun,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import {
  CHARACTER_COLOR_SWATCHES,
  DEFAULT_PRESSURE_CURVE,
  evaluatePressureCurve,
  getCharacterColor,
  PressureCurve,
  SceneStageData,
  StageAssetInstance,
  StageCameraPose,
  StageCharacter,
  StageKeyframe,
  StageLight,
  StageLightPose,
  StageMapStroke,
  StageReferenceImage,
  StageWall,
  StageWallOpening,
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
import { computeActorLighting, renderStageLighting } from './stageLighting';
import {
  DP_LIGHT_PRESETS,
  DpLightPreset,
  findWallEmbedTarget,
  getAssetDimensions,
  getStageAssetDef,
  mergeCollinearWalls,
  snapWallToNeighbors,
  StageAssetDef,
} from './stageAssets';
import { StageAssetDrawer } from './StageAssetDrawer';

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
  /** Jump to a panel in the scene when clicking a tick on the Map Mini Timeline */
  onSelectPanelById?: (panelId: string) => void;
  /** Create a Shot Group from Shift-selected frames in the Map Mini Timeline */
  onGroupShotPanels?: (panelIds: string[]) => void;
  /** Ungroup Shot from selected frames in the Map Mini Timeline */
  onUngroupShotPanels?: (panelIds: string[]) => void;
  onClose: () => void;
}

type TimelineTrack = 'camera' | 'characters' | 'props';

/** Module-level buffer for copying an entire Scene Set (assets, lights, drawings, refs, crop) across scenes */
interface CopiedSceneSet {
  assets: StageAssetInstance[];
  lights: StageLight[];
  lightPoses: Record<string, StageLightPose>;
  mapElements: VectorElement[];
  walls: StageWall[];
  referenceImages: StageReferenceImage[];
  cropBox?: { x: number; y: number; width: number; height: number };
}
let copiedSceneSetBuffer: CopiedSceneSet | null = null;

const LIGHT_PIE_COLORS = [
  '#ffffff', // Clean White
  '#ffe0a3', // Warm Tungsten
  '#fdba74', // Amber
  '#ff8a5b', // Candle / Sunset
  '#f87171', // Red Gel
  '#e879f9', // Neon Magenta
  '#a78bfa', // Violet
  '#93c5fd', // Moonlight Blue
  '#d8f0ff', // HMI Daylight
  '#5eead4', // Cyan / Teal
];

function annularWedgePath(rIn: number, rOut: number, a0: number, a1: number): string {
  const x0o = Math.cos(a0) * rOut;
  const y0o = Math.sin(a0) * rOut;
  const x1o = Math.cos(a1) * rOut;
  const y1o = Math.sin(a1) * rOut;
  const x1i = Math.cos(a1) * rIn;
  const y1i = Math.sin(a1) * rIn;
  const x0i = Math.cos(a0) * rIn;
  const y0i = Math.sin(a0) * rIn;
  const largeArc = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${x0o} ${y0o} A ${rOut} ${rOut} 0 ${largeArc} 1 ${x1o} ${y1o} L ${x1i} ${y1i} A ${rIn} ${rIn} 0 ${largeArc} 0 ${x0i} ${y0i} Z`;
}

interface ResolvedStagePose {
  camera: StageCameraPose;
  characters: Record<string, { x: number; y: number; angle: number }>;
  lights: Record<string, StageLightPose>;
  propOffsets: Record<string, { dx: number; dy: number }>;
}

function offsetVectorElement(el: VectorElement, dx: number, dy: number): VectorElement {
  if (!dx && !dy) return el;
  if (el.kind === 'stroke') {
    return {
      ...el,
      points: el.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
    };
  }
  return {
    ...el,
    points: el.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    polygons: el.polygons?.map((poly) => poly.map((p) => ({ x: p.x + dx, y: p.y + dy }))),
    gradient: el.gradient
      ? {
          ...el.gradient,
          x1: el.gradient.x1 + dx,
          y1: el.gradient.y1 + dy,
          x2: el.gradient.x2 + dx,
          y2: el.gradient.y2 + dy,
        }
      : undefined,
  };
}

const PAPER_BG = '#808080'; // 50% neutral grey endless stage surface
const THREE_CHAR_WIDTH = 102; // 3 × 34px character icon width -> switch to 5-control-point editable spline

/** Default 3 interior control points [P1, P2, P3] with a gentle natural curve between start and end */
function defaultInteriorSplinePoints(
  start: { x: number; y: number },
  end: { x: number; y: number }
): { x: number; y: number }[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.max(1, Math.hypot(dx, dy));
  // Subtle perpendicular bow so every motion path starts as a graceful curve
  const nx = -dy / dist;
  const ny = dx / dist;
  const bow = Math.min(34, dist * 0.14);
  return [0.25, 0.5, 0.75].map((t) => {
    const curveOffset = Math.sin(Math.PI * t) * bow;
    return {
      x: Math.round(start.x + dx * t + nx * curveOffset),
      y: Math.round(start.y + dy * t + ny * curveOffset),
    };
  });
}

/** Build an SVG elliptical arc path centered at `centerAngleRad` for a crisp bright rim-light edge */
function rimArcPath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  centerAngleRad: number,
  halfSpanRad: number
): string {
  const a1 = centerAngleRad - halfSpanRad;
  const a2 = centerAngleRad + halfSpanRad;
  const x1 = cx + Math.cos(a1) * rx;
  const y1 = cy + Math.sin(a1) * ry;
  const x2 = cx + Math.cos(a2) * rx;
  const y2 = cy + Math.sin(a2) * ry;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rx} ${ry} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/** Compute a default square crop box centered around all objects in the scene */
function computeDefaultSquareCrop(
  stage: SceneStageData,
  pose: ResolvedStagePose
): { x: number; y: number; width: number; height: number } {
  let minX = pose.camera.x - 40;
  let maxX = pose.camera.x + 40;
  let minY = pose.camera.y - 40;
  let maxY = pose.camera.y + 40;

  const includePt = (x: number, y: number, pad = 28) => {
    minX = Math.min(minX, x - pad);
    maxX = Math.max(maxX, x + pad);
    minY = Math.min(minY, y - pad);
    maxY = Math.max(maxY, y + pad);
  };

  for (const c of stage.characters) {
    const p = pose.characters[c.id];
    if (p) includePt(p.x, p.y, 44);
  }
  for (const l of stage.lights || []) {
    const lp = pose.lights[l.id];
    if (lp) includePt(lp.x, lp.y, 44);
  }
  for (const r of stage.referenceImages || []) {
    const off = pose.propOffsets[r.id] || { dx: 0, dy: 0 };
    includePt(r.x + off.dx, r.y + off.dy, Math.max(r.width, r.height) * 0.5);
  }
  for (const el of stage.mapElements || []) {
    const off = pose.propOffsets[el.id] || { dx: 0, dy: 0 };
    for (const p of el.points) includePt(p.x + off.dx, p.y + off.dy, 20);
  }

  const pad = 70;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const side = Math.max(420, Math.round(Math.max(maxX - minX, maxY - minY) + pad * 2));
  return {
    x: Math.round(cx - side * 0.5),
    y: Math.round(cy - side * 0.5),
    width: side,
    height: side,
  };
}

/** Smooth Catmull-Rom spline sampler through all 5 control points [P0, P1, P2, P3, P4] */
function sampleCatmullRom(pts: { x: number; y: number }[], stepsPerSeg = 12): { x: number; y: number }[] {
  if (pts.length <= 2) return pts;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < stepsPerSeg; s++) {
      const t = s / stepsPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const y =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      out.push({ x, y });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Place occasional directional chevron arrows spaced along a sampled polyline */
function computePathArrows(
  sampled: { x: number; y: number }[],
  spacing = 68
): { x: number; y: number; angleDeg: number }[] {
  if (sampled.length < 2) return [];
  const cumLen: number[] = [0];
  for (let i = 1; i < sampled.length; i++) {
    cumLen.push(cumLen[i - 1] + Math.hypot(sampled[i].x - sampled[i - 1].x, sampled[i].y - sampled[i - 1].y));
  }
  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen < 20) return [];

  const targets: number[] = [];
  if (totalLen < spacing * 1.35) {
    targets.push(totalLen * 0.55);
  } else {
    const count = Math.max(2, Math.floor(totalLen / spacing));
    for (let k = 1; k <= count; k++) {
      const d = (k / (count + 0.5)) * totalLen;
      if (d > 18 && d < totalLen - 18) targets.push(d);
    }
  }

  const arrows: { x: number; y: number; angleDeg: number }[] = [];
  for (const targetD of targets) {
    let segIdx = 0;
    while (segIdx < cumLen.length - 2 && cumLen[segIdx + 1] < targetD) segIdx++;
    const segLen = Math.max(1e-5, cumLen[segIdx + 1] - cumLen[segIdx]);
    const frac = (targetD - cumLen[segIdx]) / segLen;
    const a = sampled[segIdx];
    const b = sampled[segIdx + 1];
    const x = a.x + (b.x - a.x) * frac;
    const y = a.y + (b.y - a.y) * frac;
    const angleDeg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    arrows.push({ x, y, angleDeg });
  }
  return arrows;
}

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

  const baseStage: SceneStageData = {
    sceneId,
    mapStrokes: [],
    mapElements: [],
    walls: [],
    lights: [],
    referenceImages: [],
    characters,
    keyframes: firstPanelId ? { [firstPanelId]: initialKeyframe } : {},
  };
  const initPose: ResolvedStagePose = {
    camera: initialKeyframe.camera!,
    characters: charPos,
    lights: {},
    propOffsets: {},
  };
  baseStage.cropBox = computeDefaultSquareCrop(baseStage, initPose);
  return baseStage;
}

function resolvePoseAtIndex(
  stage: SceneStageData,
  scenePanels: StoryboardPanel[],
  idx: number
): ResolvedStagePose {
  const defaultCamera: StageCameraPose = {
    x: 0,
    y: 120,
    angle: -Math.PI / 2,
    fov: (52 * Math.PI) / 180,
  };

  let camera: StageCameraPose | undefined;
  const characters: Record<string, { x: number; y: number; angle: number }> = {};
  const lights: Record<string, StageLightPose> = {};
  const propOffsets: Record<string, { dx: number; dy: number }> = {};

  const maxI = idx >= 0 ? idx : scenePanels.length - 1;
  for (let i = maxI; i >= 0; i--) {
    const kf = stage.keyframes[scenePanels[i].id];
    if (!kf) continue;
    if (!camera && kf.camera) camera = { ...kf.camera };
    if (kf.characters) {
      for (const [cid, pos] of Object.entries(kf.characters)) {
        if (!characters[cid]) characters[cid] = { ...pos };
      }
    }
    if (kf.lights) {
      for (const [lid, pos] of Object.entries(kf.lights)) {
        if (!lights[lid]) lights[lid] = { ...pos };
      }
    }
    if (kf.propOffsets) {
      for (const [pid, off] of Object.entries(kf.propOffsets)) {
        if (!propOffsets[pid]) propOffsets[pid] = { ...off };
      }
    }
  }

  // Fallback to any existing keyframe if current panel precedes first key
  if (!camera) {
    for (const kf of Object.values(stage.keyframes)) {
      if (kf.camera) {
        camera = { ...kf.camera };
        break;
      }
    }
  }

  stage.characters.forEach((c, i) => {
    if (!characters[c.id]) {
      characters[c.id] = { x: -80 + i * 64, y: -40, angle: Math.PI / 2 };
    }
  });

  (stage.lights || []).forEach((l, i) => {
    if (!lights[l.id]) {
      lights[l.id] = { x: -90 + i * 70, y: -110, angle: Math.PI / 2 };
    }
  });

  return {
    camera: camera || defaultCamera,
    characters,
    lights,
    propOffsets,
  };
}

function resolveKeyframeForPanel(
  stage: SceneStageData,
  scenePanels: StoryboardPanel[],
  panelId: string
): { keyframe: ResolvedStagePose; isExplicit: boolean; prevKeyframe: ResolvedStagePose | null } {
  const idx = scenePanels.findIndex((p) => p.id === panelId);
  const direct = stage.keyframes[panelId];
  const hasAnyDirectKey = Boolean(
    direct &&
      (direct.camera ||
        (direct.characters && Object.keys(direct.characters).length > 0) ||
        (direct.lights && Object.keys(direct.lights).length > 0) ||
        (direct.propOffsets && Object.keys(direct.propOffsets).length > 0))
  );

  let prevKeyframe: ResolvedStagePose | null = null;
  if (idx > 0) {
    // Only show ghost if there is at least one keyframe strictly before this panel
    const hasPrevKey = scenePanels
      .slice(0, idx)
      .some((p) => Boolean(stage.keyframes[p.id]));
    if (hasPrevKey) {
      prevKeyframe = resolvePoseAtIndex(stage, scenePanels, idx - 1);
    }
  }

  return {
    keyframe: resolvePoseAtIndex(stage, scenePanels, idx),
    isExplicit: hasAnyDirectKey,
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
  onSelectPanelById,
  onGroupShotPanels,
  onUngroupShotPanels,
  onClose,
}) => {
  // Endless stage viewport: pan (screen px), zoom, and rotation (degrees)
  const [stagePan, setStagePan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stageZoom, setStageZoom] = useState<number>(1);
  const [stageRotation, setStageRotation] = useState<number>(0);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 500, h: 500 });

  const [castShadows, setCastShadows] = useState(true);
  const [showMotionPaths, setShowMotionPaths] = useState(true);
  const [showLightsMenu, setShowLightsMenu] = useState(false);
  const [hoveredPathCp, setHoveredPathCp] = useState<string | null>(null);
  const [editingCrop, setEditingCrop] = useState(false);
  const cropHasResizedRef = useRef(false);
  const [mapSelectLasso, setMapSelectLasso] = useState(false);
  const [lassoSelectPts, setLassoSelectPts] = useState<{ x: number; y: number }[]>([]);
  const [hasCopiedSet, setHasCopiedSet] = useState<boolean>(() => Boolean(copiedSceneSetBuffer));
  const [newCharName, setNewCharName] = useState('');
  const [showAddCharMenu, setShowAddCharMenu] = useState(false);
  const [draftElement, setDraftElement] = useState<VectorElement | null>(null);
  const [selectedRefId, setSelectedRefId] = useState<string | null>(null);
  const [showAssetDrawer, setShowAssetDrawer] = useState(false);
  const [assetsLocked, setAssetsLocked] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const selectedAssetId =
    selectedAssetIds.length > 0 ? selectedAssetIds[selectedAssetIds.length - 1] : null;
  const setSelectedAssetId = useCallback((id: string | null) => {
    setSelectedAssetIds(id ? [id] : []);
  }, []);
  const [wallHostHint, setWallHostHint] = useState<string | null>(null);
  const wallHostHintTimerRef = useRef<number | null>(null);
  const showWallHostHint = useCallback((msg: string) => {
    setWallHostHint(msg);
    if (wallHostHintTimerRef.current !== null) {
      window.clearTimeout(wallHostHintTimerRef.current);
    }
    wallHostHintTimerRef.current = window.setTimeout(() => {
      setWallHostHint(null);
      wallHostHintTimerRef.current = null;
    }, 2400);
  }, []);
  const [snapIndicator, setSnapIndicator] = useState<{
    x: number;
    y: number;
    kind: 'corner' | 'embed';
  } | null>(null);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);
  const [selectedLightId, setSelectedLightId] = useState<string | null>(null);
  const [pieLightId, setPieLightId] = useState<string | null>(null);
  const lastLightTapRef = useRef<{ id: string; time: number } | null>(null);
  const [selectedTimelineKey, setSelectedTimelineKey] = useState<{
    track: TimelineTrack;
    panelId: string;
  } | null>(null);
  const [draggingTimelineKey, setDraggingTimelineKey] = useState<{
    track: TimelineTrack;
    fromPanelId: string;
    hoverPanelId: string;
  } | null>(null);
  const [timelineSelectedIds, setTimelineSelectedIds] = useState<Set<string>>(() => new Set());
  const lastTimelineAnchorIdxRef = useRef<number | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const timelineScrollTargetRef = useRef<number | null>(null);
  const timelineScrollRafRef = useRef<number | null>(null);
  const [isPointerInside, setIsPointerInside] = useState(false);
  const mapRootRef = useRef<HTMLDivElement>(null);
  const mapFocusedRef = useRef(false);
  const [undoStack, setUndoStack] = useState<SceneStageData[]>([]);
  const [redoStack, setRedoStack] = useState<SceneStageData[]>([]);
  const undoStackRef = useRef<SceneStageData[]>([]);
  const redoStackRef = useRef<SceneStageData[]>([]);
  undoStackRef.current = undoStack;
  redoStackRef.current = redoStack;
  const stageClipboardRef = useRef<
    | { kind: 'assets'; items: StageAssetInstance[]; pasteCount: number }
    | { kind: 'light'; light: StageLight; pose: StageLightPose; pasteCount: number }
    | { kind: 'ref'; ref: StageReferenceImage; pasteCount: number }
    | null
  >(null);
  const dragUndoPushedRef = useRef(false);

  const stageWrapRef = useRef<HTMLDivElement>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const lightCanvasRef = useRef<HTMLCanvasElement>(null);
  const lightOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addCharWrapRef = useRef<HTMLDivElement>(null);
  const lightsMenuWrapRef = useRef<HTMLDivElement>(null);
  const spaceHeldRef = useRef(false);
  /** Locks each scene's initial default square crop so it never drifts as you move objects */
  const latchedDefaultCropRef = useRef<
    Record<string, { x: number; y: number; width: number; height: number }>
  >({});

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
        setEditingCrop(false);
        setMapSelectLasso(false);
        setLassoSelectPts([]);
        setPieLightId(null);
        setSelectedCharId(null);
        setSelectedLightId(null);
        setSelectedRefId(null);
        setSelectedAssetId(null);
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

  // Camera ONLY gets a motion path if the previous camera key belongs to the exact same shot!
  const cameraHasSameShotPrevKey = useMemo(() => {
    if (!currentPanel.shotId || !prevKeyframe) return false;
    const curIdx = scenePanels.findIndex((p) => p.id === currentPanel.id);
    if (curIdx <= 0) return false;
    for (let i = curIdx - 1; i >= 0; i--) {
      const p = scenePanels[i];
      if (stage.keyframes[p.id]?.camera) {
        return Boolean(p.shotId && p.shotId === currentPanel.shotId);
      }
    }
    return false;
  }, [currentPanel.id, currentPanel.shotId, prevKeyframe, scenePanels, stage.keyframes]);

  // Alternating shot band indices across scenePanels so Mini Timeline alternates bg by +20% value per shot
  const shotBandIndices = useMemo(() => {
    const bands: number[] = [];
    let band = 0;
    for (let i = 0; i < scenePanels.length; i++) {
      if (i > 0) {
        const prevShot = scenePanels[i - 1].shotId;
        const currShot = scenePanels[i].shotId;
        const sameShot = Boolean(prevShot && currShot && prevShot === currShot);
        if (!sameShot) band += 1;
      }
      bands.push(band);
    }
    return bands;
  }, [scenePanels]);

  useEffect(() => {
    setEditingCrop(false);
    setSelectedCharId(null);
    setSelectedLightId(null);
    setSelectedRefId(null);
    setSelectedAssetId(null);
    setTimelineSelectedIds(new Set());
    lastTimelineAnchorIdxRef.current = null;
    setUndoStack([]);
    setRedoStack([]);
  }, [sceneId]);

  const animateTimelineScrollTo = useCallback((targetLeft: number) => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const clamped = Math.max(0, Math.min(maxScroll, targetLeft));
    timelineScrollTargetRef.current = clamped;
    if (timelineScrollRafRef.current !== null) return;

    const step = () => {
      const container = timelineScrollRef.current;
      const target = timelineScrollTargetRef.current;
      if (!container || target === null) {
        timelineScrollRafRef.current = null;
        return;
      }
      const diff = target - container.scrollLeft;
      if (Math.abs(diff) <= 0.6) {
        container.scrollLeft = target;
        timelineScrollTargetRef.current = null;
        timelineScrollRafRef.current = null;
        return;
      }
      container.scrollLeft += diff * 0.22;
      timelineScrollRafRef.current = window.requestAnimationFrame(step);
    };
    timelineScrollRafRef.current = window.requestAnimationFrame(step);
  }, []);

  // Smooth horizontal wheel scrolling on the Map Mini Timeline
  useEffect(() => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 1) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 0.1) return;
      e.preventDefault();
      const base = timelineScrollTargetRef.current ?? el.scrollLeft;
      animateTimelineScrollTo(base + delta * 1.15);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (timelineScrollRafRef.current !== null) {
        window.cancelAnimationFrame(timelineScrollRafRef.current);
        timelineScrollRafRef.current = null;
      }
    };
  }, [animateTimelineScrollTo]);

  // Auto-clear transient editing UI when flipping through panels so only characters, camera & light points remain
  useEffect(() => {
    setSelectedAssetId(null);
    setSelectedLightId(null);
    setPieLightId(null);
    setSelectedRefId(null);
    setSelectedCharId(null);
    setEditingCrop(false);
    setMapSelectLasso(false);
    setLassoSelectPts([]);
    setShowAssetDrawer(false);
    setSnapIndicator(null);
  }, [currentPanel.id]);

  // Auto-smooth-scroll the Map Mini Timeline to keep the current panel centered
  useEffect(() => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 1) return;
    const tickEl = el.querySelector<HTMLElement>(`[data-timeline-panel-id="${currentPanel.id}"]`);
    if (!tickEl) return;
    const targetLeft = tickEl.offsetLeft - el.clientWidth / 2 + tickEl.clientWidth / 2;
    animateTimelineScrollTo(targetLeft);
  }, [currentPanel.id, scenePanels.length, animateTimelineScrollTo]);

  const cloneStageSnapshot = (s: SceneStageData): SceneStageData =>
    JSON.parse(JSON.stringify(s)) as SceneStageData;

  const pushStageUndo = () => {
    const snap = cloneStageSnapshot(stageLatestRef.current);
    const nextUndo = [...undoStackRef.current.slice(-59), snap];
    undoStackRef.current = nextUndo;
    redoStackRef.current = [];
    setUndoStack(nextUndo);
    setRedoStack([]);
  };

  const handleStageUndo = () => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const target = stack[stack.length - 1];
    const currSnap = cloneStageSnapshot(stageLatestRef.current);
    const nextUndo = stack.slice(0, -1);
    const nextRedo = [...redoStackRef.current.slice(-59), currSnap];
    undoStackRef.current = nextUndo;
    redoStackRef.current = nextRedo;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    onChangeStageData(sceneId, target);
  };

  const handleStageRedo = () => {
    const stack = redoStackRef.current;
    if (stack.length === 0) return;
    const target = stack[stack.length - 1];
    const currSnap = cloneStageSnapshot(stageLatestRef.current);
    const nextRedo = stack.slice(0, -1);
    const nextUndo = [...undoStackRef.current.slice(-59), currSnap];
    redoStackRef.current = nextRedo;
    undoStackRef.current = nextUndo;
    setRedoStack(nextRedo);
    setUndoStack(nextUndo);
    onChangeStageData(sceneId, target);
  };

  // Track whether the user last interacted inside the Map view (works on desktop + iPad touch!)
  useEffect(() => {
    const onGlobalPointerDown = (e: PointerEvent) => {
      const root = mapRootRef.current;
      if (!root) return;
      mapFocusedRef.current = root.contains(e.target as Node);
    };
    window.addEventListener('pointerdown', onGlobalPointerDown, true);
    return () => window.removeEventListener('pointerdown', onGlobalPointerDown, true);
  }, []);

  // Capture Ctrl/Cmd + Z / Shift+Z / Y (Undo/Redo) and Ctrl/Cmd + C / V (Copy/Paste) in Map mode
  useEffect(() => {
    const onMapShortcuts = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (
        active?.tagName === 'INPUT' ||
        active?.tagName === 'TEXTAREA' ||
        active?.isContentEditable
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      const mapActive =
        isPointerInside ||
        mapFocusedRef.current ||
        selectedAssetIds.length > 0 ||
        Boolean(selectedLightId) ||
        Boolean(selectedRefId);
      if (!mapActive) return;

      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        handleStageUndo();
        return;
      }
      if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        e.stopPropagation();
        handleStageRedo();
        return;
      }
      if (key === 'd' && selectedAssetIds.length > 0 && !assetsLocked) {
        e.preventDefault();
        e.stopPropagation();
        handleDuplicateAssets(selectedAssetIds);
        return;
      }
      if (key === 'c') {
        const curr = stageLatestRef.current;
        if (selectedAssetIds.length > 0 && !assetsLocked) {
          const picked = (curr.assets || []).filter((a) => selectedAssetIds.includes(a.id));
          if (picked.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            stageClipboardRef.current = {
              kind: 'assets',
              items: JSON.parse(JSON.stringify(picked)) as StageAssetInstance[],
              pasteCount: 0,
            };
          }
          return;
        }
        if (selectedLightId) {
          const l = (curr.lights || []).find((x) => x.id === selectedLightId);
          if (l) {
            e.preventDefault();
            e.stopPropagation();
            const pose = keyframe.lights?.[l.id] || { x: 0, y: -110, angle: Math.PI / 2 };
            stageClipboardRef.current = {
              kind: 'light',
              light: JSON.parse(JSON.stringify(l)) as StageLight,
              pose: { ...pose },
              pasteCount: 0,
            };
          }
          return;
        }
        if (selectedRefId) {
          const r = (curr.referenceImages || []).find((x) => x.id === selectedRefId);
          if (r) {
            e.preventDefault();
            e.stopPropagation();
            stageClipboardRef.current = {
              kind: 'ref',
              ref: JSON.parse(JSON.stringify(r)) as StageReferenceImage,
              pasteCount: 0,
            };
          }
        }
        return;
      }
      if (key === 'v' && stageClipboardRef.current) {
        const clip = stageClipboardRef.current;
        const curr = stageLatestRef.current;
        const step = 28 * (clip.pasteCount + 1);
        if (clip.kind === 'assets' && clip.items.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          pushStageUndo();
          const copies: StageAssetInstance[] = clip.items.map((src) => ({
            ...JSON.parse(JSON.stringify(src)),
            id: uuidv4(),
            x: Math.round(src.x + step),
            y: Math.round(src.y + step),
            openings: src.openings ? src.openings.map((o) => ({ ...o, id: uuidv4() })) : undefined,
          }));
          clip.pasteCount += 1;
          onChangeStageData(sceneId, {
            ...curr,
            assets: [...(curr.assets || []), ...copies],
          });
          setAssetsLocked(false);
          setSelectedAssetIds(copies.map((c) => c.id));
          setSelectedCharId(null);
          setSelectedLightId(null);
          setSelectedRefId(null);
          return;
        }
        if (clip.kind === 'light') {
          e.preventDefault();
          e.stopPropagation();
          pushStageUndo();
          const newLight: StageLight = {
            ...JSON.parse(JSON.stringify(clip.light)),
            id: `light-${uuidv4().slice(0, 8)}`,
          };
          clip.pasteCount += 1;
          const nextKf: StageKeyframe = {
            ...keyframe,
            lights: {
              ...(keyframe.lights || {}),
              [newLight.id]: {
                ...clip.pose,
                x: Math.round(clip.pose.x + step),
                y: Math.round(clip.pose.y + step),
              },
            },
          };
          onChangeStageData(sceneId, {
            ...curr,
            lights: [...(curr.lights || []), newLight],
            keyframes: {
              ...curr.keyframes,
              [currentPanel.id]: nextKf,
            },
          });
          setSelectedLightId(newLight.id);
          setSelectedAssetId(null);
          setSelectedCharId(null);
          setSelectedRefId(null);
          return;
        }
        if (clip.kind === 'ref') {
          e.preventDefault();
          e.stopPropagation();
          pushStageUndo();
          const newRef: StageReferenceImage = {
            ...JSON.parse(JSON.stringify(clip.ref)),
            id: `ref-${uuidv4().slice(0, 8)}`,
            x: Math.round(clip.ref.x + step),
            y: Math.round(clip.ref.y + step),
          };
          clip.pasteCount += 1;
          onChangeStageData(sceneId, {
            ...curr,
            referenceImages: [...(curr.referenceImages || []), newRef],
          });
          setSelectedRefId(newRef.id);
          setSelectedAssetId(null);
          setSelectedCharId(null);
          setSelectedLightId(null);
        }
      }
    };
    window.addEventListener('keydown', onMapShortcuts, true);
    return () => window.removeEventListener('keydown', onMapShortcuts, true);
  }, [isPointerInside, sceneId, selectedAssetIds, selectedLightId, selectedRefId, assetsLocked, keyframe, currentPanel.id]);

  const availableScriptCharacters = useMemo(() => {
    const existing = new Set(stage.characters.map((c) => c.name.trim().toUpperCase()));
    return allScriptCharacters.filter((name) => !existing.has(name.trim().toUpperCase()));
  }, [allScriptCharacters, stage.characters]);

  // Close Add Character & Lights popovers on outside click
  useEffect(() => {
    if (!showAddCharMenu && !showLightsMenu) return;
    const onDown = (e: MouseEvent) => {
      if (showAddCharMenu && addCharWrapRef.current && !addCharWrapRef.current.contains(e.target as Node)) {
        setShowAddCharMenu(false);
      }
      if (showLightsMenu && lightsMenuWrapRef.current && !lightsMenuWrapRef.current.contains(e.target as Node)) {
        setShowLightsMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showAddCharMenu, showLightsMenu]);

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

    // 0. Placed Set Assets (rendered behind drawn lines, lighting & characters at constant stroke weight!)
    for (const asset of stage.assets || []) {
      const def = getStageAssetDef(asset.assetType);
      if (!def) continue;
      const { w, h } = getAssetDimensions(asset, def);
      ctx.save();
      ctx.translate(asset.x, asset.y);
      ctx.rotate(asset.angle);
      def.renderCanvas(ctx, w, h, asset);
      ctx.restore();
    }

    const elements: VectorElement[] = (stage.mapElements || []).map((el) => {
      const off = keyframe.propOffsets[el.id];
      return off ? offsetVectorElement(el, off.dx, off.dy) : el;
    });
    if (draftElement) elements.push(draftElement);
    if (elements.length > 0) {
      drawVectorElements(ctx, elements);
    }
    ctx.restore();
  }, [stage.assets, stage.mapElements, draftElement, keyframe.propOffsets, viewportSize, stagePan, stageZoom, stageRotation]);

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

    const shadowActors = stage.characters.map((c) => {
      const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
      return { x: pos.x, y: pos.y, radius: 13 };
    });

    const shadowProps: VectorElement[] = (stage.mapElements || []).map((el) => {
      const off = keyframe.propOffsets[el.id];
      return off ? offsetVectorElement(el, off.dx, off.dy) : el;
    });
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
      assets: stage.assets || [],
    });
  }, [
    stage.lights,
    stage.walls,
    stage.assets,
    stage.characters,
    stage.mapElements,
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
      | 'light-pie-scrub'
      | 'light-pie-color'
      | 'pen'
      | 'lasso'
      | 'wall'
      | 'eraser'
      | 'ref-move'
      | 'ref-scale'
      | 'ref-rotate'
      | 'prop-move'
      | 'path-cp'
      | 'crop-move'
      | 'crop-resize'
      | 'asset-move'
      | 'asset-rotate'
      | 'asset-group-rotate'
      | 'asset-resize'
      | 'opening-move'
      | 'wall-extrude'
      | 'select-lasso'
      | 'stage-pan'
      | 'stage-rotate';
    charId?: string;
    pathCpIdx?: number; // 0, 1, or 2 (interior control points P1, P2, P3 of 5-point spline)
    lightId?: string;
    origIntensity?: number;
    origHeight?: number;
    refId?: string;
    assetId?: string;
    assetGroupStart?: Record<string, { x: number; y: number }>;
    groupCenter?: { x: number; y: number };
    groupStartPoses?: Record<string, { x: number; y: number; angle: number }>;
    assetHandle?: 'e' | 'w' | 's' | 'se';
    openingId?: string;
    openingWidth?: number;
    extrudeAnchorX?: number;
    extrudeAnchorY?: number;
    extrudeParentAngle?: number;
    origAssetX?: number;
    origAssetY?: number;
    origAssetAngle?: number;
    origScale?: number;
    propId?: string;
    cropEdge?: 'n' | 's' | 'e' | 'w';
    origCrop?: { x: number; y: number; width: number; height: number };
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

  const commitTrackPatch = (patch: Partial<StageKeyframe>, targetPanelId = currentPanel.id) => {
    const curr = stageLatestRef.current;
    const prevKf = curr.keyframes[targetPanelId] || {};
    onChangeStageData(sceneId, {
      ...curr,
      keyframes: {
        ...curr.keyframes,
        [targetPanelId]: {
          ...prevKf,
          ...patch,
        },
      },
    });
  };

  const handleSetMapForWholeScene = () => {
    const firstPanelId = scenePanels[0]?.id;
    if (!firstPanelId) return;
    pushStageUndo();
    const curr = stageLatestRef.current;
    const sceneKeyframe: StageKeyframe = {
      camera: { ...keyframe.camera },
      characters: { ...keyframe.characters },
      lights: { ...keyframe.lights },
      propOffsets:
        Object.keys(keyframe.propOffsets).length > 0 ? { ...keyframe.propOffsets } : undefined,
    };
    onChangeStageData(sceneId, {
      ...curr,
      keyframes: {
        [firstPanelId]: sceneKeyframe,
      },
    });
    setSelectedTimelineKey(null);
  };

  const handleDeleteTimelineKey = (track: TimelineTrack, panelId: string) => {
    const curr = stageLatestRef.current;
    const kf = curr.keyframes[panelId];
    if (!kf) return;
    pushStageUndo();
    const nextKf: StageKeyframe = { ...kf };
    if (track === 'camera') delete nextKf.camera;
    else if (track === 'characters') delete nextKf.characters;
    else if (track === 'props') delete nextKf.propOffsets;

    const hasRemaining =
      Boolean(nextKf.camera) ||
      Boolean(nextKf.characters && Object.keys(nextKf.characters).length > 0) ||
      Boolean(nextKf.lights && Object.keys(nextKf.lights).length > 0) ||
      Boolean(nextKf.propOffsets && Object.keys(nextKf.propOffsets).length > 0);

    const nextKfs = { ...curr.keyframes };
    if (hasRemaining) nextKfs[panelId] = nextKf;
    else delete nextKfs[panelId];

    onChangeStageData(sceneId, { ...curr, keyframes: nextKfs });
    setSelectedTimelineKey((sel) =>
      sel && sel.track === track && sel.panelId === panelId ? null : sel
    );
  };

  const handleMoveTimelineKey = (
    track: TimelineTrack,
    fromPanelId: string,
    toPanelId: string
  ) => {
    if (fromPanelId === toPanelId) return;
    const curr = stageLatestRef.current;
    const src = curr.keyframes[fromPanelId];
    if (!src) return;
    pushStageUndo();

    const nextSrc: StageKeyframe = { ...src };
    const nextDst: StageKeyframe = { ...(curr.keyframes[toPanelId] || {}) };

    if (track === 'camera' && src.camera) {
      nextDst.camera = { ...src.camera };
      delete nextSrc.camera;
    } else if (track === 'characters' && src.characters) {
      nextDst.characters = { ...(nextDst.characters || {}), ...src.characters };
      delete nextSrc.characters;
    } else if (track === 'props' && src.propOffsets) {
      nextDst.propOffsets = { ...(nextDst.propOffsets || {}), ...src.propOffsets };
      delete nextSrc.propOffsets;
    } else {
      return;
    }

    const srcHasRemaining =
      Boolean(nextSrc.camera) ||
      Boolean(nextSrc.characters && Object.keys(nextSrc.characters).length > 0) ||
      Boolean(nextSrc.lights && Object.keys(nextSrc.lights).length > 0) ||
      Boolean(nextSrc.propOffsets && Object.keys(nextSrc.propOffsets).length > 0);

    const nextKfs = { ...curr.keyframes, [toPanelId]: nextDst };
    if (srcHasRemaining) nextKfs[fromPanelId] = nextSrc;
    else delete nextKfs[fromPanelId];

    onChangeStageData(sceneId, { ...curr, keyframes: nextKfs });
    setSelectedTimelineKey({ track, panelId: toPanelId });
  };

  const handleAddAsset = (def: StageAssetDef, worldX?: number, worldY?: number) => {
    const curr = stageLatestRef.current;
    const cx = worldX ?? Math.round(-stagePan.x / Math.max(0.2, stageZoom));
    const cy = worldY ?? Math.round(-stagePan.y / Math.max(0.2, stageZoom));
    const existingAssets = curr.assets || [];

    // Doors and Windows can ONLY be created when dragged onto an existing Straight Wall!
    if (def.requiresWallHost || def.type === 'wall-door' || def.type === 'wall-window') {
      const target =
        worldX !== undefined && worldY !== undefined
          ? findWallEmbedTarget(existingAssets, cx, cy)
          : null;
      if (!target) {
        showWallHostHint(`Drag ${def.label.replace(' (Wall)', '')} onto a Straight Wall to place`);
        return;
      }
      pushStageUndo();
      const openingKind: 'door' | 'window' = def.type === 'wall-door' ? 'door' : 'window';
      const newOpening: StageWallOpening = {
        id: uuidv4(),
        kind: openingKind,
        offset: target.offset,
        width: openingKind === 'door' ? 50 : 68,
      };
      onChangeStageData(sceneId, {
        ...curr,
        assets: existingAssets.map((a) =>
          a.id === target.wall.id ? { ...a, openings: [...(a.openings || []), newOpening] } : a
        ),
      });
      setAssetsLocked(false);
      setSelectedAssetId(target.wall.id);
      setSelectedCharId(null);
      setSelectedLightId(null);
      setSelectedRefId(null);
      setEditingCrop(false);
      return;
    }

    pushStageUndo();
    let newAsset: StageAssetInstance = {
      id: uuidv4(),
      assetType: def.type,
      x: Math.round(cx),
      y: Math.round(cy),
      angle: 0,
      w: def.width,
      h: def.height,
      scale: 1,
      height: def.defaultHeight,
      castShadow: def.defaultCastShadow !== false,
    };

    let nextAssets = [...existingAssets, newAsset];
    let finalSelId = newAsset.id;

    // Snap & merge newly dropped straight walls against neighbor wall corners
    if (def.type === 'wall-straight') {
      const snapped = snapWallToNeighbors(newAsset, existingAssets, 20);
      newAsset = { ...newAsset, x: snapped.x, y: snapped.y, w: snapped.w, angle: snapped.angle };
      const merged = mergeCollinearWalls(newAsset.id, [...existingAssets, newAsset]);
      nextAssets = merged.assets;
      finalSelId = merged.mergedId;
    }

    onChangeStageData(sceneId, {
      ...curr,
      assets: nextAssets,
    });
    setAssetsLocked(false);
    setSelectedAssetId(finalSelId);
    setSelectedCharId(null);
    setSelectedLightId(null);
    setSelectedRefId(null);
    setEditingCrop(false);
  };

  const handleUpdateAsset = (assetId: string, patch: Partial<StageAssetInstance>) => {
    const curr = stageLatestRef.current;
    onChangeStageData(sceneId, {
      ...curr,
      assets: (curr.assets || []).map((a) => (a.id === assetId ? { ...a, ...patch } : a)),
    });
  };

  const handleDuplicateAssets = (ids: string[]) => {
    if (ids.length === 0) return;
    const curr = stageLatestRef.current;
    const idSet = new Set(ids);
    const sources = (curr.assets || []).filter((a) => idSet.has(a.id));
    if (sources.length === 0) return;
    pushStageUndo();
    const copies: StageAssetInstance[] = sources.map((src) => ({
      ...src,
      id: uuidv4(),
      x: Math.round(src.x + 28),
      y: Math.round(src.y + 28),
      openings: src.openings ? src.openings.map((o) => ({ ...o, id: uuidv4() })) : undefined,
    }));
    onChangeStageData(sceneId, {
      ...curr,
      assets: [...(curr.assets || []), ...copies],
    });
    setSelectedAssetIds(copies.map((c) => c.id));
  };

  const handleRotateAssetsGroup = (ids: string[], deltaRad: number) => {
    if (ids.length === 0) return;
    const curr = stageLatestRef.current;
    const idSet = new Set(ids);
    const items = (curr.assets || []).filter((a) => idSet.has(a.id));
    if (items.length === 0) return;
    pushStageUndo();
    let cx = 0;
    let cy = 0;
    for (const a of items) {
      cx += a.x;
      cy += a.y;
    }
    cx /= items.length;
    cy /= items.length;
    const cos = Math.cos(deltaRad);
    const sin = Math.sin(deltaRad);
    onChangeStageData(sceneId, {
      ...curr,
      assets: (curr.assets || []).map((a) => {
        if (!idSet.has(a.id)) return a;
        const dx = a.x - cx;
        const dy = a.y - cy;
        return {
          ...a,
          x: Math.round(cx + dx * cos - dy * sin),
          y: Math.round(cy + dx * sin + dy * cos),
          angle: a.angle + deltaRad,
        };
      }),
    });
  };

  const handleRemoveAssets = (ids: string[]) => {
    if (ids.length === 0) return;
    pushStageUndo();
    const idSet = new Set(ids);
    const curr = stageLatestRef.current;
    onChangeStageData(sceneId, {
      ...curr,
      assets: (curr.assets || []).filter((a) => !idSet.has(a.id)),
    });
    setSelectedAssetIds((prev) => prev.filter((id) => !idSet.has(id)));
  };

  // Delete selected set asset(s), light, reference image, or timeline key with Delete / Backspace
  useEffect(() => {
    if (!selectedLightId && !selectedTimelineKey && !selectedRefId && selectedAssetIds.length === 0) return;
    const onDelKey = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (
        active?.tagName === 'INPUT' ||
        active?.tagName === 'TEXTAREA' ||
        active?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedAssetIds.length > 0 && !assetsLocked) {
          e.preventDefault();
          e.stopPropagation();
          handleRemoveAssets(selectedAssetIds);
        } else if (isPointerInside && selectedLightId) {
          e.preventDefault();
          e.stopPropagation();
          handleRemoveLight(selectedLightId);
        } else if (isPointerInside && selectedTimelineKey) {
          e.preventDefault();
          e.stopPropagation();
          handleDeleteTimelineKey(selectedTimelineKey.track, selectedTimelineKey.panelId);
        } else if (isPointerInside && selectedRefId) {
          e.preventDefault();
          e.stopPropagation();
          deleteRefImage(selectedRefId);
        }
      }
    };
    window.addEventListener('keydown', onDelKey, true);
    return () => window.removeEventListener('keydown', onDelKey, true);
  }, [selectedLightId, selectedTimelineKey, selectedRefId, selectedAssetIds, assetsLocked, isPointerInside, sceneId]);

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
    setSelectedAssetId(null);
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

  const handleAddLight = (preset: DpLightPreset, worldX?: number, worldY?: number) => {
    const svg = svgRef.current;
    const rect = svg ? svg.getBoundingClientRect() : null;
    const centerWorld = rect
      ? clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2)
      : { x: 0, y: -110 };

    const lx = worldX !== undefined ? Math.round(worldX) : Math.round(centerWorld.x);
    const ly = worldY !== undefined ? Math.round(worldY) : Math.round(centerWorld.y - 40);

    const newLight: StageLight = {
      id: `light-${uuidv4().slice(0, 8)}`,
      kind: preset.kind,
      label: preset.label,
      color: preset.color,
      intensity: preset.intensity,
      radius: preset.radius,
      height: preset.height,
      coneAngle: preset.coneAngle,
      width: preset.width,
      sourceSize: preset.sourceSize,
      isRimOnly: preset.isRimOnly,
    };

    const nextKf: StageKeyframe = {
      ...keyframe,
      lights: {
        ...(keyframe.lights || {}),
        [newLight.id]: {
          x: lx,
          y: ly,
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
    setShowLightsMenu(false);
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

  const effectiveCropBox = useMemo(() => {
    if (stage.cropBox) {
      latchedDefaultCropRef.current[sceneId] = stage.cropBox;
      return stage.cropBox;
    }
    if (!latchedDefaultCropRef.current[sceneId]) {
      latchedDefaultCropRef.current[sceneId] = computeDefaultSquareCrop(stage, keyframe);
    }
    return latchedDefaultCropRef.current[sceneId];
  }, [stage.cropBox, sceneId]);

  const handleToggleCrop = () => {
    if (editingCrop) {
      setEditingCrop(false);
      return;
    }
    const curr = stageLatestRef.current;
    if (!curr.cropBox) {
      pushStageUndo();
      onChangeStageData(sceneId, {
        ...curr,
        cropBox: { ...effectiveCropBox },
      });
    }
    setEditingCrop(true);
    cropHasResizedRef.current = false;
    setMapSelectLasso(false);
    setSelectedCharId(null);
    setSelectedLightId(null);
    setSelectedRefId(null);
    setSelectedAssetId(null);
  };

  const handleCopySceneSet = () => {
    const curr = stageLatestRef.current;
    const lightPoses: Record<string, StageLightPose> = {};
    for (const l of curr.lights || []) {
      const p = keyframe.lights?.[l.id] || { x: 0, y: -110, angle: Math.PI / 2 };
      lightPoses[l.id] = { ...p };
    }
    copiedSceneSetBuffer = {
      assets: JSON.parse(JSON.stringify(curr.assets || [])) as StageAssetInstance[],
      lights: JSON.parse(JSON.stringify(curr.lights || [])) as StageLight[],
      lightPoses,
      mapElements: JSON.parse(JSON.stringify(curr.mapElements || [])) as VectorElement[],
      walls: JSON.parse(JSON.stringify(curr.walls || [])) as StageWall[],
      referenceImages: JSON.parse(JSON.stringify(curr.referenceImages || [])) as StageReferenceImage[],
      cropBox: curr.cropBox ? { ...curr.cropBox } : undefined,
    };
    setHasCopiedSet(true);
    showWallHostHint(
      `Copied set (${copiedSceneSetBuffer.assets.length} pieces, ${copiedSceneSetBuffer.lights.length} lights)`
    );
  };

  const handlePasteSceneSet = () => {
    if (!copiedSceneSetBuffer) {
      showWallHostHint('Copy a set first before pasting');
      return;
    }
    pushStageUndo();
    const curr = stageLatestRef.current;
    const newAssets: StageAssetInstance[] = copiedSceneSetBuffer.assets.map((a) => ({
      ...JSON.parse(JSON.stringify(a)),
      id: uuidv4(),
      openings: a.openings ? a.openings.map((o) => ({ ...o, id: uuidv4() })) : undefined,
    }));
    const newLights: StageLight[] = [];
    const pastedLightPoses: Record<string, StageLightPose> = { ...(keyframe.lights || {}) };
    for (const l of copiedSceneSetBuffer.lights) {
      const newId = `light-${uuidv4().slice(0, 8)}`;
      newLights.push({ ...JSON.parse(JSON.stringify(l)), id: newId });
      const origPose = copiedSceneSetBuffer.lightPoses[l.id] || { x: 0, y: -110, angle: Math.PI / 2 };
      pastedLightPoses[newId] = { ...origPose };
    }
    const newMapElements: VectorElement[] = copiedSceneSetBuffer.mapElements.map((el) => ({
      ...JSON.parse(JSON.stringify(el)),
      id: uuidv4(),
    }));
    const newWalls: StageWall[] = copiedSceneSetBuffer.walls.map((w) => ({
      ...JSON.parse(JSON.stringify(w)),
      id: uuidv4(),
    }));
    const newRefs: StageReferenceImage[] = copiedSceneSetBuffer.referenceImages.map((r) => ({
      ...JSON.parse(JSON.stringify(r)),
      id: `ref-${uuidv4().slice(0, 8)}`,
    }));

    const nextKf: StageKeyframe = {
      ...keyframe,
      lights: pastedLightPoses,
    };

    onChangeStageData(sceneId, {
      ...curr,
      assets: [...(curr.assets || []), ...newAssets],
      lights: [...(curr.lights || []), ...newLights],
      mapElements: [...(curr.mapElements || []), ...newMapElements],
      walls: [...(curr.walls || []), ...newWalls],
      referenceImages: [...(curr.referenceImages || []), ...newRefs],
      cropBox: curr.cropBox || (copiedSceneSetBuffer.cropBox ? { ...copiedSceneSetBuffer.cropBox } : undefined),
      keyframes: {
        ...curr.keyframes,
        [currentPanel.id]: nextKf,
      },
    });
    setAssetsLocked(false);
    showWallHostHint(`Pasted set (${newAssets.length} pieces, ${newLights.length} lights)`);
  };

  const handleClearCrop = () => {
    pushStageUndo();
    const curr = stageLatestRef.current;
    const fresh = computeDefaultSquareCrop(curr, keyframe);
    latchedDefaultCropRef.current[sceneId] = fresh;
    onChangeStageData(sceneId, {
      ...curr,
      cropBox: fresh,
    });
  };

  /** Export the exact scene Crop Box (locked square default or custom crop) as a crisp 2x PNG image */
  const handleExportCroppedMapPng = async () => {
    const curr = stageLatestRef.current;
    const crop = curr.cropBox || effectiveCropBox;

    const scale = 2; // crisp 2x export
    const outW = Math.max(64, Math.min(3840, Math.round(crop.width * scale)));
    const outH = Math.max(64, Math.min(3840, Math.round(crop.height * scale)));
    const sx = outW / crop.width;
    const sy = outH / crop.height;

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 1. 50% neutral grey stage surface
    ctx.fillStyle = PAPER_BG;
    ctx.fillRect(0, 0, outW, outH);

    // 2. Reference Images (with keyed propOffsets)
    for (const r of curr.referenceImages || []) {
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = r.dataUrl;
        });
        const rOff = keyframe.propOffsets[r.id] || { dx: 0, dy: 0 };
        ctx.save();
        ctx.scale(sx, sy);
        ctx.translate(r.x + rOff.dx - crop.x, r.y + rOff.dy - crop.y);
        ctx.rotate((r.rotation * Math.PI) / 180);
        ctx.globalAlpha = r.opacity;
        ctx.drawImage(img, -r.width / 2, -r.height / 2, r.width, r.height);
        ctx.restore();
      } catch {
        // skip broken reference image
      }
    }

    // 3. Placed Set Assets + Vector drawings (with keyed propOffsets)
    const offsetEls: VectorElement[] = (curr.mapElements || []).map((el) => {
      const off = keyframe.propOffsets[el.id];
      return off ? offsetVectorElement(el, off.dx, off.dy) : el;
    });
    ctx.save();
    ctx.scale(sx, sy);
    ctx.translate(-crop.x, -crop.y);
    for (const asset of curr.assets || []) {
      const def = getStageAssetDef(asset.assetType);
      if (!def) continue;
      const { w, h } = getAssetDimensions(asset, def);
      ctx.save();
      ctx.translate(asset.x, asset.y);
      ctx.rotate(asset.angle);
      def.renderCanvas(ctx, w, h, asset);
      ctx.restore();
    }
    if (offsetEls.length > 0) drawVectorElements(ctx, offsetEls);

    // Legacy walls
    for (const w of curr.walls || []) {
      if (w.points.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(w.points[0].x, w.points[0].y);
      for (let i = 1; i < w.points.length; i++) ctx.lineTo(w.points[i].x, w.points[i].y);
      ctx.strokeStyle = '#181818';
      ctx.lineWidth = w.thickness ?? 8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.restore();

    // 4. Real-time ray-cast lighting & shadows composited cleanly over the crop
    const activeLights = (curr.lights || []).map((light) => ({
      light,
      pose: keyframe.lights[light.id] || { x: 0, y: -110, angle: Math.PI / 2 },
    }));
    if (activeLights.length > 0) {
      const lightLayer = document.createElement('canvas');
      lightLayer.width = outW;
      lightLayer.height = outH;
      const lctx = lightLayer.getContext('2d');
      const off = document.createElement('canvas');
      if (lctx) {
        const shadowActors = curr.characters.map((c) => {
          const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
          return { x: pos.x, y: pos.y, radius: 13 };
        });
        renderStageLighting({
          ctx: lctx,
          offscreen: off,
          width: crop.width,
          height: crop.height,
          dpr: sx,
          pan: { x: -(crop.x + crop.width / 2), y: -(crop.y + crop.height / 2) },
          zoom: 1,
          rotationDeg: 0,
          lights: activeLights,
          walls: curr.walls || [],
          actors: shadowActors,
          props: offsetEls,
          assets: curr.assets || [],
        });
        ctx.drawImage(lightLayer, 0, 0);
      }
    }

    // 5. Camera FOV cone, Camera body, Lights & Characters
    ctx.save();
    ctx.scale(sx, sy);
    ctx.translate(-crop.x, -crop.y);

    const cam = keyframe.camera;
    const fadeR = Math.max(520, Math.hypot(crop.width, crop.height));
    const halfFov = cam.fov * 0.5;
    const lx = cam.x + Math.cos(cam.angle - halfFov) * fadeR * 1.4;
    const ly = cam.y + Math.sin(cam.angle - halfFov) * fadeR * 1.4;
    const rx = cam.x + Math.cos(cam.angle + halfFov) * fadeR * 1.4;
    const ry = cam.y + Math.sin(cam.angle + halfFov) * fadeR * 1.4;
    const fovStrokeGrad = ctx.createRadialGradient(cam.x, cam.y, 4, cam.x, cam.y, fadeR);
    fovStrokeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.38)');
    fovStrokeGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
    fovStrokeGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.save();
    ctx.strokeStyle = fovStrokeGrad;
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(cam.x, cam.y);
    ctx.lineTo(rx, ry);
    ctx.stroke();
    ctx.restore();

    // Camera icon
    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.rotate(cam.angle);
    ctx.fillStyle = '#262626';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 1.5;
    ctx.fillRect(-14, -10, 22, 20);
    ctx.strokeRect(-14, -10, 22, 20);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(8, -6);
    ctx.lineTo(17, -10);
    ctx.lineTo(17, 10);
    ctx.lineTo(8, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Lights
    for (const { light, pose } of activeLights) {
      ctx.save();
      ctx.translate(pose.x, pose.y);
      if (light.kind === 'point') {
        ctx.fillStyle = 'rgba(20,20,20,0.75)';
        ctx.strokeStyle = light.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = light.color;
        ctx.beginPath();
        ctx.arc(0, 0, 5, 0, Math.PI * 2);
        ctx.fill();
      } else if (light.kind === 'area') {
        const halfW = Math.max(5, (light.width ?? 140) * 0.5);
        ctx.rotate(pose.angle);
        ctx.fillStyle = '#1f1f1f';
        ctx.strokeStyle = light.color;
        ctx.lineWidth = 2;
        ctx.fillRect(-5, -halfW, 10, halfW * 2);
        ctx.strokeRect(-5, -halfW, 10, halfW * 2);
        ctx.strokeStyle = light.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(5, -halfW + 2);
        ctx.lineTo(5, halfW - 2);
        ctx.stroke();
      } else {
        ctx.rotate(pose.angle);
        ctx.fillStyle = '#1f1f1f';
        ctx.strokeStyle = light.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-9, -8);
        ctx.lineTo(10, -4);
        ctx.lineTo(10, 4);
        ctx.lineTo(-9, 8);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Characters + directional lighting approximation + upright labels
    for (const c of curr.characters) {
      const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
      const col = getCharacterColor(c.name, characterColors) || c.color;
      const lighting = computeActorLighting(pos, activeLights, curr.walls || [], offsetEls, curr.assets || []);

      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.rotate(pos.angle);
      ctx.fillStyle = '#1f1f1f';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, 10, 17, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Approximate directional lighting on shoulders
      if (lighting.hasLights) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(0, 0, 9.5, 16.5, 0, 0, Math.PI * 2);
        ctx.clip();
        if (lighting.keyLight) {
          const la = lighting.keyLight.angleRad - pos.angle;
          const gx = Math.cos(la) * 17;
          const gy = Math.sin(la) * 17;
          const sg = ctx.createLinearGradient(gx, gy, -gx, -gy);
          sg.addColorStop(0, lighting.keyLight.color);
          sg.addColorStop(0.45, 'rgba(0,0,0,0)');
          sg.addColorStop(1, 'rgba(0,0,0,0.68)');
          ctx.globalAlpha = Math.min(0.85, 0.35 + lighting.keyLight.strength * 0.55);
          ctx.fillStyle = sg;
          ctx.fillRect(-18, -18, 36, 36);
        } else {
          ctx.fillStyle = 'rgba(0,0,0,0.52)';
          ctx.fillRect(-18, -18, 36, 36);
        }
        ctx.restore();
      }

      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(10, -4);
      ctx.lineTo(17, 0);
      ctx.lineTo(10, 4);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(1, 0, 7.5, 0, Math.PI * 2);
      ctx.fill();

      // Approximate directional key & rim lighting on head
      if (lighting.hasLights) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(1, 0, 7.3, 0, Math.PI * 2);
        ctx.clip();
        if (lighting.keyLight) {
          const la = lighting.keyLight.angleRad - pos.angle;
          const gx = Math.cos(la) * 8;
          const gy = Math.sin(la) * 8;
          const hg = ctx.createLinearGradient(1 + gx, gy, 1 - gx, -gy);
          hg.addColorStop(0, lighting.keyLight.color);
          hg.addColorStop(0.42, 'rgba(255,255,255,0)');
          hg.addColorStop(1, 'rgba(0,0,0,0.62)');
          ctx.globalAlpha = Math.min(0.85, 0.35 + lighting.keyLight.strength * 0.55);
          ctx.fillStyle = hg;
          ctx.fillRect(-8, -8, 18, 16);
        } else {
          ctx.fillStyle = 'rgba(0,0,0,0.52)';
          ctx.fillRect(-8, -8, 18, 16);
        }
        if (lighting.rimLight) {
          const ra = lighting.rimLight.angleRad - pos.angle;
          if (lighting.rimLight.brightEdge) {
            const s = Math.max(0, Math.min(1, lighting.rimLight.strength));
            const spanScale = 0.65 + 0.35 * s;
            ctx.lineCap = 'round';
            // 3-layer tapered Fresnel falloff on head edge (brighter & 50% wider wrap)
            ctx.strokeStyle = lighting.rimLight.color;
            ctx.globalAlpha = Math.min(1, s * 0.44);
            ctx.lineWidth = 3.8;
            ctx.beginPath();
            ctx.arc(1, 0, 7.0, ra - 1.6 * spanScale, ra + 1.6 * spanScale);
            ctx.stroke();

            ctx.globalAlpha = Math.min(1, s * 0.88);
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.arc(1, 0, 7.2, ra - 1.12 * spanScale, ra + 1.12 * spanScale);
            ctx.stroke();

            ctx.strokeStyle = '#ffffff';
            ctx.globalAlpha = Math.min(1, s * 1.0);
            ctx.lineWidth = 1.45;
            ctx.beginPath();
            ctx.arc(1, 0, 7.35, ra - 0.65 * spanScale, ra + 0.65 * spanScale);
            ctx.stroke();
          } else {
            const rx = Math.cos(ra) * 8;
            const ry = Math.sin(ra) * 8;
            const rg = ctx.createLinearGradient(1 + rx, ry, 1 - rx * 0.2, -ry * 0.2);
            rg.addColorStop(0, lighting.rimLight.color);
            rg.addColorStop(0.45, 'rgba(255,255,255,0)');
            ctx.globalAlpha = Math.min(0.75, lighting.rimLight.strength * 0.8);
            ctx.fillStyle = rg;
            ctx.fillRect(-8, -8, 18, 16);
          }
        }
        ctx.restore();
      }

      // Tapered 3-layer Fresnel rim edge on shoulders for dedicated Rim / Backlight
      if (lighting.hasLights && lighting.rimLight?.brightEdge) {
        const ra = lighting.rimLight.angleRad - pos.angle;
        const s = Math.max(0, Math.min(1, lighting.rimLight.strength));
        const spanScale = 0.65 + 0.35 * s;
        ctx.save();
        ctx.lineCap = 'round';

        ctx.strokeStyle = lighting.rimLight.color;
        ctx.globalAlpha = Math.min(1, s * 0.42);
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.ellipse(0, 0, 10.1, 17.1, 0, ra - 1.55 * spanScale, ra + 1.55 * spanScale);
        ctx.stroke();

        ctx.globalAlpha = Math.min(1, s * 0.86);
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(0, 0, 10.2, 17.2, 0, ra - 1.08 * spanScale, ra + 1.08 * spanScale);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = Math.min(1, s * 1.0);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(0, 0, 10.35, 17.35, 0, ra - 0.6 * spanScale, ra + 0.6 * spanScale);
        ctx.stroke();
        ctx.restore();
      }

      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(1, 0, 7.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = col;
      ctx.font = "700 10px 'Courier New', Courier, monospace";
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 3;
      ctx.shadowOffsetY = 1;
      ctx.fillText(c.name, pos.x, pos.y - 24);
      ctx.restore();
    }
    ctx.restore();

    const safeLabel = (sceneLabel || 'Scene_Map').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 42);
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeLabel}_Map_P${currentPanelIndexInProject + 1}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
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

    // -1. If radial Light Pie Menu is open, handle Color Wheel ring & center Brightness/Height XY scrub pad FIRST!
    if (pieLightId) {
      const pLight = (stage.lights || []).find((l) => l.id === pieLightId);
      const pPose = pLight ? keyframe.lights?.[pLight.id] || { x: 0, y: -110, angle: Math.PI / 2 } : null;
      if (pLight && pPose) {
        const invZ = 1 / Math.max(0.4, stageZoom);
        const dist = Math.hypot(pt.x - pPose.x, pt.y - pPose.y);
        const innerR = 44 * invZ;
        const outerR = 82 * invZ;
        if (dist <= innerR) {
          dragRef.current = {
            kind: 'light-pie-scrub',
            lightId: pLight.id,
            origIntensity: pLight.intensity,
            origHeight: pLight.height,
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
        if (dist <= outerR) {
          const ang = Math.atan2(pt.y - pPose.y, pt.x - pPose.x);
          const norm = ((ang + Math.PI / 2) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          const idx = Math.floor((norm / (Math.PI * 2)) * LIGHT_PIE_COLORS.length) % LIGHT_PIE_COLORS.length;
          handleUpdateLight(pLight.id, { color: LIGHT_PIE_COLORS[idx] }, true);
          dragUndoPushedRef.current = true;
          dragRef.current = {
            kind: 'light-pie-color',
            lightId: pLight.id,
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
      // Clicked outside the pie menu -> dismiss it cleanly
      setPieLightId(null);
      return;
    }

    // 0. If in Crop Edit Mode, hit-test Crop Box EDGE handles & edge lines FIRST!
    if (editingCrop && stage.cropBox) {
      const cb = stage.cropBox;
      const edgeTol = 14 * hitScale;
      const inXSpan = pt.x >= cb.x - edgeTol && pt.x <= cb.x + cb.width + edgeTol;
      const inYSpan = pt.y >= cb.y - edgeTol && pt.y <= cb.y + cb.height + edgeTol;
      const edgeCandidates: { key: 'n' | 's' | 'w' | 'e'; dist: number }[] = [];
      if (inXSpan) {
        edgeCandidates.push({ key: 'n', dist: Math.abs(pt.y - cb.y) });
        edgeCandidates.push({ key: 's', dist: Math.abs(pt.y - (cb.y + cb.height)) });
      }
      if (inYSpan) {
        edgeCandidates.push({ key: 'w', dist: Math.abs(pt.x - cb.x) });
        edgeCandidates.push({ key: 'e', dist: Math.abs(pt.x - (cb.x + cb.width)) });
      }
      edgeCandidates.sort((a, b) => a.dist - b.dist);
      if (edgeCandidates.length > 0 && edgeCandidates[0].dist <= edgeTol) {
        dragRef.current = {
          kind: 'crop-resize',
          cropEdge: edgeCandidates[0].key,
          origCrop: { ...cb },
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
        return;
      }
      if (pt.x >= cb.x && pt.x <= cb.x + cb.width && pt.y >= cb.y && pt.y <= cb.y + cb.height) {
        dragRef.current = {
          kind: 'crop-move',
          origCrop: { ...cb },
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
        return;
      }
      // Clicking outside the crop box dismisses the cropping interface cleanly
      setEditingCrop(false);
      cropHasResizedRef.current = false;
      return;
    }

    // 0b. Map Select Lasso mode: draw a freehand selection loop around world pieces!
    if (mapSelectLasso) {
      setAssetsLocked(false);
      setSelectedCharId(null);
      setSelectedLightId(null);
      setSelectedRefId(null);
      setSelectedTimelineKey(null);
      if (!e.shiftKey) setSelectedAssetId(null);
      setLassoSelectPts([{ x: pt.x, y: pt.y }]);
      dragRef.current = {
        kind: 'select-lasso',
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
      return;
    }

    // 1. ALWAYS allow grabbing Lights, Camera & Actors FIRST — even when in Pen, Lasso, or Wall tool!
    // 1a. Selected Cone or Area light aim handle
    if (selectedLightId) {
      const selLight = (stage.lights || []).find((l) => l.id === selectedLightId);
      const selPose = selLight ? keyframe.lights?.[selLight.id] : undefined;
      if (selLight && (selLight.kind === 'cone' || selLight.kind === 'area') && selPose) {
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

    // 1b. Light bodies (single-click drags; double-click / double-tap opens radial Color + Brightness/Height Pie Menu!)
    for (const l of stage.lights || []) {
      const pose = keyframe.lights?.[l.id];
      if (!pose) continue;
      if (Math.hypot(pt.x - pose.x, pt.y - pose.y) <= 18 * hitScale) {
        const now = performance.now();
        if (lastLightTapRef.current && lastLightTapRef.current.id === l.id && now - lastLightTapRef.current.time < 360) {
          lastLightTapRef.current = null;
          setSelectedLightId(l.id);
          setPieLightId(l.id);
          setSelectedCharId(null);
          setSelectedRefId(null);
          setSelectedAssetId(null);
          return;
        }
        lastLightTapRef.current = { id: l.id, time: now };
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

    // 1f. Camera & Character 5-point motion spline interior control points [P1, P2, P3] (when Paths ON & dist > 3 char widths)
    if (showMotionPaths && prevKeyframe) {
      // Check Camera spline control points ONLY when both camera keys are in the same shot
      const camDist = cameraHasSameShotPrevKey
        ? Math.hypot(
            keyframe.camera.x - prevKeyframe.camera.x,
            keyframe.camera.y - prevKeyframe.camera.y
          )
        : 0;
      if (camDist > THREE_CHAR_WIDTH) {
        const storedCam = stage.keyframes[currentPanel.id]?.cameraPath;
        const camInterior =
          storedCam && storedCam.length === 3
            ? storedCam
            : defaultInteriorSplinePoints(prevKeyframe.camera, keyframe.camera);
        for (let cpIdx = 0; cpIdx < 3; cpIdx++) {
          if (Math.hypot(pt.x - camInterior[cpIdx].x, pt.y - camInterior[cpIdx].y) <= 13 * hitScale) {
            setSelectedRefId(null);
            setSelectedLightId(null);
            dragRef.current = {
              kind: 'path-cp',
              charId: '__camera__',
              pathCpIdx: cpIdx,
              startClientX: e.clientX,
              startClientY: e.clientY,
              startPanX: stagePan.x,
              startPanY: stagePan.y,
              startRot: stageRotation,
              offsetX: camInterior[cpIdx].x - pt.x,
              offsetY: camInterior[cpIdx].y - pt.y,
            };
            return;
          }
        }
      }

      const curPaths = stage.keyframes[currentPanel.id]?.characterPaths || {};
      for (const c of stage.characters) {
        const pPos = prevKeyframe.characters[c.id];
        const cPos = keyframe.characters[c.id];
        if (!pPos || !cPos) continue;
        const dist = Math.hypot(cPos.x - pPos.x, cPos.y - pPos.y);
        if (dist <= THREE_CHAR_WIDTH) continue;
        const interior =
          curPaths[c.id] && curPaths[c.id].length === 3
            ? curPaths[c.id]
            : defaultInteriorSplinePoints(pPos, cPos);
        for (let cpIdx = 0; cpIdx < 3; cpIdx++) {
          if (Math.hypot(pt.x - interior[cpIdx].x, pt.y - interior[cpIdx].y) <= 13 * hitScale) {
            setSelectedRefId(null);
            setSelectedLightId(null);
            dragRef.current = {
              kind: 'path-cp',
              charId: c.id,
              pathCpIdx: cpIdx,
              startClientX: e.clientX,
              startClientY: e.clientY,
              startPanX: stagePan.x,
              startPanY: stagePan.y,
              startRot: stageRotation,
              offsetX: interior[cpIdx].x - pt.x,
              offsetY: interior[cpIdx].y - pt.y,
            };
            return;
          }
        }
      }
    }

    // 2. Check Reference Images:
    //    - Selected ref: resize corners, rotate top handle, or drag anywhere inside body
    //    - Any ref: clicking near its CENTER immediately selects & moves it (works in any tool!)
    const refs = stage.referenceImages || [];
    if (selectedRefId) {
      const sel = refs.find((r) => r.id === selectedRefId);
      if (sel) {
        const rOff = keyframe.propOffsets[sel.id] || { dx: 0, dy: 0 };
        const rx = sel.x + rOff.dx;
        const ry = sel.y + rOff.dy;
        const rad = (sel.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dx = pt.x - rx;
        const dy = pt.y - ry;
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
            origDist: Math.max(12, Math.hypot(pt.x - rx, pt.y - ry)),
          };
          return;
        }
        if (Math.abs(lx) <= sel.width / 2 && Math.abs(ly) <= sel.height / 2) {
          dragRef.current = {
            kind: 'ref-move',
            refId: sel.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: stagePan.x,
            startPanY: stagePan.y,
            startRot: stageRotation,
            startWorldX: pt.x,
            startWorldY: pt.y,
            offsetX: rOff.dx,
            offsetY: rOff.dy,
          };
          return;
        }
      }
    }

    // Clicking on the center of ANY reference image selects & moves it immediately
    for (let i = refs.length - 1; i >= 0; i--) {
      const r = refs[i];
      const rOff = keyframe.propOffsets[r.id] || { dx: 0, dy: 0 };
      const rx = r.x + rOff.dx;
      const ry = r.y + rOff.dy;
      const centerHitR = Math.min(Math.min(r.width, r.height) * 0.3, 28) * hitScale;
      if (Math.hypot(pt.x - rx, pt.y - ry) <= Math.max(16 * hitScale, centerHitR)) {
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
          startWorldX: pt.x,
          startWorldY: pt.y,
          offsetX: rOff.dx,
          offsetY: rOff.dy,
        };
        return;
      }
    }

    // 3. Shared main tool actions on the endless stage (clicking empty space deselects everything!)
    if (tool === 'pan') {
      setSelectedAssetId(null);
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      setSelectedTimelineKey(null);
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
      // Hit-test reference images first (accounting for keyed propOffsets)
      for (let i = refs.length - 1; i >= 0; i--) {
        const r = refs[i];
        const rOff = keyframe.propOffsets[r.id] || { dx: 0, dy: 0 };
        const rx = r.x + rOff.dx;
        const ry = r.y + rOff.dy;
        const rad = (r.rotation * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dx = pt.x - rx;
        const dy = pt.y - ry;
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
            startWorldX: pt.x,
            startWorldY: pt.y,
            offsetX: rOff.dx,
            offsetY: rOff.dy,
          };
          return;
        }
      }

      // Hit-test drawn props (mapElements) so props can be moved & keyframed on the PROP track!
      const offsetEls = (stage.mapElements || []).map((el) => {
        const off = keyframe.propOffsets[el.id];
        return off ? offsetVectorElement(el, off.dx, off.dy) : el;
      });
      const hitPropId = hitTestVectorElement(offsetEls, pt.x, pt.y, 14 * hitScale);
      if (hitPropId) {
        const curOff = keyframe.propOffsets[hitPropId] || { dx: 0, dy: 0 };
        setSelectedRefId(null);
        setSelectedCharId(null);
        setSelectedLightId(null);
        dragRef.current = {
          kind: 'prop-move',
          propId: hitPropId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: stagePan.x,
          startPanY: stagePan.y,
          startRot: stageRotation,
          startWorldX: pt.x,
          startWorldY: pt.y,
          offsetX: curOff.dx,
          offsetY: curOff.dy,
        };
        return;
      }

      setSelectedAssetId(null);
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      setSelectedTimelineKey(null);
      return;
    }

    if (tool === 'eraser') {
      setSelectedAssetId(null);
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      setSelectedTimelineKey(null);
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
      setSelectedAssetId(null);
      setSelectedRefId(null);
      setSelectedCharId(null);
      setSelectedLightId(null);
      setSelectedTimelineKey(null);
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
        castShadow: castShadows,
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

    // Default: Pen / Charcoal drawing obeying pressure, pressure curve, min/max size, smoothing & Shift straight lines!
    setSelectedAssetId(null);
    setSelectedRefId(null);
    setSelectedCharId(null);
    setSelectedLightId(null);
    setSelectedTimelineKey(null);
    dragRef.current = {
      kind: 'pen',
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
      castShadow: castShadows,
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

    if (drag.kind === 'path-cp' && drag.charId && drag.pathCpIdx !== undefined && prevKeyframe) {
      if (drag.charId === '__camera__') {
        if (!dragUndoPushedRef.current) {
          pushStageUndo();
          dragUndoPushedRef.current = true;
        }
        const storedCam = stageLatestRef.current.keyframes[currentPanel.id]?.cameraPath;
        const basePts =
          storedCam && storedCam.length === 3
            ? storedCam.map((p) => ({ ...p }))
            : defaultInteriorSplinePoints(prevKeyframe.camera, keyframe.camera);
        basePts[drag.pathCpIdx] = {
          x: Math.round(pt.x + drag.offsetX),
          y: Math.round(pt.y + drag.offsetY),
        };
        commitTrackPatch({ cameraPath: basePts });
        return;
      }
      const pPos = prevKeyframe.characters[drag.charId];
      const cPos = keyframe.characters[drag.charId];
      if (!pPos || !cPos) return;
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const existingPaths = stageLatestRef.current.keyframes[currentPanel.id]?.characterPaths || {};
      const basePts =
        existingPaths[drag.charId] && existingPaths[drag.charId].length === 3
          ? existingPaths[drag.charId].map((p) => ({ ...p }))
          : defaultInteriorSplinePoints(pPos, cPos);
      basePts[drag.pathCpIdx] = {
        x: Math.round(pt.x + drag.offsetX),
        y: Math.round(pt.y + drag.offsetY),
      };
      commitTrackPatch({
        characterPaths: {
          ...existingPaths,
          [drag.charId]: basePts,
        },
      });
      return;
    }

    if (drag.kind === 'crop-move' && drag.origCrop && drag.startWorldX !== undefined && drag.startWorldY !== undefined) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const dx = Math.round(pt.x - drag.startWorldX);
      const dy = Math.round(pt.y - drag.startWorldY);
      const curr = stageLatestRef.current;
      onChangeStageData(sceneId, {
        ...curr,
        cropBox: {
          ...drag.origCrop,
          x: drag.origCrop.x + dx,
          y: drag.origCrop.y + dy,
        },
      });
      return;
    }

    if (drag.kind === 'crop-resize' && drag.origCrop && drag.cropEdge) {
      cropHasResizedRef.current = true;
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const minSize = 80;
      const o = drag.origCrop;
      let left = o.x;
      let right = o.x + o.width;
      let top = o.y;
      let bottom = o.y + o.height;
      if (drag.cropEdge === 'w') {
        left = Math.min(right - minSize, Math.round(pt.x));
      } else if (drag.cropEdge === 'e') {
        right = Math.max(left + minSize, Math.round(pt.x));
      } else if (drag.cropEdge === 'n') {
        top = Math.min(bottom - minSize, Math.round(pt.y));
      } else if (drag.cropEdge === 's') {
        bottom = Math.max(top + minSize, Math.round(pt.y));
      }
      const curr = stageLatestRef.current;
      onChangeStageData(sceneId, {
        ...curr,
        cropBox: {
          x: left,
          y: top,
          width: right - left,
          height: bottom - top,
        },
      });
      return;
    }

    if (drag.kind === 'select-lasso') {
      const minStep = 4 / Math.max(0.25, stageZoom);
      setLassoSelectPts((prev) => {
        const last = prev[prev.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minStep) {
          return [...prev, { x: pt.x, y: pt.y }];
        }
        return prev;
      });
      return;
    }

    if (drag.kind === 'eraser') {
      eraseAtWorld(pt.x, pt.y);
      return;
    }

    if (drag.kind === 'pen' && draftElement && draftElement.kind === 'stroke') {
      const rawP = e.pointerType === 'pen' ? Math.max(0.05, Math.min(1, e.pressure || 0.5)) : 0.5;
      const mappedP = pressureEnabled ? evaluatePressureCurve(rawP, pressureCurve) : 0.5;
      if (e.shiftKey && drag.startWorldX !== undefined && drag.startWorldY !== undefined) {
        const firstP = draftElement.points[0]?.pressure ?? mappedP;
        setDraftElement({
          ...draftElement,
          points: [
            { x: drag.startWorldX, y: drag.startWorldY, pressure: firstP },
            { x: pt.x, y: pt.y, pressure: mappedP },
          ],
        });
        return;
      }
      const last = draftElement.points[draftElement.points.length - 1];
      const minStep = 2.2 / Math.max(0.25, stageZoom);
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minStep) {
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

    if (drag.kind === 'asset-move' && drag.assetId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const curr = stageLatestRef.current;
      const allAssets = curr.assets || [];

      // Multi-asset group move (Shift-selected world pieces move together!)
      const groupStart = drag.assetGroupStart;
      if (
        groupStart &&
        Object.keys(groupStart).length > 1 &&
        drag.startWorldX !== undefined &&
        drag.startWorldY !== undefined
      ) {
        const dx = Math.round(pt.x - drag.startWorldX);
        const dy = Math.round(pt.y - drag.startWorldY);
        setSnapIndicator(null);
        onChangeStageData(sceneId, {
          ...curr,
          assets: allAssets.map((a) => {
            const st = groupStart[a.id];
            return st ? { ...a, x: st.x + dx, y: st.y + dy } : a;
          }),
        });
        return;
      }

      const moving = allAssets.find((a) => a.id === drag.assetId);
      let nextX = Math.round(pt.x - drag.offsetX);
      let nextY = Math.round(pt.y - drag.offsetY);

      if (moving?.assetType === 'wall-straight') {
        const snapped = snapWallToNeighbors({ ...moving, x: nextX, y: nextY }, allAssets, 18);
        nextX = snapped.x;
        nextY = snapped.y;
        setSnapIndicator(snapped.snappedPt ? { x: snapped.snappedPt.x, y: snapped.snappedPt.y, kind: 'corner' } : null);
      } else if (moving?.assetType === 'wall-door' || moving?.assetType === 'wall-window') {
        const target = findWallEmbedTarget(allAssets, nextX, nextY, moving.id);
        setSnapIndicator(target ? { x: target.worldSnapX, y: target.worldSnapY, kind: 'embed' } : null);
      } else {
        setSnapIndicator(null);
      }

      handleUpdateAsset(drag.assetId, { x: nextX, y: nextY });
      return;
    }
    if (drag.kind === 'asset-rotate' && drag.assetId) {
      const aObj = (stageLatestRef.current.assets || []).find((a) => a.id === drag.assetId);
      if (!aObj) return;
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      let nextAngle = Math.atan2(pt.y - aObj.y, pt.x - aObj.x) + Math.PI / 2;
      if (e.shiftKey) {
        const snap = Math.PI / 12; // 15° snap
        nextAngle = Math.round(nextAngle / snap) * snap;
      }
      handleUpdateAsset(drag.assetId, { angle: nextAngle });
      return;
    }
    if (
      drag.kind === 'asset-group-rotate' &&
      drag.groupCenter &&
      drag.groupStartPoses &&
      drag.startAngle !== undefined
    ) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const { x: cx, y: cy } = drag.groupCenter;
      let deltaAngle = Math.atan2(pt.y - cy, pt.x - cx) - drag.startAngle;
      if (e.shiftKey) {
        const snap = Math.PI / 12; // 15° snap
        deltaAngle = Math.round(deltaAngle / snap) * snap;
      }
      const cos = Math.cos(deltaAngle);
      const sin = Math.sin(deltaAngle);
      const curr = stageLatestRef.current;
      const startMap = drag.groupStartPoses;
      onChangeStageData(sceneId, {
        ...curr,
        assets: (curr.assets || []).map((a) => {
          const st = startMap[a.id];
          if (!st) return a;
          const dx = st.x - cx;
          const dy = st.y - cy;
          return {
            ...a,
            x: Math.round(cx + dx * cos - dy * sin),
            y: Math.round(cy + dx * sin + dy * cos),
            angle: st.angle + deltaAngle,
          };
        }),
      });
      return;
    }
    if (
      drag.kind === 'asset-resize' &&
      drag.assetId &&
      drag.assetHandle &&
      drag.origW !== undefined &&
      drag.origH !== undefined &&
      drag.origAssetX !== undefined &&
      drag.origAssetY !== undefined &&
      drag.origAssetAngle !== undefined &&
      drag.startWorldX !== undefined &&
      drag.startWorldY !== undefined
    ) {
      const aObj = (stageLatestRef.current.assets || []).find((a) => a.id === drag.assetId);
      if (!aObj) return;
      const def = getStageAssetDef(aObj.assetType);
      if (!def) return;
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      // Project pointer delta into asset's local rotated frame
      const dxW = pt.x - drag.startWorldX;
      const dyW = pt.y - drag.startWorldY;
      const cos = Math.cos(drag.origAssetAngle);
      const sin = Math.sin(drag.origAssetAngle);
      const localDx = dxW * cos + dyW * sin;
      const localDy = -dxW * sin + dyW * cos;

      let nextW = drag.origW;
      let nextH = drag.origH;
      let shiftLocalX = 0;
      let shiftLocalY = 0;

      const minW = def.minWidth ?? 24;
      const minH = def.minHeight ?? 14;

      if (drag.assetHandle === 'e' || drag.assetHandle === 'se') {
        nextW = Math.max(minW, Math.min(900, Math.round(drag.origW + localDx)));
        shiftLocalX = (nextW - drag.origW) * 0.5;
      } else if (drag.assetHandle === 'w') {
        nextW = Math.max(minW, Math.min(900, Math.round(drag.origW - localDx)));
        shiftLocalX = -(nextW - drag.origW) * 0.5;
      }

      if (!def.lockDepth && (drag.assetHandle === 's' || drag.assetHandle === 'se')) {
        nextH = Math.max(minH, Math.min(700, Math.round(drag.origH + localDy)));
        shiftLocalY = (nextH - drag.origH) * 0.5;
      }

      let nextX = Math.round(drag.origAssetX + shiftLocalX * cos - shiftLocalY * sin);
      let nextY = Math.round(drag.origAssetY + shiftLocalX * sin + shiftLocalY * cos);
      let nextAngle = drag.origAssetAngle;

      // Live corner / T-junction snapping when extending a straight wall endpoint
      if (aObj.assetType === 'wall-straight' && (drag.assetHandle === 'e' || drag.assetHandle === 'w')) {
        const fixedEnd: 'a' | 'b' = drag.assetHandle === 'e' ? 'a' : 'b';
        const candidate: StageAssetInstance = {
          ...aObj,
          w: nextW,
          h: nextH,
          x: nextX,
          y: nextY,
          angle: nextAngle,
          scale: 1,
        };
        const snapped = snapWallToNeighbors(candidate, stageLatestRef.current.assets || [], 18, fixedEnd);
        nextX = snapped.x;
        nextY = snapped.y;
        nextW = snapped.w;
        nextAngle = snapped.angle;
        setSnapIndicator(snapped.snappedPt ? { x: snapped.snappedPt.x, y: snapped.snappedPt.y, kind: 'corner' } : null);
      } else {
        setSnapIndicator(null);
      }

      handleUpdateAsset(drag.assetId, { w: nextW, h: nextH, x: nextX, y: nextY, angle: nextAngle, scale: 1 });
      return;
    }

    if (drag.kind === 'opening-move' && drag.assetId && drag.openingId) {
      const aObj = (stageLatestRef.current.assets || []).find((a) => a.id === drag.assetId);
      if (!aObj || !aObj.openings) return;
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const { w } = getAssetDimensions(aObj);
      const ux = Math.cos(aObj.angle);
      const uy = Math.sin(aObj.angle);
      const along = (pt.x - aObj.x) * ux + (pt.y - aObj.y) * uy;
      const opW = drag.openingWidth ?? 50;
      const limit = Math.max(0, w * 0.5 - opW * 0.5 - 8);
      const nextOffset = Math.round(Math.max(-limit, Math.min(limit, along)));
      handleUpdateAsset(drag.assetId, {
        openings: aObj.openings.map((o) =>
          o.id === drag.openingId ? { ...o, offset: nextOffset } : o
        ),
      });
      return;
    }

    if (
      drag.kind === 'wall-extrude' &&
      drag.assetId &&
      drag.extrudeAnchorX !== undefined &&
      drag.extrudeAnchorY !== undefined
    ) {
      const curr = stageLatestRef.current;
      const allAssets = curr.assets || [];
      const aObj = allAssets.find((a) => a.id === drag.assetId);
      if (!aObj) return;
      const ax = drag.extrudeAnchorX;
      const ay = drag.extrudeAnchorY;
      let dx = pt.x - ax;
      let dy = pt.y - ay;
      let len = Math.max(40, Math.round(Math.hypot(dx, dy)));
      let angle = Math.atan2(dy, dx);

      // Snap cleanly to 90° relative to parent wall (within ±8°) or 15° increments when holding Shift
      if (e.shiftKey) {
        const snap = Math.PI / 12;
        angle = Math.round(angle / snap) * snap;
      } else if (drag.extrudeParentAngle !== undefined) {
        const rel = angle - drag.extrudeParentAngle;
        const nearestRight = Math.round(rel / (Math.PI / 2)) * (Math.PI / 2);
        if (Math.abs(rel - nearestRight) < (8 * Math.PI) / 180) {
          angle = drag.extrudeParentAngle + nearestRight;
        }
      }

      const bx = ax + Math.cos(angle) * len;
      const by = ay + Math.sin(angle) * len;
      const candidate: StageAssetInstance = {
        ...aObj,
        x: Math.round((ax + bx) * 0.5),
        y: Math.round((ay + by) * 0.5),
        w: len,
        angle,
        scale: 1,
      };
      const snapped = snapWallToNeighbors(candidate, allAssets, 18, 'a');
      setSnapIndicator(
        snapped.snappedPt ? { x: snapped.snappedPt.x, y: snapped.snappedPt.y, kind: 'corner' } : null
      );
      handleUpdateAsset(drag.assetId, {
        x: snapped.x,
        y: snapped.y,
        w: snapped.w,
        angle: snapped.angle,
        scale: 1,
      });
      return;
    }

    if (drag.kind === 'ref-move' && drag.refId && drag.startWorldX !== undefined && drag.startWorldY !== undefined) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const nextDx = Math.round(drag.offsetX + (pt.x - drag.startWorldX));
      const nextDy = Math.round(drag.offsetY + (pt.y - drag.startWorldY));
      const prevProps = stageLatestRef.current.keyframes[currentPanel.id]?.propOffsets || {};
      commitTrackPatch({
        propOffsets: {
          ...prevProps,
          [drag.refId]: { dx: nextDx, dy: nextDy },
        },
      });
      return;
    }
    if (drag.kind === 'prop-move' && drag.propId && drag.startWorldX !== undefined && drag.startWorldY !== undefined) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const nextDx = Math.round(drag.offsetX + (pt.x - drag.startWorldX));
      const nextDy = Math.round(drag.offsetY + (pt.y - drag.startWorldY));
      const prevProps = stageLatestRef.current.keyframes[currentPanel.id]?.propOffsets || {};
      commitTrackPatch({
        propOffsets: {
          ...prevProps,
          [drag.propId]: { dx: nextDx, dy: nextDy },
        },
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

    if (
      drag.kind === 'light-pie-scrub' &&
      drag.lightId &&
      drag.origIntensity !== undefined &&
      drag.origHeight !== undefined
    ) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      // Left/Right -> Brightness (Intensity 0.10..1.50); Up/Down -> Height (0.15..2.40)
      const dxPx = e.clientX - drag.startClientX;
      const dyPx = e.clientY - drag.startClientY;
      const nextIntensity = Math.max(0.1, Math.min(1.5, Number((drag.origIntensity + dxPx * 0.006).toFixed(2))));
      const nextHeight = Math.max(0.15, Math.min(2.4, Number((drag.origHeight - dyPx * 0.008).toFixed(2))));
      handleUpdateLight(drag.lightId, { intensity: nextIntensity, height: nextHeight });
      return;
    }

    if (drag.kind === 'light-pie-color' && drag.lightId) {
      const pPose = keyframe.lights?.[drag.lightId] || { x: 0, y: -110, angle: Math.PI / 2 };
      const ang = Math.atan2(pt.y - pPose.y, pt.x - pPose.x);
      const norm = ((ang + Math.PI / 2) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const idx = Math.floor((norm / (Math.PI * 2)) * LIGHT_PIE_COLORS.length) % LIGHT_PIE_COLORS.length;
      handleUpdateLight(drag.lightId, { color: LIGHT_PIE_COLORS[idx] });
      return;
    }

    if (drag.kind === 'light' && drag.lightId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const prev = keyframe.lights[drag.lightId] || { x: 0, y: -110, angle: Math.PI / 2 };
      const existingLights = stageLatestRef.current.keyframes[currentPanel.id]?.lights || {};
      commitTrackPatch({
        lights: {
          ...existingLights,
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
      const prev = keyframe.lights[drag.lightId] || { x: 0, y: -110, angle: Math.PI / 2 };
      const angle = Math.atan2(pt.y - prev.y, pt.x - prev.x);
      const existingLights = stageLatestRef.current.keyframes[currentPanel.id]?.lights || {};
      commitTrackPatch({
        lights: {
          ...existingLights,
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
      commitTrackPatch({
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
      commitTrackPatch({ camera: { ...keyframe.camera, angle } });
      return;
    }
    if (drag.kind === 'char' && drag.charId) {
      if (!dragUndoPushedRef.current) {
        pushStageUndo();
        dragUndoPushedRef.current = true;
      }
      const prev = keyframe.characters[drag.charId] || { x: 0, y: 0, angle: Math.PI / 2 };
      const existingChars = stageLatestRef.current.keyframes[currentPanel.id]?.characters || {};
      commitTrackPatch({
        characters: {
          ...existingChars,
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
      const existingChars = stageLatestRef.current.keyframes[currentPanel.id]?.characters || {};
      commitTrackPatch({
        characters: {
          ...existingChars,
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
    setSnapIndicator(null);

    // If user clicked (without dragging) inside the crop box after resizing, dismiss the crop UI
    if (
      drag?.kind === 'crop-move' &&
      cropHasResizedRef.current &&
      Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) < 5
    ) {
      setEditingCrop(false);
      cropHasResizedRef.current = false;
    }

    // Finalize Map Select Lasso polygon -> select all enclosed world pieces
    if (drag?.kind === 'select-lasso') {
      const poly = lassoSelectPts;
      setLassoSelectPts([]);
      if (poly.length >= 3) {
        const allAssets = stageLatestRef.current.assets || [];
        const enclosedIds = allAssets
          .filter((a) => pointInPoly(a.x, a.y, poly))
          .map((a) => a.id);
        if (enclosedIds.length > 0) {
          setSelectedAssetIds((prev) =>
            e.shiftKey ? Array.from(new Set([...prev, ...enclosedIds])) : enclosedIds
          );
        } else if (!e.shiftKey) {
          setSelectedAssetId(null);
        }
      }
      return;
    }

    // Live wall merging & door/window embedding on release
    if (
      (drag?.kind === 'asset-move' || drag?.kind === 'asset-resize' || drag?.kind === 'wall-extrude') &&
      drag.assetId
    ) {
      const curr = stageLatestRef.current;
      const allAssets = curr.assets || [];
      const moved = allAssets.find((a) => a.id === drag.assetId);
      if (moved?.assetType === 'wall-straight') {
        const merged = mergeCollinearWalls(moved.id, allAssets);
        if (merged.didMerge) {
          onChangeStageData(sceneId, { ...curr, assets: merged.assets });
          setSelectedAssetId(merged.mergedId);
        }
      } else if (moved && (moved.assetType === 'wall-door' || moved.assetType === 'wall-window')) {
        const target = findWallEmbedTarget(allAssets, moved.x, moved.y, moved.id);
        if (target) {
          const openingKind: 'door' | 'window' = moved.assetType === 'wall-door' ? 'door' : 'window';
          const newOpening: StageWallOpening = {
            id: uuidv4(),
            kind: openingKind,
            offset: target.offset,
            width: openingKind === 'door' ? 50 : 68,
          };
          const nextAssets = allAssets
            .filter((a) => a.id !== moved.id)
            .map((a) =>
              a.id === target.wall.id
                ? { ...a, openings: [...(a.openings || []), newOpening] }
                : a
            );
          onChangeStageData(sceneId, { ...curr, assets: nextAssets });
          setSelectedAssetId(target.wall.id);
        }
      }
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
    const strokeGradId = `topdown-fov-stroke-${suffix}`;

    return (
      <g opacity={isGhost ? 0.32 : 1} style={{ pointerEvents: isGhost ? 'none' : 'auto' }}>
        <defs>
          <radialGradient
            id={strokeGradId}
            cx={cam.x}
            cy={cam.y}
            r={fadeRadius}
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#ffffff" stopOpacity={isGhost ? 0.22 : 0.4} />
            <stop offset="50%" stopColor="#ffffff" stopOpacity={isGhost ? 0.1 : 0.16} />
            <stop offset="100%" stopColor="#ffffff" stopOpacity={0} />
          </radialGradient>
        </defs>
        <path
          d={`M ${leftX} ${leftY} L ${cam.x} ${cam.y} L ${rightX} ${rightY}`}
          fill="none"
          stroke={`url(#${strokeGradId})`}
          strokeWidth={1.25}
          strokeDasharray="4 5"
          strokeLinecap="round"
          style={{ pointerEvents: 'none' }}
        />
        {!isGhost && (
          <>
            <line
              x1={cam.x}
              y1={cam.y}
              x2={aimX}
              y2={aimY}
              stroke="rgba(229, 229, 229, 0.55)"
              strokeWidth={1.3}
              strokeDasharray="3 3"
            />
            <circle
              cx={aimX}
              cy={aimY}
              r={5.5}
              fill="#d4d4d4"
              stroke="#141414"
              strokeWidth={1.5}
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
      ref={mapRootRef}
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

          {/* Toggle whether newly drawn Pen/Charcoal/Lasso lines & shapes cast ray-cast shadows */}
          <button
            type="button"
            className={`ss-btn ${castShadows ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => setCastShadows((v) => !v)}
            title="Toggle whether newly drawn lines & shapes cast shadows (hold Shift while drawing for straight lines)"
          >
            {castShadows ? 'Line Shadows: ON' : 'Line Shadows: OFF'}
          </button>

          {/* Define Scene Map Crop Box + Export Cropped PNG */}
          <button
            type="button"
            className={`ss-btn ${editingCrop ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={handleToggleCrop}
            title="Define the edges (crop box) of this scene's map for export"
          >
            <Crop size={11} /> Crop
          </button>
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => void handleExportCroppedMapPng()}
            title="Export the cropped map area as a PNG image"
          >
            <Download size={11} /> Export
          </button>

          {/* Grouped Lights Menu with DP Fixtures (Practical Point, Fresnel, Flat Area / Softbox, HMI, Rim, Tube) */}
          <div ref={lightsMenuWrapRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className={`ss-btn ${showLightsMenu ? 'ss-btn-active' : ''}`}
              style={{ fontSize: 10, padding: '2px 7px', color: '#fde68a' }}
              onClick={() => setShowLightsMenu((v) => !v)}
              title="Add DP lighting fixtures (Point, Fresnel, Flat Area / Softbox, HMI, Rim, Tube)"
            >
              <Sun size={11} /> Lights ▾
            </button>
            {showLightsMenu && (
              <div
                className="ss-panel-bar"
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 6px)',
                  left: 0,
                  width: 210,
                  borderRadius: 9,
                  padding: 6,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  boxShadow: '0 14px 36px rgba(0,0,0,0.68)',
                  zIndex: 70,
                }}
              >
                <div
                  style={{
                    fontSize: 9,
                    fontWeight: 700,
                    color: '#999999',
                    textTransform: 'uppercase',
                    padding: '2px 6px',
                  }}
                >
                  Add Light Fixture
                </div>
                {DP_LIGHT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="ss-btn"
                    onClick={() => handleAddLight(preset)}
                    style={{
                      justifyContent: 'flex-start',
                      textAlign: 'left',
                      padding: '5px 7px',
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        width: 10,
                        height: preset.kind === 'area' ? 4 : 10,
                        borderRadius: preset.kind === 'point' ? '50%' : 2,
                        background: preset.color,
                        border: '1px solid rgba(0,0,0,0.55)',
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#f0f0f0' }}>
                        {preset.label}
                      </span>
                      <span style={{ fontSize: 9.5, color: '#9a9a9a' }}>{preset.subtitle}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className={`ss-btn ${mapSelectLasso ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => {
              setMapSelectLasso((v) => {
                const next = !v;
                if (next) {
                  setAssetsLocked(false);
                  setEditingCrop(false);
                }
                return next;
              });
            }}
            title="Lasso Select world pieces in the Map (hold Shift to add to selection)"
          >
            <Lasso size={11} /> Select
          </button>

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={handleCopySceneSet}
            title="Copy this scene's entire set (walls, furniture, props & lights) to paste into another scene"
          >
            <Copy size={11} /> Copy Set
          </button>

          <button
            type="button"
            className={`ss-btn ${hasCopiedSet ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px', opacity: hasCopiedSet ? 1 : 0.45 }}
            disabled={!hasCopiedSet}
            onClick={handlePasteSceneSet}
            title="Paste copied set (including lights) into this scene"
          >
            <ClipboardPaste size={11} /> Paste Set
          </button>

          <button
            type="button"
            className={`ss-btn ${showAssetDrawer ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => setShowAssetDrawer((v) => !v)}
            title="Open Set Assets Drawer (modular walls, furniture, vehicles)"
          >
            <LayoutGrid size={11} /> Assets
          </button>

          {(stage.assets?.length || 0) > 0 && (
            <button
              type="button"
              className={`ss-btn ${assetsLocked ? 'ss-btn-active' : ''}`}
              style={{
                fontSize: 10,
                padding: '2px 6px',
                color: assetsLocked ? '#fde047' : '#bdbdbd',
              }}
              onClick={() => {
                setAssetsLocked((prev) => {
                  const next = !prev;
                  if (next) setSelectedAssetId(null);
                  return next;
                });
              }}
              title={
                assetsLocked
                  ? 'Set Assets are locked in background (click to unlock and rearrange)'
                  : 'Lock Set Assets into background so they are click-through while moving characters & lights'
              }
            >
              {assetsLocked ? <Lock size={11} /> : <Unlock size={11} />}
            </button>
          )}

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => fileInputRef.current?.click()}
            title="Add Reference Image (or Ctrl+V / drag-and-drop image)"
          >
            <ImagePlus size={11} /> +Ref
          </button>

          {(stage.referenceImages?.length || 0) > 0 && (
            <button
              type="button"
              className={`ss-btn ${selectedRefId ? 'ss-btn-active' : ''}`}
              style={{ fontSize: 10, padding: '2px 7px', color: '#7dd3fc' }}
              onClick={() => {
                const refs = stage.referenceImages || [];
                if (refs.length === 0) return;
                setSelectedCharId(null);
                setSelectedLightId(null);
                setEditingCrop(false);
                if (!selectedRefId) {
                  setSelectedRefId(refs[refs.length - 1].id);
                } else {
                  const idx = refs.findIndex((r) => r.id === selectedRefId);
                  if (idx < 0 || idx === refs.length - 1) setSelectedRefId(null);
                  else setSelectedRefId(refs[idx + 1].id);
                }
              }}
              title="Select Reference Image to move, scale, rotate or fade (click again to cycle/deselect)"
            >
              Ref ({stage.referenceImages?.length})
            </button>
          )}

          <button
            type="button"
            className={`ss-btn ${showMotionPaths ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10, padding: '2px 7px' }}
            onClick={() => setShowMotionPaths((v) => !v)}
            title="Show/hide dotted arrow motion paths between character keyframes (5-point editable spline for long moves)"
          >
            Paths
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
                commitTrackPatch({ camera: { ...keyframe.camera, fov: rad } });
              }}
              style={{ width: 52 }}
            />
          </label>

          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10, padding: '2px 7px', color: '#fde047' }}
            onClick={handleSetMapForWholeScene}
            title="Apply this map layout (camera, characters, lights & props) to the entire scene"
          >
            Set for Scene
          </button>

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

      {/* Crop Box Edit Bar */}
      {editingCrop && stage.cropBox && (
        <div
          style={{
            padding: '5px 10px',
            background: '#242424',
            borderBottom: '1px solid rgba(250,204,21,0.35)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 10.5,
            color: '#d4d4d4',
          }}
        >
          <span style={{ color: '#fde047', fontWeight: 700 }}>Map Crop Box</span>
          <span className="font-script" style={{ fontSize: 10, color: '#a3a3a3' }}>
            {Math.round(stage.cropBox.width)} × {Math.round(stage.cropBox.height)}
          </span>
          <span style={{ fontSize: 10, color: '#8a8a8a' }}>Drag corners or box to frame export</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="ss-btn"
              style={{ fontSize: 10, padding: '2px 7px', color: '#fde047' }}
              onClick={handleClearCrop}
              title="Re-fit square crop around all current scene objects"
            >
              Reset to Fit
            </button>
            <button
              type="button"
              className="ss-btn ss-btn-active"
              style={{ fontSize: 10, padding: '2px 8px' }}
              onClick={() => setEditingCrop(false)}
            >
              Done
            </button>
          </div>
        </div>
      )}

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
            {selectedLightObj.label ||
              (selectedLightObj.kind === 'area'
                ? 'Flat Area'
                : selectedLightObj.kind === 'cone'
                ? 'Cone Light'
                : 'Point Light')}
          </span>

          {selectedLightObj.kind === 'area' ? (
            <label
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              title="Softbox / Bar Width (wider light = softer penumbra shadows)"
            >
              <span>Size {Math.round(selectedLightObj.width ?? 140)}</span>
              <input
                type="range"
                min={10}
                max={320}
                step={5}
                value={Math.round(selectedLightObj.width ?? 140)}
                onPointerDown={() => pushStageUndo()}
                onChange={(e) => handleUpdateLight(selectedLightObj.id, { width: Number(e.target.value) })}
                style={{ width: 54 }}
              />
            </label>
          ) : (
            <label
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              title="Light Source Size (small = hard crisp shadows, large = soft diffused penumbra shadows)"
            >
              <span>Size {Math.round(selectedLightObj.sourceSize ?? 8)}</span>
              <input
                type="range"
                min={2}
                max={120}
                step={2}
                value={Math.round(selectedLightObj.sourceSize ?? 8)}
                onPointerDown={() => pushStageUndo()}
                onChange={(e) =>
                  handleUpdateLight(selectedLightObj.id, { sourceSize: Number(e.target.value) })
                }
                style={{ width: 54 }}
              />
            </label>
          )}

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

      {/* Selected Reference Image quick controls (Move, Scale, Rotate & Fade) */}
      {selectedRefObj && (
        <div
          style={{
            padding: '5px 10px',
            background: '#242424',
            borderBottom: '1px solid rgba(56,189,248,0.35)',
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
            fontSize: 10.5,
            color: '#d4d4d4',
          }}
        >
          <span style={{ color: '#38bdf8', fontWeight: 700 }}>Reference</span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>Fade {Math.round(selectedRefObj.opacity * 100)}%</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={selectedRefObj.opacity}
              onPointerDown={() => pushStageUndo()}
              onChange={(e) => updateRefImage(selectedRefObj.id, { opacity: Number(e.target.value) })}
              style={{ width: 84 }}
            />
          </label>
          <span style={{ fontSize: 9.5, color: '#8a8a8a' }}>Drag image to move · Corners to scale</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="ss-btn"
              style={{ fontSize: 10, padding: '2px 7px', color: '#f87171' }}
              onClick={() => deleteRefImage(selectedRefObj.id)}
            >
              <Trash2 size={11} /> Remove
            </button>
            <button
              type="button"
              className="ss-btn ss-btn-active"
              style={{ fontSize: 10, padding: '2px 8px' }}
              onClick={() => setSelectedRefId(null)}
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Selected Set Asset(s) Inspector Strip */}
      {!assetsLocked &&
        selectedAssetIds.length > 0 &&
        (() => {
          const allAssets = stage.assets || [];
          const selectedList = allAssets.filter((a) => selectedAssetIds.includes(a.id));
          if (selectedList.length === 0) return null;
          if (selectedList.length > 1) {
            return (
              <div
                style={{
                  background: '#252525',
                  borderBottom: '1px solid rgba(255,255,255,0.1)',
                  padding: '5px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                  fontSize: 10.5,
                  color: '#d4d4d4',
                }}
              >
                <span style={{ color: '#e5e5e5', fontWeight: 700 }}>
                  {selectedList.length} pieces selected
                </span>
                <span style={{ fontSize: 10, color: '#8a8a8a' }}>
                  Drag to move · Drag top handle to rotate (Shift = 15°) · Ctrl+D to duplicate
                </span>
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => handleRotateAssetsGroup(selectedAssetIds, -Math.PI / 2)}
                    title="Rotate selection 90° counter-clockwise"
                  >
                    <RotateCcw size={11} /> -90°
                  </button>
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => handleRotateAssetsGroup(selectedAssetIds, Math.PI / 2)}
                    title="Rotate selection 90° clockwise"
                  >
                    <RotateCw size={11} /> +90°
                  </button>
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ fontSize: 10, padding: '2px 7px' }}
                    onClick={() => handleDuplicateAssets(selectedAssetIds)}
                    title="Duplicate all selected pieces (Ctrl+D)"
                  >
                    <Copy size={11} /> Dup ({selectedList.length})
                  </button>
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ fontSize: 10, padding: '2px 7px', color: '#f87171' }}
                    onClick={() => handleRemoveAssets(selectedAssetIds)}
                    title="Delete all selected pieces (Delete)"
                  >
                    <Trash2 size={11} /> Delete ({selectedList.length})
                  </button>
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ fontSize: 10, padding: '2px 7px', color: '#fde047' }}
                    onClick={() => {
                      setAssetsLocked(true);
                      setSelectedAssetId(null);
                    }}
                  >
                    <Lock size={11} /> Lock Set
                  </button>
                </div>
              </div>
            );
          }
          const selAsset = selectedList[0];
          const def = getStageAssetDef(selAsset.assetType);
          const dims = getAssetDimensions(selAsset, def);
          return (
            <div
              style={{
                background: '#252525',
                borderBottom: '1px solid rgba(255,255,255,0.1)',
                padding: '5px 10px',
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                fontSize: 10.5,
                color: '#d4d4d4',
              }}
            >
              <span style={{ color: '#e5e5e5', fontWeight: 700 }}>{def?.label || 'Set Piece'}</span>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span>Length {Math.round(dims.w)}</span>
                <input
                  type="range"
                  min={def?.minWidth ?? 24}
                  max={520}
                  step={4}
                  value={Math.round(dims.w)}
                  onPointerDown={() => pushStageUndo()}
                  onChange={(e) => handleUpdateAsset(selAsset.id, { w: Number(e.target.value), scale: 1 })}
                  style={{ width: 68 }}
                />
              </label>
              {!def?.lockDepth && (
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span>Depth {Math.round(dims.h)}</span>
                  <input
                    type="range"
                    min={def?.minHeight ?? 16}
                    max={360}
                    step={4}
                    value={Math.round(dims.h)}
                    onPointerDown={() => pushStageUndo()}
                    onChange={(e) => handleUpdateAsset(selAsset.id, { h: Number(e.target.value), scale: 1 })}
                    style={{ width: 62 }}
                  />
                </label>
              )}
              <label
                style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                title="3D shadow height (0.35 = half-height furniture lit on top by high lights; 0.92 = full-height wall)"
              >
                <span>Height {selAsset.height.toFixed(2)}</span>
                <input
                  type="range"
                  min={0.15}
                  max={1.2}
                  step={0.05}
                  value={selAsset.height}
                  onPointerDown={() => pushStageUndo()}
                  onChange={(e) => handleUpdateAsset(selAsset.id, { height: Number(e.target.value) })}
                  style={{ width: 62 }}
                />
              </label>
              <button
                type="button"
                className={`ss-btn ${selAsset.castShadow !== false ? 'ss-btn-active' : ''}`}
                style={{ fontSize: 10, padding: '2px 7px' }}
                onClick={() => {
                  pushStageUndo();
                  handleUpdateAsset(selAsset.id, { castShadow: selAsset.castShadow === false });
                }}
              >
                Shadow: {selAsset.castShadow !== false ? 'ON' : 'OFF'}
              </button>
              {selAsset.openings && selAsset.openings.length > 0 && (
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 10, padding: '2px 7px', color: '#93c5fd' }}
                  onClick={() => {
                    pushStageUndo();
                    handleUpdateAsset(selAsset.id, { openings: undefined });
                  }}
                  title="Remove all embedded doors/windows from this wall"
                >
                  Clear {selAsset.openings.length} Opening{selAsset.openings.length > 1 ? 's' : ''}
                </button>
              )}
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 10, padding: '2px 7px' }}
                  onClick={() => handleDuplicateAssets([selAsset.id])}
                  title="Duplicate set piece"
                >
                  <Copy size={11} /> Dup
                </button>
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 10, padding: '2px 7px', color: '#f87171' }}
                  onClick={() => handleRemoveAssets([selAsset.id])}
                  title="Delete set piece (Delete)"
                >
                  <Trash2 size={11} /> Delete
                </button>
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 10, padding: '2px 7px', color: '#fde047' }}
                  onClick={() => {
                    setAssetsLocked(true);
                    setSelectedAssetId(null);
                  }}
                  title="Lock all set pieces into background so they won't be clicked while moving characters"
                >
                  <Lock size={11} /> Lock Set
                </button>
              </div>
            </div>
          );
        })()}

      {/* Endless 50% Neutral Grey Paper Surface: Vector Canvas + Ray-Cast Lighting Canvas + Interactive SVG */}
      <div
        ref={stageWrapRef}
        style={{ flex: 1, position: 'relative', overflow: 'hidden', background: PAPER_BG }}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => {
          if (
            e.dataTransfer.types.includes('application/x-scriptsketch-asset') ||
            e.dataTransfer.types.includes('application/x-scriptsketch-light')
          ) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          const lightId = e.dataTransfer.getData('application/x-scriptsketch-light');
          if (lightId) {
            e.preventDefault();
            const preset = DP_LIGHT_PRESETS.find((p) => p.id === lightId);
            if (!preset) return;
            const pt = clientToWorld(e.clientX, e.clientY);
            handleAddLight(preset, pt.x, pt.y);
            return;
          }
          const assetType = e.dataTransfer.getData('application/x-scriptsketch-asset');
          if (!assetType) return;
          e.preventDefault();
          const def = getStageAssetDef(assetType);
          if (!def) return;
          const pt = clientToWorld(e.clientX, e.clientY);
          handleAddAsset(def, pt.x, pt.y);
        }}
      >
        {/* Subtle brief toast when dropping a Door/Window off a wall */}
        {wallHostHint && (
          <div
            style={{
              position: 'absolute',
              top: 32,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 60,
              background: 'rgba(26, 26, 26, 0.94)',
              border: '1px solid rgba(56, 189, 248, 0.55)',
              color: '#e5e5e5',
              fontSize: 11,
              fontWeight: 600,
              padding: '5px 12px',
              borderRadius: 6,
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
              boxShadow: '0 4px 14px rgba(0,0,0,0.45)',
            }}
          >
            {wallHostHint}
          </div>
        )}
        {/* Pull-Down Top Set Assets & Lights Shelf */}
        <StageAssetDrawer
          open={showAssetDrawer}
          onSetOpen={setShowAssetDrawer}
          assetsLocked={assetsLocked}
          placedCount={stage.assets?.length || 0}
          onToggleLock={() => {
            setAssetsLocked((prev) => {
              const next = !prev;
              if (next) setSelectedAssetId(null);
              return next;
            });
          }}
          onAddAssetAtCenter={(def) => handleAddAsset(def)}
          onAddLightAtCenter={(preset) => handleAddLight(preset)}
        />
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
            {/* 0b. Unlocked Set Asset Interactive Hitboxes & Procedural Resize/Rotate Handles (click-through when assetsLocked!) */}
            {!assetsLocked &&
              (stage.assets || []).map((asset) => {
                const def = getStageAssetDef(asset.assetType);
                if (!def) return null;
                const isSel = selectedAssetIds.includes(asset.id);
                const isSinglePrimary = isSel && selectedAssetIds.length === 1;
                const dims = getAssetDimensions(asset, def);
                const hw = dims.w / 2;
                const hh = dims.h / 2;
                const deg = (asset.angle * 180) / Math.PI;
                const invZ = 1 / Math.max(0.35, stageZoom);
                const startResizeHandle = (
                  e: React.PointerEvent,
                  handle: 'e' | 'w' | 's' | 'se'
                ) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  const pt = clientToWorld(e.clientX, e.clientY);
                  dragUndoPushedRef.current = false;
                  dragRef.current = {
                    kind: 'asset-resize',
                    assetId: asset.id,
                    assetHandle: handle,
                    origW: dims.w,
                    origH: dims.h,
                    origAssetX: asset.x,
                    origAssetY: asset.y,
                    origAssetAngle: asset.angle,
                    startWorldX: pt.x,
                    startWorldY: pt.y,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    startPanX: stagePan.x,
                    startPanY: stagePan.y,
                    startRot: stageRotation,
                    offsetX: 0,
                    offsetY: 0,
                  };
                };
                return (
                  <g
                    key={`asset-hit-${asset.id}`}
                    transform={`translate(${asset.x}, ${asset.y}) rotate(${deg})`}
                  >
                    <rect
                      x={-hw - 4}
                      y={-hh - 4}
                      width={hw * 2 + 8}
                      height={hh * 2 + 8}
                      rx={4}
                      fill="transparent"
                      stroke={isSel ? '#38bdf8' : 'none'}
                      strokeWidth={1.6 * invZ}
                      style={{ cursor: 'move' }}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || spaceHeldRef.current) return;
                        e.stopPropagation();
                        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                        const pt = clientToWorld(e.clientX, e.clientY);
                        setSelectedCharId(null);
                        setSelectedLightId(null);
                        setSelectedRefId(null);

                        let nextIds: string[];
                        if (e.shiftKey) {
                          if (selectedAssetIds.includes(asset.id)) {
                            if (selectedAssetIds.length > 1) {
                              setSelectedAssetIds(selectedAssetIds.filter((id) => id !== asset.id));
                              return;
                            }
                            nextIds = selectedAssetIds;
                          } else {
                            nextIds = [...selectedAssetIds, asset.id];
                            setSelectedAssetIds(nextIds);
                          }
                        } else if (selectedAssetIds.includes(asset.id)) {
                          nextIds = selectedAssetIds;
                        } else {
                          nextIds = [asset.id];
                          setSelectedAssetIds(nextIds);
                        }

                        const groupStart: Record<string, { x: number; y: number }> = {};
                        for (const a of stageLatestRef.current.assets || []) {
                          if (nextIds.includes(a.id)) {
                            groupStart[a.id] = { x: a.x, y: a.y };
                          }
                        }

                        dragUndoPushedRef.current = false;
                        dragRef.current = {
                          kind: 'asset-move',
                          assetId: asset.id,
                          assetGroupStart: groupStart,
                          startWorldX: pt.x,
                          startWorldY: pt.y,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          startPanX: stagePan.x,
                          startPanY: stagePan.y,
                          startRot: stageRotation,
                          offsetX: pt.x - asset.x,
                          offsetY: pt.y - asset.y,
                        };
                      }}
                    />
                    {/* Draggable embedded doors & windows on straight walls */}
                    {asset.assetType === 'wall-straight' &&
                      (asset.openings || []).map((op) => (
                        <rect
                          key={op.id}
                          x={op.offset - op.width * 0.5}
                          y={-15}
                          width={op.width}
                          height={30}
                          rx={4}
                          fill="transparent"
                          stroke={isSel ? 'rgba(56, 189, 248, 0.7)' : 'none'}
                          strokeWidth={1.1 * invZ}
                          strokeDasharray={`${3 * invZ} ${2 * invZ}`}
                          style={{ cursor: 'ew-resize' }}
                          onDoubleClick={(e) => {
                            if (op.kind !== 'door') return;
                            e.stopPropagation();
                            pushStageUndo();
                            const nextFlip = (((op.flipState ?? 0) + 1) % 4) as 0 | 1 | 2 | 3;
                            handleUpdateAsset(asset.id, {
                              openings: (asset.openings || []).map((o) =>
                                o.id === op.id ? { ...o, flipState: nextFlip } : o
                              ),
                            });
                          }}
                          onPointerDown={(e) => {
                            if (e.button !== 0 || spaceHeldRef.current) return;
                            e.stopPropagation();
                            (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                            setSelectedAssetId(asset.id);
                            setSelectedCharId(null);
                            setSelectedLightId(null);
                            setSelectedRefId(null);
                            dragUndoPushedRef.current = false;
                            dragRef.current = {
                              kind: 'opening-move',
                              assetId: asset.id,
                              openingId: op.id,
                              openingWidth: op.width,
                              origAssetAngle: asset.angle,
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              startPanX: stagePan.x,
                              startPanY: stagePan.y,
                              startRot: stageRotation,
                              offsetX: 0,
                              offsetY: 0,
                            };
                          }}
                        >
                          <title>
                            {op.kind === 'door'
                              ? 'Drag to slide door along wall · Double-click to flip swing'
                              : 'Drag to slide window along wall'}
                          </title>
                        </rect>
                      ))}
                    {isSinglePrimary && (
                      <>
                        {/* Rotate handle above top edge (hold Shift for 15° snap) */}
                        <line
                          x1={0}
                          y1={-hh - 4}
                          x2={0}
                          y2={-hh - 20 * invZ}
                          stroke="#38bdf8"
                          strokeWidth={1.3 * invZ}
                          style={{ pointerEvents: 'none' }}
                        />
                        <circle
                          cx={0}
                          cy={-hh - 22 * invZ}
                          r={5.5 * invZ}
                          fill="#38bdf8"
                          stroke="#141414"
                          strokeWidth={1.2 * invZ}
                          style={{ cursor: 'grab' }}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            dragUndoPushedRef.current = false;
                            dragRef.current = {
                              kind: 'asset-rotate',
                              assetId: asset.id,
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              startPanX: stagePan.x,
                              startPanY: stagePan.y,
                              startRot: stageRotation,
                              offsetX: 0,
                              offsetY: 0,
                            };
                          }}
                        />
                        {/* Right & Left procedural length-extension handles */}
                        <rect
                          x={hw + 1 * invZ}
                          y={-4.5 * invZ}
                          width={7.5 * invZ}
                          height={9 * invZ}
                          rx={2 * invZ}
                          fill="#ffffff"
                          stroke="#141414"
                          strokeWidth={1.2 * invZ}
                          style={{ cursor: 'ew-resize' }}
                          onPointerDown={(e) => startResizeHandle(e, 'e')}
                        />
                        <rect
                          x={-hw - 8.5 * invZ}
                          y={-4.5 * invZ}
                          width={7.5 * invZ}
                          height={9 * invZ}
                          rx={2 * invZ}
                          fill="#ffffff"
                          stroke="#141414"
                          strokeWidth={1.2 * invZ}
                          style={{ cursor: 'ew-resize' }}
                          onPointerDown={(e) => startResizeHandle(e, 'w')}
                        />
                        {/* Extrude new wall directly from either corner of a Straight Wall */}
                        {asset.assetType === 'wall-straight' &&
                          (['e', 'w'] as const).map((end) => {
                            const cxLocal = end === 'e' ? hw + 18 * invZ : -hw - 18 * invZ;
                            const startExtrude = (e: React.PointerEvent) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              pushStageUndo();
                              const curr = stageLatestRef.current;
                              const sign = end === 'e' ? 1 : -1;
                              const ux = Math.cos(asset.angle);
                              const uy = Math.sin(asset.angle);
                              const anchorX = asset.x + ux * hw * sign;
                              const anchorY = asset.y + uy * hw * sign;
                              const initAngle = asset.angle + Math.PI / 2;
                              const initLen = 44;
                              const newWall: StageAssetInstance = {
                                id: uuidv4(),
                                assetType: 'wall-straight',
                                x: Math.round(anchorX + Math.cos(initAngle) * initLen * 0.5),
                                y: Math.round(anchorY + Math.sin(initAngle) * initLen * 0.5),
                                angle: initAngle,
                                w: initLen,
                                h: dims.h,
                                scale: 1,
                                height: asset.height,
                                castShadow: asset.castShadow !== false,
                              };
                              onChangeStageData(sceneId, {
                                ...curr,
                                assets: [...(curr.assets || []), newWall],
                              });
                              setSelectedAssetId(newWall.id);
                              dragUndoPushedRef.current = true;
                              dragRef.current = {
                                kind: 'wall-extrude',
                                assetId: newWall.id,
                                extrudeAnchorX: anchorX,
                                extrudeAnchorY: anchorY,
                                extrudeParentAngle: asset.angle,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                startPanX: stagePan.x,
                                startPanY: stagePan.y,
                                startRot: stageRotation,
                                offsetX: 0,
                                offsetY: 0,
                              };
                            };
                            return (
                              <g
                                key={`extrude-${end}`}
                                transform={`translate(${cxLocal}, 0)`}
                                style={{ cursor: 'crosshair' }}
                                onPointerDown={startExtrude}
                              >
                                <title>Drag to extrude a new wall from this corner</title>
                                <circle
                                  cx={0}
                                  cy={0}
                                  r={6.2 * invZ}
                                  fill="#fde047"
                                  stroke="#141414"
                                  strokeWidth={1.2 * invZ}
                                />
                                <line
                                  x1={-2.8 * invZ}
                                  y1={0}
                                  x2={2.8 * invZ}
                                  y2={0}
                                  stroke="#141414"
                                  strokeWidth={1.4 * invZ}
                                  style={{ pointerEvents: 'none' }}
                                />
                                <line
                                  x1={0}
                                  y1={-2.8 * invZ}
                                  x2={0}
                                  y2={2.8 * invZ}
                                  stroke="#141414"
                                  strokeWidth={1.4 * invZ}
                                  style={{ pointerEvents: 'none' }}
                                />
                              </g>
                            );
                          })}
                        {/* Bottom depth & corner procedural resize handles (for non-wall assets) */}
                        {!def.lockDepth && (
                          <>
                            <rect
                              x={-4.5 * invZ}
                              y={hh + 1 * invZ}
                              width={9 * invZ}
                              height={7.5 * invZ}
                              rx={2 * invZ}
                              fill="#ffffff"
                              stroke="#141414"
                              strokeWidth={1.2 * invZ}
                              style={{ cursor: 'ns-resize' }}
                              onPointerDown={(e) => startResizeHandle(e, 's')}
                            />
                            <rect
                              x={hw + 0.5 * invZ}
                              y={hh + 0.5 * invZ}
                              width={8.5 * invZ}
                              height={8.5 * invZ}
                              rx={2 * invZ}
                              fill="#38bdf8"
                              stroke="#141414"
                              strokeWidth={1.2 * invZ}
                              style={{ cursor: 'nwse-resize' }}
                              onPointerDown={(e) => startResizeHandle(e, 'se')}
                            />
                          </>
                        )}
                      </>
                    )}
                  </g>
                );
              })}

            {/* 0c. Multi-Selected World Pieces Group Bounding Box + Rotate Handle */}
            {!assetsLocked &&
              selectedAssetIds.length > 1 &&
              (() => {
                const picked = (stage.assets || []).filter((a) => selectedAssetIds.includes(a.id));
                if (picked.length < 2) return null;
                let minX = Infinity;
                let minY = Infinity;
                let maxX = -Infinity;
                let maxY = -Infinity;
                for (const a of picked) {
                  const def = getStageAssetDef(a.assetType);
                  const { w, h } = getAssetDimensions(a, def);
                  const hw = w * 0.5;
                  const hh = h * 0.5;
                  const cos = Math.abs(Math.cos(a.angle));
                  const sin = Math.abs(Math.sin(a.angle));
                  const ex = hw * cos + hh * sin;
                  const ey = hw * sin + hh * cos;
                  if (a.x - ex < minX) minX = a.x - ex;
                  if (a.x + ex > maxX) maxX = a.x + ex;
                  if (a.y - ey < minY) minY = a.y - ey;
                  if (a.y + ey > maxY) maxY = a.y + ey;
                }
                const pad = 8;
                const gx = minX - pad;
                const gy = minY - pad;
                const gw = Math.max(20, maxX - minX + pad * 2);
                const gh = Math.max(20, maxY - minY + pad * 2);
                const cx = (minX + maxX) * 0.5;
                const cy = (minY + maxY) * 0.5;
                const invZ = 1 / Math.max(0.35, stageZoom);
                return (
                  <g>
                    <rect
                      x={gx}
                      y={gy}
                      width={gw}
                      height={gh}
                      rx={4 * invZ}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={1.3 * invZ}
                      strokeDasharray={`${5 * invZ} ${3 * invZ}`}
                      style={{ pointerEvents: 'none' }}
                    />
                    <line
                      x1={cx}
                      y1={gy}
                      x2={cx}
                      y2={gy - 20 * invZ}
                      stroke="#38bdf8"
                      strokeWidth={1.4 * invZ}
                      style={{ pointerEvents: 'none' }}
                    />
                    <circle
                      cx={cx}
                      cy={gy - 22 * invZ}
                      r={6 * invZ}
                      fill="#38bdf8"
                      stroke="#141414"
                      strokeWidth={1.3 * invZ}
                      style={{ cursor: 'grab' }}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                        const pt = clientToWorld(e.clientX, e.clientY);
                        const startPoses: Record<string, { x: number; y: number; angle: number }> = {};
                        for (const a of picked) {
                          startPoses[a.id] = { x: a.x, y: a.y, angle: a.angle };
                        }
                        dragUndoPushedRef.current = false;
                        dragRef.current = {
                          kind: 'asset-group-rotate',
                          groupCenter: { x: cx, y: cy },
                          groupStartPoses: startPoses,
                          startAngle: Math.atan2(pt.y - cy, pt.x - cx),
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          startPanX: stagePan.x,
                          startPanY: stagePan.y,
                          startRot: stageRotation,
                          offsetX: 0,
                          offsetY: 0,
                        };
                      }}
                    >
                      <title>Drag to rotate all selected set pieces (hold Shift for 15° snap)</title>
                    </circle>
                  </g>
                );
              })()}

            {/* 1. Reference Images (with keyed propOffsets applied) */}
            {(stage.referenceImages || []).map((r) => {
              const isSel = selectedRefId === r.id;
              const rOff = keyframe.propOffsets[r.id] || { dx: 0, dy: 0 };
              return (
                <g
                  key={r.id}
                  transform={`translate(${r.x + rOff.dx}, ${r.y + rOff.dy}) rotate(${r.rotation})`}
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
                  {/* Subtle center grab indicator only when selected (click center of ref image anytime to move it) */}
                  {isSel && (
                    <circle
                      cx={0}
                      cy={0}
                      r={6 / Math.max(0.35, stageZoom)}
                      fill="#38bdf8"
                      stroke="#141414"
                      strokeWidth={1.2 / Math.max(0.35, stageZoom)}
                      opacity={0.95}
                      style={{ cursor: 'move' }}
                    />
                  )}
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

            {/* 3. Legacy shadow-casting walls (backwards compatibility) */}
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

            {/* 4. Previous Panel Ghost Camera, Grey Camera Motion Path & Character Motion Paths */}
            {prevKeyframe && (
              <g>
                {renderCamera(prevKeyframe.camera, true)}

                {/* Camera Motion Path in neutral grey (#d4d4d4) — ONLY if both camera keys are in the same shot! */}
                {showMotionPaths &&
                  cameraHasSameShotPrevKey &&
                  (() => {
                    const pCam = prevKeyframe.camera;
                    const cCam = keyframe.camera;
                    const camDist = Math.hypot(cCam.x - pCam.x, cCam.y - pCam.y);
                    if (camDist <= 8) return null;
                    const isLongCam = camDist > THREE_CHAR_WIDTH;
                    const storedCam = stage.keyframes[currentPanel.id]?.cameraPath;
                    const camInterior = isLongCam
                      ? storedCam && storedCam.length === 3
                        ? storedCam
                        : defaultInteriorSplinePoints(pCam, cCam)
                      : [];
                    const sampledCam = isLongCam
                      ? sampleCatmullRom(
                          [
                            { x: pCam.x, y: pCam.y },
                            camInterior[0],
                            camInterior[1],
                            camInterior[2],
                            { x: cCam.x, y: cCam.y },
                          ],
                          14
                        )
                      : [
                          { x: pCam.x, y: pCam.y },
                          { x: cCam.x, y: cCam.y },
                        ];
                    const camArrows = computePathArrows(sampledCam, 66);
                    return (
                      <g>
                        <path
                          d={smoothPathD(sampledCam, false)}
                          fill="none"
                          stroke="#d4d4d4"
                          strokeWidth={2}
                          strokeDasharray="6 5"
                          strokeLinecap="round"
                          opacity={0.85}
                          style={{ pointerEvents: 'none' }}
                        />
                        {camArrows.map((ar, idx) => (
                          <g
                            key={idx}
                            transform={`translate(${ar.x}, ${ar.y}) rotate(${ar.angleDeg})`}
                            style={{ pointerEvents: 'none' }}
                          >
                            <polyline
                              points="-5,-4.5 2.5,0 -5,4.5"
                              fill="none"
                              stroke="#d4d4d4"
                              strokeWidth={2.2}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              opacity={0.92}
                            />
                          </g>
                        ))}
                        {isLongCam &&
                          camInterior.map((cp, cpIdx) => {
                            const cpKey = `__camera__:${cpIdx}`;
                            const isHot =
                              hoveredPathCp === cpKey ||
                              (dragRef.current?.kind === 'path-cp' &&
                                dragRef.current.charId === '__camera__' &&
                                dragRef.current.pathCpIdx === cpIdx);
                            return (
                              <circle
                                key={cpIdx}
                                cx={cp.x}
                                cy={cp.y}
                                r={5.5 / Math.max(0.45, Math.min(1.4, stageZoom))}
                                fill="#ffffff"
                                stroke="#a3a3a3"
                                strokeWidth={2 / Math.max(0.45, Math.min(1.4, stageZoom))}
                                opacity={isHot ? 0.95 : 0.28}
                                onPointerEnter={() => setHoveredPathCp(cpKey)}
                                onPointerLeave={() =>
                                  setHoveredPathCp((cur) => (cur === cpKey ? null : cur))
                                }
                                style={{ cursor: 'grab', transition: 'opacity 140ms ease' }}
                              />
                            );
                          })}
                      </g>
                    );
                  })()}

                {stage.characters.map((c) => {
                  const pPos = prevKeyframe.characters[c.id];
                  const cPos = keyframe.characters[c.id];
                  if (!pPos) return null;
                  const actorColor = getCharacterColor(c.name, characterColors) || c.color;
                  const dist = cPos ? Math.hypot(cPos.x - pPos.x, cPos.y - pPos.y) : 0;
                  const moved = Boolean(cPos && dist > 8);
                  const isLongSpline = moved && dist > THREE_CHAR_WIDTH;

                  let sampledPath: { x: number; y: number }[] = [];
                  let interiorPts: { x: number; y: number }[] = [];
                  if (showMotionPaths && moved && cPos) {
                    if (isLongSpline) {
                      const stored = stage.keyframes[currentPanel.id]?.characterPaths?.[c.id];
                      interiorPts =
                        stored && stored.length === 3
                          ? stored
                          : defaultInteriorSplinePoints(pPos, cPos);
                      const ctrl5 = [
                        { x: pPos.x, y: pPos.y },
                        interiorPts[0],
                        interiorPts[1],
                        interiorPts[2],
                        { x: cPos.x, y: cPos.y },
                      ];
                      sampledPath = sampleCatmullRom(ctrl5, 14);
                    } else {
                      sampledPath = [
                        { x: pPos.x, y: pPos.y },
                        { x: cPos.x, y: cPos.y },
                      ];
                    }
                  }
                  const arrows = sampledPath.length >= 2 ? computePathArrows(sampledPath, 66) : [];

                  return (
                    <g key={`ghost-${c.id}`}>
                      {/* Ghost ring at previous position */}
                      <circle
                        cx={pPos.x}
                        cy={pPos.y}
                        r={11}
                        fill="none"
                        stroke={actorColor}
                        strokeWidth={1.5}
                        strokeDasharray="3 3"
                        opacity={0.38}
                        style={{ pointerEvents: 'none' }}
                      />

                      {/* Dotted arrow motion path (with occasional directional arrowheads!) */}
                      {showMotionPaths && sampledPath.length >= 2 && (
                        <g>
                          <path
                            d={smoothPathD(sampledPath, false)}
                            fill="none"
                            stroke={actorColor}
                            strokeWidth={2}
                            strokeDasharray="6 5"
                            strokeLinecap="round"
                            opacity={0.88}
                            style={{ pointerEvents: 'none' }}
                          />
                          {arrows.map((ar, idx) => (
                            <g
                              key={idx}
                              transform={`translate(${ar.x}, ${ar.y}) rotate(${ar.angleDeg})`}
                              style={{ pointerEvents: 'none' }}
                            >
                              <polyline
                                points="-5,-4.5 2.5,0 -5,4.5"
                                fill="none"
                                stroke={actorColor}
                                strokeWidth={2.2}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                opacity={0.95}
                              />
                            </g>
                          ))}
                          {/* 3 draggable fading interior control points (P1, P2, P3) of the 5-point spline */}
                          {isLongSpline &&
                            interiorPts.map((cp, cpIdx) => {
                              const cpKey = `${c.id}:${cpIdx}`;
                              const isHot =
                                hoveredPathCp === cpKey ||
                                selectedCharId === c.id ||
                                (dragRef.current?.kind === 'path-cp' &&
                                  dragRef.current.charId === c.id &&
                                  dragRef.current.pathCpIdx === cpIdx);
                              return (
                                <circle
                                  key={cpIdx}
                                  cx={cp.x}
                                  cy={cp.y}
                                  r={5.5 / Math.max(0.45, Math.min(1.4, stageZoom))}
                                  fill="#ffffff"
                                  stroke={actorColor}
                                  strokeWidth={2.2 / Math.max(0.45, Math.min(1.4, stageZoom))}
                                  opacity={isHot ? 0.95 : 0.28}
                                  onPointerEnter={() => setHoveredPathCp(cpKey)}
                                  onPointerLeave={() =>
                                    setHoveredPathCp((cur) => (cur === cpKey ? null : cur))
                                  }
                                  style={{ cursor: 'grab', transition: 'opacity 140ms ease' }}
                                />
                              );
                            })}
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* 5. Active Camera + Fading Infinite FOV Cone */}
            {renderCamera(keyframe.camera, false)}

            {/* 5b. Live Wall Corner / Door-Window Embed Snap Indicator */}
            {lassoSelectPts.length >= 2 && (
              <polygon
                points={lassoSelectPts.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="rgba(56, 189, 248, 0.14)"
                stroke="#38bdf8"
                strokeWidth={1.6 / Math.max(0.35, stageZoom)}
                strokeDasharray={`${5 / Math.max(0.35, stageZoom)} ${4 / Math.max(0.35, stageZoom)}`}
                style={{ pointerEvents: 'none' }}
              />
            )}
            {snapIndicator && (
              <g style={{ pointerEvents: 'none' }}>
                <circle
                  cx={snapIndicator.x}
                  cy={snapIndicator.y}
                  r={11 / Math.max(0.35, stageZoom)}
                  fill={snapIndicator.kind === 'embed' ? 'rgba(56, 189, 248, 0.25)' : 'rgba(250, 204, 21, 0.28)'}
                  stroke={snapIndicator.kind === 'embed' ? '#38bdf8' : '#fde047'}
                  strokeWidth={1.8 / Math.max(0.35, stageZoom)}
                />
                <circle
                  cx={snapIndicator.x}
                  cy={snapIndicator.y}
                  r={3.5 / Math.max(0.35, stageZoom)}
                  fill={snapIndicator.kind === 'embed' ? '#38bdf8' : '#fde047'}
                />
              </g>
            )}

            {/* 6. Scene Lights (minimal glowing point when unselected; full fixture icon + aim handle when selected) */}
            {(stage.lights || []).map((l) => {
              const pose = keyframe.lights?.[l.id] || { x: 0, y: -110, angle: Math.PI / 2 };
              const isSel = selectedLightId === l.id;
              const deg = (pose.angle * 180) / Math.PI;
              const aimX = pose.x + Math.cos(pose.angle) * 56;
              const aimY = pose.y + Math.sin(pose.angle) * 56;
              const areaHalfW = Math.max(5, (l.width ?? 140) * 0.5);
              if (!isSel) {
                return (
                  <g
                    key={l.id}
                    transform={`translate(${pose.x}, ${pose.y})`}
                    style={{ cursor: 'grab' }}
                  >
                    <circle r={9} fill={l.color} fillOpacity={0.22} />
                    <circle r={5.5} fill={l.color} stroke="#141414" strokeWidth={1.3} />
                  </g>
                );
              }
              return (
                <g key={l.id}>
                  {isSel && (l.kind === 'cone' || l.kind === 'area') && (
                    <>
                      {l.isRimOnly && l.kind === 'cone' && (
                        (() => {
                          const halfC = (l.coneAngle ?? (42 * Math.PI) / 180) * 0.5;
                          const guideLen = Math.min(l.radius * 1.5, 520);
                          const lx1 = pose.x + Math.cos(pose.angle - halfC) * guideLen;
                          const ly1 = pose.y + Math.sin(pose.angle - halfC) * guideLen;
                          const rx1 = pose.x + Math.cos(pose.angle + halfC) * guideLen;
                          const ry1 = pose.y + Math.sin(pose.angle + halfC) * guideLen;
                          return (
                            <path
                              d={`M ${lx1} ${ly1} L ${pose.x} ${pose.y} L ${rx1} ${ry1}`}
                              fill="none"
                              stroke={l.color}
                              strokeWidth={1}
                              strokeDasharray="4 4"
                              opacity={0.45}
                              style={{ pointerEvents: 'none' }}
                            />
                          );
                        })()
                      )}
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
                      {(l.sourceSize ?? 8) > 16 && (
                        <circle
                          r={Math.min(60, (l.sourceSize ?? 8) * 0.5)}
                          fill={l.color}
                          fillOpacity={0.14}
                          stroke={l.color}
                          strokeWidth={1}
                          strokeDasharray="3 3"
                          opacity={0.7}
                        />
                      )}
                      <circle r={11} fill="rgba(20,20,20,0.72)" stroke={l.color} strokeWidth={2} />
                      <circle r={5} fill={l.color} />
                    </g>
                  ) : l.kind === 'area' ? (
                    <g transform={`translate(${pose.x}, ${pose.y}) rotate(${deg})`} style={{ cursor: 'grab' }}>
                      <rect
                        x={-5}
                        y={-areaHalfW}
                        width={10}
                        height={areaHalfW * 2}
                        rx={2}
                        fill="#1f1f1f"
                        stroke={l.color}
                        strokeWidth={2}
                      />
                      <line
                        x1={5}
                        y1={-areaHalfW + 2}
                        x2={5}
                        y2={areaHalfW - 2}
                        stroke={l.color}
                        strokeWidth={3}
                      />
                    </g>
                  ) : l.isRimOnly ? (
                    /* Rim / Backlight icon: little circle with a bright rim crescent + bar */
                    <g transform={`translate(${pose.x}, ${pose.y}) rotate(${deg})`} style={{ cursor: 'grab' }}>
                      <rect
                        x={-11}
                        y={-10}
                        width={4}
                        height={20}
                        rx={1.4}
                        fill={l.color}
                        stroke="#141414"
                        strokeWidth={1.3}
                      />
                      <circle cx={4} cy={0} r={7} fill="#262626" stroke="#141414" strokeWidth={1.5} />
                      <path
                        d="M 2 -6.7 A 7 7 0 0 0 2 6.7"
                        fill="none"
                        stroke={l.color}
                        strokeWidth={2.6}
                        strokeLinecap="round"
                        opacity={0.85}
                      />
                      <path
                        d="M 0.5 -5.2 A 7 7 0 0 0 0.5 5.2"
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth={1.3}
                        strokeLinecap="round"
                      />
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

            {/* 7. Scene Characters (with directional key & rim lighting approximation; rotate handle hidden unless selected) */}
            {(() => {
              const activeLightEntries = (stage.lights || []).map((light) => ({
                light,
                pose: keyframe.lights[light.id] || { x: 0, y: -110, angle: Math.PI / 2 },
              }));
              const offsetShadowProps =
                activeLightEntries.length > 0
                  ? (stage.mapElements || []).map((el) => {
                      const off = keyframe.propOffsets[el.id];
                      return off ? offsetVectorElement(el, off.dx, off.dy) : el;
                    })
                  : [];

              return stage.characters.map((c) => {
                const pos = keyframe.characters[c.id] || { x: 0, y: 0, angle: Math.PI / 2 };
                const deg = (pos.angle * 180) / Math.PI;
                const aimX = pos.x + Math.cos(pos.angle) * 26;
                const aimY = pos.y + Math.sin(pos.angle) * 26;
                const isSelected = selectedCharId === c.id;
                const actorColor = getCharacterColor(c.name, characterColors) || c.color;
                const lighting = computeActorLighting(
                  pos,
                  activeLightEntries,
                  stage.walls || [],
                  offsetShadowProps,
                  stage.assets || []
                );
                const keyGradId = `actor-key-${c.id}`;
                const rimGradId = `actor-rim-${c.id}`;
                const keyAngleLocal = lighting.keyLight ? lighting.keyLight.angleRad - pos.angle : 0;
                const rimAngleLocal = lighting.rimLight ? lighting.rimLight.angleRad - pos.angle : 0;
                const kx1 = 50 + Math.cos(keyAngleLocal) * 52;
                const ky1 = 50 + Math.sin(keyAngleLocal) * 52;
                const kx2 = 50 - Math.cos(keyAngleLocal) * 52;
                const ky2 = 50 - Math.sin(keyAngleLocal) * 52;
                const rx1 = 50 + Math.cos(rimAngleLocal) * 52;
                const ry1 = 50 + Math.sin(rimAngleLocal) * 52;
                const rx2 = 50 - Math.cos(rimAngleLocal) * 20;
                const ry2 = 50 - Math.sin(rimAngleLocal) * 20;

                return (
                  <g key={c.id}>
                    {lighting.hasLights && (
                      <defs>
                        {lighting.keyLight && (
                          <linearGradient
                            id={keyGradId}
                            x1={`${kx1.toFixed(1)}%`}
                            y1={`${ky1.toFixed(1)}%`}
                            x2={`${kx2.toFixed(1)}%`}
                            y2={`${ky2.toFixed(1)}%`}
                          >
                            <stop
                              offset="0%"
                              stopColor={lighting.keyLight.color}
                              stopOpacity={Math.min(0.68, lighting.keyLight.strength * 0.72)}
                            />
                            <stop offset="46%" stopColor="#000000" stopOpacity={0} />
                            <stop
                              offset="100%"
                              stopColor="#000000"
                              stopOpacity={Math.min(0.72, 0.44 + (1 - Math.min(1, lighting.totalLight)) * 0.28)}
                            />
                          </linearGradient>
                        )}
                        {lighting.rimLight && (
                          <linearGradient
                            id={rimGradId}
                            x1={`${rx1.toFixed(1)}%`}
                            y1={`${ry1.toFixed(1)}%`}
                            x2={`${rx2.toFixed(1)}%`}
                            y2={`${ry2.toFixed(1)}%`}
                          >
                            <stop
                              offset="0%"
                              stopColor={lighting.rimLight.color}
                              stopOpacity={Math.min(0.72, lighting.rimLight.strength * 0.75)}
                            />
                            <stop offset="45%" stopColor={lighting.rimLight.color} stopOpacity={0} />
                          </linearGradient>
                        )}
                      </defs>
                    )}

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
                      {lighting.hasLights && (
                        <>
                          <ellipse
                            cx={0}
                            cy={0}
                            rx={9.2}
                            ry={16.2}
                            fill={lighting.keyLight ? `url(#${keyGradId})` : 'rgba(0,0,0,0.52)'}
                            style={{ pointerEvents: 'none' }}
                          />
                          {lighting.rimLight && !lighting.rimLight.brightEdge && (
                            <ellipse
                              cx={0}
                              cy={0}
                              rx={9.2}
                              ry={16.2}
                              fill={`url(#${rimGradId})`}
                              style={{ pointerEvents: 'none' }}
                            />
                          )}
                          {lighting.rimLight?.brightEdge &&
                            (() => {
                              const s = Math.max(0, Math.min(1, lighting.rimLight.strength));
                              const span = 0.65 + 0.35 * s;
                              return (
                                <>
                                  <path
                                    d={rimArcPath(0, 0, 10.1, 17.1, rimAngleLocal, 1.55 * span)}
                                    fill="none"
                                    stroke={lighting.rimLight.color}
                                    strokeWidth={4.2}
                                    strokeLinecap="round"
                                    opacity={Math.min(1, s * 0.42)}
                                    style={{ pointerEvents: 'none' }}
                                  />
                                  <path
                                    d={rimArcPath(0, 0, 10.2, 17.2, rimAngleLocal, 1.08 * span)}
                                    fill="none"
                                    stroke={lighting.rimLight.color}
                                    strokeWidth={2.6}
                                    strokeLinecap="round"
                                    opacity={Math.min(1, s * 0.86)}
                                    style={{ pointerEvents: 'none' }}
                                  />
                                  <path
                                    d={rimArcPath(0, 0, 10.35, 17.35, rimAngleLocal, 0.6 * span)}
                                    fill="none"
                                    stroke="#ffffff"
                                    strokeWidth={1.5}
                                    strokeLinecap="round"
                                    opacity={Math.min(1, s * 1.0)}
                                    style={{ pointerEvents: 'none' }}
                                  />
                                </>
                              );
                            })()}
                        </>
                      )}
                      <polygon points="10,-4 17,0 10,4" fill={actorColor} />
                      <circle cx={1} cy={0} r={7.5} fill={actorColor} stroke="#141414" strokeWidth={1.5} />
                      {lighting.hasLights && (
                        <>
                          <circle
                            cx={1}
                            cy={0}
                            r={6.9}
                            fill={lighting.keyLight ? `url(#${keyGradId})` : 'rgba(0,0,0,0.52)'}
                            style={{ pointerEvents: 'none' }}
                          />
                          {lighting.rimLight && !lighting.rimLight.brightEdge && (
                            <circle
                              cx={1}
                              cy={0}
                              r={6.9}
                              fill={`url(#${rimGradId})`}
                              style={{ pointerEvents: 'none' }}
                            />
                          )}
                          {lighting.rimLight?.brightEdge &&
                            (() => {
                              const s = Math.max(0, Math.min(1, lighting.rimLight.strength));
                              const span = 0.65 + 0.35 * s;
                              return (
                                <>
                                  <path
                                    d={rimArcPath(1, 0, 7.0, 7.0, rimAngleLocal, 1.6 * span)}
                                    fill="none"
                                    stroke={lighting.rimLight.color}
                                    strokeWidth={3.8}
                                    strokeLinecap="round"
                                    opacity={Math.min(1, s * 0.44)}
                                    style={{ pointerEvents: 'none' }}
                                  />
                                  <path
                                    d={rimArcPath(1, 0, 7.2, 7.2, rimAngleLocal, 1.12 * span)}
                                    fill="none"
                                    stroke={lighting.rimLight.color}
                                    strokeWidth={2.4}
                                    strokeLinecap="round"
                                    opacity={Math.min(1, s * 0.88)}
                                    style={{ pointerEvents: 'none' }}
                                  />
                                  <path
                                    d={rimArcPath(1, 0, 7.4, 7.4, rimAngleLocal, 0.65 * span)}
                                    fill="none"
                                    stroke="#ffffff"
                                    strokeWidth={1.45}
                                    strokeLinecap="round"
                                    opacity={Math.min(1, s * 1.0)}
                                    style={{ pointerEvents: 'none' }}
                                  />
                                </>
                              );
                            })()}
                        </>
                      )}
                    </g>
                    <g
                      transform={`translate(${pos.x}, ${pos.y}) rotate(${-stageRotation})`}
                      style={{ pointerEvents: 'none' }}
                    >
                      <text
                        x={0}
                        y={-22}
                        textAnchor="middle"
                        fill={actorColor}
                        fontSize={10}
                        fontWeight={700}
                        fontFamily="'Courier New', Courier, monospace"
                        style={{ textShadow: '0 1px 2px rgba(0, 0, 0, 0.65)' }}
                      >
                        {c.name}
                      </text>
                    </g>
                  </g>
                );
              });
            })()}

            {/* 8. Per-Scene Map Crop Box (defaults to square around all objects; dims outside by 20%) */}
            {effectiveCropBox && (
              <g style={{ pointerEvents: 'none' }}>
                <path
                  fillRule="evenodd"
                  fill={editingCrop ? 'rgba(0, 0, 0, 0.36)' : 'rgba(0, 0, 0, 0.20)'}
                  d={`M -20000 -20000 H 20000 V 20000 H -20000 Z M ${effectiveCropBox.x} ${
                    effectiveCropBox.y
                  } H ${effectiveCropBox.x + effectiveCropBox.width} V ${
                    effectiveCropBox.y + effectiveCropBox.height
                  } H ${effectiveCropBox.x} Z`}
                />
                <rect
                  x={effectiveCropBox.x}
                  y={effectiveCropBox.y}
                  width={effectiveCropBox.width}
                  height={effectiveCropBox.height}
                  fill="none"
                  stroke={editingCrop ? '#fde047' : 'rgba(255, 255, 255, 0.35)'}
                  strokeWidth={(editingCrop ? 2 : 1) / Math.max(0.25, stageZoom)}
                  strokeDasharray={editingCrop ? '6 4' : '4 4'}
                />
                {editingCrop &&
                  (() => {
                    const invZ = 1 / Math.max(0.35, stageZoom);
                    const longLen = 26 * invZ;
                    const thick = 7 * invZ;
                    const midX = effectiveCropBox.x + effectiveCropBox.width * 0.5;
                    const midY = effectiveCropBox.y + effectiveCropBox.height * 0.5;
                    const edges: {
                      key: 'n' | 's' | 'w' | 'e';
                      x: number;
                      y: number;
                      w: number;
                      h: number;
                      cursor: string;
                    }[] = [
                      {
                        key: 'n',
                        x: midX - longLen * 0.5,
                        y: effectiveCropBox.y - thick * 0.5,
                        w: longLen,
                        h: thick,
                        cursor: 'ns-resize',
                      },
                      {
                        key: 's',
                        x: midX - longLen * 0.5,
                        y: effectiveCropBox.y + effectiveCropBox.height - thick * 0.5,
                        w: longLen,
                        h: thick,
                        cursor: 'ns-resize',
                      },
                      {
                        key: 'w',
                        x: effectiveCropBox.x - thick * 0.5,
                        y: midY - longLen * 0.5,
                        w: thick,
                        h: longLen,
                        cursor: 'ew-resize',
                      },
                      {
                        key: 'e',
                        x: effectiveCropBox.x + effectiveCropBox.width - thick * 0.5,
                        y: midY - longLen * 0.5,
                        w: thick,
                        h: longLen,
                        cursor: 'ew-resize',
                      },
                    ];
                    return edges.map((ed) => (
                      <rect
                        key={ed.key}
                        x={ed.x}
                        y={ed.y}
                        width={ed.w}
                        height={ed.h}
                        rx={3 * invZ}
                        fill="#fde047"
                        stroke="#141414"
                        strokeWidth={1.5 * invZ}
                        style={{ cursor: ed.cursor }}
                      />
                    ));
                  })()}
              </g>
            )}

            {/* 9. Radial Light Pie Menu (double-click any light: outer color wheel + inner XY scrub for Brightness & Height) */}
            {pieLightId &&
              (() => {
                const pLight = (stage.lights || []).find((l) => l.id === pieLightId);
                if (!pLight) return null;
                const pPose = keyframe.lights?.[pLight.id] || { x: 0, y: -110, angle: Math.PI / 2 };
                const invZ = 1 / Math.max(0.4, stageZoom);
                const innerR = 44 * invZ;
                const outerR = 78 * invZ;
                const padR = 40 * invZ;
                const n = LIGHT_PIE_COLORS.length;
                const step = (Math.PI * 2) / n;
                const gap = 0.035;
                // Map current intensity (0.1..1.5) -> [-1..1] X and height (0.15..2.4) -> [1..-1] Y inside scrub pad
                const dotX = (((pLight.intensity - 0.1) / 1.4) * 2 - 1) * (padR * 0.62);
                const dotY = (1 - ((pLight.height - 0.15) / 2.25) * 2) * (padR * 0.62);
                return (
                  <g transform={`translate(${pPose.x}, ${pPose.y})`}>
                    {/* Soft backdrop shadow */}
                    <circle
                      cx={0}
                      cy={0}
                      r={outerR + 4 * invZ}
                      fill="rgba(16, 16, 16, 0.72)"
                      stroke="rgba(255,255,255,0.12)"
                      strokeWidth={1.2 * invZ}
                    />
                    {/* Outer Color Wheel Wedges */}
                    {LIGHT_PIE_COLORS.map((col, idx) => {
                      const a0 = -Math.PI / 2 + idx * step + gap * 0.5;
                      const a1 = -Math.PI / 2 + (idx + 1) * step - gap * 0.5;
                      const isCur = pLight.color.toLowerCase() === col.toLowerCase();
                      return (
                        <path
                          key={col}
                          d={annularWedgePath(innerR, isCur ? outerR + 3 * invZ : outerR, a0, a1)}
                          fill={col}
                          stroke={isCur ? '#ffffff' : '#181818'}
                          strokeWidth={(isCur ? 2 : 1.2) * invZ}
                          style={{ cursor: 'pointer' }}
                        />
                      );
                    })}
                    {/* Inner 2D Scrub Pad: Left/Right = Brightness, Up/Down = Height */}
                    <circle
                      cx={0}
                      cy={0}
                      r={padR}
                      fill="rgba(24, 24, 24, 0.92)"
                      stroke="rgba(255,255,255,0.18)"
                      strokeWidth={1.1 * invZ}
                      style={{ cursor: 'move' }}
                    />
                    {/* Crosshair axes */}
                    <line
                      x1={-padR * 0.78}
                      y1={0}
                      x2={padR * 0.78}
                      y2={0}
                      stroke="rgba(255,255,255,0.18)"
                      strokeWidth={1 * invZ}
                      style={{ pointerEvents: 'none' }}
                    />
                    <line
                      x1={0}
                      y1={-padR * 0.78}
                      x2={0}
                      y2={padR * 0.78}
                      stroke="rgba(255,255,255,0.18)"
                      strokeWidth={1 * invZ}
                      style={{ pointerEvents: 'none' }}
                    />
                    {/* Micro axis hints */}
                    <text
                      x={0}
                      y={-padR * 0.62}
                      textAnchor="middle"
                      fontSize={7.5 * invZ}
                      fontWeight={700}
                      fill="#a3a3a3"
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      ↑ HI
                    </text>
                    <text
                      x={0}
                      y={padR * 0.78}
                      textAnchor="middle"
                      fontSize={7.5 * invZ}
                      fontWeight={700}
                      fill="#a3a3a3"
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      ↓ LO
                    </text>
                    <text
                      x={-padR * 0.76}
                      y={2.5 * invZ}
                      textAnchor="start"
                      fontSize={7 * invZ}
                      fontWeight={700}
                      fill="#a3a3a3"
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      -
                    </text>
                    <text
                      x={padR * 0.76}
                      y={2.5 * invZ}
                      textAnchor="end"
                      fontSize={7 * invZ}
                      fontWeight={700}
                      fill="#a3a3a3"
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      +
                    </text>
                    {/* Live (Brightness, Height) indicator dot */}
                    <circle
                      cx={dotX}
                      cy={dotY}
                      r={5 * invZ}
                      fill={pLight.color}
                      stroke="#141414"
                      strokeWidth={1.4 * invZ}
                      style={{ pointerEvents: 'none' }}
                    />
                    {/* Live numeric readout pill below wheel */}
                    <rect
                      x={-54 * invZ}
                      y={outerR + 8 * invZ}
                      width={108 * invZ}
                      height={18 * invZ}
                      rx={5 * invZ}
                      fill="rgba(20, 20, 20, 0.9)"
                      stroke="rgba(255,255,255,0.16)"
                      strokeWidth={1 * invZ}
                      style={{ pointerEvents: 'none' }}
                    />
                    <text
                      x={0}
                      y={outerR + 20 * invZ}
                      textAnchor="middle"
                      fontSize={9 * invZ}
                      fontWeight={700}
                      fill="#e5e5e5"
                      style={{ pointerEvents: 'none', userSelect: 'none', fontFamily: 'monospace' }}
                    >
                      {`B ${Math.round(pLight.intensity * 100)}% · H ${pLight.height.toFixed(2)}`}
                    </text>
                  </g>
                );
              })()}
          </g>
        </svg>
      </div>

      {/* Mini Scene Keyframe Timeline (panel ticks + movable & deletable CAM / CHAR / PROP keys) */}
      <div
        style={{
          background: '#202020',
          borderTop: '1px solid rgba(255,255,255,0.1)',
          padding: '5px 8px 6px',
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
        }}
        onPointerUp={() => {
          if (draggingTimelineKey) {
            handleMoveTimelineKey(
              draggingTimelineKey.track,
              draggingTimelineKey.fromPanelId,
              draggingTimelineKey.hoverPanelId
            );
            setDraggingTimelineKey(null);
          }
        }}
        onPointerLeave={() => {
          if (draggingTimelineKey) setDraggingTimelineKey(null);
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: 9.5,
            color: '#9a9a9a',
          }}
        >
          <span
            className="font-script"
            title={sceneLabel}
            style={{
              fontWeight: 700,
              letterSpacing: '0.04em',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            SCENE TIMELINE — <span style={{ color: '#e5e5e5' }}>{sceneLabel}</span>{' '}
            <span style={{ color: '#8a8a8a', fontWeight: 500 }}>
              ({scenePanels.length} panel{scenePanels.length === 1 ? '' : 's'})
            </span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {timelineSelectedIds.size >= 2 && onGroupShotPanels && (
              <button
                type="button"
                className="ss-btn ss-btn-active"
                style={{ fontSize: 9.5, padding: '1px 6px', color: '#fde047' }}
                onClick={() => {
                  const orderedIds = scenePanels
                    .filter((p) => timelineSelectedIds.has(p.id))
                    .map((p) => p.id);
                  if (orderedIds.length >= 2) {
                    onGroupShotPanels(orderedIds);
                    setTimelineSelectedIds(new Set());
                  }
                }}
                title="Group Shift-selected frames into one camera shot (enables camera motion paths between keys)"
              >
                Group as Shot ({timelineSelectedIds.size})
              </button>
            )}
            {timelineSelectedIds.size >= 1 &&
              onUngroupShotPanels &&
              scenePanels.some((p) => timelineSelectedIds.has(p.id) && Boolean(p.shotId)) && (
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 9.5, padding: '1px 6px' }}
                  onClick={() => {
                    onUngroupShotPanels(Array.from(timelineSelectedIds));
                    setTimelineSelectedIds(new Set());
                  }}
                  title="Remove selected frames from their shot group"
                >
                  Ungroup
                </button>
              )}
            {selectedTimelineKey && (
              <button
                type="button"
                className="ss-btn"
                style={{ fontSize: 9.5, padding: '1px 6px', color: '#f87171' }}
                onClick={() =>
                  handleDeleteTimelineKey(selectedTimelineKey.track, selectedTimelineKey.panelId)
                }
                title="Delete selected keyframe (or press Delete / right-click key)"
              >
                <Trash2 size={10} /> Delete Key
              </button>
            )}
            <span style={{ fontSize: 9, color: '#7a7a7a' }}>
              Shift+click ticks to group as shot · Drag ◆ · Right-click ◆ to delete
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'stretch', gap: 4 }}>
          {/* Track Labels */}
          <div
            className="font-script"
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              width: 34,
              flexShrink: 0,
              paddingTop: 13,
              fontSize: 8.5,
              fontWeight: 700,
              lineHeight: '14px',
            }}
          >
            <span style={{ color: '#38bdf8' }}>CAM</span>
            <span style={{ color: '#fbbf24' }}>CHAR</span>
            <span style={{ color: '#4ade80' }}>PROP</span>
          </div>

          {/* Scrollable Panel Tick Grid */}
          <div
            ref={timelineScrollRef}
            onPointerDown={() => {
              // Cancel any programmatic scroll ease if the user grabs the scrollbar or touches to scroll
              timelineScrollTargetRef.current = null;
              if (timelineScrollRafRef.current !== null) {
                window.cancelAnimationFrame(timelineScrollRafRef.current);
                timelineScrollRafRef.current = null;
              }
            }}
            style={{
              flex: 1,
              overflowX: 'auto',
              display: 'flex',
              alignItems: 'stretch',
              background: '#171717',
              borderRadius: 5,
              border: '1px solid rgba(255,255,255,0.07)',
              padding: '2px 4px',
              WebkitOverflowScrolling: 'touch',
            }}
          >
            {scenePanels.map((sp, localIdx) => {
              const isCur = sp.id === currentPanel.id;
              const kf = stage.keyframes[sp.id];
              const hasCam = Boolean(kf?.camera);
              const hasChar = Boolean(kf?.characters && Object.keys(kf.characters).length > 0);
              const hasProp = Boolean(kf?.propOffsets && Object.keys(kf.propOffsets).length > 0);
              const isDropTarget =
                draggingTimelineKey && draggingTimelineKey.hoverPanelId === sp.id;

              const tracks: { track: TimelineTrack; hasKey: boolean; color: string }[] = [
                { track: 'camera', hasKey: hasCam, color: '#38bdf8' },
                { track: 'characters', hasKey: hasChar, color: '#fbbf24' },
                { track: 'props', hasKey: hasProp, color: '#4ade80' },
              ];

              const shotBand = shotBandIndices[localIdx] ?? 0;
              const prevShotBand = localIdx > 0 ? shotBandIndices[localIdx - 1] ?? 0 : shotBand;
              const isShotChange = localIdx > 0 && shotBand !== prevShotBand;
              const isSceneChange =
                localIdx === 0 ||
                sp.scriptType === 'slugline' ||
                (localIdx > 0 && scenePanels[localIdx - 1]?.scriptType === 'transition');
              const isSceneEnd = localIdx === scenePanels.length - 1;
              const shotBg = shotBand % 2 === 0 ? '#171717' : '#4a4a4a'; // 20% value contrast between alternating shots
              const isMultiSel = timelineSelectedIds.has(sp.id);

              const handleTickClick = (ev: React.MouseEvent) => {
                if (ev.shiftKey) {
                  const curSceneIdx = scenePanels.findIndex((p) => p.id === currentPanel.id);
                  const anchor =
                    lastTimelineAnchorIdxRef.current !== null
                      ? lastTimelineAnchorIdxRef.current
                      : curSceneIdx >= 0
                      ? curSceneIdx
                      : localIdx;
                  const lo = Math.min(anchor, localIdx);
                  const hi = Math.max(anchor, localIdx);
                  const nextSel = new Set<string>();
                  for (let k = lo; k <= hi; k++) {
                    nextSel.add(scenePanels[k].id);
                  }
                  setTimelineSelectedIds(nextSel);
                  return;
                }
                lastTimelineAnchorIdxRef.current = localIdx;
                setTimelineSelectedIds(new Set());
                onSelectPanelById?.(sp.id);
              };

              return (
                <div
                  key={sp.id}
                  data-timeline-panel-id={sp.id}
                  onPointerEnter={() => {
                    if (draggingTimelineKey) {
                      setDraggingTimelineKey((d) => (d ? { ...d, hoverPanelId: sp.id } : null));
                    }
                  }}
                  style={{
                    minWidth: 20,
                    flex: scenePanels.length <= 18 ? 1 : '0 0 22px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    borderLeft: isSceneChange
                      ? '2px solid rgba(255,255,255,0.85)'
                      : isShotChange
                      ? '1.5px solid rgba(255,255,255,0.45)'
                      : 'none',
                    borderRight: isSceneEnd
                      ? '2px solid rgba(255,255,255,0.85)'
                      : '1px solid rgba(255,255,255,0.06)',
                    background: isDropTarget
                      ? 'rgba(255,255,255,0.22)'
                      : isMultiSel
                      ? 'rgba(250, 204, 21, 0.24)'
                      : shotBg,
                    boxShadow: isMultiSel
                      ? 'inset 0 0 0 1px rgba(250, 204, 21, 0.8)'
                      : isCur
                      ? 'inset 0 2px 0 #38bdf8, inset 0 0 0 1px rgba(56,189,248,0.45)'
                      : 'none',
                    borderRadius: isCur || isMultiSel ? 2 : 0,
                  }}
                >
                  {/* Panel Tick Header (click to jump, Shift+click to select range for Shot Group) */}
                  <button
                    type="button"
                    onClick={handleTickClick}
                    title={`Panel ${localIdx + 1} — Click to jump, Shift+Click to select range for Shot Group`}
                    className="font-script"
                    style={{
                      width: '100%',
                      height: 13,
                      border: 'none',
                      background: 'none',
                      padding: 0,
                      cursor: 'pointer',
                      fontSize: 8.5,
                      fontWeight: isCur || isMultiSel ? 800 : 500,
                      color: isMultiSel ? '#fde047' : isCur ? '#38bdf8' : '#9a9a9a',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <span>{localIdx + 1}</span>
                  </button>

                  {/* Track Diamond Key Cells */}
                  {tracks.map(({ track, hasKey, color: keyColor }) => {
                    const isSel =
                      selectedTimelineKey?.track === track &&
                      selectedTimelineKey?.panelId === sp.id;
                    const isBeingDragged =
                      draggingTimelineKey?.track === track &&
                      draggingTimelineKey?.fromPanelId === sp.id;
                    const showGhostDrop =
                      draggingTimelineKey?.track === track &&
                      draggingTimelineKey?.hoverPanelId === sp.id &&
                      draggingTimelineKey?.fromPanelId !== sp.id;

                    return (
                      <div
                        key={track}
                        onClick={(ev) => {
                          if (!hasKey || ev.shiftKey) handleTickClick(ev);
                        }}
                        style={{
                          width: '100%',
                          height: 14,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: hasKey ? 'grab' : 'pointer',
                        }}
                      >
                        {hasKey && (
                          <div
                            onPointerDown={(ev) => {
                              if (ev.button !== 0) return;
                              ev.stopPropagation();
                              setSelectedTimelineKey({ track, panelId: sp.id });
                              setDraggingTimelineKey({
                                track,
                                fromPanelId: sp.id,
                                hoverPanelId: sp.id,
                              });
                            }}
                            onContextMenu={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                              handleDeleteTimelineKey(track, sp.id);
                            }}
                            title={`${track.toUpperCase()} key on panel ${localIdx + 1} — drag to move, right-click or Delete to remove`}
                            style={{
                              width: 7,
                              height: 7,
                              transform: 'rotate(45deg)',
                              background: keyColor,
                              border: isSel ? '1.5px solid #ffffff' : '1px solid #111111',
                              opacity: isBeingDragged ? 0.35 : 1,
                              boxShadow: isSel ? `0 0 6px ${keyColor}` : 'none',
                            }}
                          />
                        )}
                        {!hasKey && showGhostDrop && (
                          <div
                            style={{
                              width: 7,
                              height: 7,
                              transform: 'rotate(45deg)',
                              border: `1.5px dashed ${keyColor}`,
                              opacity: 0.9,
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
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
