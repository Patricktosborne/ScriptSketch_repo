export type AspectRatioId =
  | 'hd_16_9'
  | 'flat_185'
  | 'scope_239'
  | 'scope_235'
  | 'univisium_200'
  | 'academy_4_3'
  | 'imax_143';

export interface AspectRatioPreset {
  id: AspectRatioId;
  label: string;
  shortLabel: string;
  ratio: number;
  exportWidth: number;
  exportHeight: number;
}

export const ASPECT_RATIOS: AspectRatioPreset[] = [
  { id: 'hd_16_9', label: 'HD (16:9 / 1.78:1)', shortLabel: '16:9', ratio: 16 / 9, exportWidth: 1920, exportHeight: 1080 },
  { id: 'flat_185', label: 'Academy Flat (1.85:1)', shortLabel: '1.85:1', ratio: 1.85, exportWidth: 1998, exportHeight: 1080 },
  { id: 'scope_239', label: 'Cinemascope (2.39:1)', shortLabel: '2.39:1', ratio: 2.39, exportWidth: 2048, exportHeight: 858 },
  { id: 'scope_235', label: 'Scope Classic (2.35:1)', shortLabel: '2.35:1', ratio: 2.35, exportWidth: 2048, exportHeight: 872 },
  { id: 'univisium_200', label: 'Univisium (2.00:1)', shortLabel: '2.00:1', ratio: 2.0, exportWidth: 2048, exportHeight: 1024 },
  { id: 'academy_4_3', label: 'Academy / TV (4:3)', shortLabel: '4:3', ratio: 4 / 3, exportWidth: 1440, exportHeight: 1080 },
  { id: 'imax_143', label: 'IMAX (1.43:1)', shortLabel: '1.43:1', ratio: 1.43, exportWidth: 1544, exportHeight: 1080 },
];

export function getAspectRatioPreset(id: AspectRatioId): AspectRatioPreset {
  return ASPECT_RATIOS.find((a) => a.id === id) || ASPECT_RATIOS[0];
}

// Standard photographic 18% reflectance neutral middle grey in sRGB (0.18^(1/2.2) ≈ 0.46 -> #777777)
export const DEFAULT_CANVAS_BG = '#777777';

// Logical frame coordinate space: frame height is always 1000 units,
// centered at (0, 0). Width = 1000 * aspectRatio.
export const FRAME_LOGICAL_HEIGHT = 1000;

export function getFrameBounds(ratio: number) {
  const height = FRAME_LOGICAL_HEIGHT;
  const width = height * ratio;
  return {
    left: -width / 2,
    right: width / 2,
    top: -height / 2,
    bottom: height / 2,
    width,
    height,
  };
}

export interface VectorPoint {
  x: number;
  y: number;
  pressure: number; // 0..1 (size pressure output)
  /** Optional per-point opacity (0..1) evaluated from the Opacity Pressure Curve */
  opacity?: number;
}

export type BrushKind = 'pen' | 'charcoal';

export interface VectorStroke {
  id: string;
  kind: 'stroke';
  brushType?: BrushKind;
  points: VectorPoint[];
  color: string;
  size: number; // logical base (middle) stroke width
  /** Optional smallest stroke width at minimum pen pressure */
  minSize?: number;
  /** Optional largest stroke width at maximum pen pressure */
  maxSize?: number;
  pressureEnabled: boolean;
  /** Optional Top-Down Map flag: when true, this drawn stroke casts ray-cast shadows */
  castShadow?: boolean;
}

export interface VectorFill {
  id: string;
  kind: 'fill';
  points: { x: number; y: number }[];
  /** Optional multi-polygon union (e.g. Shift-added Gradient Lasso shapes) filled in one non-overlapping pass */
  polygons?: { x: number; y: number }[][];
  color: string;
  opacity?: number; // 0.05..1.0 (default 1.0)
  gradient?: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    /** Optional second stop color; when omitted, fades to transparent */
    endColor?: string;
  };
  /** Optional Top-Down Map flag: when true, this drawn fill casts ray-cast shadows */
  castShadow?: boolean;
}

export type VectorElement = VectorStroke | VectorFill;

export type ScriptLineType = 'slugline' | 'action' | 'dialogue' | 'transition' | 'blank';

export interface ParsedScriptLine {
  scriptType: ScriptLineType;
  character?: string;
  isFirstDialogueLine?: boolean;
  text: string;
  normalizedKey: string;
  /** Shared ID for sentences that originated from the same source paragraph (no line return between them) */
  paragraphId?: string;
  /** Optional 4-digit sequence code (e.g. "0010", "0100") detected from SEQ #### markers */
  sequenceCode?: string;
}

export interface SequenceGroup {
  code: string; // 4-digit string e.g. "0010", "0100"
  name?: string;
  color?: string;
}

export interface PerspectiveGuide {
  visible: boolean;
  opacity: number; // 0.05..1.0
  points: { x: number; y: number }[]; // 0..3 vanishing points in world coordinates
}

export interface AltPanelVersion {
  id: string;
  label: string;
  author?: string;
  createdAt: string;
  elements: VectorElement[];
  backgroundElements?: VectorElement[];
  sketchElements?: VectorElement[];
  bgColor?: string;
  perspectiveGuide?: PerspectiveGuide;
  durationSeconds?: number;
}

export interface StoryboardPanel {
  id: string;
  scriptType: ScriptLineType;
  character?: string;
  isFirstDialogueLine?: boolean;
  text: string;
  normalizedKey: string;
  /** Shared ID for sentences from the same FDX/Fountain paragraph so Script Mode flows without artificial returns */
  paragraphId?: string;
  /** Optional 4-digit sequence code (e.g. "0010", "0100") */
  sequenceCode?: string;
  /** Character layer (primary draw layer) */
  elements: VectorElement[];
  /** Background layer rendered underneath the Character layer */
  backgroundElements?: VectorElement[];
  /** Per-panel drawing area background color (defaults to 18% neutral grey) */
  bgColor?: string;
  /** Optional Draw Mode faded sketch overlay layer (off by default) */
  sketchElements?: VectorElement[];
  /** Optional freehand script markup strokes anchored to this script line's top-left (in logical script px) */
  scriptMarkupElements?: VectorElement[];
  sketchLayerEnabled?: boolean;
  sketchLayerOpacity?: number;
  /** Optional Draw Mode per-panel 1/2/3-point perspective guide */
  perspectiveGuide?: PerspectiveGuide;
  durationSeconds: number;
  notes?: string;
  /** Optional Shot group ID — panels sharing the same shotId belong to the same camera shot */
  shotId?: string;
  /** Optional Line group ID — multiple panels sharing the same script line */
  lineGroupId?: string;
  /** Optional inclusive 0-based word-index highlight range within `text` for this panel */
  highlightRange?: { startWord: number; endWord: number };
  /** Alternate drawing versions stacked behind the active panel (e.g. from Drive merge conflicts) */
  altPanels?: AltPanelVersion[];
  /** Label of the currently active drawing when altPanels exist (e.g. "Original" or "Alternate A") */
  activeVersionLabel?: string;
  /** Revision status flagged when a new script is imported over an existing script */
  revisionStatus?: 'new' | 'updated';
}

export interface ScrapItem {
  id: string;
  originalText: string;
  originalCharacter?: string;
  originalType: ScriptLineType;
  elements: VectorElement[];
  movedAt: string;
}

export interface DeletedPanelItem {
  id: string;
  originalIndex: number;
  panel: StoryboardPanel;
  deletedAt: string;
}

export type ScriptChangeKind = 'altered' | 'rearranged' | 'added' | 'deleted';

export interface ScriptChangeEntry {
  id: string;
  kind: ScriptChangeKind;
  timestamp: string;
  summary: string;
  beforeText?: string;
  afterText?: string;
}

export type PdfPageFormat = 'a4' | 'letter' | 'legal' | 'tabloid' | 'a3';
export type PdfOrientation = 'portrait' | 'landscape';

export interface PdfExportOptions {
  panelsPerPage: number;
  pageFormat: PdfPageFormat;
  orientation: PdfOrientation;
  marginMm: number;
  showBlackBars: boolean;
  includeSketchLayer?: boolean;
}

export const DEFAULT_PDF_OPTIONS: PdfExportOptions = {
  panelsPerPage: 5,
  pageFormat: 'a4',
  orientation: 'portrait',
  marginMm: 12,
  showBlackBars: true,
  includeSketchLayer: false,
};

export interface ProjectPalette {
  greys: string[];
  colors: [string, string, string, string, string, string];
}

export const DEFAULT_PALETTE: ProjectPalette = {
  // Strictly neutral greys (R = G = B, zero color temperature)
  greys: ['#111111', '#3b3b3b', '#575757', '#6a6a6a', '#949494', '#c4c4c4', '#f2f2f2'],
  colors: ['#d94646', '#e08538', '#e5c446', '#46a868', '#4485d8', '#9860cc'],
};

export const CHARACTER_COLOR_SWATCHES = [
  '#f472b6', // pink
  '#38bdf8', // sky
  '#fbbf24', // amber
  '#4ade80', // green
  '#c084fc', // purple
  '#fb7185', // rose
  '#2dd4bf', // teal
  '#fb923c', // orange
  '#818cf8', // indigo
  '#a3e635', // lime
  '#22d3ee', // cyan
  '#f87171', // red
];

/**
 * Canonical character color lookup used everywhere a character name is displayed
 * (Draw Mode, Grid Mode, Script Mode, Pitch Mode, Top-Down Map, PDF Export, Recycle Bin).
 * Normalizes "(V.O.)", "(O.S.)", "(CONT'D)", case, and whitespace so the same character
 * ALWAYS renders in the exact same color across the entire app.
 */
export function getCharacterColor(
  character: string | undefined,
  characterColors: Record<string, string>
): string | undefined {
  if (!character) return undefined;
  const trimmed = character.trim();
  if (!trimmed) return undefined;
  if (characterColors[trimmed]) return characterColors[trimmed];
  const norm = trimmed
    .replace(/\([^)]*\)/g, '')
    .replace(/\^$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  if (!norm) return undefined;
  if (characterColors[norm]) return characterColors[norm];
  for (const [k, v] of Object.entries(characterColors)) {
    const kNorm = k
      .replace(/\([^)]*\)/g, '')
      .replace(/\^$/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
    if (kNorm === norm) return v;
  }
  // Deterministic fallback hash into CHARACTER_COLOR_SWATCHES so every character stays consistent
  let hash = 0;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) >>> 0;
  }
  return CHARACTER_COLOR_SWATCHES[hash % CHARACTER_COLOR_SWATCHES.length];
}

export interface OnionSkinSettings {
  enabled: boolean;
  showPrev: boolean;
  showNext: boolean;
  prevColor: string;
  nextColor: string;
  opacity: number; // 0.05..0.85
}

export const DEFAULT_ONION_SKIN: OnionSkinSettings = {
  enabled: false,
  showPrev: true,
  showNext: true,
  prevColor: '#ff4fa3', // pink default for previous
  nextColor: '#22c55e', // green default for next
  opacity: 0.35,
};

export type ToolType =
  | 'pen'
  | 'charcoal'
  | 'lasso-fill'
  | 'gradient-lasso'
  | 'paint-bucket'
  | 'eraser'
  | 'select'
  | 'pan';

export type DrawingToolId = 'pen' | 'charcoal' | 'lasso-fill' | 'gradient-lasso' | 'paint-bucket';

export interface PressureCurve {
  /** Cubic Bézier control point 1 (x1, y1 in 0..1) */
  x1: number;
  y1: number;
  /** Cubic Bézier control point 2 (x2, y2 in 0..1) */
  x2: number;
  y2: number;
  /** Optional minimum output pressure (0..1, default 0) */
  minOutput?: number;
  /** Optional maximum output pressure (0..1, default 1) */
  maxOutput?: number;
}

/** Default Pen Pressure Curve: classic linear size response (0% -> 100%) */
export const DEFAULT_PRESSURE_CURVE: PressureCurve = {
  x1: 0.33,
  y1: 0.33,
  x2: 0.67,
  y2: 0.67,
  minOutput: 0,
  maxOutput: 1,
};

/** Default Brush/Charcoal Size Pressure Curve: flat (50% -> 50% = constant base brush size) */
export const DEFAULT_SIZE_PRESSURE_CURVE: PressureCurve = {
  x1: 0.33,
  y1: 0.5,
  x2: 0.67,
  y2: 0.5,
  minOutput: 0.5,
  maxOutput: 0.5,
};

/** Default Brush/Charcoal Opacity Pressure Curve: smooth linear response from light (12%) to full (100%) opacity */
export const DEFAULT_OPACITY_PRESSURE_CURVE: PressureCurve = {
  x1: 0.33,
  y1: 0.33,
  x2: 0.67,
  y2: 0.67,
  minOutput: 0.12,
  maxOutput: 1,
};

/**
 * Evaluate a cubic Bézier pressure response curve from (0,0) -> (x1,y1) -> (x2,y2) -> (1,1)
 * for an input pen pressure x in [0, 1], then map into [minOutput, maxOutput].
 */
export function evaluatePressureCurve(rawPressure: number, curve?: PressureCurve): number {
  const x = Math.max(0, Math.min(1, Number.isFinite(rawPressure) ? rawPressure : 0.5));
  if (!curve) return x;
  const { x1, y1, x2, y2 } = curve;
  const minOut = curve.minOutput !== undefined ? Math.max(0, Math.min(1, curve.minOutput)) : 0;
  const maxOut = curve.maxOutput !== undefined ? Math.max(minOut, Math.min(1, curve.maxOutput)) : 1;

  // Binary search for parameter t in [0, 1] such that B_x(t) == x (monotonic since x1, x2 in [0, 1])
  let lo = 0;
  let hi = 1;
  let t = x;
  for (let i = 0; i < 12; i++) {
    t = (lo + hi) * 0.5;
    const mt = 1 - t;
    const bx = 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t;
    if (bx < x) lo = t;
    else hi = t;
  }
  const mt = 1 - t;
  const by = Math.max(0, Math.min(1, 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t));
  return minOut + by * (maxOut - minOut);
}

export interface ToolPreset {
  color: string;
  size: number;
  /** Optional smallest stroke width at minimum pen pressure (<= size) */
  minSize?: number;
  /** Optional largest stroke width at maximum pen pressure (>= size) */
  maxSize?: number;
  smoothing: number;
  opacity?: number; // 0.05..1.0 (used by lasso-fill, gradient-lasso, and paint-bucket)
}

export type ProjectToolSettings = Record<DrawingToolId, ToolPreset>;

export function createDefaultToolSettings(palette: ProjectPalette = DEFAULT_PALETTE): ProjectToolSettings {
  return {
    pen: { color: palette.greys[0], size: 10, minSize: 4, maxSize: 16, smoothing: 3, opacity: 1 },
    charcoal: { color: palette.greys[3], size: 18, minSize: 8, maxSize: 28, smoothing: 2, opacity: 1 },
    'lasso-fill': { color: palette.greys[3], size: 6, smoothing: 3, opacity: 1 },
    'gradient-lasso': { color: '#ffffff', size: 6, smoothing: 3, opacity: 1 },
    'paint-bucket': { color: palette.greys[3], size: 6, smoothing: 3, opacity: 1 },
  };
}

export interface ProjectNote {
  id: string;
  text: string;
  done: boolean;
  panelId?: string;
  panelIndexHint?: number;
  excerpt?: string;
  createdAt: string;
  completedAt?: string;
}

/** Self-contained Top-Down Staging / Camera Map prototype data (per scene, optional & removable) */
export interface StageCharacter {
  id: string;
  name: string;
  color: string;
}

export interface StageCameraPose {
  x: number;
  y: number;
  angle: number; // radians, 0 = right (+x), -PI/2 = up (-y)
  fov: number; // radians (e.g. ~0.85 rad ≈ 50°)
}

export interface StageLightPose {
  x: number;
  y: number;
  angle: number; // radians, used for 'cone' lights
}

export interface StageLight {
  id: string;
  kind: 'point' | 'cone' | 'area';
  /** Optional DP fixture label (e.g. "Fresnel", "Softbox", "HMI", "Tube") */
  label?: string;
  color: string;
  intensity: number; // 0.2..1.0
  radius: number; // world units (e.g. 200..1200)
  height: number; // 0.15..3.0 — controls how far ray-cast shadows extend
  coneAngle?: number; // radians (for 'cone' lights)
  /** Bar width in world units for 'area' (flat softbox / Kino / Tube) lights */
  width?: number;
  /** Physical emitter diameter in world units for 'point' & 'cone' lights (controls shadow softness / penumbra) */
  sourceSize?: number;
  /** When true (Rim / Backlight), illuminates a bright crisp rim edge on characters without casting floor light or floor shadows */
  isRimOnly?: boolean;
}

export interface StageWall {
  id: string;
  points: { x: number; y: number }[];
  thickness?: number;
  height?: number;
}

export interface StageKeyframe {
  /** Camera pose key (present when camera is keyed on this panel) */
  camera?: StageCameraPose;
  /** Character poses keyed on this panel */
  characters?: Record<string, { x: number; y: number; angle: number }>;
  /** Light poses keyed on this panel */
  lights?: Record<string, StageLightPose>;
  /** Prop position offsets keyed on this panel (world dx, dy by element/ref id) */
  propOffsets?: Record<string, { dx: number; dy: number }>;
  /** Optional 3 interior spline control points [P1, P2, P3] for character motion paths (5-point spline with start & end) */
  characterPaths?: Record<string, { x: number; y: number }[]>;
  /** Optional 3 interior spline control points [P1, P2, P3] for camera motion path (5-point spline with start & end) */
  cameraPath?: { x: number; y: number }[];
}

export interface StageMapStroke {
  id: string;
  kind: 'wall' | 'box' | 'pen' | 'fill';
  points: { x: number; y: number }[];
  color?: string;
  size?: number;
  opacity?: number;
}

export interface StageReferenceImage {
  id: string;
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number; // degrees
  opacity: number; // 0.15..1
}

export interface StageWallOpening {
  id: string;
  kind: 'door' | 'window';
  /** Offset along wall local X axis from wall center */
  offset: number;
  /** Opening width in world units (e.g. 48 for door, 64 for window) */
  width: number;
  /** Door swing orientation cycle: 0=left/+Y, 1=right/+Y, 2=left/-Y, 3=right/-Y */
  flipState?: 0 | 1 | 2 | 3;
}

export interface StageAssetInstance {
  id: string;
  assetType: string;
  x: number;
  y: number;
  /** Rotation in radians */
  angle: number;
  /** Live procedural 2D width in world units (overrides catalog default without scaling line weight) */
  w?: number;
  /** Live procedural 2D depth/height in world units (overrides catalog default without scaling line weight) */
  h?: number;
  /** Legacy uniform scale multiplier (default 1) */
  scale: number;
  /** Physical 3D height in scene units (e.g. 0.35 half-height furniture, 0.92 full-height wall) */
  height: number;
  /** Whether this piece casts shadows onto the stage floor */
  castShadow?: boolean;
  /** Embedded doors & windows merged directly into a straight wall */
  openings?: StageWallOpening[];
}

export interface SceneStageData {
  sceneId: string;
  mapStrokes: StageMapStroke[];
  /** Full-fidelity VectorElements (pen, charcoal, lasso-fill, gradient-lasso with pressure) */
  mapElements?: VectorElement[];
  /** Architectural walls (freehand or Shift-straight) that cast crisp ray-cast shadows */
  walls?: StageWall[];
  /** Scene lighting rigs (point & cone lights with height-controlled ray-cast shadows) */
  lights?: StageLight[];
  /** Modular top-down set-dressing & architectural vector assets placed in the map background */
  assets?: StageAssetInstance[];
  referenceImages?: StageReferenceImage[];
  characters: StageCharacter[];
  /** Optional crop box in stage world coordinates defining the exported map image edges */
  cropBox?: { x: number; y: number; width: number; height: number };
  /** Per-panel keyframes indexed by panel.id */
  keyframes: Record<string, StageKeyframe>;
}

export interface ScriptSketchProject {
  schemaVersion: number;
  name: string;
  fps: number;
  aspectRatioId: AspectRatioId;
  /** Custom canvas paper background color (defaults to 18% neutral grey #b8b8b8) */
  canvasBgColor?: string;
  palette: ProjectPalette;
  toolSettings?: ProjectToolSettings;
  characterColors: Record<string, string>;
  panels: StoryboardPanel[];
  sequences?: SequenceGroup[];
  notes?: ProjectNote[];
  /** Project-wide Sketch Mode (applies across all frames when enabled) */
  sketchModeEnabled?: boolean;
  sketchLayerOpacity?: number;
  scrapBin: ScrapItem[];
  deletedPanels?: DeletedPanelItem[];
  scriptChanges?: ScriptChangeEntry[];
  scratchPadElements: VectorElement[];
  drawingTimeSeconds?: number;
  sceneDrawingTimeSeconds?: Record<string, number>;
  /** Optional prototype Top-Down Camera & Blocking Map data keyed by sceneId (slugline panel id) */
  sceneStages?: Record<string, SceneStageData>;
}

export interface ElectronAPI {
  isElectron: boolean;
  toggleFullscreen: () => Promise<boolean>;
  isFullscreen: () => Promise<boolean>;
  openProject: () => Promise<{ filePath: string; content: string } | null>;
  openProjectByPath?: (filePath: string) => Promise<{ filePath: string; content: string } | null>;
  cloudDetectFolders?: () => Promise<{ googleDrive: string | null; icloudDrive: string | null }>;
  cloudPickFolder?: (provider: 'google-drive' | 'icloud-drive') => Promise<string | null>;
  cloudOpenAuth?: (url: string) => Promise<boolean>;
  onOAuthToken?: (
    callback: (payload: { accessToken: string; expiresIn: number }) => void
  ) => () => void;
  saveProject: (payload: { filePath: string | null; content: string }) => Promise<{ filePath: string } | null>;
  saveProjectAs: (payload: { content: string; defaultName?: string }) => Promise<{ filePath: string } | null>;
  versionUp: (payload: { currentFilePath: string | null; content: string; projectName: string }) => Promise<{ filePath: string } | null>;
  openScript: () => Promise<{ filePath: string; fileName: string; content: string; pdfBase64?: string } | null>;
  savePdf: (payload: { base64Data: string; defaultName?: string }) => Promise<{ filePath: string } | null>;
  exportBlender: (payload: {
    manifestJson: string;
    images: { fileName: string; base64: string }[];
    defaultFolderName: string;
  }) => Promise<{ exportDir: string; manifestPath: string } | null>;
  exportImageSequence?: (payload: {
    files: { name: string; dataUrl: string }[];
  }) => Promise<{ exportDir: string } | null>;
  exportEditTimeline?: (payload: {
    defaultFolderName: string;
    otioFileName?: string;
    otioContent?: string;
    xmlFileName?: string;
    xmlContent?: string;
    frames: { name: string; dataUrl: string }[];
  }) => Promise<{ exportDir: string } | null>;
  getScrapCount?: () => Promise<number>;
  loadScrapBin?: () => Promise<ScrapItem[]>;
  appendScrapBin?: (items: ScrapItem[]) => Promise<number>;
  saveScrapBin?: (items: ScrapItem[]) => Promise<number>;
  startOfflineSpeech?: (phrases: string[]) => Promise<{ ok: boolean; error?: string }>;
  stopOfflineSpeech?: () => Promise<{ ok: boolean }>;
  onSpeechEvent?: (
    callback: (payload: { type: 'ready' | 'interim' | 'final' | 'error'; text?: string; message?: string }) => void
  ) => () => void;
}

declare global {
  interface Window {
    scriptSketchAPI?: ElectronAPI;
  }
}
