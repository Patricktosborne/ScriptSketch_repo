import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  Archive,
  Blend,
  Brush,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clapperboard,
  ClipboardPaste,
  Cloud,
  Copy,
  CopyPlus,
  Eraser,
  Eye,
  EyeOff,
  FileDown,
  FilePlus,
  FileText,
  Film,
  FolderOpen,
  GitBranch,
  Grid2x2,
  Hand,
  Home,
  Images,
  Lasso,
  Layers,
  ListTodo,
  ListTree,
  Maximize2,
  Minimize2,
  Moon,
  Mountain,
  Paintbrush,
  PaintBucket,
  Pencil,
  PenTool,
  Pipette,
  Play,
  Plus,
  Presentation,
  Redo2,
  Save,
  Square,
  StickyNote,
  Sun,
  Trash2,
  Undo2,
  User,
  Users,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ASPECT_RATIOS,
  AspectRatioId,
  createDefaultToolSettings,
  DEFAULT_CANVAS_BG,
  DEFAULT_ONION_SKIN,
  DEFAULT_OPACITY_PRESSURE_CURVE,
  DEFAULT_PALETTE,
  DEFAULT_PDF_OPTIONS,
  DEFAULT_PRESSURE_CURVE,
  DEFAULT_SIZE_PRESSURE_CURVE,
  DeletedPanelItem,
  DrawingToolId,
  getAspectRatioPreset,
  getCharacterColor,
  OnionSkinSettings,
  PdfExportOptions,
  PerspectiveGuide,
  PressureCurve,
  ProjectNote,
  ProjectPalette,
  ProjectToolSettings,
  SceneStageData,
  ScrapItem,
  ScriptChangeEntry,
  ScriptChangeKind,
  ScriptSketchProject,
  StoryboardPanel,
  ToolType,
  VectorElement,
} from './types';
import {
  assignCharacterColors,
  formatSequenceCode,
  makeNormalizedKey,
  parseScreenplay,
} from './parsers/screenplayParser';
import { mergeRevisedScript } from './parsers/scriptDiff';
import {
  applyScriptComparePlan,
  buildScriptComparePlan,
  ReconciliationOverrides,
  ScriptComparePlan,
} from './parsers/scriptCompare';
import { cloneVectorElements, optimizeProjectVectors } from './drawing/vectorRenderer';
import {
  DEFAULT_EDIT_EXPORT_OPTIONS,
  EditTimelineExportOptions,
} from './exporters/editTimelineExporter';
import {
  DEFAULT_IMAGE_SEQ_OPTIONS,
  ImageSequenceExportOptions,
} from './exporters/imageSequenceExporter';
import { VectorCanvas } from './components/VectorCanvas';
import { ColorSamplerBox } from './components/ColorSamplerBox';
import { PressureCurveEditor } from './components/PressureCurveEditor';
import { ScratchPad, ScratchPadRect } from './components/ScratchPad';
import { NumericField } from './components/NumericField';
import { FlipCarousel } from './components/FlipCarousel';
import { computeSceneSpans, ScriptModeView, WorkingSectionRange } from './components/ScriptModeView';
import { ProgressWidget, SceneTimeSlice } from './components/ProgressWidget';
import { NotesWidget } from './components/NotesWidget';
import type {
  ProjectMergeStrategy,
  SequenceMergeItem,
} from './components/MergeProjectModal';

// Lazy-load secondary modes & heavy export modals so the app opens straight into the Splash/Loading screen fast (especially on iPad!)
const TopDownStageView = lazy(() =>
  import('./components/TopDownStageView').then((m) => ({ default: m.TopDownStageView }))
);
const GridView = lazy(() =>
  import('./components/GridView').then((m) => ({ default: m.GridView }))
);
const OutlineView = lazy(() =>
  import('./components/OutlineView').then((m) => ({ default: m.OutlineView }))
);
const PitchModeView = lazy(() =>
  import('./components/PitchModeView').then((m) => ({ default: m.PitchModeView }))
);
const ScriptCompareModal = lazy(() =>
  import('./components/ScriptCompareModal').then((m) => ({ default: m.ScriptCompareModal }))
);
const ScrapBinModal = lazy(() =>
  import('./components/ScrapBinModal').then((m) => ({ default: m.ScrapBinModal }))
);
const RecycleBinModal = lazy(() =>
  import('./components/RecycleBinModal').then((m) => ({ default: m.RecycleBinModal }))
);
const PdfExportModal = lazy(() =>
  import('./components/PdfExportModal').then((m) => ({ default: m.PdfExportModal }))
);
const ImageSequenceExportModal = lazy(() =>
  import('./components/ImageSequenceExportModal').then((m) => ({
    default: m.ImageSequenceExportModal,
  }))
);
const EditExportModal = lazy(() =>
  import('./components/EditExportModal').then((m) => ({ default: m.EditExportModal }))
);
const MovieExportModal = lazy(() =>
  import('./components/MovieExportModal').then((m) => ({ default: m.MovieExportModal }))
);
const ScriptAlignedPdfModal = lazy(() =>
  import('./components/ScriptAlignedPdfModal').then((m) => ({
    default: m.ScriptAlignedPdfModal,
  }))
);
const MergeProjectModal = lazy(() =>
  import('./components/MergeProjectModal').then((m) => ({ default: m.MergeProjectModal }))
);
import {
  CloudStorageConfig,
  CollabSessionConfig,
  DEFAULT_GOOGLE_CLIENT_ID,
  RecentProjectEntry,
  SplashScreen,
} from './components/SplashScreen';
import {
  CollabPeerPresence,
  ScriptSketchCollabSession,
} from './collab/collabSession';
import {
  createProjectInDriveFolder,
  downloadDriveFile,
  DriveAuthExpiredError,
  DriveSkskFile,
  fetchGoogleUserProfile,
  getDriveFileMeta,
  LinkedDriveFile,
  mergeProjects3Way,
  saveBackupToDriveSubfolder,
  updateDriveSkskFileInPlace,
} from './cloud/googleDriveSync';
import {
  loadLastWorkspaceSession,
  requestGoogleTokenViaGis,
  saveLastWorkspaceSession,
} from './cloud/localSessionStore';
import { SAMPLE_FOUNTAIN_SCRIPT } from './sampleScript';

const SCENE_PIE_COLORS = [
  '#38bdf8', // sky
  '#f472b6', // pink
  '#facc15', // yellow
  '#4ade80', // green
  '#c084fc', // purple
  '#fb923c', // orange
  '#2dd4bf', // teal
  '#fb7185', // rose
  '#818cf8', // indigo
  '#a3e635', // lime
];

const USER_COLORS_STORAGE_KEY = 'scriptsketch_user_colors_v1';

function loadSavedUserColors(): {
  palette?: ProjectPalette;
  toolSettings?: Partial<ProjectToolSettings>;
} | null {
  try {
    const raw = localStorage.getItem(USER_COLORS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      palette?: ProjectPalette;
      toolSettings?: Partial<ProjectToolSettings>;
    };
    // Migrate previous default Grey 3 (#666666) & Grey 4 (#7d7d7d) to the 15% darker defaults
    if (parsed.palette?.greys) {
      if (parsed.palette.greys[2]?.toLowerCase() === '#666666') {
        parsed.palette.greys[2] = '#575757';
      }
      if (parsed.palette.greys[3]?.toLowerCase() === '#7d7d7d') {
        parsed.palette.greys[3] = '#6a6a6a';
      }
    }
    if (parsed.toolSettings) {
      for (const preset of Object.values(parsed.toolSettings)) {
        if (preset?.color?.toLowerCase() === '#7d7d7d') preset.color = '#6a6a6a';
        else if (preset?.color?.toLowerCase() === '#666666') preset.color = '#575757';
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveUserColors(palette: ProjectPalette, toolSettings?: ProjectToolSettings) {
  try {
    localStorage.setItem(
      USER_COLORS_STORAGE_KEY,
      JSON.stringify({ palette, toolSettings })
    );
  } catch {
    // ignore storage quota errors
  }
}

function createInitialProject(): ScriptSketchProject {
  const parsed = parseScreenplay(SAMPLE_FOUNTAIN_SCRIPT, 'sample.fountain');
  const characterColors = assignCharacterColors(parsed.lines, {});
  const panels: StoryboardPanel[] = parsed.lines.map((line) => ({
    id: uuidv4(),
    scriptType: line.scriptType,
    character: line.character,
    isFirstDialogueLine: line.isFirstDialogueLine,
    text: line.text,
    normalizedKey: line.normalizedKey,
    paragraphId: line.paragraphId,
    sequenceCode: line.sequenceCode,
    elements: [],
    durationSeconds: 2.0,
  }));

  const savedColors = loadSavedUserColors();
  const savedGreys = savedColors?.palette?.greys;
  let normalizedGreys: string[];
  if (Array.isArray(savedGreys) && savedGreys.length >= 7) {
    normalizedGreys = [...savedGreys];
  } else if (Array.isArray(savedGreys) && savedGreys.length === 6) {
    // Smoothly upgrade legacy 6-grey palettes by inserting neutral mid-grey #7d7d7d between Grey 3 & 4
    normalizedGreys = [...savedGreys.slice(0, 3), '#7d7d7d', ...savedGreys.slice(3)];
  } else {
    normalizedGreys = [...DEFAULT_PALETTE.greys];
  }
  const palette: ProjectPalette = {
    greys: normalizedGreys,
    colors:
      savedColors?.palette?.colors?.length === 6
        ? ([...savedColors.palette.colors] as ProjectPalette['colors'])
        : ([...DEFAULT_PALETTE.colors] as ProjectPalette['colors']),
  };
  const defaultTools = createDefaultToolSettings(palette);
  const initialToolSettings: ProjectToolSettings = {
    pen: { ...defaultTools.pen, ...savedColors?.toolSettings?.pen },
    charcoal: { ...defaultTools.charcoal, ...savedColors?.toolSettings?.charcoal },
    'lasso-fill': { ...defaultTools['lasso-fill'], ...savedColors?.toolSettings?.['lasso-fill'] },
    'gradient-lasso': {
      ...defaultTools['gradient-lasso'],
      ...savedColors?.toolSettings?.['gradient-lasso'],
    },
    'paint-bucket': {
      ...defaultTools['paint-bucket'],
      ...savedColors?.toolSettings?.['paint-bucket'],
    },
  };

  return {
    schemaVersion: 1,
    name: parsed.title || 'Untitled Storyboard',
    fps: 24,
    aspectRatioId: 'scope_239',
    palette,
    toolSettings: initialToolSettings,
    characterColors,
    panels,
    scrapBin: [],
    deletedPanels: [],
    scriptChanges: [],
    scratchPadElements: [],
    drawingTimeSeconds: 0,
    sceneDrawingTimeSeconds: {},
  };
}

export const App: React.FC = () => {
  const [project, setProject] = useState<ScriptSketchProject>(() => createInitialProject());
  const [currentFilePath, setCurrentFilePath] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Drawing tool state: color, size, and smoothing are remembered per brush/tool AND saved with the project file!
  const [tool, setToolState] = useState<ToolType>('pen');
  const [activeGradientStop, setActiveGradientStop] = useState<'start' | 'end'>('start');
  const [gradientEndColor, setGradientEndColor] = useState<string | null>(null);
  const setTool = useCallback((next: React.SetStateAction<ToolType>) => {
    setToolState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      if (resolved !== 'gradient-lasso') {
        setActiveGradientStop('start');
        setGradientEndColor(null);
      }
      return resolved;
    });
    setIsEditingPerspective(false);
  }, []);
  const activeDrawingTool: DrawingToolId =
    tool === 'charcoal' ||
    tool === 'lasso-fill' ||
    tool === 'gradient-lasso' ||
    tool === 'paint-bucket'
      ? tool
      : 'pen';

  const toolSettings: ProjectToolSettings = useMemo(() => {
    const defaults = createDefaultToolSettings(project.palette);
    return {
      pen: { ...defaults.pen, ...project.toolSettings?.pen },
      charcoal: { ...defaults.charcoal, ...project.toolSettings?.charcoal },
      'lasso-fill': { ...defaults['lasso-fill'], ...project.toolSettings?.['lasso-fill'] },
      'gradient-lasso': { ...defaults['gradient-lasso'], ...project.toolSettings?.['gradient-lasso'] },
      'paint-bucket': { ...defaults['paint-bucket'], ...project.toolSettings?.['paint-bucket'] },
    };
  }, [project.palette, project.toolSettings]);

  const currentToolPreset = toolSettings[activeDrawingTool];
  const color = currentToolPreset.color;
  const brushSize = currentToolPreset.size;
  const brushMinSize =
    currentToolPreset.minSize !== undefined
      ? Math.max(0.5, Math.min(brushSize, currentToolPreset.minSize))
      : Math.max(1, Math.round(brushSize * 0.35));
  const brushMaxSize =
    currentToolPreset.maxSize !== undefined
      ? Math.max(brushSize, currentToolPreset.maxSize)
      : Math.max(brushSize, Math.round(brushSize * 1.65));
  const smoothing = currentToolPreset.smoothing;
  const fillOpacity = currentToolPreset.opacity ?? 1;

  const updateActiveToolSetting = useCallback(
    (
      patch: Partial<{
        color: string;
        size: number;
        minSize: number;
        maxSize: number;
        smoothing: number;
        opacity: number;
      }>
    ) => {
      setProject((proj) => {
        const defaults = createDefaultToolSettings(proj.palette);
        const existing = proj.toolSettings || defaults;
        const curr = { ...defaults[activeDrawingTool], ...existing[activeDrawingTool] };
        const nextToolSettings: ProjectToolSettings = {
          ...defaults,
          ...existing,
          [activeDrawingTool]: { ...curr, ...patch },
        };
        saveUserColors(proj.palette, nextToolSettings);
        return {
          ...proj,
          toolSettings: nextToolSettings,
        };
      });
    },
    [activeDrawingTool]
  );

  const setColor = useCallback(
    (nextColor: string) => updateActiveToolSetting({ color: nextColor }),
    [updateActiveToolSetting]
  );
  const setBrushSize = useCallback(
    (nextSize: number) => {
      const clamped = Math.max(1, Math.min(80, Math.round(nextSize)));
      const prevBase = Math.max(1, brushSize);
      const minRatio = Math.max(0.05, Math.min(1, brushMinSize / prevBase));
      const maxRatio = Math.max(1, brushMaxSize / prevBase);
      const nextMin = Math.max(0.5, Math.min(clamped, Math.round(clamped * minRatio * 2) / 2));
      const nextMax = Math.max(clamped, Math.min(160, Math.round(clamped * maxRatio * 2) / 2));
      updateActiveToolSetting({ size: clamped, minSize: nextMin, maxSize: nextMax });
    },
    [brushSize, brushMinSize, brushMaxSize, updateActiveToolSetting]
  );
  const setBrushMinSize = useCallback(
    (nextMin: number) => {
      const clamped = Math.max(0.5, Math.min(brushSize, Math.round(nextMin * 2) / 2));
      updateActiveToolSetting({ minSize: clamped });
    },
    [brushSize, updateActiveToolSetting]
  );
  const setBrushMaxSize = useCallback(
    (nextMax: number) => {
      const clamped = Math.max(brushSize, Math.min(160, Math.round(nextMax * 2) / 2));
      updateActiveToolSetting({ maxSize: clamped });
    },
    [brushSize, updateActiveToolSetting]
  );
  const setSmoothing = useCallback(
    (nextSmoothing: number) => updateActiveToolSetting({ smoothing: nextSmoothing }),
    [updateActiveToolSetting]
  );
  const setFillOpacity = useCallback(
    (nextOpacity: number) => updateActiveToolSetting({ opacity: nextOpacity }),
    [updateActiveToolSetting]
  );
  const [pressureEnabled, setPressureEnabled] = useState<boolean>(false);
  const [paintBucketGapSensitivity, setPaintBucketGapSensitivityState] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('scriptsketch_bucket_gap_v1');
      if (raw !== null) {
        const n = Number(raw);
        if (Number.isFinite(n)) return Math.max(0, Math.min(15, Math.round(n)));
      }
    } catch {
      // ignore
    }
    return 4;
  });
  const setPaintBucketGapSensitivity = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(15, Math.round(next)));
    setPaintBucketGapSensitivityState(clamped);
    try {
      localStorage.setItem('scriptsketch_bucket_gap_v1', String(clamped));
    } catch {
      // ignore
    }
  }, []);
  // Pen pressure curve (classic linear size response, unchanged!)
  const [pressureCurve, setPressureCurveState] = useState<PressureCurve>(() => {
    try {
      const raw = localStorage.getItem('scriptsketch_pressure_curve_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as PressureCurve;
        if (typeof parsed.x1 === 'number' && typeof parsed.y1 === 'number') {
          return { ...DEFAULT_PRESSURE_CURVE, ...parsed };
        }
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_PRESSURE_CURVE };
  });
  const setPressureCurve = useCallback((next: PressureCurve) => {
    setPressureCurveState(next);
    try {
      localStorage.setItem('scriptsketch_pressure_curve_v1', JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);
  // Brush (Charcoal) dual pressure curves: Size defaults flat (constant), Opacity defaults responsive
  const [charcoalSizeCurve, setCharcoalSizeCurveState] = useState<PressureCurve>(() => {
    try {
      const raw = localStorage.getItem('scriptsketch_charcoal_size_curve_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as PressureCurve;
        if (typeof parsed.x1 === 'number' && typeof parsed.y1 === 'number') {
          return { ...DEFAULT_SIZE_PRESSURE_CURVE, ...parsed };
        }
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_SIZE_PRESSURE_CURVE };
  });
  const setCharcoalSizeCurve = useCallback((next: PressureCurve) => {
    setCharcoalSizeCurveState(next);
    try {
      localStorage.setItem('scriptsketch_charcoal_size_curve_v1', JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);
  const [opacityPressureCurve, setOpacityPressureCurveState] = useState<PressureCurve>(() => {
    try {
      const raw = localStorage.getItem('scriptsketch_charcoal_opacity_curve_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as PressureCurve;
        if (typeof parsed.x1 === 'number' && typeof parsed.y1 === 'number') {
          return { ...DEFAULT_OPACITY_PRESSURE_CURVE, ...parsed };
        }
      }
    } catch {
      // ignore
    }
    return { ...DEFAULT_OPACITY_PRESSURE_CURVE };
  });
  const setOpacityPressureCurve = useCallback((next: PressureCurve) => {
    setOpacityPressureCurveState(next);
    try {
      localStorage.setItem('scriptsketch_charcoal_opacity_curve_v1', JSON.stringify(next));
    } catch {
      // ignore
    }
  }, []);
  const [onionSkin, setOnionSkin] = useState<OnionSkinSettings>(DEFAULT_ONION_SKIN);

  // Viewport & selection
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [clipboard, setClipboard] = useState<VectorElement[]>([]);

  // Unified storyboard-level Undo / Redo stacks (works in both single-panel and Grid View for drawing & reordering!)
  const [undoStack, setUndoStack] = useState<StoryboardPanel[][]>([]);
  const [redoStack, setRedoStack] = useState<StoryboardPanel[][]>([]);

  const pushUndoSnapshot = useCallback((panelsSnapshot: StoryboardPanel[]) => {
    setUndoStack((prev) => [...prev.slice(-59), panelsSnapshot]);
    setRedoStack([]);
  }, []);

  // UI visibility & modals
  const [showSplash, setShowSplash] = useState(true);
  const [showSplashSavePrompt, setShowSplashSavePrompt] = useState(false);
  const requestReturnToSplash = useCallback(() => {
    setShowFileMenu(false);
    setShowSplash(true);
  }, []);
  const [sparseMode, setSparseMode] = useState(false);
  // Removable Light Mode prototype (Dark Mode is default)
  const [lightMode, setLightMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('scriptsketch_light_mode_v1') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    document.documentElement.classList.toggle('ss-light-mode', lightMode);
    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaTheme) metaTheme.content = lightMode ? '#ebebeb' : '#141414';
    try {
      localStorage.setItem('scriptsketch_light_mode_v1', lightMode ? '1' : '0');
    } catch {
      // ignore
    }
  }, [lightMode]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showScratchPad, setShowScratchPad] = useState(false);
  const [scratchPadRect, setScratchPadRect] = useState<ScratchPadRect>(() => {
    try {
      const raw = localStorage.getItem('scriptsketch_scratchpad_rect');
      if (raw) {
        const parsed = JSON.parse(raw) as ScratchPadRect;
        if (
          typeof parsed.x === 'number' &&
          typeof parsed.y === 'number' &&
          typeof parsed.width === 'number' &&
          typeof parsed.height === 'number'
        ) {
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
    return { x: 76, y: 92, width: 340, height: 280 };
  });
  const handleScratchPadRectChange = useCallback((next: ScratchPadRect) => {
    setScratchPadRect(next);
    try {
      localStorage.setItem('scriptsketch_scratchpad_rect', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);
  const [showGridView, setShowGridView] = useState(false);
  const [gridNeighborRadius, setGridNeighborRadius] = useState(12);
  const [showOutlineView, setShowOutlineView] = useState(false);
  const [showScriptMode, setShowScriptMode] = useState(false);
  const [scriptThumbSheetMode, setScriptThumbSheetMode] = useState(false);
  const [scriptMarkupMode, setScriptMarkupMode] = useState(true);
  const prevDrawColorBeforeMarkupRef = useRef<string | null>(null);
  const [showPitchMode, setShowPitchMode] = useState(false);
  const [showTopDownStage, setShowTopDownStage] = useState(false);
  const [topDownWidth, setTopDownWidth] = useState<number>(() =>
    typeof window !== 'undefined'
      ? Math.max(300, Math.min(620, Math.round(window.innerWidth * 0.42)))
      : 460
  );
  const [isResizingTopDown, setIsResizingTopDown] = useState(false);
  const [workingSection, setWorkingSection] = useState<WorkingSectionRange | null>(null);
  const [carouselBoundaryBumpTick, setCarouselBoundaryBumpTick] = useState(0);
  const [showScrapBin, setShowScrapBin] = useState(false);
  // Offloaded Scrap Bin: keep ONLY count in live memory; load drawings from disk ONLY when user opens Scrap Bin!
  const [scrapCount, setScrapCount] = useState(0);
  const [loadedScrapItems, setLoadedScrapItems] = useState<ScrapItem[]>([]);
  const [showRecycleBin, setShowRecycleBin] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showScriptAlignedPdfModal, setShowScriptAlignedPdfModal] = useState(false);
  const [cachedOriginalPdf, setCachedOriginalPdf] = useState<{
    bytes: Uint8Array;
    fileName: string;
  } | null>(null);
  const [showImageSeqModal, setShowImageSeqModal] = useState(false);
  const [showMovieExportModal, setShowMovieExportModal] = useState(false);
  const [showEditExportModal, setShowEditExportModal] = useState(false);
  const [editExportOptions, setEditExportOptions] = useState<EditTimelineExportOptions>(
    DEFAULT_EDIT_EXPORT_OPTIONS
  );
  const [recentFiles, setRecentFiles] = useState<RecentProjectEntry[]>(() => {
    try {
      const raw = localStorage.getItem('scriptsketch_recent_files_v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [cloudConfig, setCloudConfig] = useState<CloudStorageConfig>(() => {
    try {
      const raw = localStorage.getItem('scriptsketch_cloud_config_v1');
      return raw ? JSON.parse(raw) : { provider: 'none' };
    } catch {
      return { provider: 'none' };
    }
  });
  const [showPerspectivePopover, setShowPerspectivePopover] = useState(false);
  const [pendingScriptCompare, setPendingScriptCompare] = useState<{
    fileName: string;
    title?: string;
    lines: ReturnType<typeof parseScreenplay>['lines'];
    plan: ScriptComparePlan;
  } | null>(null);
  const [isEditingPerspective, setIsEditingPerspective] = useState(false);
  const [showSketchPopover, setShowSketchPopover] = useState(false);
  const [showPressurePopover, setShowPressurePopover] = useState(false);
  const [showSizePopover, setShowSizePopover] = useState(false);
  const [showSmoothPopover, setShowSmoothPopover] = useState(false);
  const [isEyedropping, setIsEyedropping] = useState(false);
  const [showColorBox, setShowColorBox] = useState(false);
  const [editingCanvasBg, setEditingCanvasBg] = useState(false);
  const paletteDockRef = useRef<HTMLDivElement>(null);
  const [activeDrawLayer, setActiveDrawLayer] = useState<'background' | 'character' | 'sketch'>('character');
  const [showPanelNotePopover, setShowPanelNotePopover] = useState(false);
  const [panelNoteTitleDraft, setPanelNoteTitleDraft] = useState('');
  const [panelNoteBodyDraft, setPanelNoteBodyDraft] = useState('');
  const [panelNoteExcerpt, setPanelNoteExcerpt] = useState<string | undefined>(undefined);
  const [imageSeqOptions, setImageSeqOptions] = useState<ImageSequenceExportOptions>(
    DEFAULT_IMAGE_SEQ_OPTIONS
  );
  const onionPopoverWrapRef = useRef<HTMLDivElement>(null);
  const perspectivePopoverWrapRef = useRef<HTMLDivElement>(null);
  const sketchPopoverWrapRef = useRef<HTMLDivElement>(null);
  const pressurePopoverWrapRef = useRef<HTMLDivElement>(null);
  const sizePopoverWrapRef = useRef<HTMLDivElement>(null);
  const smoothPopoverWrapRef = useRef<HTMLDivElement>(null);
  const scratchBtnRef = useRef<HTMLButtonElement>(null);
  const scratchPullRef = useRef<{
    startX: number;
    startY: number;
    btnLeft: number;
    btnBottom: number;
    dragging: boolean;
  } | null>(null);
  const [pdfOptions, setPdfOptions] = useState<PdfExportOptions>(DEFAULT_PDF_OPTIONS);
  const [pendingMergeFile, setPendingMergeFile] = useState<{
    project: ScriptSketchProject;
    filePath: string | null;
    fileName: string;
  } | null>(null);
  const [showOnionPopover, setShowOnionPopover] = useState(false);
  const [showFileMenu, setShowFileMenu] = useState(false);
  const fileMenuWrapRef = useRef<HTMLDivElement>(null);
  const [hasEnteredWorkspace, setHasEnteredWorkspace] = useState(false);
  const [collabConfig, setCollabConfig] = useState<CollabSessionConfig>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('scriptsketch_collab_profile_v1') || '{}');
      const urlRoom =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('room')
          : null;
      return {
        active: false,
        roomId: urlRoom ? urlRoom.toUpperCase() : saved.roomId || '',
        password: saved.password || '',
        displayName: saved.displayName || 'Artist',
        relayUrl: saved.relayUrl || '',
        isHostInitializer: false,
      };
    } catch {
      return { active: false, roomId: '', password: '', displayName: 'Artist', relayUrl: '' };
    }
  });
  const [collabPeers, setCollabPeers] = useState<CollabPeerPresence[]>([]);
  const [collabStatus, setCollabStatus] = useState<'connecting' | 'connected' | 'offline' | 'auth-error'>('offline');
  const [collabStatusDetail, setCollabStatusDetail] = useState<string | undefined>(undefined);
  const [linkedDriveFile, setLinkedDriveFile] = useState<LinkedDriveFile | null>(null);
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const driveBaseSnapshotRef = useRef<ScriptSketchProject | null>(null);
  const collabSessionRef = useRef<ScriptSketchCollabSession | null>(null);
  const suppressCollabBroadcastRef = useRef(false);
  const projectLatestRef = useRef(project);
  projectLatestRef.current = project;
  const [toast, setToast] = useState<string | null>(null);
  const [isEditingBottomScript, setIsEditingBottomScript] = useState(false);
  const [bottomTextDraft, setBottomTextDraft] = useState('');
  const [bottomCharDraft, setBottomCharDraft] = useState('');
  const [showAddPanelMenu, setShowAddPanelMenu] = useState(false);
  const wordDragAnchorRef = useRef<number | null>(null);
  const [showSaveReminder, setShowSaveReminder] = useState(false);
  const lastSaveTimeRef = useRef<number>(Date.now());

  // Record Timing & Playback mode
  const [isRecordingTiming, setIsRecordingTiming] = useState(false);
  const recordStepStartRef = useRef<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const playTimerRef = useRef<number | null>(null);

  // Hidden file inputs for non-Electron / web / iOS fallback
  const scriptInputRef = useRef<HTMLInputElement>(null);
  const revisionInputRef = useRef<HTMLInputElement>(null);
  const pendingFreshScriptRef = useRef(false);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const colorPickerRef = useRef<HTMLInputElement>(null);
  const [editingSwatch, setEditingSwatch] = useState<{
    group: 'greys' | 'colors';
    index: number;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  // Sync initial offloaded scrap count without loading scrap drawings into memory
  useEffect(() => {
    if (window.scriptSketchAPI?.getScrapCount) {
      window.scriptSketchAPI.getScrapCount().then((n) => setScrapCount(n));
    } else {
      try {
        const raw = localStorage.getItem('scriptsketch_scrapbin');
        if (raw) setScrapCount((JSON.parse(raw) as ScrapItem[]).length);
      } catch {
        // ignore
      }
    }
  }, []);

  const appendOffloadedScrap = useCallback(async (newItems: ScrapItem[]) => {
    if (newItems.length === 0) return;
    if (window.scriptSketchAPI?.appendScrapBin) {
      const total = await window.scriptSketchAPI.appendScrapBin(newItems);
      setScrapCount(total);
    } else {
      try {
        const raw = localStorage.getItem('scriptsketch_scrapbin');
        const existing = raw ? (JSON.parse(raw) as ScrapItem[]) : [];
        const merged = [...newItems, ...existing];
        localStorage.setItem('scriptsketch_scrapbin', JSON.stringify(merged));
        setScrapCount(merged.length);
      } catch {
        // ignore
      }
    }
  }, []);

  const saveOffloadedScrap = useCallback(async (items: ScrapItem[]) => {
    setLoadedScrapItems(items);
    if (window.scriptSketchAPI?.saveScrapBin) {
      const total = await window.scriptSketchAPI.saveScrapBin(items);
      setScrapCount(total);
    } else {
      try {
        localStorage.setItem('scriptsketch_scrapbin', JSON.stringify(items));
        setScrapCount(items.length);
      } catch {
        // ignore
      }
    }
  }, []);

  const openScrapBinOnDemand = useCallback(async () => {
    if (window.scriptSketchAPI?.loadScrapBin) {
      const items = await window.scriptSketchAPI.loadScrapBin();
      setLoadedScrapItems(items);
      setScrapCount(items.length);
    } else {
      try {
        const raw = localStorage.getItem('scriptsketch_scrapbin');
        const items = raw ? (JSON.parse(raw) as ScrapItem[]) : [];
        setLoadedScrapItems(items);
        setScrapCount(items.length);
      } catch {
        setLoadedScrapItems([]);
      }
    }
    setShowScrapBin(true);
  }, []);

  const closeScrapBinAndReleaseMemory = useCallback(() => {
    setShowScrapBin(false);
    // Immediately free scrap drawings from React memory!
    setLoadedScrapItems([]);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Save reminder every 10 minutes
  useEffect(() => {
    if (showSplash) return;
    lastSaveTimeRef.current = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - lastSaveTimeRef.current >= 10 * 60 * 1000) {
        setShowSaveReminder(true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [showSplash]);

  // Derive scenes defined by sluglines and find which scene the current panel belongs to
  const sceneMeta = useMemo(() => {
    const scenes: { sceneId: string; sceneNumber: number; startIndex: number; label: string; color: string }[] = [];
    project.panels.forEach((p, idx) => {
      if (p.scriptType === 'slugline') {
        const num = scenes.length + 1;
        scenes.push({
          sceneId: p.id,
          sceneNumber: num,
          startIndex: idx,
          label: p.text,
          color: SCENE_PIE_COLORS[(num - 1) % SCENE_PIE_COLORS.length],
        });
      }
    });
    if (scenes.length === 0 && project.panels.length > 0) {
      scenes.push({
        sceneId: project.panels[0].id,
        sceneNumber: 1,
        startIndex: 0,
        label: 'SCENE 1',
        color: SCENE_PIE_COLORS[0],
      });
    }
    return scenes;
  }, [project.panels]);

  const currentSceneIdRef = useRef<string | null>(null);
  const currentSceneId = useMemo(() => {
    let active: string | null = sceneMeta[0]?.sceneId ?? null;
    for (const s of sceneMeta) {
      if (s.startIndex <= currentIndex) active = s.sceneId;
      else break;
    }
    return active;
  }, [sceneMeta, currentIndex]);
  currentSceneIdRef.current = currentSceneId;

  // Track active time spent drawing in this project & per scene (stops after 1 minute of inactivity)
  const lastActivityRef = useRef<number>(Date.now());
  useEffect(() => {
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', bump);
    window.addEventListener('pointermove', bump);
    window.addEventListener('keydown', bump);
    return () => {
      window.removeEventListener('pointerdown', bump);
      window.removeEventListener('pointermove', bump);
      window.removeEventListener('keydown', bump);
    };
  }, []);

  useEffect(() => {
    if (showSplash) return;
    const interval = window.setInterval(() => {
      const isVisible = document.visibilityState === 'visible';
      const isActiveRecently = Date.now() - lastActivityRef.current < 60_000;
      if (isVisible && isActiveRecently) {
        const sceneId = currentSceneIdRef.current;
        setProject((p) => {
          const prevSceneMap = p.sceneDrawingTimeSeconds || {};
          const nextSceneMap = sceneId
            ? { ...prevSceneMap, [sceneId]: (prevSceneMap[sceneId] || 0) + 1 }
            : prevSceneMap;
          return {
            ...p,
            drawingTimeSeconds: (p.drawingTimeSeconds || 0) + 1,
            sceneDrawingTimeSeconds: nextSceneMap,
          };
        });
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [showSplash]);

  const sceneTimeSlices = useMemo<SceneTimeSlice[]>(() => {
    const map = project.sceneDrawingTimeSeconds || {};
    return sceneMeta.map((s, sIdx) => {
      const nextStart =
        sIdx + 1 < sceneMeta.length ? sceneMeta[sIdx + 1].startIndex : project.panels.length;
      let drawnInScene = 0;
      const totalInScene = Math.max(0, nextStart - s.startIndex);
      for (let i = s.startIndex; i < nextStart; i++) {
        if (project.panels[i]?.elements.length > 0) drawnInScene++;
      }
      return {
        sceneId: s.sceneId,
        sceneNumber: s.sceneNumber,
        label: s.label,
        color: s.color,
        seconds: map[s.sceneId] || 0,
        drawnPanels: drawnInScene,
        totalPanels: totalInScene,
      };
    });
  }, [sceneMeta, project.sceneDrawingTimeSeconds, project.panels]);

  const drawnPanelCount = useMemo(
    () => project.panels.filter((p) => p.elements.length > 0).length,
    [project.panels]
  );

  // Count distinct shots (consecutive panels sharing a shotId = 1 shot; ungrouped panels = 1 shot each)
  const shotCount = useMemo(() => {
    let count = 0;
    for (let i = 0; i < project.panels.length; i++) {
      const currShot = project.panels[i].shotId;
      const prevShot = i > 0 ? project.panels[i - 1].shotId : undefined;
      if (!currShot || currShot !== prevShot) {
        count++;
      }
    }
    return count;
  }, [project.panels]);

  const totalRuntimeSeconds = useMemo(
    () => project.panels.reduce((acc, p) => acc + (p.durationSeconds || 0), 0),
    [project.panels]
  );

  const sequenceCount = useMemo(() => {
    const seqs = new Set<string>();
    for (const p of project.panels) {
      if (p.sequenceCode) seqs.add(p.sequenceCode);
    }
    return seqs.size;
  }, [project.panels]);

  const currentSceneContext = useMemo(() => {
    let idx = 0;
    for (let i = 0; i < sceneMeta.length; i++) {
      if (sceneMeta[i].startIndex <= currentIndex) idx = i;
      else break;
    }
    const meta = sceneMeta[idx];
    const startIdx = meta ? meta.startIndex : 0;
    const endIdx =
      idx + 1 < sceneMeta.length
        ? sceneMeta[idx + 1].startIndex - 1
        : Math.max(0, project.panels.length - 1);
    return {
      sceneId: meta?.sceneId || project.panels[0]?.id || 'scene-1',
      label: meta?.label || 'SCENE 1',
      panels: project.panels.slice(startIdx, endIdx + 1),
    };
  }, [sceneMeta, currentIndex, project.panels]);

  const allScriptCharacters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of project.panels) {
      if (!p.character) continue;
      const norm = p.character
        .replace(/\([^)]*\)/g, '')
        .replace(/\^$/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase();
      if (!norm) continue;
      counts.set(norm, (counts.get(norm) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);
  }, [project.panels]);

  const handleUpdateSceneStage = useCallback((sceneId: string, nextStage: SceneStageData) => {
    setProject((proj) => ({
      ...proj,
      sceneStages: {
        ...(proj.sceneStages || {}),
        [sceneId]: nextStage,
      },
    }));
  }, []);

  const handleUpdateCharacterColor = useCallback((characterName: string, nextColor: string) => {
    const normKey = characterName
      .trim()
      .replace(/\([^)]*\)/g, '')
      .replace(/\^$/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
    if (!normKey) return;
    setProject((proj) => {
      const nextColors: Record<string, string> = { ...proj.characterColors };
      // Update any existing variant keys (e.g. "ALICE (V.O.)") as well as canonical key
      for (const k of Object.keys(nextColors)) {
        const kNorm = k
          .trim()
          .replace(/\([^)]*\)/g, '')
          .replace(/\^$/, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toUpperCase();
        if (kNorm === normKey) {
          nextColors[k] = nextColor;
        }
      }
      nextColors[normKey] = nextColor;

      // Also sync stored actor color across all scene stages
      let nextStages = proj.sceneStages;
      if (proj.sceneStages) {
        nextStages = { ...proj.sceneStages };
        for (const [sid, st] of Object.entries(proj.sceneStages)) {
          if (st.characters.some((c) => c.name.trim().toUpperCase() === normKey)) {
            nextStages[sid] = {
              ...st,
              characters: st.characters.map((c) =>
                c.name.trim().toUpperCase() === normKey ? { ...c, color: nextColor } : c
              ),
            };
          }
        }
      }
      return {
        ...proj,
        characterColors: nextColors,
        sceneStages: nextStages,
      };
    });
  }, []);

  const aspectPreset = useMemo(
    () => getAspectRatioPreset(project.aspectRatioId),
    [project.aspectRatioId]
  );

  // Active navigation bounds (scoped to Working Section when set, otherwise full script)
  const navMinIndex = workingSection ? Math.max(0, Math.min(workingSection.startIndex, project.panels.length - 1)) : 0;
  const navMaxIndex = workingSection
    ? Math.max(navMinIndex, Math.min(workingSection.endIndex, project.panels.length - 1))
    : Math.max(0, project.panels.length - 1);

  const safeIndex = Math.max(navMinIndex, Math.min(currentIndex, navMaxIndex));
  const currentPanel = project.panels[safeIndex];
  const prevPanel = safeIndex > navMinIndex ? project.panels[safeIndex - 1] : undefined;
  const nextPanel = safeIndex < navMaxIndex ? project.panels[safeIndex + 1] : undefined;

  // Update elements on current panel with unified undo history
  const handleUpdateCurrentElements = useCallback(
    (nextElements: VectorElement[], commitHistory = true) => {
      if (!currentPanel) return;
      const panelId = currentPanel.id;

      setProject((proj) => {
        if (commitHistory) {
          pushUndoSnapshot(proj.panels);
        }
        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.id === panelId ? { ...p, elements: nextElements } : p
          ),
        };
      });
    },
    [currentPanel, pushUndoSnapshot]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previousPanels = prev[prev.length - 1];
      setProject((proj) => {
        setRedoStack((r) => [proj.panels, ...r.slice(0, 59)]);
        setCurrentIndex((idx) => Math.max(0, Math.min(idx, previousPanels.length - 1)));
        return { ...proj, panels: previousPanels };
      });
      setSelectedIds(new Set());
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const nextPanels = prev[0];
      setProject((proj) => {
        setUndoStack((u) => [...u.slice(-59), proj.panels]);
        setCurrentIndex((idx) => Math.max(0, Math.min(idx, nextPanels.length - 1)));
        return { ...proj, panels: nextPanels };
      });
      setSelectedIds(new Set());
      return prev.slice(1);
    });
  }, []);

  // Copy & Paste (selected vector elements OR entire panel)
  const handleCopy = useCallback(() => {
    if (!currentPanel || currentPanel.elements.length === 0) return;
    const toCopy =
      selectedIds.size > 0
        ? currentPanel.elements.filter((el) => selectedIds.has(el.id))
        : currentPanel.elements;
    if (toCopy.length === 0) return;
    setClipboard(cloneVectorElements(toCopy, uuidv4, 0, 0));
    showToast(
      selectedIds.size > 0
        ? `Copied ${toCopy.length} vector element(s)`
        : `Copied entire panel (${toCopy.length} vectors)`
    );
  }, [currentPanel, selectedIds, showToast]);

  const handlePaste = useCallback(() => {
    if (!currentPanel || clipboard.length === 0) return;
    const cloned = cloneVectorElements(clipboard, uuidv4, 18, 18);
    handleUpdateCurrentElements([...currentPanel.elements, ...cloned], true);
    setSelectedIds(new Set(cloned.map((c) => c.id)));
    showToast(`Pasted ${cloned.length} vector element(s)`);
  }, [currentPanel, clipboard, handleUpdateCurrentElements, showToast]);

  const handleDeleteSelected = useCallback(() => {
    if (!currentPanel || selectedIds.size === 0) return;
    const next = currentPanel.elements.filter((el) => !selectedIds.has(el.id));
    handleUpdateCurrentElements(next, true);
    setSelectedIds(new Set());
  }, [currentPanel, selectedIds, handleUpdateCurrentElements]);

  // Jump to a panel from Script Mode or Outline View:
  // If the target panel is outside the active Working Section, shift the Working Section
  // to begin with the scene containing that panel (preserving the current scene span, defaulting to 3 scenes)!
  const handleJumpToPanelWithSection = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(idx, project.panels.length - 1));
      if (workingSection && (clamped < workingSection.startIndex || clamped > workingSection.endIndex)) {
        const scenes = computeSceneSpans(project.panels);
        if (scenes.length > 0) {
          let targetSceneIdx = 0;
          let prevStartScene = 0;
          let prevEndScene = Math.min(scenes.length - 1, 2);
          for (let i = 0; i < scenes.length; i++) {
            if (clamped >= scenes[i].startIndex && clamped <= scenes[i].endIndex) {
              targetSceneIdx = i;
            }
            if (workingSection.startIndex >= scenes[i].startIndex && workingSection.startIndex <= scenes[i].endIndex) {
              prevStartScene = i;
            }
            if (workingSection.endIndex >= scenes[i].startIndex && workingSection.endIndex <= scenes[i].endIndex) {
              prevEndScene = i;
            }
          }
          const span = Math.max(0, prevEndScene - prevStartScene);
          const nextEndScene = Math.min(scenes.length - 1, targetSceneIdx + span);
          setWorkingSection({
            startIndex: scenes[targetSceneIdx].startIndex,
            endIndex: scenes[nextEndScene].endIndex,
          });
        }
      }
      setCurrentIndex(clamped);
      setSelectedIds(new Set());
    },
    [project.panels, workingSection]
  );

  // Navigation (respects active Working Section range when set, and signals boundary bump in carousel!)
  const goToPanel = useCallback(
    (idx: number) => {
      if (idx < navMinIndex || idx > navMaxIndex) {
        setCarouselBoundaryBumpTick((t) => t + 1);
      }
      const clamped = Math.max(navMinIndex, Math.min(idx, navMaxIndex));
      setCurrentIndex(clamped);
      setSelectedIds(new Set());
    },
    [navMinIndex, navMaxIndex]
  );

  const makeChangeEntry = (
    kind: ScriptChangeKind,
    summary: string,
    beforeText?: string,
    afterText?: string
  ): ScriptChangeEntry => ({
    id: uuidv4(),
    kind,
    timestamp: new Date().toISOString(),
    summary,
    beforeText,
    afterText,
  });

  // Update a panel's script text / dialogue / character (from Drawing Mode or Grid Mode) and log the change
  const handleUpdatePanelScript = useCallback(
    (panelId: string, patch: { text: string; character?: string }) => {
      setProject((proj) => {
        const idx = proj.panels.findIndex((p) => p.id === panelId);
        if (idx === -1) return proj;
        const target = proj.panels[idx];
        const nextText = patch.text.trim();
        const nextChar =
          target.scriptType === 'dialogue'
            ? (patch.character ?? target.character ?? '').trim().toUpperCase() || undefined
            : target.character;

        if (nextText === target.text && nextChar === target.character) return proj;

        pushUndoSnapshot(proj.panels);
        const beforeLabel = target.character ? `${target.character}: ${target.text}` : target.text;
        const afterLabel = nextChar ? `${nextChar}: ${nextText}` : nextText;
        const change = makeChangeEntry(
          'altered',
          `Edited panel #${idx + 1} (${target.scriptType})`,
          beforeLabel,
          afterLabel
        );

        const nextColors = nextChar
          ? assignCharacterColors(
              [{ scriptType: 'dialogue', character: nextChar, text: nextText, normalizedKey: '' }],
              proj.characterColors
            )
          : proj.characterColors;

        return {
          ...proj,
          characterColors: nextColors,
          panels: proj.panels.map((p) =>
            p.id === panelId
              ? {
                  ...p,
                  text: nextText,
                  character: nextChar,
                  normalizedKey: makeNormalizedKey(p.scriptType, nextText, nextChar),
                }
              : p
          ),
          scriptChanges: [change, ...(proj.scriptChanges || [])],
        };
      });
      showToast('Updated panel script text');
    },
    [pushUndoSnapshot, showToast]
  );

  // Helper to evenly partition word indices across `count` panels sharing one line of text
  const computeAutoWordRanges = (
    text: string,
    count: number
  ): { startWord: number; endWord: number }[] => {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const n = words.length;
    if (n === 0 || count <= 1) {
      return Array.from({ length: Math.max(1, count) }, () => ({
        startWord: 0,
        endWord: Math.max(0, n - 1),
      }));
    }
    const ranges: { startWord: number; endWord: number }[] = [];
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * n) / count);
      const end = Math.max(start, Math.floor(((i + 1) * n) / count) - 1);
      ranges.push({ startWord: Math.min(start, n - 1), endWord: Math.min(end, n - 1) });
    }
    return ranges;
  };

  // Add a new panel AFTER the current panel:
  // - mode === 'same-line' (default): shares the current line of text and auto-splits highlighted words
  //   into halves (2 panels), thirds (3 panels), quarters (4 panels), etc.
  // - mode === 'blank': not associated with any text (left blank)
  const handleAddPanelAfter = useCallback(
    (mode: 'same-line' | 'blank' = 'same-line') => {
      setShowAddPanelMenu(false);
      const insertAt = safeIndex + 1;

      if (mode === 'blank' || !currentPanel || !currentPanel.text.trim()) {
        const newPanel: StoryboardPanel = {
          id: uuidv4(),
          scriptType: 'action',
          text: '',
          normalizedKey: `action||extra-${Date.now()}`,
          elements: [],
          durationSeconds: 2.0,
        };
        setProject((proj) => {
          pushUndoSnapshot(proj.panels);
          const next = [...proj.panels];
          next.splice(insertAt, 0, newPanel);
          return {
            ...proj,
            panels: next,
          };
        });
        setCurrentIndex(insertAt);
        setSelectedIds(new Set());
        showToast(`Added blank panel #${insertAt + 1}`);
        return;
      }

      // Same-line mode: group current panel + any existing siblings on this line + the new panel
      const groupId = currentPanel.lineGroupId || uuidv4();
      const newPanel: StoryboardPanel = {
        id: uuidv4(),
        scriptType: currentPanel.scriptType,
        character: currentPanel.character,
        isFirstDialogueLine: false,
        text: currentPanel.text,
        normalizedKey: `${currentPanel.normalizedKey}-part-${Date.now()}`,
        elements: [],
        durationSeconds: 2.0,
        lineGroupId: groupId,
      };

      setProject((proj) => {
        pushUndoSnapshot(proj.panels);
        const next = proj.panels.map((p, idx) =>
          idx === safeIndex && !p.lineGroupId ? { ...p, lineGroupId: groupId } : p
        );
        next.splice(insertAt, 0, newPanel);

        // Find all panels belonging to this lineGroupId in order and auto-divide word highlights (1/2, 1/3, 1/4...)
        const groupIndices: number[] = [];
        next.forEach((p, idx) => {
          if (p.lineGroupId === groupId) groupIndices.push(idx);
        });
        const ranges = computeAutoWordRanges(currentPanel.text, groupIndices.length);
        groupIndices.forEach((pIdx, slot) => {
          next[pIdx] = {
            ...next[pIdx],
            highlightRange: ranges[slot],
          };
        });

        return {
          ...proj,
          panels: next,
        };
      });
      setCurrentIndex(insertAt);
      setSelectedIds(new Set());
      showToast(`Added panel #${insertAt + 1} on same line (drag words to adjust highlight)`);
    },
    [safeIndex, currentPanel, pushUndoSnapshot, showToast]
  );

  // Update the artist-selected highlighted word range for the current panel
  const handleSetCurrentHighlightRange = useCallback(
    (startWord: number, endWord: number) => {
      if (!currentPanel) return;
      const s = Math.min(startWord, endWord);
      const e = Math.max(startWord, endWord);
      setProject((proj) => ({
        ...proj,
        panels: proj.panels.map((p) =>
          p.id === currentPanel.id ? { ...p, highlightRange: { startWord: s, endWord: e } } : p
        ),
      }));
    },
    [currentPanel]
  );

  // Duplicate current panel (including its drawing, script text, and timing) right after it
  const handleDuplicateCurrentPanel = useCallback(() => {
    if (!currentPanel) return;
    const duplicated: StoryboardPanel = {
      ...currentPanel,
      id: uuidv4(),
      normalizedKey: `${currentPanel.normalizedKey}-dup-${Date.now()}`,
      elements: cloneVectorElements(currentPanel.elements, uuidv4, 0, 0),
    };
    const insertAt = safeIndex + 1;
    setProject((proj) => {
      pushUndoSnapshot(proj.panels);
      const next = [...proj.panels];
      next.splice(insertAt, 0, duplicated);
      return { ...proj, panels: next };
    });
    setCurrentIndex(insertAt);
    setSelectedIds(new Set());
    showToast(`Duplicated panel -> #${insertAt + 1}`);
  }, [currentPanel, safeIndex, pushUndoSnapshot, showToast]);

  // Duplicate one or more panels (used in Grid View multi-select)
  const handleDuplicatePanels = useCallback(
    (panelIndices: number[]) => {
      const sorted = [...new Set(panelIndices)].sort((a, b) => a - b);
      if (sorted.length === 0) return;
      const insertAfter = sorted[sorted.length - 1] + 1;
      setProject((proj) => {
        pushUndoSnapshot(proj.panels);
        const clones: StoryboardPanel[] = sorted
          .map((idx) => proj.panels[idx])
          .filter(Boolean)
          .map((p) => ({
            ...p,
            id: uuidv4(),
            normalizedKey: `${p.normalizedKey}-dup-${Date.now()}`,
            elements: cloneVectorElements(p.elements, uuidv4, 0, 0),
          }));
        const next = [...proj.panels];
        next.splice(insertAfter, 0, ...clones);
        return { ...proj, panels: next };
      });
      setCurrentIndex(insertAfter);
      showToast(`Duplicated ${sorted.length} panel${sorted.length === 1 ? '' : 's'}`);
    },
    [pushUndoSnapshot, showToast]
  );

  // Send one or more panels to the Recycle Bin (used in Grid View multi-select)
  const handleDeletePanelsToBin = useCallback(
    (panelIndices: number[]) => {
      const idxSet = new Set(panelIndices);
      if (idxSet.size === 0) return;
      const now = new Date().toISOString();
      setProject((proj) => {
        pushUndoSnapshot(proj.panels);
        const deletedItems: DeletedPanelItem[] = [];
        const remaining: StoryboardPanel[] = [];
        proj.panels.forEach((p, idx) => {
          if (idxSet.has(idx)) {
            deletedItems.push({
              id: uuidv4(),
              originalIndex: idx,
              panel: p,
              deletedAt: now,
            });
          } else {
            remaining.push(p);
          }
        });
        const nextPanels =
          remaining.length > 0
            ? remaining
            : [
                {
                  id: uuidv4(),
                  scriptType: 'action' as const,
                  text: '',
                  normalizedKey: `action||blank-${Date.now()}`,
                  elements: [],
                  durationSeconds: 2.0,
                },
              ];
        const deletedWithText = deletedItems.filter((d) => d.panel.text && d.panel.text.trim());
        return {
          ...proj,
          panels: nextPanels,
          deletedPanels: [...deletedItems.reverse(), ...(proj.deletedPanels || [])],
          scriptChanges:
            deletedWithText.length > 0
              ? [
                  makeChangeEntry(
                    'deleted',
                    `Deleted ${deletedWithText.length} script line${deletedWithText.length === 1 ? '' : 's'} from Grid View`
                  ),
                  ...(proj.scriptChanges || []),
                ]
              : proj.scriptChanges || [],
        };
      });
      setCurrentIndex((idx) => Math.max(0, Math.min(idx, project.panels.length - idxSet.size - 1)));
      showToast(`Moved ${idxSet.size} panel${idxSet.size === 1 ? '' : 's'} to Recycle Bin`);
    },
    [pushUndoSnapshot, project.panels.length, showToast]
  );

/**
 * If an insertion index falls strictly between two panels belonging to a different grouped shot,
 * snap it to the closer edge of that shot so grouped shots are NEVER split apart.
 */
function snapInsertOutOfForeignShot(
  remaining: StoryboardPanel[],
  insertIdx: number,
  movingShotId?: string
): number {
  const idx = Math.max(0, Math.min(insertIdx, remaining.length));
  if (idx <= 0 || idx >= remaining.length) return idx;
  const leftShot = remaining[idx - 1].shotId;
  const rightShot = remaining[idx].shotId;
  if (!leftShot || leftShot !== rightShot || (movingShotId && leftShot === movingShotId)) {
    return idx;
  }
  let start = idx - 1;
  while (start > 0 && remaining[start - 1].shotId === leftShot) start--;
  let end = idx;
  while (end < remaining.length && remaining[end].shotId === leftShot) end++;
  return idx - start <= end - idx ? start : end;
}

/**
 * Guarantee that every grouped shot consists solely of 2+ adjacent panels.
 * Any panel isolated from its shotId (neither neighbor shares it) has its shotId cleared.
 */
function clearIsolatedShotPanels(panels: StoryboardPanel[]): StoryboardPanel[] {
  let changed = false;
  const out = panels.map((p, i) => {
    if (!p.shotId) return p;
    const leftSame = i > 0 && panels[i - 1].shotId === p.shotId;
    const rightSame = i < panels.length - 1 && panels[i + 1].shotId === p.shotId;
    if (!leftSame && !rightSame) {
      changed = true;
      return { ...p, shotId: undefined };
    }
    return p;
  });
  return changed ? out : panels;
}

  // Group selected panels in Grid View into a single camera Shot (always contiguous & undoable!)
  const handleGroupShot = useCallback(
    (panelIndices: number[]) => {
      const sorted = [...new Set(panelIndices)].sort((a, b) => a - b);
      if (sorted.length < 2) return;
      const newShotId = uuidv4();
      setProject((proj) => {
        const valid = sorted.filter((i) => i >= 0 && i < proj.panels.length);
        if (valid.length < 2) return proj;
        pushUndoSnapshot(proj.panels);
        const idxSet = new Set(valid);
        const isAlreadyContiguous = valid[valid.length - 1] - valid[0] === valid.length - 1;
        let nextPanels: StoryboardPanel[];
        if (isAlreadyContiguous) {
          nextPanels = proj.panels.map((p, idx) =>
            idxSet.has(idx) ? { ...p, shotId: newShotId } : p
          );
        } else {
          // Pull non-adjacent selected panels together into a contiguous block at the earliest selected slot
          const groupedItems = valid.map((i) => ({ ...proj.panels[i], shotId: newShotId }));
          const remaining = proj.panels.filter((_, i) => !idxSet.has(i));
          const insertAt = snapInsertOutOfForeignShot(remaining, valid[0], newShotId);
          nextPanels = [
            ...remaining.slice(0, insertAt),
            ...groupedItems,
            ...remaining.slice(insertAt),
          ];
        }
        return {
          ...proj,
          panels: clearIsolatedShotPanels(nextPanels),
        };
      });
      showToast(`Grouped ${sorted.length} panels into one Shot`);
    },
    [pushUndoSnapshot, showToast]
  );

  // Remove selected panels from their Shot group (undoable!)
  const handleUngroupShot = useCallback(
    (panelIndices: number[]) => {
      if (panelIndices.length === 0) return;
      const idxSet = new Set(panelIndices);
      setProject((proj) => {
        pushUndoSnapshot(proj.panels);
        return {
          ...proj,
          panels: proj.panels.map((p, idx) =>
            idxSet.has(idx) ? { ...p, shotId: undefined } : p
          ),
        };
      });
      showToast('Ungrouped panel(s) from Shot');
    },
    [pushUndoSnapshot, showToast]
  );

  // Clicking outside of the File menu / Onion Skin / Perspective / Sketch / Size / Smooth / Color Sampler popovers hides them
  useEffect(() => {
    if (
      !showFileMenu &&
      !showOnionPopover &&
      !showPerspectivePopover &&
      !showSketchPopover &&
      !showPressurePopover &&
      !showSizePopover &&
      !showSmoothPopover &&
      !showColorBox
    ) {
      return;
    }
    const onPointerDownOutside = (e: PointerEvent) => {
      if (!(e.target instanceof Node)) return;
      if (showFileMenu && fileMenuWrapRef.current && !fileMenuWrapRef.current.contains(e.target)) {
        setShowFileMenu(false);
      }
      if (showOnionPopover && onionPopoverWrapRef.current && !onionPopoverWrapRef.current.contains(e.target)) {
        setShowOnionPopover(false);
      }
      if (
        showPerspectivePopover &&
        perspectivePopoverWrapRef.current &&
        !perspectivePopoverWrapRef.current.contains(e.target)
      ) {
        setShowPerspectivePopover(false);
      }
      if (
        showSketchPopover &&
        sketchPopoverWrapRef.current &&
        !sketchPopoverWrapRef.current.contains(e.target)
      ) {
        setShowSketchPopover(false);
      }
      if (
        showPressurePopover &&
        pressurePopoverWrapRef.current &&
        !pressurePopoverWrapRef.current.contains(e.target)
      ) {
        setShowPressurePopover(false);
      }
      if (
        showSizePopover &&
        sizePopoverWrapRef.current &&
        !sizePopoverWrapRef.current.contains(e.target)
      ) {
        setShowSizePopover(false);
      }
      if (
        showSmoothPopover &&
        smoothPopoverWrapRef.current &&
        !smoothPopoverWrapRef.current.contains(e.target)
      ) {
        setShowSmoothPopover(false);
      }
      if (
        showColorBox &&
        !isEyedropping &&
        paletteDockRef.current &&
        !paletteDockRef.current.contains(e.target)
      ) {
        setShowColorBox(false);
        setEditingSwatch(null);
        setEditingCanvasBg(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => window.removeEventListener('pointerdown', onPointerDownOutside, true);
  }, [
    showFileMenu,
    showOnionPopover,
    showPerspectivePopover,
    showSketchPopover,
    showPressurePopover,
    showSizePopover,
    showSmoothPopover,
    showColorBox,
    isEyedropping,
  ]);

  // Simultaneous Work: End-to-End Encrypted Yjs CRDT + Local IndexedDB Persistence + Offline Merge
  useEffect(() => {
    if (!collabConfig.active || !collabConfig.roomId) {
      collabSessionRef.current?.destroy();
      collabSessionRef.current = null;
      setCollabPeers([]);
      setCollabStatus('offline');
      setCollabStatusDetail(undefined);
      return;
    }

    const session = new ScriptSketchCollabSession({
      roomId: collabConfig.roomId,
      password: collabConfig.password,
      displayName: collabConfig.displayName,
      relayUrl: collabConfig.relayUrl,
      initialProject: projectLatestRef.current,
      isHostInitializer: Boolean(collabConfig.isHostInitializer),
      callbacks: {
        onRemoteProjectUpdate: (mergedProject) => {
          suppressCollabBroadcastRef.current = true;
          setProject(mergedProject);
          window.setTimeout(() => {
            suppressCollabBroadcastRef.current = false;
          }, 50);
        },
        onPeersChange: (peers) => setCollabPeers(peers),
        onStatusChange: (status, detail) => {
          setCollabStatus(status);
          setCollabStatusDetail(detail);
          if (status === 'auth-error') {
            showToast('Wrong password for this Simultaneous Work room');
          }
        },
      },
    });
    collabSessionRef.current = session;
    session.start();

    return () => {
      session.destroy();
      if (collabSessionRef.current === session) {
        collabSessionRef.current = null;
      }
    };
  }, [
    collabConfig.active,
    collabConfig.roomId,
    collabConfig.password,
    collabConfig.relayUrl,
    collabConfig.displayName,
    collabConfig.isHostInitializer,
  ]);

  // Push local edits into Yjs CRDT (auto-persisted to IndexedDB + encrypted delta broadcast!)
  useEffect(() => {
    if (!collabConfig.active || suppressCollabBroadcastRef.current) return;
    const session = collabSessionRef.current;
    if (!session) return;
    const timer = window.setTimeout(() => {
      session.pushLocalProject(project);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [project, collabConfig.active]);

  // Broadcast which panel we're currently viewing to collaborators
  useEffect(() => {
    if (!collabConfig.active) return;
    collabSessionRef.current?.updateLocalPanelIndex(currentIndex);
  }, [currentIndex, collabConfig.active]);

  // Track once the user leaves the Splash Screen so they can return to it anytime
  useEffect(() => {
    if (!showSplash) setHasEnteredWorkspace(true);
  }, [showSplash]);

  // Auto-switch to editorial red pen when entering Script Mode (in Markup mode) and restore
  // the user's previous storyboard ink color when returning to Draw / Grid / Outline Mode
  const prevShowScriptModeRef = useRef(showScriptMode);
  useEffect(() => {
    if (showScriptMode && !prevShowScriptModeRef.current && scriptMarkupMode) {
      if (prevDrawColorBeforeMarkupRef.current === null) {
        prevDrawColorBeforeMarkupRef.current = color;
      }
      setColor('#ef4444');
      if (tool === 'pan' || tool === 'select') setTool('pen');
    } else if (!showScriptMode && prevShowScriptModeRef.current) {
      if (prevDrawColorBeforeMarkupRef.current) {
        setColor(prevDrawColorBeforeMarkupRef.current);
        prevDrawColorBeforeMarkupRef.current = null;
      }
    }
    prevShowScriptModeRef.current = showScriptMode;
  }, [showScriptMode, scriptMarkupMode]);

  // Reset activeDrawLayer to character if project-wide Sketch Mode is disabled
  useEffect(() => {
    if (!project.sketchModeEnabled && activeDrawLayer === 'sketch') {
      setActiveDrawLayer('character');
    }
  }, [project.sketchModeEnabled, activeDrawLayer]);

  const recordRecentFile = useCallback((filePath: string, name?: string) => {
    if (!filePath) return;
    const baseName = name || filePath.split(/[\\/]/).pop() || filePath;
    setRecentFiles((prev) => {
      const filtered = prev.filter((item) => item.filePath !== filePath);
      const next: RecentProjectEntry[] = [
        { name: baseName, filePath, lastOpenedAt: new Date().toISOString() },
        ...filtered,
      ].slice(0, 5);
      try {
        localStorage.setItem('scriptsketch_recent_files_v1', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const handleUpdateCloudConfig = useCallback((next: CloudStorageConfig) => {
    setCloudConfig(next);
    try {
      localStorage.setItem('scriptsketch_cloud_config_v1', JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  // Capture Google OAuth redirect #access_token=... even when Splash is skipped (auto-resume mode!)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = params.get('access_token');
    if (!token) return;
    const expiresIn = Number(params.get('expires_in') || 3600);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setCloudConfig((prev) => {
      const next: CloudStorageConfig = {
        ...prev,
        provider: 'google-drive',
        googleAccessToken: token,
        googleTokenExpiresAt: Date.now() + expiresIn * 1000,
        googleConnected: true,
      };
      try {
        localStorage.setItem('scriptsketch_cloud_config_v1', JSON.stringify(next));
      } catch {}
      fetchGoogleUserProfile(token)
        .then((profile) => {
          if (!profile) return;
          setCloudConfig((curr) => {
            const enriched: CloudStorageConfig = {
              ...curr,
              googleAccountEmail: profile.email,
              googleAccountName: profile.name,
            };
            try {
              localStorage.setItem('scriptsketch_cloud_config_v1', JSON.stringify(enriched));
            } catch {}
            return enriched;
          });
        })
        .catch(() => {});
      return next;
    });
  }, []);

  // Auto-resume the last open project, panel, & linked Google Drive file from IndexedDB on startup!
  const hasAttemptedAutoResumeRef = useRef(false);
  useEffect(() => {
    if (hasAttemptedAutoResumeRef.current) return;
    hasAttemptedAutoResumeRef.current = true;
    loadLastWorkspaceSession().then((saved) => {
      if (!saved) return;
      const restoredPanels = saved.project.panels;
      const clampedIdx = Math.max(0, Math.min(saved.currentIndex || 0, restoredPanels.length - 1));
      setProject(saved.project);
      setCurrentIndex(clampedIdx);
      if (saved.linkedDriveFile) {
        setLinkedDriveFile(saved.linkedDriveFile);
        driveBaseSnapshotRef.current = JSON.parse(JSON.stringify(saved.project));
      }
      setHasEnteredWorkspace(true);
      setShowSplash(false);
      showToast(`Resumed "${saved.project.name}"`);
    });
  }, []);

  // Continuously persist active workspace snapshot to IndexedDB (debounced + immediate on iPad app switch/hide)
  const linkedDriveFileRef = useRef<LinkedDriveFile | null>(linkedDriveFile);
  linkedDriveFileRef.current = linkedDriveFile;
  const currentIndexRef = useRef<number>(currentIndex);
  currentIndexRef.current = currentIndex;

  useEffect(() => {
    if (!hasEnteredWorkspace) return;
    const timer = window.setTimeout(() => {
      saveLastWorkspaceSession({
        project: projectLatestRef.current,
        currentIndex: currentIndexRef.current,
        linkedDriveFile: linkedDriveFileRef.current,
        savedAt: Date.now(),
      });
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [hasEnteredWorkspace, project, currentIndex, linkedDriveFile]);

  useEffect(() => {
    if (!hasEnteredWorkspace) return;
    const flushNow = () => {
      saveLastWorkspaceSession({
        project: projectLatestRef.current,
        currentIndex: currentIndexRef.current,
        linkedDriveFile: linkedDriveFileRef.current,
        savedAt: Date.now(),
      });
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flushNow);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', flushNow);
    };
  }, [hasEnteredWorkspace]);

  // Proactive silent Google Drive token refresh (refreshes ~4 min before 1-hour expiry if account is remembered)
  useEffect(() => {
    if (!cloudConfig.googleAccountEmail || window.scriptSketchAPI?.isElectron) return;
    const clientId = cloudConfig.googleClientId?.trim() || DEFAULT_GOOGLE_CLIENT_ID;
    const trySilentRefresh = async () => {
      const res = await requestGoogleTokenViaGis({
        clientId,
        hintEmail: cloudConfig.googleAccountEmail,
        prompt: 'none',
        timeoutMs: 8000,
      });
      if (res?.accessToken) {
        handleUpdateCloudConfig({
          ...cloudConfig,
          provider: 'google-drive',
          googleClientId: clientId,
          googleAccessToken: res.accessToken,
          googleTokenExpiresAt: Date.now() + res.expiresIn * 1000,
          googleConnected: true,
        });
      }
    };

    const now = Date.now();
    const exp = cloudConfig.googleTokenExpiresAt || 0;
    if (!cloudConfig.googleAccessToken || now >= exp - 240000) {
      trySilentRefresh();
      return;
    }
    const waitMs = Math.max(5000, exp - now - 240000);
    const t = window.setTimeout(trySilentRefresh, waitMs);
    return () => window.clearTimeout(t);
  }, [
    cloudConfig.googleAccountEmail,
    cloudConfig.googleAccessToken,
    cloudConfig.googleTokenExpiresAt,
    cloudConfig.googleClientId,
    handleUpdateCloudConfig,
  ]);

  const handleUpdateCurrentBackgroundElements = useCallback(
    (nextElements: VectorElement[], commitHistory = true) => {
      if (!currentPanel) return;
      setProject((proj) => {
        if (commitHistory) pushUndoSnapshot(proj.panels);
        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.id === currentPanel.id ? { ...p, backgroundElements: nextElements } : p
          ),
        };
      });
    },
    [currentPanel, pushUndoSnapshot]
  );

  const handleUpdateCurrentSketchElements = useCallback(
    (nextElements: VectorElement[], commitHistory = true) => {
      if (!currentPanel) return;
      setProject((proj) => {
        if (commitHistory) pushUndoSnapshot(proj.panels);
        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.id === currentPanel.id ? { ...p, sketchElements: nextElements } : p
          ),
        };
      });
    },
    [currentPanel, pushUndoSnapshot]
  );

  const handleUpdateCurrentPerspectiveGuide = useCallback(
    (nextGuide: PerspectiveGuide) => {
      if (!currentPanel) return;
      setProject((proj) => ({
        ...proj,
        panels: proj.panels.map((p) =>
          p.id === currentPanel.id ? { ...p, perspectiveGuide: nextGuide } : p
        ),
      }));
    },
    [currentPanel]
  );

  // Assign or clear a 4-digit Sequence code across selected scenes (undoable!)
  const handleAssignSequence = useCallback(
    (sceneStartIndices: number[], sequenceCode: string | undefined) => {
      if (sceneStartIndices.length === 0) return;
      const startSet = new Set(sceneStartIndices);
      setProject((proj) => {
        pushUndoSnapshot(proj.panels);
        const spans = computeSceneSpans(proj.panels);
        const targetPanelIndices = new Set<number>();
        for (const sp of spans) {
          if (startSet.has(sp.startIndex)) {
            for (let i = sp.startIndex; i <= sp.endIndex; i++) {
              targetPanelIndices.add(i);
            }
          }
        }
        return {
          ...proj,
          panels: proj.panels.map((p, idx) =>
            targetPanelIndices.has(idx) ? { ...p, sequenceCode } : p
          ),
        };
      });
      showToast(
        sequenceCode
          ? `Assigned ${sceneStartIndices.length} scene${sceneStartIndices.length === 1 ? '' : 's'} to SEQ ${sequenceCode}`
          : `Removed Sequence from ${sceneStartIndices.length} scene${sceneStartIndices.length === 1 ? '' : 's'}`
      );
    },
    [pushUndoSnapshot, showToast]
  );

  // Insert a 4-digit Sequence marker starting at a panel/scene in Script Mode (flows until next sequence change)
  const handleInsertSequenceMarker = useCallback(
    (startPanelIndex: number, sequenceCode: string) => {
      setProject((proj) => {
        if (proj.panels.length === 0) return proj;
        pushUndoSnapshot(proj.panels);
        const clamped = Math.max(0, Math.min(startPanelIndex, proj.panels.length - 1));
        const existingSeqAtStart = proj.panels[clamped]?.sequenceCode;
        const nextPanels = proj.panels.map((p, idx) => {
          if (idx < clamped) return p;
          return p;
        });
        for (let i = clamped; i < nextPanels.length; i++) {
          if (i > clamped && nextPanels[i].sequenceCode && nextPanels[i].sequenceCode !== existingSeqAtStart) {
            break;
          }
          nextPanels[i] = { ...nextPanels[i], sequenceCode };
        }
        return {
          ...proj,
          panels: nextPanels,
        };
      });
      showToast(`Inserted SEQ ${sequenceCode} marker`);
    },
    [pushUndoSnapshot, showToast]
  );

  // Rename a Sequence with optional sequential cascade rule for following sequences (e.g. +10, +100, +1)
  const handleRenameSequence = useCallback(
    (oldCode: string, newCode: string, cascadeFuture: boolean, step: number) => {
      const normalizedNew = formatSequenceCode(newCode);
      setProject((proj) => {
        pushUndoSnapshot(proj.panels);
        const renameMap = new Map<string, string>();
        renameMap.set(oldCode, normalizedNew);

        if (cascadeFuture) {
          let seenOld = false;
          const futureCodes: string[] = [];
          for (const p of proj.panels) {
            if (p.sequenceCode === oldCode) {
              seenOld = true;
            } else if (seenOld && p.sequenceCode && !renameMap.has(p.sequenceCode)) {
              renameMap.set(p.sequenceCode, '');
              futureCodes.push(p.sequenceCode);
            }
          }
          const baseNum = parseInt(normalizedNew.replace(/\D/g, ''), 10) || 0;
          const safeStep = Math.max(1, step || 10);
          futureCodes.forEach((fc, i) => {
            renameMap.set(fc, formatSequenceCode(baseNum + safeStep * (i + 1)));
          });
        }

        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.sequenceCode && renameMap.has(p.sequenceCode)
              ? { ...p, sequenceCode: renameMap.get(p.sequenceCode) }
              : p
          ),
        };
      });
      showToast(
        cascadeFuture
          ? `Renamed SEQ ${oldCode} → ${normalizedNew} (+ cascaded following sequences)`
          : `Renamed SEQ ${oldCode} → ${normalizedNew}`
      );
    },
    [pushUndoSnapshot, showToast]
  );

  // Move a Sequence marker's starting boundary to any target panel/scene index (undoable!)
  const handleMoveSequenceMarker = useCallback(
    (sequenceCode: string, targetPanelIndex: number) => {
      setProject((proj) => {
        const oldStart = proj.panels.findIndex((p) => p.sequenceCode === sequenceCode);
        if (oldStart < 0 || oldStart === targetPanelIndex) return proj;
        pushUndoSnapshot(proj.panels);
        const clampedTarget = Math.max(0, Math.min(targetPanelIndex, proj.panels.length - 1));
        const nextPanels = [...proj.panels];

        if (clampedTarget < oldStart) {
          for (let i = clampedTarget; i < oldStart; i++) {
            nextPanels[i] = { ...nextPanels[i], sequenceCode };
          }
        } else {
          const prevSeq = oldStart > 0 ? proj.panels[oldStart - 1]?.sequenceCode : undefined;
          for (let i = oldStart; i < clampedTarget; i++) {
            nextPanels[i] = { ...nextPanels[i], sequenceCode: prevSeq };
          }
          const existingAtTarget = proj.panels[clampedTarget]?.sequenceCode;
          for (let i = clampedTarget; i < nextPanels.length; i++) {
            if (
              i > clampedTarget &&
              nextPanels[i].sequenceCode &&
              nextPanels[i].sequenceCode !== existingAtTarget &&
              nextPanels[i].sequenceCode !== sequenceCode
            ) {
              break;
            }
            nextPanels[i] = { ...nextPanels[i], sequenceCode };
          }
        }
        return { ...proj, panels: nextPanels };
      });
      showToast(`Moved SEQ ${sequenceCode} marker`);
    },
    [pushUndoSnapshot, showToast]
  );

  // Project Notes / Checklist handlers
  const handleAddNote = useCallback(
    (text: string, panelId?: string, panelIndexHint?: number, excerpt?: string) => {
      const note: ProjectNote = {
        id: uuidv4(),
        text,
        done: false,
        panelId,
        panelIndexHint,
        excerpt,
        createdAt: new Date().toISOString(),
      };
      setProject((proj) => ({
        ...proj,
        notes: [note, ...(proj.notes || [])],
      }));
      showToast(
        panelIndexHint !== undefined
          ? `Added note to Panel #${panelIndexHint + 1}`
          : 'Added note to checklist'
      );
    },
    [showToast]
  );

  const handleToggleNoteDone = useCallback((noteId: string) => {
    setProject((proj) => ({
      ...proj,
      notes: (proj.notes || []).map((n) =>
        n.id === noteId
          ? { ...n, done: !n.done, completedAt: !n.done ? new Date().toISOString() : undefined }
          : n
      ),
    }));
  }, []);

  const handleDeleteNote = useCallback((noteId: string) => {
    setProject((proj) => ({
      ...proj,
      notes: (proj.notes || []).filter((n) => n.id !== noteId),
    }));
  }, []);

  const handleClearCompletedNotes = useCallback(() => {
    setProject((proj) => ({
      ...proj,
      notes: (proj.notes || []).filter((n) => !n.done),
    }));
    showToast('Cleared completed notes bin');
  }, [showToast]);

  // Per-Sequence Compare & Merge handler (replace, append, or insert sequences one at a time!)
  const handleApplySequenceMerge = useCallback(
    (items: SequenceMergeItem[], incomingCharacterColors: Record<string, string>) => {
      if (items.length === 0) return;
      setProject((proj) => {
        pushUndoSnapshot(proj.panels);
        let nextPanels = [...proj.panels];
        let insertCursor = Math.min(safeIndex + 1, nextPanels.length);

        for (const item of items) {
          const clonedPanels: StoryboardPanel[] = item.incomingPanels.map((p) => ({
            ...p,
            id: uuidv4(),
            elements: cloneVectorElements(p.elements, uuidv4, 0, 0),
          }));

          if (item.action === 'replace') {
            if (item.sequenceCode) {
              const firstIdx = nextPanels.findIndex((p) => p.sequenceCode === item.sequenceCode);
              if (firstIdx >= 0) {
                let lastIdx = firstIdx;
                while (
                  lastIdx + 1 < nextPanels.length &&
                  nextPanels[lastIdx + 1].sequenceCode === item.sequenceCode
                ) {
                  lastIdx++;
                }
                nextPanels.splice(firstIdx, lastIdx - firstIdx + 1, ...clonedPanels);
                continue;
              }
            }
            nextPanels.push(...clonedPanels);
          } else if (item.action === 'insert-after-current') {
            nextPanels.splice(insertCursor, 0, ...clonedPanels);
            insertCursor += clonedPanels.length;
          } else if (item.action === 'append') {
            nextPanels.push(...clonedPanels);
          }
        }

        return {
          ...proj,
          characterColors: { ...incomingCharacterColors, ...proj.characterColors },
          panels: nextPanels,
        };
      });
      showToast(`Merged ${items.length} sequence${items.length === 1 ? '' : 's'} into project`);
    },
    [pushUndoSnapshot, safeIndex, showToast]
  );

  // Reorder panels via Grid View drag-and-drop (fully undoable!)
  // Enforces contiguous shot groups: moving a panel out of its shot removes it from that shot,
  // and dropping cannot split another grouped shot in half.
  const handleReorderPanels = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      let finalTargetIdx = toIndex;
      let leftShotGroup = false;
      setProject((proj) => {
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= proj.panels.length ||
          toIndex >= proj.panels.length
        ) {
          return proj;
        }
        pushUndoSnapshot(proj.panels);
        const remaining = [...proj.panels];
        const [movedRaw] = remaining.splice(fromIndex, 1);
        const snappedTo = snapInsertOutOfForeignShot(remaining, toIndex, movedRaw.shotId);
        finalTargetIdx = snappedTo;

        // If the moved panel belonged to a shot group and is no longer adjacent to any panel
        // in that same shot group, remove it from that shot group!
        let moved = movedRaw;
        if (movedRaw.shotId) {
          const leftSame = snappedTo > 0 && remaining[snappedTo - 1].shotId === movedRaw.shotId;
          const rightSame =
            snappedTo < remaining.length && remaining[snappedTo].shotId === movedRaw.shotId;
          if (!leftSame && !rightSame) {
            moved = { ...movedRaw, shotId: undefined };
            leftShotGroup = true;
          }
        }

        const nextRaw = [
          ...remaining.slice(0, snappedTo),
          moved,
          ...remaining.slice(snappedTo),
        ];
        const next = clearIsolatedShotPanels(nextRaw);

        // Only log in Script Change Log when a panel with actual script text is rearranged
        const hasScriptText = Boolean(moved.text && moved.text.trim());
        const nextChanges = hasScriptText
          ? [
              makeChangeEntry(
                'rearranged',
                `Moved line #${fromIndex + 1} -> #${snappedTo + 1}: "${moved.text.trim().slice(0, 60)}"`
              ),
              ...(proj.scriptChanges || []),
            ]
          : proj.scriptChanges || [];
        return {
          ...proj,
          panels: next,
          scriptChanges: nextChanges,
        };
      });
      setCurrentIndex((curr) => {
        if (curr === fromIndex) return finalTargetIdx;
        if (fromIndex < curr && curr <= finalTargetIdx) return curr - 1;
        if (finalTargetIdx <= curr && curr < fromIndex) return curr + 1;
        return curr;
      });
      showToast(
        leftShotGroup
          ? `Moved panel #${fromIndex + 1} -> #${finalTargetIdx + 1} (removed from shot group)`
          : `Moved panel #${fromIndex + 1} -> #${finalTargetIdx + 1}`
      );
    },
    [pushUndoSnapshot, showToast]
  );

  // Reorder an entire grouped shot (multiple panels moved together as a contiguous block, fully undoable!)
  const handleReorderPanelGroup = useCallback(
    (fromIndices: number[], insertBeforeIndex: number) => {
      const sorted = [...new Set(fromIndices)].sort((a, b) => a - b);
      if (sorted.length === 0) return;
      if (sorted.length === 1) {
        let target = insertBeforeIndex;
        if (sorted[0] < target) target -= 1;
        handleReorderPanels(sorted[0], target);
        return;
      }
      let landedFirstIdx = Math.max(0, Math.min(insertBeforeIndex, project.panels.length - 1));
      setProject((proj) => {
        const valid = sorted.filter((i) => i >= 0 && i < proj.panels.length);
        if (valid.length === 0) return proj;
        const clampedInsert = Math.max(0, Math.min(insertBeforeIndex, proj.panels.length));
        const movingSet = new Set(valid);
        const movingItems = valid.map((i) => proj.panels[i]);
        const movingShotId = movingItems[0]?.shotId;
        const remaining = proj.panels.filter((_, i) => !movingSet.has(i));
        // Count how many moved items were originally before clampedInsert
        let removedBefore = 0;
        for (const i of valid) {
          if (i < clampedInsert) removedBefore++;
        }
        const rawInsert = Math.max(0, Math.min(remaining.length, clampedInsert - removedBefore));
        const finalInsert = snapInsertOutOfForeignShot(remaining, rawInsert, movingShotId);
        landedFirstIdx = Math.max(0, Math.min(proj.panels.length - 1, finalInsert));
        // No-op if the block ends up in the exact same position
        if (finalInsert === valid[0] && valid[valid.length - 1] - valid[0] === valid.length - 1) {
          return proj;
        }
        pushUndoSnapshot(proj.panels);
        const next = clearIsolatedShotPanels([
          ...remaining.slice(0, finalInsert),
          ...movingItems,
          ...remaining.slice(finalInsert),
        ]);
        const hasScriptText = movingItems.some((p) => Boolean(p.text && p.text.trim()));
        const nextChanges = hasScriptText
          ? [
              makeChangeEntry(
                'rearranged',
                `Moved shot group (${movingItems.length} panels) -> #${finalInsert + 1}`
              ),
              ...(proj.scriptChanges || []),
            ]
          : proj.scriptChanges || [];
        return {
          ...proj,
          panels: next,
          scriptChanges: nextChanges,
        };
      });
      setCurrentIndex(landedFirstIdx);
      showToast(`Moved grouped shot (${sorted.length} panels)`);
    },
    [handleReorderPanels, project.panels.length, pushUndoSnapshot, showToast]
  );

  // Delete current panel -> move its script text & drawing safely into Recycle Bin
  const handleDeleteCurrentPanel = useCallback(() => {
    if (!currentPanel) return;
    const deletedItem: DeletedPanelItem = {
      id: uuidv4(),
      originalIndex: safeIndex,
      panel: currentPanel,
      deletedAt: new Date().toISOString(),
    };
    setProject((proj) => {
      pushUndoSnapshot(proj.panels);
      const remaining = proj.panels.filter((_, idx) => idx !== safeIndex);
      // Keep at least one blank panel so the workspace is never empty
      const nextPanels =
        remaining.length > 0
          ? remaining
          : [
              {
                id: uuidv4(),
                scriptType: 'action' as const,
                text: '',
                normalizedKey: `action||blank-${Date.now()}`,
                elements: [],
                durationSeconds: 2.0,
              },
            ];
      const deletedHasText = Boolean(currentPanel.text && currentPanel.text.trim());
      return {
        ...proj,
        panels: nextPanels,
        deletedPanels: [deletedItem, ...(proj.deletedPanels || [])],
        scriptChanges: deletedHasText
          ? [
              makeChangeEntry(
                'deleted',
                `Deleted script line #${safeIndex + 1}`,
                currentPanel.character
                  ? `${currentPanel.character}: ${currentPanel.text}`
                  : currentPanel.text
              ),
              ...(proj.scriptChanges || []),
            ]
          : proj.scriptChanges || [],
      };
    });
    setCurrentIndex((idx) => Math.max(0, Math.min(idx, project.panels.length - 2)));
    setSelectedIds(new Set());
    showToast('Moved panel to Recycle Bin');
  }, [currentPanel, safeIndex, project.panels.length, showToast]);

  // Restore a deleted panel from Recycle Bin back into the storyboard
  const handleRestoreDeletedPanel = useCallback(
    (item: DeletedPanelItem) => {
      let restoredIdx = 0;
      setProject((proj) => {
        const next = [...proj.panels];
        const targetIdx = Math.max(0, Math.min(item.originalIndex, next.length));
        restoredIdx = targetIdx;
        next.splice(targetIdx, 0, item.panel);
        return {
          ...proj,
          panels: next,
          deletedPanels: (proj.deletedPanels || []).filter((d) => d.id !== item.id),
        };
      });
      setCurrentIndex(restoredIdx);
      setSelectedIds(new Set());
      showToast(`Restored panel #${restoredIdx + 1}`);
    },
    [showToast]
  );

  // Record Timing Mode: tap to record duration of current panel and advance to next
  const startTimingRecording = () => {
    setIsPlaying(false);
    setIsRecordingTiming(true);
    recordStepStartRef.current = performance.now();
    showToast('Recording timing — tap Space or Right Arrow to advance each panel');
  };

  const stopTimingRecording = useCallback(() => {
    if (!isRecordingTiming) return;
    // Stop immediately without overwriting the current panel or any unrecorded panels
    setIsRecordingTiming(false);
    showToast('Timing recording stopped — unrecorded panels kept their timing');
  }, [isRecordingTiming, showToast]);

  const advanceTimingTap = useCallback(() => {
    if (!isRecordingTiming) return;
    const now = performance.now();
    const elapsedSec = Math.max(0.1, (now - recordStepStartRef.current) / 1000);
    // Round to tenths decimal place (e.g. 2.4s)
    const rounded = Math.round(elapsedSec * 10) / 10;
    recordStepStartRef.current = now;

    setProject((proj) => ({
      ...proj,
      panels: proj.panels.map((p, idx) =>
        idx === safeIndex ? { ...p, durationSeconds: rounded } : p
      ),
    }));

    if (safeIndex < project.panels.length - 1) {
      setCurrentIndex(safeIndex + 1);
      setSelectedIds(new Set());
    } else {
      setIsRecordingTiming(false);
      showToast('Recorded timing for all panels!');
    }
  }, [isRecordingTiming, safeIndex, project.panels.length, showToast]);

  // Playback preview using recorded panel timings (respects active Working Group)
  useEffect(() => {
    if (!isPlaying || !currentPanel) return;
    const ms = Math.max(150, currentPanel.durationSeconds * 1000);
    playTimerRef.current = window.setTimeout(() => {
      if (safeIndex < navMaxIndex) {
        setCurrentIndex(safeIndex + 1);
      } else {
        setIsPlaying(false);
      }
    }, ms);
    return () => {
      if (playTimerRef.current) window.clearTimeout(playTimerRef.current);
    };
  }, [isPlaying, safeIndex, currentPanel, navMaxIndex]);

  // Fullscreen toggle
  const handleToggleFullscreen = useCallback(async () => {
    if (window.scriptSketchAPI?.isElectron) {
      const next = await window.scriptSketchAPI.toggleFullscreen();
      setIsFullscreen(next);
    } else {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen?.();
        setIsFullscreen(false);
      }
    }
  }, []);

  // --- Google Drive Shared-File Open, Live Poll Merge & Safe Save (Latest in place + _backups/) ---
  const handleOpenDriveFile = useCallback(
    async (file: DriveSkskFile) => {
      const token = cloudConfig.googleAccessToken;
      if (!token) {
        showToast('Sign in to Google Drive first');
        return;
      }
      setIsSyncingDrive(true);
      try {
        const { content, meta } = await downloadDriveFile(token, file.id);
        const parsed = JSON.parse(content) as ScriptSketchProject;
        if (!parsed || !Array.isArray(parsed.panels)) {
          throw new Error('Invalid .sksk file in Google Drive');
        }
        const normalized: ScriptSketchProject = {
          ...parsed,
          palette: parsed.palette || {
            greys: [...DEFAULT_PALETTE.greys],
            colors: [...DEFAULT_PALETTE.colors] as ProjectPalette['colors'],
          },
          characterColors: parsed.characterColors || {},
          scrapBin: parsed.scrapBin || [],
          deletedPanels: parsed.deletedPanels || [],
          scriptChanges: parsed.scriptChanges || [],
          scratchPadElements: parsed.scratchPadElements || [],
        };
        setProject(normalized);
        driveBaseSnapshotRef.current = JSON.parse(JSON.stringify(normalized));
        setLinkedDriveFile({
          fileId: file.id,
          fileName: meta.name || file.name,
          parentFolderId: meta.parents?.[0] || file.parents?.[0],
          modifiedTime: meta.modifiedTime || file.modifiedTime,
        });
        setCurrentFilePath(null);
        setCurrentIndex(0);
        setSelectedIds(new Set());
        setUndoStack([]);
        setRedoStack([]);
        setShowSplash(false);
        showToast(`Opened "${file.name}" from Google Drive (live merge + _backups/ active)`);
      } catch (err: any) {
        showToast(err?.message || 'Could not open Google Drive file');
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [cloudConfig.googleAccessToken, showToast]
  );

  const handleSyncFromDrive = useCallback(
    async (silent = false) => {
      const token = cloudConfig.googleAccessToken;
      if (!token || !linkedDriveFile || isSyncingDrive) return;
      try {
        const meta = await getDriveFileMeta(token, linkedDriveFile.fileId);
        if (meta.modifiedTime && meta.modifiedTime === linkedDriveFile.modifiedTime) {
          if (!silent) showToast('Google Drive file is already up to date');
          return;
        }
        setIsSyncingDrive(true);
        const { content, meta: freshMeta } = await downloadDriveFile(token, linkedDriveFile.fileId);
        const remoteProj = JSON.parse(content) as ScriptSketchProject;
        if (!remoteProj || !Array.isArray(remoteProj.panels)) return;

        const who =
          freshMeta.lastModifyingUser?.displayName ||
          freshMeta.lastModifyingUser?.emailAddress ||
          'Collaborator';
        const { merged, remoteChangesDetected, altConflictsCreated } = mergeProjects3Way(
          driveBaseSnapshotRef.current,
          projectLatestRef.current,
          remoteProj,
          who
        );
        driveBaseSnapshotRef.current = JSON.parse(JSON.stringify(remoteProj));
        setLinkedDriveFile((prev) =>
          prev ? { ...prev, modifiedTime: freshMeta.modifiedTime || prev.modifiedTime } : prev
        );
        if (remoteChangesDetected) {
          setProject(merged);
          showToast(
            altConflictsCreated > 0
              ? `Synced from ${who} — ${altConflictsCreated} panel(s) have an A/B Alt stacked behind`
              : `Synced new updates from ${who} on Google Drive`
          );
        } else if (!silent) {
          showToast('Synced with Google Drive (no new changes)');
        }
      } catch (err: any) {
        if (!silent) showToast(err?.message || 'Google Drive sync check failed');
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [cloudConfig.googleAccessToken, linkedDriveFile, isSyncingDrive, showToast]
  );

  const handleSaveToDrive = useCallback(
    async (createNew = false) => {
      let token = cloudConfig.googleAccessToken;
      const isExpired =
        Boolean(cloudConfig.googleTokenExpiresAt) &&
        Date.now() >= (cloudConfig.googleTokenExpiresAt || 0) - 30000;

      // Option A: if token is missing/expired but we remember the Google account, try seamless 1-tap in-page GIS refresh first!
      if ((!token || isExpired) && cloudConfig.googleAccountEmail && !window.scriptSketchAPI?.isElectron) {
        showToast('Refreshing Google Drive session...');
        const clientId = cloudConfig.googleClientId?.trim() || DEFAULT_GOOGLE_CLIENT_ID;
        const refreshed = await requestGoogleTokenViaGis({
          clientId,
          hintEmail: cloudConfig.googleAccountEmail,
          prompt: '',
          timeoutMs: 20000,
        });
        if (refreshed?.accessToken) {
          token = refreshed.accessToken;
          handleUpdateCloudConfig({
            ...cloudConfig,
            provider: 'google-drive',
            googleClientId: clientId,
            googleAccessToken: refreshed.accessToken,
            googleTokenExpiresAt: Date.now() + refreshed.expiresIn * 1000,
            googleConnected: true,
          });
        }
      }

      if (!token || (isExpired && token === cloudConfig.googleAccessToken)) {
        if (isExpired) {
          handleUpdateCloudConfig({
            ...cloudConfig,
            googleAccessToken: undefined,
            googleTokenExpiresAt: undefined,
            googleConnected: false,
          });
        }
        setShowSplash(true);
        showToast(
          isExpired
            ? 'Google Drive session expired — tap Sign In to reconnect'
            : 'Sign in to Google Drive to save & sync'
        );
        return false;
      }
      setIsSyncingDrive(true);
      try {
        const authorTag =
          cloudConfig.googleAccountName ||
          cloudConfig.googleAccountEmail?.split('@')[0] ||
          collabConfig.displayName ||
          'Artist';

        if (!linkedDriveFile || createNew) {
          const projName = projectLatestRef.current.name || 'Storyboard';
          const optimizedProj = optimizeProjectVectors(projectLatestRef.current);
          const content = JSON.stringify(optimizedProj);
          const created = await createProjectInDriveFolder(token, projName, content, authorTag);
          driveBaseSnapshotRef.current = JSON.parse(JSON.stringify(optimizedProj));
          setLinkedDriveFile({
            fileId: created.id,
            fileName: created.name,
            parentFolderId: created.parents?.[0],
            modifiedTime: created.modifiedTime,
          });
          lastSaveTimeRef.current = Date.now();
          setShowSaveReminder(false);
          setShowSplash(false);
          showToast(`Saved to Google Drive: ScriptSketch/${projName}/${created.name}`);
          return true;
        }

        // Before overwriting the shared file, check if collaborator saved newer edits -> 3-way A/B Alt merge!
        let projectToSave = projectLatestRef.current;
        let mergedRemote = false;
        let altConflicts = 0;
        const meta = await getDriveFileMeta(token, linkedDriveFile.fileId);
        if (meta.modifiedTime && meta.modifiedTime !== linkedDriveFile.modifiedTime) {
          const { content: remoteContent, meta: remoteMeta } = await downloadDriveFile(
            token,
            linkedDriveFile.fileId
          );
          const remoteProj = JSON.parse(remoteContent) as ScriptSketchProject;
          if (remoteProj && Array.isArray(remoteProj.panels)) {
            const remoteWho =
              remoteMeta.lastModifyingUser?.displayName ||
              remoteMeta.lastModifyingUser?.emailAddress ||
              'Collaborator';
            const res = mergeProjects3Way(
              driveBaseSnapshotRef.current,
              projectToSave,
              remoteProj,
              remoteWho
            );
            projectToSave = res.merged;
            mergedRemote = res.remoteChangesDetected;
            altConflicts = res.altConflictsCreated;
            if (mergedRemote) {
              setProject(projectToSave);
            }
          }
        }

        const optimizedToSave = optimizeProjectVectors(projectToSave);
        const content = JSON.stringify(optimizedToSave);
        // 1. Save timestamped backup into `_backups/` subfolder
        await saveBackupToDriveSubfolder(
          token,
          linkedDriveFile.fileName,
          linkedDriveFile.parentFolderId,
          content,
          authorTag
        );
        // 2. Update the exact same latest `.sksk` file in place
        const updated = await updateDriveSkskFileInPlace(token, linkedDriveFile.fileId, content);
        driveBaseSnapshotRef.current = JSON.parse(JSON.stringify(optimizedToSave));
        setLinkedDriveFile((prev) =>
          prev ? { ...prev, modifiedTime: updated.modifiedTime || prev.modifiedTime } : prev
        );
        lastSaveTimeRef.current = Date.now();
        setShowSaveReminder(false);
        showToast(
          altConflicts > 0
            ? `Saved to Drive (${altConflicts} panel(s) stacked as A/B Alt + backup in _backups/)`
            : mergedRemote
            ? `Saved to Google Drive (pulled collaborator panels + backup in _backups/)`
            : `Saved "${linkedDriveFile.fileName}" to Google Drive (+ backup in _backups/)`
        );
        return true;
      } catch (err: any) {
        if (err instanceof DriveAuthExpiredError) {
          handleUpdateCloudConfig({
            ...cloudConfig,
            googleAccessToken: undefined,
            googleTokenExpiresAt: undefined,
            googleConnected: false,
          });
          setShowSplash(true);
          showToast('Google Drive session expired — please sign in again');
        } else if (/load failed|failed to fetch/i.test(String(err?.message || ''))) {
          showToast(
            'Google Drive upload failed (network interrupted) — check connection or sign in again'
          );
        } else {
          showToast(err?.message || 'Google Drive save failed (check sign-in)');
        }
        return false;
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [
      cloudConfig,
      handleUpdateCloudConfig,
      collabConfig.displayName,
      linkedDriveFile,
      showToast,
    ]
  );

  const handleCreateDriveProject = useCallback(
    async (projectName: string, useSample: boolean) => {
      const token = cloudConfig.googleAccessToken;
      if (!token) {
        showToast('Sign in to Google Drive first');
        return;
      }
      setIsSyncingDrive(true);
      try {
        const targetProj: ScriptSketchProject = useSample
          ? { ...createInitialProject(), name: projectName || 'The Windmill Keeper' }
          : { ...projectLatestRef.current, name: projectName || projectLatestRef.current.name };
        const optimizedTarget = optimizeProjectVectors(targetProj);
        const content = JSON.stringify(optimizedTarget);
        const authorTag =
          cloudConfig.googleAccountName ||
          cloudConfig.googleAccountEmail?.split('@')[0] ||
          collabConfig.displayName ||
          'Artist';
        const created = await createProjectInDriveFolder(
          token,
          optimizedTarget.name,
          content,
          authorTag
        );
        setProject(optimizedTarget);
        driveBaseSnapshotRef.current = JSON.parse(JSON.stringify(optimizedTarget));
        setLinkedDriveFile({
          fileId: created.id,
          fileName: created.name,
          parentFolderId: created.parents?.[0],
          modifiedTime: created.modifiedTime,
        });
        setCurrentFilePath(null);
        setCurrentIndex(0);
        setSelectedIds(new Set());
        setUndoStack([]);
        setRedoStack([]);
        lastSaveTimeRef.current = Date.now();
        setShowSaveReminder(false);
        setShowSplash(false);
        showToast(`Created ScriptSketch/${targetProj.name}/${created.name} in Google Drive!`);
      } catch (err: any) {
        showToast(err?.message || 'Could not create file in Google Drive');
      } finally {
        setIsSyncingDrive(false);
      }
    },
    [
      cloudConfig.googleAccessToken,
      cloudConfig.googleAccountName,
      cloudConfig.googleAccountEmail,
      collabConfig.displayName,
      showToast,
    ]
  );

  // Track rapid taps on the Eraser tool button so triple-tapping clears the current panel
  const eraserTapTimesRef = useRef<number[]>([]);

  // Clear all artwork on the current panel (undoable!)
  const handleClearCurrentPanel = useCallback(() => {
    if (!currentPanel) return;
    const hasArt =
      (currentPanel.elements?.length || 0) > 0 ||
      (currentPanel.backgroundElements?.length || 0) > 0 ||
      (currentPanel.sketchElements?.length || 0) > 0;
    if (!hasArt) {
      showToast(`Panel #${safeIndex + 1} is already clear`);
      return;
    }
    setProject((proj) => {
      pushUndoSnapshot(proj.panels);
      return {
        ...proj,
        panels: proj.panels.map((p) =>
          p.id === currentPanel.id
            ? {
                ...p,
                elements: [],
                backgroundElements: [],
                sketchElements: [],
              }
            : p
        ),
      };
    });
    setSelectedIds(new Set());
    showToast(`Cleared panel #${safeIndex + 1} (Undo to restore)`);
  }, [currentPanel, safeIndex, pushUndoSnapshot, showToast]);

  // Add a fresh Alt drawing on top, tucking the current drawing underneath in the Alt stack
  // The very first drawing is always labeled "Original", followed by Alternate A, Alternate B, etc.
  const handleAddAltPanel = useCallback(
    (panelId: string) => {
      setProject((proj) => {
        const target = proj.panels.find((p) => p.id === panelId);
        if (!target) return proj;
        pushUndoSnapshot(proj.panels);
        const existingAlts = target.altPanels || [];
        const demotedLabel = target.activeVersionLabel || 'Original';
        const demoted = {
          id: `alt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: demotedLabel,
          createdAt: new Date().toISOString(),
          elements: target.elements || [],
          backgroundElements: target.backgroundElements || [],
          sketchElements: target.sketchElements || [],
          bgColor: target.bgColor,
          perspectiveGuide: target.perspectiveGuide,
          durationSeconds: target.durationSeconds,
        };
        const nextAltLabel = `Alternate ${String.fromCharCode(65 + existingAlts.length)}`;
        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.id === panelId
              ? {
                  ...p,
                  elements: [],
                  backgroundElements: [],
                  sketchElements: [],
                  activeVersionLabel: nextAltLabel,
                  altPanels: [demoted, ...existingAlts],
                }
              : p
          ),
        };
      });
      setSelectedIds(new Set());
      showToast('Created Alt drawing — Original stacked underneath');
    },
    [pushUndoSnapshot, showToast]
  );

  // Discard one specific alt from the stack behind the official panel
  const handleDiscardSingleAlt = useCallback(
    (panelId: string, altIndex: number) => {
      setProject((proj) => {
        const target = proj.panels.find((p) => p.id === panelId);
        if (!target || !target.altPanels || !target.altPanels[altIndex]) return proj;
        pushUndoSnapshot(proj.panels);
        const nextAlts = target.altPanels.filter((_, i) => i !== altIndex);
        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.id === panelId
              ? {
                  ...p,
                  altPanels: nextAlts.length > 0 ? nextAlts : undefined,
                  activeVersionLabel: nextAlts.length > 0 ? p.activeVersionLabel : undefined,
                }
              : p
          ),
        };
      });
      showToast('Discarded alt version');
    },
    [pushUndoSnapshot, showToast]
  );

  // Swap an Alt Panel behind the active panel to the top so you can A/B compare!
  const handleSwapAltPanel = useCallback(
    (panelId: string, altIndex: number) => {
      setProject((proj) => {
        const target = proj.panels.find((p) => p.id === panelId);
        if (!target || !target.altPanels || !target.altPanels[altIndex]) return proj;
        pushUndoSnapshot(proj.panels);
        const chosenAlt = target.altPanels[altIndex];
        const demotedCurrent = {
          id: `alt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: target.activeVersionLabel || 'Original',
          createdAt: new Date().toISOString(),
          elements: target.elements || [],
          backgroundElements: target.backgroundElements || [],
          sketchElements: target.sketchElements || [],
          bgColor: target.bgColor,
          perspectiveGuide: target.perspectiveGuide,
          durationSeconds: target.durationSeconds,
        };
        const nextAlts = [...target.altPanels];
        nextAlts[altIndex] = demotedCurrent;
        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.id === panelId
              ? {
                  ...p,
                  elements: chosenAlt.elements || [],
                  backgroundElements: chosenAlt.backgroundElements || [],
                  sketchElements: chosenAlt.sketchElements || [],
                  bgColor: chosenAlt.bgColor ?? p.bgColor,
                  perspectiveGuide: chosenAlt.perspectiveGuide ?? p.perspectiveGuide,
                  durationSeconds: chosenAlt.durationSeconds ?? p.durationSeconds,
                  activeVersionLabel: chosenAlt.label || `Alternate ${String.fromCharCode(65 + altIndex)}`,
                  altPanels: nextAlts,
                }
              : p
          ),
        };
      });
      setSelectedIds(new Set());
    },
    [pushUndoSnapshot]
  );

  // Keep the currently visible drawing on top and discard the behind Alt version(s)
  const handleKeepActiveDiscardAlts = useCallback(
    (panelId: string) => {
      setProject((proj) => {
        const target = proj.panels.find((p) => p.id === panelId);
        if (!target || !target.altPanels || target.altPanels.length === 0) return proj;
        pushUndoSnapshot(proj.panels);
        return {
          ...proj,
          panels: proj.panels.map((p) =>
            p.id === panelId ? { ...p, altPanels: undefined, activeVersionLabel: undefined } : p
          ),
        };
      });
      showToast('Kept active drawing and discarded alt version(s)');
    },
    [pushUndoSnapshot, showToast]
  );

  // Automatic 12-second live sync check when a shared Google Drive file is open
  useEffect(() => {
    if (!linkedDriveFile || !cloudConfig.googleAccessToken) return;
    const timer = window.setInterval(() => {
      handleSyncFromDrive(true);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [linkedDriveFile, cloudConfig.googleAccessToken, handleSyncFromDrive]);

  // File actions: Save, Save As, Version Up, Open, Import Script, Import Revised Script
  const handleSave = useCallback(async () => {
    // If linked to a shared Google Drive file, save directly with safe 3-way merge + _backups/!
    if (linkedDriveFile && cloudConfig.googleAccessToken) {
      await handleSaveToDrive(false);
      return;
    }
    const content = JSON.stringify(optimizeProjectVectors(project));
    if (window.scriptSketchAPI?.isElectron) {
      const res = await window.scriptSketchAPI.saveProject({
        filePath: currentFilePath,
        content,
      });
      if (res?.filePath) {
        setCurrentFilePath(res.filePath);
        recordRecentFile(res.filePath, project.name);
        lastSaveTimeRef.current = Date.now();
        setShowSaveReminder(false);
        showToast(`Saved: ${res.filePath.split(/[\\/]/).pop()}`);
      }
    } else {
      downloadTextFile(content, `${project.name.replace(/\s+/g, '_')}.sksk`);
      lastSaveTimeRef.current = Date.now();
      setShowSaveReminder(false);
      showToast('Downloaded .sksk project');
    }
  }, [project, currentFilePath, linkedDriveFile, cloudConfig.googleAccessToken, handleSaveToDrive, showToast]);

  const handleSaveAs = useCallback(async () => {
    const content = JSON.stringify(optimizeProjectVectors(project));
    const defaultName = `${project.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_v001.sksk`;
    if (window.scriptSketchAPI?.isElectron) {
      const res = await window.scriptSketchAPI.saveProjectAs({ content, defaultName });
      if (res?.filePath) {
        setCurrentFilePath(res.filePath);
        recordRecentFile(res.filePath, project.name);
        lastSaveTimeRef.current = Date.now();
        setShowSaveReminder(false);
        showToast(`Saved As: ${res.filePath.split(/[\\/]/).pop()}`);
      }
    } else {
      downloadTextFile(content, defaultName);
      lastSaveTimeRef.current = Date.now();
      setShowSaveReminder(false);
      showToast('Downloaded .sksk project');
    }
  }, [project, showToast]);

  const handleVersionUp = useCallback(async () => {
    const content = JSON.stringify(optimizeProjectVectors(project));
    if (window.scriptSketchAPI?.isElectron) {
      const res = await window.scriptSketchAPI.versionUp({
        currentFilePath,
        content,
        projectName: project.name,
      });
      if (res?.filePath) {
        setCurrentFilePath(res.filePath);
        lastSaveTimeRef.current = Date.now();
        setShowSaveReminder(false);
        showToast(`Versioned up -> ${res.filePath.split(/[\\/]/).pop()}`);
      }
    } else {
      const match = (currentFilePath || `${project.name}_v001.sksk`).match(/^(.*)_v(\d+)/i);
      const nextNum = match ? parseInt(match[2], 10) + 1 : 2;
      const base = match ? match[1] : project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      const nextName = `${base}_v${String(nextNum).padStart(3, '0')}.sksk`;
      setCurrentFilePath(nextName);
      lastSaveTimeRef.current = Date.now();
      setShowSaveReminder(false);
      downloadTextFile(content, nextName);
      showToast(`Versioned up -> ${nextName}`);
    }
  }, [project, currentFilePath, showToast]);

  const applyOpenedProject = (
    parsed: ScriptSketchProject,
    filePath: string | null,
    strategy: ProjectMergeStrategy
  ) => {
    const loadedPalette: ProjectPalette =
      parsed.palette?.greys && parsed.palette.greys.length >= 6 && parsed.palette?.colors?.length === 6
        ? parsed.palette
        : {
            greys: [...DEFAULT_PALETTE.greys] as ProjectPalette['greys'],
            colors: [...DEFAULT_PALETTE.colors] as ProjectPalette['colors'],
          };
    const defaultTools = createDefaultToolSettings(loadedPalette);
    const mergedToolSettings: ProjectToolSettings = {
      pen: { ...defaultTools.pen, ...parsed.toolSettings?.pen },
      charcoal: { ...defaultTools.charcoal, ...parsed.toolSettings?.charcoal },
      'lasso-fill': { ...defaultTools['lasso-fill'], ...parsed.toolSettings?.['lasso-fill'] },
      'gradient-lasso': { ...defaultTools['gradient-lasso'], ...parsed.toolSettings?.['gradient-lasso'] },
      'paint-bucket': { ...defaultTools['paint-bucket'], ...parsed.toolSettings?.['paint-bucket'] },
    };

    if (strategy === 'replace') {
      setProject({
        ...parsed,
        palette: loadedPalette,
        toolSettings: mergedToolSettings,
      });
      setCurrentFilePath(filePath);
      setWorkingSection(null);
      setCurrentIndex(0);
      setSelectedIds(new Set());
      setUndoStack([]);
      setRedoStack([]);
      setShowSplash(false);
      showToast(`Opened "${parsed.name}" (${parsed.panels.length} panels)`);
      return;
    }

    // Merge / Append / Insert strategies (all undoable!)
    setProject((curr) => {
      pushUndoSnapshot(curr.panels);
      const mergedCharColors = { ...parsed.characterColors, ...curr.characterColors };
      const incomingClones = parsed.panels.map((p) => ({
        ...p,
        id: uuidv4(),
        elements: cloneVectorElements(p.elements, uuidv4, 0, 0),
      }));

      if (strategy === 'append-end') {
        return {
          ...curr,
          characterColors: mergedCharColors,
          panels: [...curr.panels, ...incomingClones],
          drawingTimeSeconds: (curr.drawingTimeSeconds || 0) + (parsed.drawingTimeSeconds || 0),
        };
      }

      if (strategy === 'insert-after-current') {
        const next = [...curr.panels];
        next.splice(safeIndex + 1, 0, ...incomingClones);
        return {
          ...curr,
          characterColors: mergedCharColors,
          panels: next,
          drawingTimeSeconds: (curr.drawingTimeSeconds || 0) + (parsed.drawingTimeSeconds || 0),
        };
      }

      // Line-matched merge (keep-current or prefer-incoming)
      const incomingByKey = new Map<string, StoryboardPanel[]>();
      for (const ip of incomingClones) {
        const list = incomingByKey.get(ip.normalizedKey) || [];
        list.push(ip);
        incomingByKey.set(ip.normalizedKey, list);
      }

      let updatedCount = 0;
      const mergedPanels = curr.panels.map((cp) => {
        const candidates = incomingByKey.get(cp.normalizedKey);
        if (!candidates || candidates.length === 0) return cp;
        const match = candidates.shift()!;
        if (match.elements.length === 0) return cp;

        if (strategy === 'merge-prefer-incoming' || cp.elements.length === 0) {
          updatedCount++;
          return {
            ...cp,
            elements: match.elements,
            durationSeconds: match.durationSeconds || cp.durationSeconds,
          };
        }
        return cp;
      });

      showToast(`Merged "${parsed.name}" — updated ${updatedCount} panel drawing(s)`);
      return {
        ...curr,
        characterColors: mergedCharColors,
        panels: mergedPanels,
      };
    });

    if (strategy === 'append-end') {
      showToast(`Appended ${parsed.panels.length} panels from "${parsed.name}"`);
    } else if (strategy === 'insert-after-current') {
      showToast(`Inserted ${parsed.panels.length} panels after #${safeIndex + 1}`);
    }
    setShowSplash(false);
  };

  const loadProjectContent = (content: string, filePath: string | null) => {
    try {
      const parsed = JSON.parse(content) as ScriptSketchProject;
      if (!Array.isArray(parsed.panels)) throw new Error('Invalid project file');
      const fileName = (filePath || parsed.name || 'Project.sksk').split(/[\\/]/).pop() || 'Project.sksk';

      // If opened from Splash Screen, open directly; if a project is already open, offer Merge / Open options!
      if (showSplash) {
        applyOpenedProject(parsed, filePath, 'replace');
      } else {
        setPendingMergeFile({ project: parsed, filePath, fileName });
      }
    } catch (err) {
      showToast(`Failed to open project: ${(err as Error).message}`);
    }
  };

  const handleOpenProject = async () => {
    setShowFileMenu(false);
    if (window.scriptSketchAPI?.isElectron) {
      const res = await window.scriptSketchAPI.openProject();
      if (res) {
        recordRecentFile(res.filePath);
        loadProjectContent(res.content, res.filePath);
      }
    } else {
      projectInputRef.current?.click();
    }
  };

  const handleOpenRecentFile = async (filePath: string) => {
    if (window.scriptSketchAPI?.openProjectByPath) {
      const res = await window.scriptSketchAPI.openProjectByPath(filePath);
      if (res) {
        recordRecentFile(res.filePath);
        loadProjectContent(res.content, res.filePath);
      } else {
        showToast('Recent file could not be found on disk');
      }
    } else {
      showToast('Opening recent files by path requires the desktop app');
    }
  };

  const applyImportedScript = (
    content: string,
    fileName: string,
    _isRevision: boolean,
    forceFresh = false
  ) => {
    const parsed = parseScreenplay(content, fileName);
    if (parsed.lines.length === 0) {
      showToast('No screenplay lines detected in file.');
      return;
    }

    // When NOT doing a Fresh New open, compare against current script so the artist can inspect
    // moved/updated/new/cut scenes, approve chunks, and re-attach drawn panels before committing!
    const hasExistingDrawings = project.panels.some((p) => p.elements.length > 0);
    const isImportingOverExisting =
      !forceFresh &&
      project.panels.length > 0 &&
      (_isRevision || hasExistingDrawings || !showSplash);
    if (isImportingOverExisting) {
      const plan = buildScriptComparePlan(project.panels, parsed.lines);
      setPendingScriptCompare({
        fileName,
        title: parsed.title,
        lines: parsed.lines,
        plan,
      });
      setShowSplash(false);
      return;
    }

    const nextColors = assignCharacterColors(parsed.lines, {});
    const panels: StoryboardPanel[] = parsed.lines.map((line) => ({
      id: uuidv4(),
      scriptType: line.scriptType,
      character: line.character,
      isFirstDialogueLine: line.isFirstDialogueLine,
      text: line.text,
      normalizedKey: line.normalizedKey,
      paragraphId: line.paragraphId,
      sequenceCode: line.sequenceCode,
      elements: [],
      durationSeconds: 2.0,
    }));
    const titleFromFile = fileName.replace(/\.(fountain|fdx|pdf|txt)$/i, '');
    const uniqueSeqs = Array.from(
      new Set(panels.map((p) => p.sequenceCode).filter((c): c is string => Boolean(c)))
    );
    const sceneCount = panels.filter((p) => p.scriptType === 'slugline').length;
    setProject((proj) => ({
      ...proj,
      name: parsed.title || titleFromFile || 'Untitled Script',
      characterColors: nextColors,
      panels,
      scrapBin: [],
      recycleBin: [],
      notes: [],
      completedNotes: [],
      sceneStages: {},
      drawingTimeSeconds: 0,
      sceneDrawingTimeSeconds: {},
    }));
    setLinkedDriveFile(null);
    setCurrentFilePath(null);
    setWorkingSection(null);
    setCurrentIndex(0);
    setSelectedIds(new Set());
    setUndoStack([]);
    setRedoStack([]);
    setShowSplash(false);
    if (uniqueSeqs.length > 0) {
      showToast(
        `${forceFresh ? 'Opened fresh' : 'Imported'} "${fileName}" — ${panels.length} panels · ${sceneCount} scenes · ${uniqueSeqs.length} sequences (SEQ ${uniqueSeqs[0]}–${uniqueSeqs[uniqueSeqs.length - 1]})`
      );
    } else if (fileName.toLowerCase().endsWith('.pdf')) {
      showToast(
        `${forceFresh ? 'Opened fresh' : 'Imported'} "${fileName}" — ${panels.length} panels · ${sceneCount} scenes`
      );
    } else {
      showToast(`${forceFresh ? 'Opened fresh' : 'Imported'} "${fileName}" -> ${panels.length} storyboard panels`);
    }
  };

  const importScriptFile = async (file: File, isRevision: boolean, forceFresh = false) => {
    if (file.name.toLowerCase().endsWith('.pdf')) {
      try {
        showToast(`Parsing screenplay PDF "${file.name}"...`);
        const buf = await file.arrayBuffer();
        setCachedOriginalPdf({ bytes: new Uint8Array(buf.slice(0)), fileName: file.name });
        const { extractScreenplayFromPdfBytes } = await import('./parsers/pdfScreenplayExtractor');
        const extracted = await extractScreenplayFromPdfBytes(buf, (p, total) => {
          showToast(`Parsing "${file.name}" (page ${p} / ${total})...`);
        });
        const titlePrefix = extracted.title ? `Title: ${extracted.title}\n\n` : '';
        applyImportedScript(`${titlePrefix}${extracted.text}`, file.name, isRevision, forceFresh);
      } catch (err: any) {
        showToast(`Could not parse PDF: ${err?.message || 'unknown error'}`);
      }
      return;
    }
    const txt = await file.text();
    applyImportedScript(txt, file.name, isRevision, forceFresh);
  };

  const handleImportScript = async (isRevision: boolean, forceFresh = false) => {
    setShowFileMenu(false);
    if (forceFresh) {
      const hasWork = project.panels.some(
        (p) =>
          p.elements.length > 0 ||
          (p.backgroundElements && p.backgroundElements.length > 0) ||
          (p.sketchElements && p.sketchElements.length > 0) ||
          (p.scriptMarkupElements && p.scriptMarkupElements.length > 0)
      );
      if (
        hasWork &&
        !window.confirm(
          'Start a fresh project? This will clear the current script and all drawings, then open a new script.'
        )
      ) {
        return;
      }
    }
    if (window.scriptSketchAPI?.isElectron) {
      const res = await window.scriptSketchAPI.openScript();
      if (!res) return;
      if (res.fileName.toLowerCase().endsWith('.pdf') && res.pdfBase64) {
        try {
          showToast(`Parsing screenplay PDF "${res.fileName}"...`);
          const bin = atob(res.pdfBase64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          setCachedOriginalPdf({ bytes: new Uint8Array(bytes), fileName: res.fileName });
          const { extractScreenplayFromPdfBytes } = await import('./parsers/pdfScreenplayExtractor');
          const extracted = await extractScreenplayFromPdfBytes(bytes, (p, total) => {
            showToast(`Parsing "${res.fileName}" (page ${p} / ${total})...`);
          });
          const titlePrefix = extracted.title ? `Title: ${extracted.title}\n\n` : '';
          applyImportedScript(`${titlePrefix}${extracted.text}`, res.fileName, isRevision, forceFresh);
          return;
        } catch {
          // Fall back to plain extracted text if pdfjs fails
        }
      }
      applyImportedScript(res.content, res.fileName, isRevision, forceFresh);
    } else {
      pendingFreshScriptRef.current = forceFresh;
      if (isRevision) revisionInputRef.current?.click();
      else scriptInputRef.current?.click();
    }
  };

  const handleExportPdf = async (opts: PdfExportOptions) => {
    setShowPdfModal(false);
    setPdfOptions(opts);
    showToast('Rendering Miyazaki Storyboard PDF...');
    const { exportMiyazakiPdf } = await import('./exporters/miyazakiPdfExporter');
    const res = await exportMiyazakiPdf(project, opts);
    if (res?.filePath) showToast(`Exported PDF: ${res.filePath.split(/[\\/]/).pop()}`);
    else if (res?.downloaded) showToast('Exported Miyazaki Storyboard PDF');
  };

  const handleExportImageSequence = async (opts: ImageSequenceExportOptions) => {
    setShowImageSeqModal(false);
    setImageSeqOptions(opts);
    showToast(`Exporting ${project.panels.length} PNG frames...`);
    const { exportImageSequence } = await import('./exporters/imageSequenceExporter');
    const res = await exportImageSequence(project, opts);
    if (res?.exportDir) {
      showToast(`Exported ${res.count} PNGs to: ${res.exportDir.split(/[\\/]/).pop()}`);
    } else if (res?.downloaded) {
      showToast('Downloaded PNG frame');
    }
  };

  const handleExportEditTimeline = async (opts: EditTimelineExportOptions) => {
    setShowEditExportModal(false);
    setEditExportOptions(opts);
    showToast('Exporting edit timeline (.otio / .xml) & frames...');
    const { exportEditTimeline } = await import('./exporters/editTimelineExporter');
    const res = await exportEditTimeline(project, opts);
    if (res?.exportDir) {
      showToast(`Exported edit to: ${res.exportDir.split(/[\\/]/).pop()}`);
    } else if (res?.downloaded) {
      showToast('Downloaded edit timeline file(s)');
    }
  };

  // Bare Ctrl tap toggles between Pen and Lasso Fill (or assigns Pen if any other tool was active)
  // without interfering with Ctrl+S / Ctrl+Z / Ctrl+C / Ctrl+V shortcuts!
  const ctrlTapCleanRef = useRef(false);
  useEffect(() => {
    const onKeyDownCtrl = (e: KeyboardEvent) => {
      if (e.key === 'Control') {
        if (!e.repeat) ctrlTapCleanRef.current = true;
      } else if (e.ctrlKey) {
        ctrlTapCleanRef.current = false;
      }
    };
    const onKeyUpCtrl = (e: KeyboardEvent) => {
      if (e.key === 'Control' && ctrlTapCleanRef.current) {
        ctrlTapCleanRef.current = false;
        if (isTypingElement(e.target)) return;
        if (showSplash || showOutlineView || (showScriptMode && !scriptThumbSheetMode) || showPitchMode) return;
        setTool((prev) => (prev === 'pen' ? 'lasso-fill' : 'pen'));
      }
    };
    const onPointerDownCtrl = () => {
      ctrlTapCleanRef.current = false;
    };
    window.addEventListener('keydown', onKeyDownCtrl);
    window.addEventListener('keyup', onKeyUpCtrl);
    window.addEventListener('pointerdown', onPointerDownCtrl, true);
    return () => {
      window.removeEventListener('keydown', onKeyDownCtrl);
      window.removeEventListener('keyup', onKeyUpCtrl);
      window.removeEventListener('pointerdown', onPointerDownCtrl, true);
    };
  }, [showSplash, showOutlineView, showScriptMode, scriptThumbSheetMode, showPitchMode]);

  // Keyboard shortcuts (Left/Right arrows, Spacebar play, Tab sparse mode, Ctrl+C/V/Z/Y/S, tools)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingElement(e.target)) return;

      // Timing record mode capture
      if (isRecordingTiming) {
        if (e.code === 'Space' || e.key === 'ArrowRight') {
          e.preventDefault();
          advanceTimingTap();
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          stopTimingRecording();
          return;
        }
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToPanel(safeIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToPanel(safeIndex - 1);
      } else if (
        e.key === 'ArrowUp' &&
        !showGridView &&
        !showOutlineView &&
        !showScriptMode &&
        !showPitchMode &&
        !showSplash
      ) {
        e.preventDefault();
        setOnionSkin((o) => (o.enabled ? o : { ...o, enabled: true }));
      } else if (
        e.key === 'ArrowDown' &&
        !showGridView &&
        !showOutlineView &&
        !showScriptMode &&
        !showPitchMode &&
        !showSplash
      ) {
        e.preventDefault();
        setOnionSkin((o) => (o.enabled ? { ...o, enabled: false } : o));
      } else if (
        e.code === 'Space' &&
        !e.repeat &&
        !showGridView &&
        !showOutlineView &&
        !showScriptMode &&
        !showPitchMode &&
        !showSplash
      ) {
        e.preventDefault();
        setIsPlaying((v) => {
          if (!v && safeIndex >= navMaxIndex) {
            setCurrentIndex(navMinIndex);
          }
          return !v;
        });
      } else if (e.key === 'Tab') {
        e.preventDefault();
        setSparseMode((v) => !v);
      } else if (e.key === 'F5') {
        e.preventDefault();
        setShowPitchMode((v) => !v);
      } else if (e.key === 'F11') {
        e.preventDefault();
        handleToggleFullscreen();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleCopy();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        handlePaste();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (e.shiftKey) handleSaveAs();
        else handleSave();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.size > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
      } else if (!e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'b' || k === 'p') setTool('pen');
        else if (k === 'c') setTool('charcoal');
        else if (k === 'l') setTool('lasso-fill');
        else if (k === 'd') setTool('gradient-lasso');
        else if (k === 'f' || k === 'k') setTool('paint-bucket');
        else if (k === 'e') setTool('eraser');
        else if (k === 's') setTool('select');
        else if (k === 'h') setTool('pan');
        else if (k === 'o') setOnionSkin((o) => ({ ...o, enabled: !o.enabled }));
        else if (k === 'g') setShowGridView((v) => !v);
        else if (k === 'u') setShowOutlineView((v) => !v);
        else if (k === 't') setShowScriptMode((v) => !v);
        else if (k === '=' || k === '+') setZoom((z) => Math.min(8, z * 1.15));
        else if (k === '-') setZoom((z) => Math.max(0.25, z * 0.87));
        else if (k === '0') {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isRecordingTiming,
    advanceTimingTap,
    stopTimingRecording,
    goToPanel,
    safeIndex,
    handleToggleFullscreen,
    handleCopy,
    handlePaste,
    handleUndo,
    handleRedo,
    handleSave,
    handleSaveAs,
    handleDeleteSelected,
    selectedIds.size,
    navMinIndex,
    navMaxIndex,
    showGridView,
    showOutlineView,
    showScriptMode,
    showPitchMode,
    showSplash,
  ]);

  const openSwatchEditor = (group: 'greys' | 'colors', index: number) => {
    setEditingCanvasBg(false);
    setEditingSwatch({ group, index });
    setShowColorBox(true);
  };

  const applyPickedColor = useCallback(
    (hex: string) => {
      if (tool === 'gradient-lasso' && activeGradientStop === 'end') {
        setGradientEndColor(hex);
      } else {
        setColor(hex);
      }
    },
    [tool, activeGradientStop, setColor]
  );

  const setCurrentPanelBgColor = useCallback(
    (nextBg: string) => {
      if (!currentPanel) return;
      const targetId = currentPanel.id;
      setProject((proj) => ({
        ...proj,
        panels: proj.panels.map((p) => (p.id === targetId ? { ...p, bgColor: nextBg } : p)),
      }));
    },
    [currentPanel]
  );

  const handleSwatchColorPick = (newHex: string) => {
    if (editingCanvasBg) {
      setCurrentPanelBgColor(newHex);
      return;
    }
    if (editingSwatch) {
      setProject((proj) => {
        const nextPalette: ProjectPalette = {
          greys: [...proj.palette.greys] as ProjectPalette['greys'],
          colors: [...proj.palette.colors] as ProjectPalette['colors'],
        };
        nextPalette[editingSwatch.group][editingSwatch.index] = newHex;
        saveUserColors(nextPalette, proj.toolSettings);
        return { ...proj, palette: nextPalette };
      });
    }
    applyPickedColor(newHex);
  };

  const handleEyedropColor = useCallback(
    (sampledHex: string) => {
      if (editingCanvasBg) {
        setCurrentPanelBgColor(sampledHex);
        setIsEyedropping(false);
        showToast(`Panel BG set to ${sampledHex.toUpperCase()}`);
        return;
      }
      if (editingSwatch) {
        setProject((proj) => {
          const nextPalette: ProjectPalette = {
            greys: [...proj.palette.greys] as ProjectPalette['greys'],
            colors: [...proj.palette.colors] as ProjectPalette['colors'],
          };
          nextPalette[editingSwatch.group][editingSwatch.index] = sampledHex;
          saveUserColors(nextPalette, proj.toolSettings);
          return { ...proj, palette: nextPalette };
        });
      }
      applyPickedColor(sampledHex);
      setIsEyedropping(false);
      showToast(`Sampled ${sampledHex.toUpperCase()}`);
    },
    [editingCanvasBg, editingSwatch, applyPickedColor, setCurrentPanelBgColor]
  );

  const currentCharColor = getCharacterColor(currentPanel?.character, project.characterColors);
  // Keep the currently loaded file & workspace visible underneath when opening the Splash dialog on top
  const hideWorkspaceForColdSplash = showSplash && !hasEnteredWorkspace;

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      {/* SPLASH SCREEN */}
      {showSplash && (
        <SplashScreen
          hasActiveProject={hasEnteredWorkspace}
          activeProjectName={project.name}
          onResumeCurrent={() => setShowSplash(false)}
          recentFiles={recentFiles}
          cloudConfig={cloudConfig}
          onUpdateCloudConfig={handleUpdateCloudConfig}
          linkedDriveFile={linkedDriveFile}
          onOpenDriveFile={handleOpenDriveFile}
          onSaveCurrentToDrive={() => handleSaveToDrive(!linkedDriveFile)}
          onCreateDriveProject={handleCreateDriveProject}
          isSyncingDrive={isSyncingDrive}
          collabConfig={collabConfig}
          collabPeerCount={collabPeers.length}
          collabStatus={collabStatus}
          collabStatusDetail={collabStatusDetail}
          onStartCollabSession={(displayName, rawPassword, relayUrl) => {
            const roomId = `SKSK-${Math.floor(1000 + Math.random() * 9000)}`;
            const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            const autoPass = Array.from({ length: 6 }, () =>
              chars[Math.floor(Math.random() * chars.length)]
            ).join('');
            const password = rawPassword || autoPass;
            const next: CollabSessionConfig = {
              active: true,
              roomId,
              password,
              displayName,
              relayUrl,
              isHostInitializer: true,
            };
            setCollabConfig(next);
            try {
              localStorage.setItem('scriptsketch_collab_profile_v1', JSON.stringify(next));
            } catch {
              // ignore
            }
            showToast(`Live Session started: ${roomId} / Pass: ${password}`);
          }}
          onJoinCollabSession={(roomInput, password, displayName, relayUrl) => {
            let roomId = roomInput.trim();
            try {
              if (roomId.includes('room=')) {
                const u = new URL(roomId);
                roomId = u.searchParams.get('room') || roomId;
              }
            } catch {
              // treat as raw code
            }
            roomId = roomId.toUpperCase();
            const next: CollabSessionConfig = {
              active: true,
              roomId,
              password,
              displayName,
              relayUrl,
              isHostInitializer: false,
            };
            setCollabConfig(next);
            try {
              localStorage.setItem('scriptsketch_collab_profile_v1', JSON.stringify(next));
            } catch {
              // ignore
            }
            setShowSplash(false);
            showToast(`Joined Live Session: ${roomId}`);
          }}
          onLeaveCollabSession={() => {
            setCollabConfig((prev) => ({ ...prev, active: false }));
            showToast('Left Live Session');
          }}
          onOpenRecentFile={handleOpenRecentFile}
          onOpenProject={handleOpenProject}
          onImportScript={() => handleImportScript(false, true)}
          onStartSample={() => {
            setProject(createInitialProject());
            setCurrentFilePath(null);
            setCurrentIndex(0);
            setSelectedIds(new Set());
            setUndoStack([]);
            setRedoStack([]);
            setShowSplash(false);
          }}
        />
      )}

      {/* MAIN VECTOR DRAWING CANVAS (+ optional split-screen Top-Down Camera & Blocking Map prototype) */}
      {currentPanel && (
        <div style={{ display: 'flex', width: '100%', height: '100%' }}>
          {showTopDownStage &&
            !sparseMode &&
            !hideWorkspaceForColdSplash &&
            !showGridView &&
            !showOutlineView &&
            !showScriptMode &&
            !showPitchMode && (
              <>
                <div style={{ width: topDownWidth, height: '100%', flexShrink: 0 }}>
                  <Suspense fallback={null}>
                  <TopDownStageView
                    sceneId={currentSceneContext.sceneId}
                    sceneLabel={currentSceneContext.label}
                    scenePanels={currentSceneContext.panels}
                    allScriptCharacters={allScriptCharacters}
                    currentPanel={currentPanel}
                    currentPanelIndexInProject={safeIndex}
                    characterColors={project.characterColors}
                    tool={tool}
                    color={color}
                    brushSize={brushSize}
                    brushMinSize={brushMinSize}
                    brushMaxSize={brushMaxSize}
                    smoothing={smoothing}
                    fillOpacity={fillOpacity}
                    pressureEnabled={pressureEnabled}
                    pressureCurve={pressureCurve}
                    gradientEndColor={gradientEndColor}
                    stageData={project.sceneStages?.[currentSceneContext.sceneId]}
                    onChangeStageData={handleUpdateSceneStage}
                    onChangeCharacterColor={handleUpdateCharacterColor}
                    onSelectPanelById={(pid) => {
                      const idx = project.panels.findIndex((p) => p.id === pid);
                      if (idx >= 0) goToPanel(idx);
                    }}
                    onGroupShotPanels={(panelIds) => {
                      const idSet = new Set(panelIds);
                      const indices = project.panels
                        .map((p, i) => (idSet.has(p.id) ? i : -1))
                        .filter((i) => i >= 0);
                      if (indices.length >= 2) handleGroupShot(indices);
                    }}
                    onUngroupShotPanels={(panelIds) => {
                      const idSet = new Set(panelIds);
                      const indices = project.panels
                        .map((p, i) => (idSet.has(p.id) ? i : -1))
                        .filter((i) => i >= 0);
                      if (indices.length >= 1) handleUngroupShot(indices);
                    }}
                    onClose={() => setShowTopDownStage(false)}
                  />
                  </Suspense>
                </div>
                {/* Draggable split-screen barrier between Top-Down Map & Drawing Canvas */}
                <div
                  role="separator"
                  aria-orientation="vertical"
                  title="Drag to resize Top-Down Map & Drawing Area"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setIsResizingTopDown(true);
                    const startX = e.clientX;
                    const startW = topDownWidth;
                    const onMove = (ev: PointerEvent) => {
                      const maxW = Math.max(320, window.innerWidth - 320);
                      const nextW = Math.max(260, Math.min(maxW, Math.round(startW + (ev.clientX - startX))));
                      setTopDownWidth(nextW);
                    };
                    const onUp = () => {
                      setIsResizingTopDown(false);
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                      window.removeEventListener('pointercancel', onUp);
                    };
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                    window.addEventListener('pointercancel', onUp);
                  }}
                  style={{
                    width: 8,
                    height: '100%',
                    flexShrink: 0,
                    cursor: 'col-resize',
                    background: isResizingTopDown ? '#3a3a3a' : '#242424',
                    borderLeft: '1px solid rgba(255,255,255,0.1)',
                    borderRight: '1px solid rgba(255,255,255,0.1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    touchAction: 'none',
                    zIndex: 20,
                  }}
                >
                  <div
                    style={{
                      width: 2,
                      height: 44,
                      borderRadius: 2,
                      background: isResizingTopDown ? '#ffffff' : 'rgba(255,255,255,0.32)',
                    }}
                  />
                </div>
              </>
            )}
          <div style={{ flex: 1, minWidth: 0, height: '100%', position: 'relative' }}>
            <VectorCanvas
              panelId={currentPanel.id}
              elements={currentPanel.elements}
              prevElements={prevPanel?.elements}
              nextElements={nextPanel?.elements}
              aspectRatio={aspectPreset.ratio}
              tool={tool}
              color={color}
              brushSize={brushSize}
              brushMinSize={brushMinSize}
              brushMaxSize={brushMaxSize}
              smoothing={smoothing}
              fillOpacity={fillOpacity}
              pressureEnabled={pressureEnabled}
              pressureCurve={tool === 'charcoal' ? charcoalSizeCurve : pressureCurve}
              opacityPressureCurve={tool === 'charcoal' ? opacityPressureCurve : undefined}
              onionSkin={onionSkin}
              selectedIds={selectedIds}
              onSelectedIdsChange={setSelectedIds}
              onChangeElements={handleUpdateCurrentElements}
              zoom={zoom}
              pan={pan}
              onZoomChange={setZoom}
              onPanChange={setPan}
              durationSeconds={currentPanel.durationSeconds}
              isRecordingTiming={isRecordingTiming}
              backgroundElements={currentPanel.backgroundElements || []}
              onChangeBackgroundElements={handleUpdateCurrentBackgroundElements}
              sketchElements={currentPanel.sketchElements || []}
              sketchLayerEnabled={Boolean(project.sketchModeEnabled)}
              sketchLayerOpacity={project.sketchLayerOpacity ?? 0.35}
              activeLayer={
                activeDrawLayer === 'sketch' && !project.sketchModeEnabled
                  ? 'character'
                  : activeDrawLayer
              }
              onChangeSketchElements={handleUpdateCurrentSketchElements}
              perspectiveGuide={currentPanel.perspectiveGuide}
              isEditingPerspective={isEditingPerspective}
              onChangePerspectiveGuide={handleUpdateCurrentPerspectiveGuide}
              onUndo={handleUndo}
              onRedo={handleRedo}
              isEyedropping={isEyedropping}
              onEyedropColor={handleEyedropColor}
              canvasBgColor={currentPanel.bgColor || project.canvasBgColor || DEFAULT_CANVAS_BG}
              paintBucketGapSensitivity={paintBucketGapSensitivity}
              panelText={currentPanel.text}
              panelCharacter={currentPanel.character}
              panelCharacterColor={currentCharColor}
              panelScriptType={currentPanel.scriptType}
              showFrameActions={
                !sparseMode &&
                !hideWorkspaceForColdSplash &&
                !showGridView &&
                !showOutlineView &&
                !showScriptMode &&
                !showPitchMode
              }
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              canPaste={clipboard.length > 0}
              onCopy={handleCopy}
              onPaste={handlePaste}
              onClear={handleClearCurrentPanel}
              onAddAlt={() => currentPanel && handleAddAltPanel(currentPanel.id)}
              hasAlts={Boolean(currentPanel.altPanels && currentPanel.altPanels.length > 0)}
              gradientEndColor={gradientEndColor}
              activeGradientStop={activeGradientStop}
              onSelectGradientStop={setActiveGradientStop}
              onResetGradientEndColor={() => setGradientEndColor(null)}
            />
          </div>
        </div>
      )}

      {/* HIDDEN INPUTS FOR BROWSER FALLBACK & PALETTE SWATCH CUSTOMIZATION */}
      <input
        ref={scriptInputRef}
        type="file"
        accept=".fountain,.fdx,.pdf,.txt"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const forceFresh = pendingFreshScriptRef.current;
          pendingFreshScriptRef.current = false;
          void importScriptFile(f, false, forceFresh);
          e.target.value = '';
        }}
      />
      <input
        ref={revisionInputRef}
        type="file"
        accept=".fountain,.fdx,.pdf,.txt"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          void importScriptFile(f, true);
          e.target.value = '';
        }}
      />
      <input
        ref={projectInputRef}
        type="file"
        accept=".sksk,.scriptsketch,.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          f.text().then((txt) => loadProjectContent(txt, f.name));
          e.target.value = '';
        }}
      />
      <input
        ref={colorPickerRef}
        type="color"
        style={{ position: 'fixed', opacity: 0, pointerEvents: 'none' }}
        value={
          editingSwatch
            ? project.palette[editingSwatch.group][editingSwatch.index]
            : color
        }
        onChange={(e) => handleSwatchColorPick(e.target.value)}
      />

      {/* CONSISTENT CENTERED MODE SWITCHER ACROSS DRAW, GRID, OUTLINE, SCRIPT, AND PITCH */}
      {!hideWorkspaceForColdSplash && !showPitchMode && (
        <div
          className="ss-panel-bar"
          style={{
            position: 'fixed',
            top: 'calc(9px + var(--ss-safe-top))',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 55,
            borderRadius: 9,
            padding: '3px 4px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 2,
          }}
        >
          <button
            className={`ss-btn ${
              !showGridView && !showOutlineView && !showScriptMode ? 'ss-btn-active' : ''
            }`}
            style={{ padding: '4px 8px', fontSize: 11.5, fontWeight: 600 }}
            onClick={() => {
              setShowGridView(false);
              setShowOutlineView(false);
              setShowScriptMode(false);
            }}
            title="Draw Mode"
          >
            <PenTool size={13} /> Draw
          </button>
          <button
            className={`ss-btn ${showGridView ? 'ss-btn-active' : ''}`}
            style={{ padding: '4px 8px', fontSize: 11.5, fontWeight: 600 }}
            onClick={() => {
              setShowOutlineView(false);
              setShowScriptMode(false);
              setShowGridView(true);
            }}
            title="Grid Mode (G)"
          >
            <Grid2x2 size={13} /> Grid
          </button>
          <button
            className={`ss-btn ${showOutlineView ? 'ss-btn-active' : ''}`}
            style={{ padding: '4px 8px', fontSize: 11.5, fontWeight: 600 }}
            onClick={() => {
              setShowGridView(false);
              setShowScriptMode(false);
              setShowOutlineView(true);
            }}
            title="Outline Mode (U)"
          >
            <ListTree size={13} /> Outline
          </button>
          <button
            className={`ss-btn ${showScriptMode ? 'ss-btn-active' : ''}`}
            style={{ padding: '4px 8px', fontSize: 11.5, fontWeight: 600 }}
            onClick={() => {
              setShowGridView(false);
              setShowOutlineView(false);
              setShowScriptMode(true);
            }}
            title="Script Mode (T)"
          >
            <FileText size={13} /> Script
          </button>
          <button
            className="ss-btn"
            style={{ padding: '4px 8px', fontSize: 11.5, fontWeight: 600 }}
            onClick={() => {
              setIsPlaying(false);
              setIsRecordingTiming(false);
              setShowPitchMode(true);
            }}
            title="Pitch Mode (F5)"
          >
            <Presentation size={13} /> Pitch
          </button>
        </div>
      )}

      {/* SPARSE / ZEN MODE FLOATING UNHIDE BUTTON */}
      {sparseMode && !showGridView && (
        <button
          className="ss-panel-bar ss-btn"
          style={{
            position: 'fixed',
            top: 'calc(13px + var(--ss-safe-top))',
            right: 110,
            zIndex: 35,
            borderRadius: 8,
          }}
          onClick={() => setSparseMode(false)}
          title="Show Interface (Tab)"
        >
          <Eye size={14} /> Show UI (Tab)
        </button>
      )}

      {/* UNIFIED TOP BAR — IDENTICAL ACROSS DRAW, GRID, OUTLINE, AND SCRIPT MODES! */}
      {!sparseMode && !hideWorkspaceForColdSplash && !showPitchMode && (
        <div
          className="ss-panel-bar"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            height: 'var(--ss-topbar-h)',
            zIndex: 52,
            borderRadius: 0,
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            borderBottom: '1px solid rgba(255,255,255,0.09)',
            padding:
              'calc(5px + var(--ss-safe-top)) calc(12px + var(--ss-safe-right)) 5px calc(12px + var(--ss-safe-left))',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'nowrap',
          }}
        >
          {/* Home / Splash Screen & Accounts button */}
          <button
            className="ss-btn"
            onClick={() => {
              requestReturnToSplash();
            }}
            style={{ padding: '4px 7px' }}
            title="Home / Splash Screen — Manage Accounts, Google Drive & Simultaneous Work"
          >
            <Home size={14} />
          </button>

          {/* File menu button */}
          <div ref={fileMenuWrapRef} style={{ position: 'relative' }}>
            <button
              className={`ss-btn ${showFileMenu ? 'ss-btn-active' : ''}`}
              onClick={() => setShowFileMenu((v) => !v)}
              style={{ fontWeight: 600 }}
            >
              <FileText size={14} /> ScriptSketch
            </button>

            {showFileMenu && (
              <div
                className="ss-panel-bar"
                style={{
                  position: 'absolute',
                  top: '115%',
                  left: 0,
                  width: 245,
                  borderRadius: 9,
                  padding: 6,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  boxShadow: '0 14px 36px rgba(0,0,0,0.6)',
                  zIndex: 60,
                }}
              >
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    requestReturnToSplash();
                  }}
                >
                  <Home size={14} /> Splash Screen / Accounts / Collab...
                </button>

                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setLightMode((v) => !v);
                    setShowFileMenu(false);
                  }}
                >
                  {lightMode ? <Moon size={14} /> : <Sun size={14} />}{' '}
                  {lightMode ? 'Switch to Dark Mode' : 'Light Mode (Preview)'}
                </button>

                <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '4px 0' }} />

                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => handleImportScript(false, true)}
                >
                  <FilePlus size={14} /> New — Open Fresh Script (.fountain / .fdx / .pdf)...
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    handleOpenProject();
                  }}
                >
                  <FolderOpen size={14} /> Open / Merge Project (.sksk)...
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    handleSave();
                  }}
                >
                  <Save size={14} /> Save (Ctrl+S)
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    handleSaveToDrive(false);
                  }}
                >
                  <Cloud size={14} />{' '}
                  {linkedDriveFile ? 'Save & Sync to Google Drive' : 'Save to Google Drive...'}
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    handleSaveAs();
                  }}
                >
                  <Save size={14} /> Save As... (Ctrl+Shift+S)
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    handleVersionUp();
                  }}
                >
                  <GitBranch size={14} /> Version Up (_v++)
                </button>

                <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '4px 0' }} />

                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => handleImportScript(false)}
                >
                  <FilePlus size={14} /> Import Screenplay (.fountain / .fdx / .pdf)
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => handleImportScript(true)}
                >
                  <GitBranch size={14} /> Import Revised Script (Diff)
                </button>

                <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', margin: '4px 0' }} />

                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    setShowPdfModal(true);
                  }}
                >
                  <FileDown size={14} /> Export Miyazaki PDF...
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    setShowScriptAlignedPdfModal(true);
                  }}
                >
                  <FileDown size={14} /> Export 11×17 Script + Thumbs PDF...
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    setShowImageSeqModal(true);
                  }}
                >
                  <Images size={14} /> Export PNG Image Sequence...
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    setShowMovieExportModal(true);
                  }}
                >
                  <Clapperboard size={14} /> Export Movie (MP4 / WebM)...
                </button>
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setShowFileMenu(false);
                    setShowEditExportModal(true);
                  }}
                >
                  <Film size={14} /> Export Edit (.otio / .xml)...
                </button>
              </div>
            )}
          </div>

          {linkedDriveFile ? (
            <button
              className="ss-btn"
              onClick={() => handleSyncFromDrive(false)}
              style={{
                padding: '3px 7px',
                fontSize: 11,
                color: isSyncingDrive ? '#fde047' : '#38bdf8',
                borderColor: 'rgba(56, 189, 248, 0.35)',
                fontWeight: 600,
                maxWidth: 175,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={`Google Drive: ${linkedDriveFile.fileName} (auto-syncs every 12s, backups in _backups/). Click to sync now.`}
            >
              <Cloud size={12} style={{ flexShrink: 0 }} />{' '}
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {isSyncingDrive ? 'Syncing...' : linkedDriveFile.fileName}
              </span>
            </button>
          ) : (
            <input
              className="ss-input"
              value={project.name}
              onChange={(e) => setProject((p) => ({ ...p, name: e.target.value }))}
              style={{ width: 145, fontWeight: 600 }}
              title="Project Title"
            />
          )}

          {collabConfig.active && (
            <button
              className="ss-btn"
              onClick={() => requestReturnToSplash()}
              style={{
                padding: '3px 7px',
                fontSize: 10.5,
                color:
                  collabStatus === 'auth-error'
                    ? '#f87171'
                    : collabStatus === 'offline'
                    ? '#fbbf24'
                    : '#4ade80',
                borderColor:
                  collabStatus === 'auth-error'
                    ? 'rgba(248, 113, 113, 0.45)'
                    : collabStatus === 'offline'
                    ? 'rgba(251, 191, 36, 0.45)'
                    : 'rgba(74, 222, 128, 0.4)',
                fontWeight: 700,
              }}
              title={
                collabPeers.length > 0
                  ? `Simultaneous Work (${collabConfig.roomId}) — Online: ${collabPeers
                      .map((p) => `${p.name} (P${p.panelIndex + 1})`)
                      .join(', ')}`
                  : `Simultaneous Work (${collabConfig.roomId}) — Click to copy Code & Password or leave`
              }
            >
              <Users size={12} /> {collabConfig.roomId} ({collabPeers.length + 1})
            </button>
          )}

          {/* Compact numeric Aspect Ratio Selector (just the numbers!) */}
          <select
            className="ss-select font-script"
            value={project.aspectRatioId}
            onChange={(e) =>
              setProject((p) => ({ ...p, aspectRatioId: e.target.value as AspectRatioId }))
            }
            style={{ width: 72, padding: '4px 6px', fontSize: 11.5 }}
            title={`Aspect Ratio: ${aspectPreset.label}`}
          >
            {ASPECT_RATIOS.map((ar) => (
              <option key={ar.id} value={ar.id}>
                {ar.shortLabel}
              </option>
            ))}
          </select>

          <div className="ss-divider" />

          {/* Quick Version Up */}
          <button className="ss-btn" onClick={handleVersionUp} title="Version Up Project File">
            Version Up
          </button>

          <div style={{ flex: 1 }} />

          {/* Working Section indicator pill (click to clear and return to full script) */}
          {workingSection && (
            <button
              className="ss-btn ss-btn-active font-script"
              onClick={() => {
                setWorkingSection(null);
                showToast('Cleared Working Section — showing full script');
              }}
              style={{ fontSize: 11, color: '#4ade80' }}
              title="Active Working Section — click to return to full script"
            >
              Section #{navMinIndex + 1}–#{navMaxIndex + 1} ×
            </button>
          )}

          {/* Recycle Bin, Scrap Bin, Fullscreen, Hide UI (Mode Switcher lives consistently at top-right!) */}
          <button
            className={`ss-btn ${showRecycleBin ? 'ss-btn-active' : ''}`}
            onClick={() => setShowRecycleBin(true)}
            title="Recycle Bin (deleted panels & script text)"
          >
            <Trash2 size={14} /> Bin
            {(project.deletedPanels?.length || 0) > 0 && (
              <span
                style={{
                  background: '#f59e0b',
                  color: '#111114',
                  borderRadius: 99,
                  padding: '0 5px',
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                {project.deletedPanels!.length}
              </span>
            )}
          </button>

          <button
            className={`ss-btn ${showScrapBin ? 'ss-btn-active' : ''}`}
            onClick={() => void openScrapBinOnDemand()}
            title="Scrap Bin (offloaded from memory until opened)"
          >
            <Archive size={14} /> Scrap
            {scrapCount > 0 && (
              <span
                style={{
                  background: '#ef4444',
                  color: '#fff',
                  borderRadius: 99,
                  padding: '0 5px',
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                {scrapCount}
              </span>
            )}
          </button>

          <button
            className="ss-btn"
            onClick={handleToggleFullscreen}
            title="Full Screen Drawing (F11)"
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>

          <button
            className="ss-btn"
            onClick={() => setSparseMode(true)}
            title="Hide UI / Focus Mode (Tab)"
          >
            <EyeOff size={14} />
          </button>
        </div>
      )}

      {/* RIGHT SPARSE PEN / DRAWING TOOL DOCK (Draw Mode, Grid Mode, Page-Thumbs & Script Markup Mode!) */}
      {!sparseMode && !showOutlineView && (!showScriptMode || scriptThumbSheetMode || scriptMarkupMode) && (
        <div
          className="ss-panel-bar"
          style={{
            position: 'fixed',
            right: 12,
            top: '50%',
            transform: 'translateY(-50%)',
            zIndex: 47,
            borderRadius: 10,
            padding: 6,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <button
            className={`ss-btn ${tool === 'pen' ? 'ss-btn-active' : ''}`}
            onClick={() => setTool('pen')}
            title="Vector Pen (B / P)"
          >
            <PenTool size={16} />
          </button>
          <button
            className={`ss-btn ${tool === 'charcoal' ? 'ss-btn-active' : ''}`}
            onClick={() => setTool('charcoal')}
            title="Soft Charcoal Brush (C)"
          >
            <Brush size={16} />
          </button>
          <button
            className={`ss-btn ${tool === 'lasso-fill' ? 'ss-btn-active' : ''}`}
            onClick={() => setTool('lasso-fill')}
            title="Lasso Fill — smoothed, always behind lines (L)"
          >
            <Paintbrush size={16} />
          </button>
          <button
            className={`ss-btn ${tool === 'gradient-lasso' ? 'ss-btn-active' : ''}`}
            onClick={() => setTool('gradient-lasso')}
            title="Gradient Lasso — draw shape (hold Shift to add shapes), then drag start→end (D)"
          >
            <Blend size={16} />
          </button>
          <div style={{ position: 'relative' }}>
            <button
              className={`ss-btn ${tool === 'paint-bucket' ? 'ss-btn-active' : ''}`}
              onClick={() => setTool('paint-bucket')}
              title="Paint Bucket — flood-fill enclosed area behind lines (F / K)"
            >
              <PaintBucket size={16} />
            </button>
            {tool === 'paint-bucket' && (
              <div
                className="ss-panel-bar"
                style={{
                  position: 'absolute',
                  right: 'calc(100% + 10px)',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 176,
                  borderRadius: 9,
                  padding: '6px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  boxShadow: '0 10px 28px rgba(0,0,0,0.55)',
                  zIndex: 58,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 9.5,
                    fontWeight: 700,
                    color: '#d4d4d4',
                    textTransform: 'uppercase',
                    letterSpacing: '0.03em',
                  }}
                >
                  <span>Gap Sensitivity</span>
                  <span style={{ color: '#38bdf8', fontVariantNumeric: 'tabular-nums' }}>
                    {paintBucketGapSensitivity}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={1}
                  value={paintBucketGapSensitivity}
                  onChange={(e) => setPaintBucketGapSensitivity(Number(e.target.value))}
                  style={{ width: '100%' }}
                  title="Ignore small gaps in linework (0 = watertight, 15 = closes larger gaps)"
                />
              </div>
            )}
          </div>
          <button
            className={`ss-btn ${tool === 'eraser' ? 'ss-btn-active' : ''}`}
            onClick={() => {
              setTool('eraser');
              const now = performance.now();
              const recent = [...eraserTapTimesRef.current.filter((t) => now - t < 650), now];
              if (recent.length >= 3) {
                eraserTapTimesRef.current = [];
                handleClearCurrentPanel();
              } else {
                eraserTapTimesRef.current = recent;
              }
            }}
            title="Whole-Vector Eraser (E) — Triple-tap to Clear All on current panel"
          >
            <Eraser size={16} />
          </button>
          <button
            className={`ss-btn ${tool === 'select' ? 'ss-btn-active' : ''}`}
            onClick={() => setTool('select')}
            title="Lasso Select Parts for Move / Copy (S)"
          >
            <Lasso size={16} />
          </button>
          <button
            className={`ss-btn ${tool === 'pan' ? 'ss-btn-active' : ''}`}
            onClick={() => setTool('pan')}
            title="Pan Canvas (H or hold Spacebar)"
          >
            <Hand size={16} />
          </button>

          <div style={{ width: 20, height: 1, background: 'rgba(255,255,255,0.1)', margin: '3px 0' }} />

          {/* Pressure Sensitivity Toggle (click to turn ON/OFF; opens Pressure Curve when turned ON; right-click to open curve) */}
          <div ref={pressurePopoverWrapRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className={`ss-btn ${pressureEnabled ? 'ss-btn-active' : ''}`}
              onClick={() => {
                setShowSizePopover(false);
                setShowSmoothPopover(false);
                const nextEnabled = !pressureEnabled;
                setPressureEnabled(nextEnabled);
                setShowPressurePopover(nextEnabled);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setShowSizePopover(false);
                setShowSmoothPopover(false);
                setPressureEnabled(true);
                setShowPressurePopover(true);
              }}
              title={`Pen Pressure: ${pressureEnabled ? 'ON' : 'OFF'} — click to toggle (opens Pressure Curve when ON; right-click to edit curve)`}
              style={{
                fontSize: 9.5,
                fontWeight: 700,
                padding: '4px 5px',
                opacity: pressureEnabled ? 1 : 0.55,
              }}
            >
              Pressure
            </button>
            {showPressurePopover && pressureEnabled && (
              <PressureCurveEditor
                key={tool === 'charcoal' ? 'charcoal' : 'pen'}
                enabled={pressureEnabled}
                dualMode={tool === 'charcoal'}
                sizeCurve={tool === 'charcoal' ? charcoalSizeCurve : pressureCurve}
                opacityCurve={opacityPressureCurve}
                onChangeSizeCurve={tool === 'charcoal' ? setCharcoalSizeCurve : setPressureCurve}
                onChangeOpacityCurve={setOpacityPressureCurve}
              />
            )}
          </div>

          {/* Compact Brush Size / Fill Opacity Trigger -> Opens Horizontal Slider + Numeric Input + Optional Min/Max */}
          <div ref={sizePopoverWrapRef} style={{ position: 'relative' }}>
            {tool === 'lasso-fill' || tool === 'gradient-lasso' || tool === 'paint-bucket' ? (
              <button
                type="button"
                className={`ss-btn ${showSizePopover ? 'ss-btn-active' : ''}`}
                onClick={() => {
                  setShowPressurePopover(false);
                  setShowSmoothPopover(false);
                  setShowSizePopover((v) => !v);
                }}
                style={{
                  fontSize: 9.5,
                  fontWeight: 700,
                  padding: '4px 5px',
                }}
                title={`Fill / Gradient Opacity (${Math.round(fillOpacity * 100)}%) — click for horizontal slider or type exact %`}
              >
                Opacity
              </button>
            ) : (
              <button
                type="button"
                className={`ss-btn ${showSizePopover ? 'ss-btn-active' : ''}`}
                onClick={() => {
                  setShowPressurePopover(false);
                  setShowSmoothPopover(false);
                  setShowSizePopover((v) => !v);
                }}
                style={{
                  fontSize: 9.5,
                  fontWeight: 700,
                  padding: '4px 5px',
                }}
                title={`Brush Size (${brushSize}px) — click for horizontal slider, type exact px, or set Min/Max`}
              >
                Size
              </button>
            )}

            {showSizePopover && (
              <div
                className="ss-panel-bar"
                style={{
                  position: 'absolute',
                  right: 'calc(100% + 10px)',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 236,
                  borderRadius: 9,
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                  boxShadow: '0 14px 36px rgba(0,0,0,0.6)',
                  zIndex: 60,
                  fontSize: 11.5,
                }}
              >
                {tool === 'lasso-fill' || tool === 'gradient-lasso' || tool === 'paint-bucket' ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 10.5, color: '#bdbdbd', whiteSpace: 'nowrap' }}>Opacity</span>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={Math.round(fillOpacity * 100)}
                      onChange={(e) => setFillOpacity(Math.max(0.1, Math.min(1, Number(e.target.value) / 100)))}
                      style={{ flex: 1, minWidth: 80 }}
                    />
                    <NumericField
                      min={10}
                      max={100}
                      value={Math.round(fillOpacity * 100)}
                      onCommit={(v) => setFillOpacity(Math.max(0.1, Math.min(1, v / 100)))}
                      onDone={() => setShowSizePopover(false)}
                      style={{ width: 48, textAlign: 'right', padding: '2px 4px', fontSize: 11 }}
                    />
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 10.5, color: '#bdbdbd', whiteSpace: 'nowrap' }}>Size</span>
                      <input
                        type="range"
                        min={1}
                        max={60}
                        step={1}
                        value={Math.max(1, Math.min(60, brushSize))}
                        onChange={(e) => setBrushSize(Number(e.target.value))}
                        style={{ flex: 1, minWidth: 96 }}
                      />
                    </div>

                    {/* Min — Base (middle) — Max brush width in px */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr 1fr',
                        gap: 6,
                        paddingTop: 4,
                        borderTop: '1px solid rgba(255,255,255,0.08)',
                      }}
                    >
                      <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                        <span style={{ fontSize: 9, color: '#999999', textTransform: 'uppercase' }}>Min</span>
                        <NumericField
                          min={0.5}
                          max={brushSize}
                          allowDecimal
                          value={brushMinSize}
                          onCommit={(v) => setBrushMinSize(v)}
                          onDone={() => setShowSizePopover(false)}
                          style={{ width: '100%', textAlign: 'center', padding: '2px 3px', fontSize: 11 }}
                          title="Smallest brush width at light pressure (px)"
                        />
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                        <span style={{ fontSize: 9, color: '#e5e5e5', fontWeight: 700, textTransform: 'uppercase' }}>
                          Base
                        </span>
                        <NumericField
                          min={1}
                          max={80}
                          allowDecimal
                          value={brushSize}
                          onCommit={(v) => setBrushSize(v)}
                          onDone={() => setShowSizePopover(false)}
                          style={{
                            width: '100%',
                            textAlign: 'center',
                            padding: '2px 3px',
                            fontSize: 11,
                            fontWeight: 700,
                            borderColor: 'rgba(56, 189, 248, 0.5)',
                          }}
                          title="Base (middle) brush width (px)"
                        />
                      </label>
                      <label style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                        <span style={{ fontSize: 9, color: '#999999', textTransform: 'uppercase' }}>Max</span>
                        <NumericField
                          min={brushSize}
                          max={160}
                          allowDecimal
                          value={brushMaxSize}
                          onCommit={(v) => setBrushMaxSize(v)}
                          onDone={() => setShowSizePopover(false)}
                          style={{ width: '100%', textAlign: 'center', padding: '2px 3px', fontSize: 11 }}
                          title="Biggest brush width at full pressure (px)"
                        />
                      </label>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Compact Vector Line Smoothing Trigger -> Opens Horizontal Slider + Numeric Input */}
          <div ref={smoothPopoverWrapRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className={`ss-btn ${showSmoothPopover ? 'ss-btn-active' : ''}`}
              onClick={() => {
                setShowPressurePopover(false);
                setShowSizePopover(false);
                setShowSmoothPopover((v) => !v);
              }}
              style={{
                fontSize: 9.5,
                fontWeight: 700,
                padding: '4px 5px',
              }}
              title={`Vector Line Smoothing (${smoothing}/10) — click for horizontal slider or type exact number`}
            >
              Smooth
            </button>

            {showSmoothPopover && (
              <div
                className="ss-panel-bar"
                style={{
                  position: 'absolute',
                  right: 'calc(100% + 10px)',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 226,
                  borderRadius: 9,
                  padding: '8px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  boxShadow: '0 14px 36px rgba(0,0,0,0.6)',
                  zIndex: 60,
                  fontSize: 11.5,
                }}
              >
                <span style={{ fontSize: 10.5, color: '#bdbdbd', whiteSpace: 'nowrap' }}>Smooth</span>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={smoothing}
                  onChange={(e) => setSmoothing(Math.max(0, Math.min(10, Number(e.target.value))))}
                  style={{ flex: 1, minWidth: 80 }}
                />
                <NumericField
                  min={0}
                  max={10}
                  value={smoothing}
                  onCommit={(v) => setSmoothing(Math.max(0, Math.min(10, Math.round(v))))}
                  onDone={() => setShowSmoothPopover(false)}
                  style={{ width: 44, textAlign: 'right', padding: '2px 4px', fontSize: 11 }}
                />
              </div>
            )}
          </div>

          {/* DRAW LAYERS (Top to Bottom): Sketch -> Character -> Background — exposed in both Draw & Grid Mode! */}
          <div style={{ width: 20, height: 1, background: 'rgba(255,255,255,0.1)', margin: '3px 0' }} />
          <span
            style={{
              fontSize: 8.5,
              fontWeight: 700,
              color: '#8f8f8f',
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              userSelect: 'none',
            }}
          >
            Layers
          </span>

          {/* Sketch Mode Layer (ALWAYS on top — faded overlay over Character across all frames) */}
          <div ref={sketchPopoverWrapRef} style={{ position: 'relative' }}>
            <button
              className={`ss-btn ${
                activeDrawLayer === 'sketch' || project.sketchModeEnabled ? 'ss-btn-active' : ''
              }`}
              onClick={() => {
                if (!project.sketchModeEnabled) {
                  setProject((proj) => ({
                    ...proj,
                    sketchModeEnabled: true,
                    sketchLayerOpacity: proj.sketchLayerOpacity ?? 0.35,
                  }));
                  setActiveDrawLayer('sketch');
                  setShowSketchPopover(true);
                } else if (activeDrawLayer !== 'sketch') {
                  setActiveDrawLayer('sketch');
                  setShowSketchPopover(true);
                } else {
                  setProject((proj) => ({
                    ...proj,
                    sketchModeEnabled: false,
                  }));
                  setActiveDrawLayer('character');
                  setShowSketchPopover(false);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (project.sketchModeEnabled) {
                  setShowSketchPopover((v) => !v);
                }
              }}
              title={`Sketch Layer: ${project.sketchModeEnabled ? 'ON' : 'OFF'} — click to toggle (right-click for settings)`}
              style={{
                padding: '4px 5px',
                position: 'relative',
                opacity: project.sketchModeEnabled ? 1 : 0.55,
              }}
            >
              <Pencil size={14} />
              {project.sketchModeEnabled && (
                <span
                  style={{
                    position: 'absolute',
                    top: 2,
                    right: 2,
                    width: 5,
                    height: 5,
                    borderRadius: '50%',
                    background: activeDrawLayer === 'sketch' ? '#fde047' : '#a3a3a3',
                  }}
                />
              )}
            </button>
            {showSketchPopover && currentPanel && project.sketchModeEnabled && (
              <div
                className="ss-panel-bar"
                style={{
                  position: 'absolute',
                  right: 'calc(100% + 10px)',
                  top: -12,
                  width: 244,
                  borderRadius: 9,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  boxShadow: '0 14px 36px rgba(0,0,0,0.6)',
                  zIndex: 60,
                  fontSize: 12,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontWeight: 700,
                    fontSize: 11,
                    color: '#e5e5e5',
                  }}
                >
                  <span>Sketch Layer (All Frames)</span>
                  <span style={{ fontSize: 9.5, color: '#fde047' }}>ON</span>
                </div>

                {project.sketchModeEnabled && (
                  <>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr 1fr',
                        gap: 3,
                        background: '#161616',
                        padding: 3,
                        borderRadius: 7,
                      }}
                    >
                      <button
                        className={`ss-btn ${activeDrawLayer === 'sketch' ? 'ss-btn-active' : ''}`}
                        style={{ justifyContent: 'center', fontSize: 10.5, padding: '3px 4px' }}
                        onClick={() => setActiveDrawLayer('sketch')}
                      >
                        Sketch
                      </button>
                      <button
                        className={`ss-btn ${activeDrawLayer === 'character' ? 'ss-btn-active' : ''}`}
                        style={{ justifyContent: 'center', fontSize: 10.5, padding: '3px 4px' }}
                        onClick={() => setActiveDrawLayer('character')}
                      >
                        Char
                      </button>
                      <button
                        className={`ss-btn ${activeDrawLayer === 'background' ? 'ss-btn-active' : ''}`}
                        style={{ justifyContent: 'center', fontSize: 10.5, padding: '3px 4px' }}
                        onClick={() => setActiveDrawLayer('background')}
                      >
                        BG
                      </button>
                    </div>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Sketch Opacity</span>
                        <span>{Math.round((project.sketchLayerOpacity ?? 0.35) * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={project.sketchLayerOpacity ?? 0.35}
                        onChange={(e) => {
                          const op = Number(e.target.value);
                          setProject((proj) => ({
                            ...proj,
                            sketchLayerOpacity: op,
                          }));
                        }}
                      />
                    </label>

                    {(currentPanel.sketchElements?.length || 0) > 0 && (
                      <button
                        className="ss-btn"
                        style={{ color: '#f87171', justifyContent: 'center' }}
                        onClick={() => handleUpdateCurrentSketchElements([], true)}
                      >
                        Clear Frame Sketch
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Character Layer (primary draw layer, renders ON TOP of Background) */}
          <button
            className={`ss-btn ${activeDrawLayer === 'character' ? 'ss-btn-active' : ''}`}
            onClick={() => setActiveDrawLayer('character')}
            title="Character Layer (renders on top of Background)"
            style={{ padding: '4px 5px' }}
          >
            <User size={15} />
          </button>

          {/* Background Layer (renders UNDERNEATH Character) */}
          <button
            className={`ss-btn ${activeDrawLayer === 'background' ? 'ss-btn-active' : ''}`}
            onClick={() => setActiveDrawLayer('background')}
            title="Background Layer (renders underneath Character)"
            style={{ padding: '4px 5px' }}
          >
            <Mountain size={15} />
          </button>

          {/* DRAW-MODE-ONLY TOOLS ON THE RIGHT VERTICAL TOOL BAR */}
          {!showGridView && (
            <>
              <div style={{ width: 20, height: 1, background: 'rgba(255,255,255,0.1)', margin: '3px 0' }} />

              {/* Onion Skin Toggle Button (click to turn ON/OFF; opens settings when ON; right-click to open settings) */}
              <div ref={onionPopoverWrapRef} style={{ position: 'relative' }}>
                <button
                  className={`ss-btn ${onionSkin.enabled ? 'ss-btn-active' : ''}`}
                  onClick={() => {
                    const nextEnabled = !onionSkin.enabled;
                    setOnionSkin((o) => ({ ...o, enabled: nextEnabled }));
                    setShowOnionPopover(nextEnabled);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setOnionSkin((o) => ({ ...o, enabled: true }));
                    setShowOnionPopover(true);
                  }}
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    padding: '4px 5px',
                    opacity: onionSkin.enabled ? 1 : 0.65,
                  }}
                  title={`Onion Skin: ${onionSkin.enabled ? 'ON' : 'OFF'} — click to toggle (O / Up & Down arrows; right-click for settings)`}
                >
                  Onion
                </button>
                {showOnionPopover && onionSkin.enabled && (
                  <div
                    className="ss-panel-bar"
                    style={{
                      position: 'absolute',
                      right: 'calc(100% + 10px)',
                      top: 0,
                      width: 230,
                      borderRadius: 9,
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      boxShadow: '0 14px 36px rgba(0,0,0,0.6)',
                      zIndex: 60,
                      fontSize: 12,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontWeight: 700,
                        fontSize: 11,
                        color: '#e5e5e5',
                      }}
                    >
                      <span>Onion Skin</span>
                      <span style={{ fontSize: 9.5, color: '#38bdf8' }}>ON</span>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span>
                        <input
                          type="checkbox"
                          checked={onionSkin.showPrev}
                          onChange={(e) =>
                            setOnionSkin((o) => ({ ...o, showPrev: e.target.checked }))
                          }
                          style={{ marginRight: 6 }}
                        />
                        Previous Tint
                      </span>
                      <input
                        type="color"
                        value={onionSkin.prevColor}
                        onChange={(e) =>
                          setOnionSkin((o) => ({ ...o, prevColor: e.target.value }))
                        }
                      />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span>
                        <input
                          type="checkbox"
                          checked={onionSkin.showNext}
                          onChange={(e) =>
                            setOnionSkin((o) => ({ ...o, showNext: e.target.checked }))
                          }
                          style={{ marginRight: 6 }}
                        />
                        Next Tint
                      </span>
                      <input
                        type="color"
                        value={onionSkin.nextColor}
                        onChange={(e) =>
                          setOnionSkin((o) => ({ ...o, nextColor: e.target.value }))
                        }
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Opacity</span>
                        <span>{Math.round(onionSkin.opacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={0.85}
                        step={0.05}
                        value={onionSkin.opacity}
                        onChange={(e) =>
                          setOnionSkin((o) => ({ ...o, opacity: Number(e.target.value) }))
                        }
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Per-Panel 1/2/3-Point Perspective Guide (click to turn ON/OFF; opens settings & Place Points when ON; right-click for settings) */}
              <div ref={perspectivePopoverWrapRef} style={{ position: 'relative' }}>
                <button
                  className={`ss-btn ${
                    currentPanel?.perspectiveGuide?.visible ? 'ss-btn-active' : ''
                  }`}
                  onClick={() => {
                    if (!currentPanel) return;
                    const prev = currentPanel.perspectiveGuide || {
                      visible: false,
                      opacity: 0.35,
                      points: [],
                    };
                    const nextVisible = !prev.visible;
                    handleUpdateCurrentPerspectiveGuide({
                      ...prev,
                      visible: nextVisible,
                      points:
                        nextVisible && (!prev.points || prev.points.length === 0)
                          ? [{ x: 0, y: 0 }]
                          : prev.points,
                    });
                    setIsEditingPerspective(nextVisible);
                    setShowPerspectivePopover(nextVisible);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!currentPanel) return;
                    const prev = currentPanel.perspectiveGuide || {
                      visible: false,
                      opacity: 0.35,
                      points: [],
                    };
                    if (!prev.visible) {
                      handleUpdateCurrentPerspectiveGuide({
                        ...prev,
                        visible: true,
                        points: prev.points.length > 0 ? prev.points : [{ x: 0, y: 0 }],
                      });
                    }
                    setShowPerspectivePopover(true);
                  }}
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    padding: '4px 5px',
                    opacity: currentPanel?.perspectiveGuide?.visible ? 1 : 0.65,
                  }}
                  title={`Perspective Guide: ${currentPanel?.perspectiveGuide?.visible ? 'ON' : 'OFF'} — click to toggle (enters Place Points when ON; right-click for settings)`}
                >
                  Persp
                </button>
                {showPerspectivePopover && currentPanel && currentPanel.perspectiveGuide?.visible && (
                  <div
                    className="ss-panel-bar"
                    style={{
                      position: 'absolute',
                      right: 'calc(100% + 10px)',
                      top: 0,
                      width: 248,
                      borderRadius: 9,
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      boxShadow: '0 14px 36px rgba(0,0,0,0.6)',
                      zIndex: 60,
                      fontSize: 12,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontWeight: 700,
                        fontSize: 11,
                        color: '#e5e5e5',
                      }}
                    >
                      <span>Perspective Guide</span>
                      <span style={{ fontSize: 9.5, color: '#38bdf8' }}>ON</span>
                    </div>

                    <button
                      className={`ss-btn ${isEditingPerspective ? 'ss-btn-active' : ''}`}
                      style={{ justifyContent: 'center', fontWeight: 600 }}
                      onClick={() => {
                        const nextEdit = !isEditingPerspective;
                        setIsEditingPerspective(nextEdit);
                        if (nextEdit) {
                          const prev = currentPanel.perspectiveGuide || {
                            visible: true,
                            opacity: 0.35,
                            points: [],
                          };
                          handleUpdateCurrentPerspectiveGuide({
                            ...prev,
                            visible: true,
                            points: prev.points.length > 0 ? prev.points : [{ x: 0, y: 0 }],
                          });
                          setShowPerspectivePopover(false);
                        }
                      }}
                    >
                      {isEditingPerspective ? 'Done Placing Points' : 'Place / Drag Vanishing Points'}
                    </button>

                    <div style={{ fontSize: 10.5, color: '#999999', lineHeight: 1.35 }}>
                      Click canvas to add Point 1, 2, or 3. Drag any point handle to adjust.
                    </div>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>Guide Fade</span>
                        <span>{Math.round((currentPanel.perspectiveGuide?.opacity ?? 0.35) * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={1}
                        step={0.05}
                        value={currentPanel.perspectiveGuide?.opacity ?? 0.35}
                        onChange={(e) => {
                          const prev = currentPanel.perspectiveGuide || {
                            visible: true,
                            opacity: 0.35,
                            points: [],
                          };
                          handleUpdateCurrentPerspectiveGuide({
                            ...prev,
                            opacity: Number(e.target.value),
                          });
                        }}
                      />
                    </label>

                    {(currentPanel.perspectiveGuide?.points?.length || 0) > 0 && (
                      <button
                        className="ss-btn"
                        style={{ color: '#f87171', justifyContent: 'center' }}
                        onClick={() => {
                          const prev = currentPanel.perspectiveGuide || {
                            visible: false,
                            opacity: 0.35,
                            points: [],
                          };
                          handleUpdateCurrentPerspectiveGuide({ ...prev, points: [] });
                        }}
                      >
                        Clear Vanishing Points
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div style={{ width: 20, height: 1, background: 'rgba(255,255,255,0.1)', margin: '3px 0' }} />

              {/* Record Timing & Play Preview */}
              <span
                style={{
                  fontSize: 8,
                  fontWeight: 700,
                  color: '#8f8f8f',
                  textTransform: 'uppercase',
                  letterSpacing: '0.03em',
                  textAlign: 'center',
                  lineHeight: 1.15,
                  userSelect: 'none',
                }}
              >
                Timing
                <br />
                Record
              </span>
              {!isRecordingTiming ? (
                <button
                  className="ss-btn"
                  onClick={startTimingRecording}
                  title="Record Timing Mode — tap through drawings to record durations"
                >
                  <Circle size={14} color="#ef4444" fill="#ef4444" />
                </button>
              ) : (
                <button
                  className="ss-btn ss-btn-danger"
                  onClick={stopTimingRecording}
                  title="Stop Recording Timing"
                >
                  <Square size={14} />
                </button>
              )}

              <button
                className={`ss-btn ${isPlaying ? 'ss-btn-active' : ''}`}
                onClick={() => {
                  setIsRecordingTiming(false);
                  setIsPlaying((v) => !v);
                }}
                title="Play Timed Animatic Preview"
              >
                {isPlaying ? <Square size={14} /> : <Play size={14} />}
              </button>
            </>
          )}
        </div>
      )}

      {/* LEFT SPARSE COLOR PALETTE DOCK: INLINE COLOR SAMPLER + EYEDROPPER + 7 GREYS + 6 COLORS + BG */}
      {!sparseMode && !showOutlineView && (!showScriptMode || scriptThumbSheetMode || scriptMarkupMode) && (
        <div
          ref={paletteDockRef}
          className="ss-panel-bar"
          style={{
            position: 'fixed',
            left: 12,
            top: '50%',
            transform: 'translateY(-50%)',
            zIndex: 47,
            borderRadius: 10,
            padding: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            alignItems: 'center',
          }}
          title="Click swatch to select color. Double-click or right-click a swatch to sample/customize (saved automatically)."
        >
          {/* Active Color Box & Inline Eyedropper right inside the palette dock */}
          <button
            type="button"
            data-ss-preserve-color="true"
            onClick={() => {
              setEditingCanvasBg(false);
              setEditingSwatch(null);
              setShowColorBox((v) => !v);
            }}
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              background:
                tool === 'gradient-lasso' && activeGradientStop === 'end'
                  ? gradientEndColor ||
                    'linear-gradient(135deg, rgba(255,255,255,0.14) 45%, #ef4444 45%, #ef4444 55%, rgba(255,255,255,0.14) 55%)'
                  : color,
              border:
                showColorBox && !editingCanvasBg && !editingSwatch
                  ? '2px solid #38bdf8'
                  : '1.5px solid rgba(255,255,255,0.45)',
              cursor: 'pointer',
              boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.4)',
            }}
            title={
              tool === 'gradient-lasso' && activeGradientStop === 'end'
                ? `Gradient End Color (${gradientEndColor || 'Transparent'}) — click a swatch or open Color Sampler`
                : `Active Color (${color}) — click to open inline Color Sampler`
            }
          />
          <button
            type="button"
            className={`ss-btn ${isEyedropping ? 'ss-btn-active' : ''}`}
            onClick={() => setIsEyedropping((v) => !v)}
            style={{ padding: '4px 5px' }}
            title="Eyedropper — click canvas to sample color (or Alt+Click)"
          >
            <Pipette size={13} />
          </button>

          <div style={{ width: 18, height: 1, background: 'rgba(255,255,255,0.14)' }} />

          {showColorBox && (
            <div data-ss-preserve-color="true">
            <ColorSamplerBox
              color={
                editingCanvasBg
                  ? currentPanel?.bgColor || project.canvasBgColor || DEFAULT_CANVAS_BG
                  : editingSwatch
                  ? project.palette[editingSwatch.group][editingSwatch.index]
                  : color
              }
              label={
                editingCanvasBg
                  ? 'Background Color'
                  : editingSwatch
                  ? `${editingSwatch.group === 'greys' ? 'Grey' : 'Color'} ${editingSwatch.index + 1}`
                  : 'Sample Color'
              }
              isEyedropping={isEyedropping}
              onChangeColor={handleSwatchColorPick}
              onToggleEyedropper={() => setIsEyedropping((v) => !v)}
              onClose={() => {
                setShowColorBox(false);
                setEditingSwatch(null);
                setEditingCanvasBg(false);
              }}
            />
            </div>
          )}

          <div data-ss-preserve-color="true" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {project.palette.greys.map((hex, i) => {
              const activeStopHex =
                tool === 'gradient-lasso' && activeGradientStop === 'end'
                  ? gradientEndColor
                  : color;
              return (
                <button
                  key={`g-${i}`}
                  onClick={() => applyPickedColor(hex)}
                  onDoubleClick={() => openSwatchEditor('greys', i)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openSwatchEditor('greys', i);
                  }}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    background: hex,
                    border:
                      activeStopHex === hex
                        ? '2.5px solid #38bdf8'
                        : '1px solid rgba(255,255,255,0.28)',
                    boxShadow: activeStopHex === hex ? '0 0 0 2px rgba(56,189,248,0.35)' : 'none',
                  }}
                  title={`Grey ${i + 1} (${hex}) — double-click to edit`}
                />
              );
            })}
          </div>

          <div style={{ width: 18, height: 1, background: 'rgba(255,255,255,0.14)' }} />

          <div data-ss-preserve-color="true" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {project.palette.colors.map((hex, i) => {
              const activeStopHex =
                tool === 'gradient-lasso' && activeGradientStop === 'end'
                  ? gradientEndColor
                  : color;
              return (
                <button
                  key={`c-${i}`}
                  onClick={() => applyPickedColor(hex)}
                  onDoubleClick={() => openSwatchEditor('colors', i)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    openSwatchEditor('colors', i);
                  }}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    background: hex,
                    border:
                      activeStopHex === hex
                        ? '2.5px solid #38bdf8'
                        : '1px solid rgba(255,255,255,0.28)',
                    boxShadow: activeStopHex === hex ? '0 0 0 2px rgba(56,189,248,0.35)' : 'none',
                  }}
                  title={`Color ${i + 1} (${hex}) — double-click to edit`}
                />
              );
            })}
          </div>

          <div style={{ width: 18, height: 1, background: 'rgba(255,255,255,0.14)' }} />

          {/* Per-Panel Background Color Swatch (click to pick any BG color for this panel, double-click / right-click to reset 18% grey) */}
          <button
            type="button"
            data-ss-preserve-color="true"
            onClick={() => {
              setEditingSwatch(null);
              setEditingCanvasBg(true);
              setShowColorBox(true);
            }}
            onDoubleClick={() => {
              setCurrentPanelBgColor(DEFAULT_CANVAS_BG);
              showToast('Reset panel background to 18% grey');
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setCurrentPanelBgColor(DEFAULT_CANVAS_BG);
              showToast('Reset panel background to 18% grey');
            }}
            style={{
              width: 24,
              height: 20,
              borderRadius: 5,
              background: currentPanel?.bgColor || project.canvasBgColor || DEFAULT_CANVAS_BG,
              border: editingCanvasBg && showColorBox
                ? '2px solid #38bdf8'
                : '1px solid rgba(255,255,255,0.35)',
              color: '#141414',
              fontSize: 8.5,
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0,
            }}
            title={`Panel Background Color (${currentPanel?.bgColor || project.canvasBgColor || DEFAULT_CANVAS_BG}) — Click to change for this panel, double-click to reset`}
          >
            BG
          </button>
        </div>
      )}

      {/* PERSPECTIVE EDIT MODE BANNER (clear indicator + Done button when placing/dragging vanishing points) */}
      {!hideWorkspaceForColdSplash &&
        !showGridView &&
        !showOutlineView &&
        !showScriptMode &&
        !showPitchMode &&
        isEditingPerspective && (
          <div
            className="ss-panel-bar"
            style={{
              position: 'fixed',
              top: 'calc(62px + var(--ss-safe-top))',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 49,
              borderRadius: 9,
              padding: '5px 10px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              border: '1px solid rgba(56, 189, 248, 0.5)',
              boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
              fontSize: 11.5,
            }}
          >
            <span style={{ color: '#38bdf8', fontWeight: 700 }}>
              Perspective Guide ({currentPanel?.perspectiveGuide?.points?.length || 0}/3 pts)
            </span>
            <span style={{ color: '#bdbdbd', fontSize: 11 }}>
              Click canvas to add point &middot; Drag handles to move
            </span>
            <button
              type="button"
              className="ss-btn ss-btn-active"
              style={{ padding: '2px 9px', fontSize: 11, fontWeight: 600 }}
              onClick={() => setIsEditingPerspective(false)}
            >
              Done
            </button>
          </div>
        )}

      {/* DRAW MODE A/B ALT STACK BAR (appears only when this panel has an Alt drawing stacked behind it!) */}
      {!hideWorkspaceForColdSplash &&
        !showGridView &&
        !showOutlineView &&
        !showScriptMode &&
        !showPitchMode &&
        currentPanel?.altPanels &&
        currentPanel.altPanels.length > 0 && (
          <div
            className="ss-panel-bar"
            style={{
              position: 'fixed',
              top: 'calc(62px + var(--ss-safe-top))',
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 48,
              borderRadius: 9,
              padding: '5px 8px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              border: '1px solid rgba(250, 204, 21, 0.45)',
              boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
              fontSize: 11.5,
            }}
          >
            <span className="font-script" style={{ fontSize: 10.5, fontWeight: 700, color: '#fde047' }}>
              ALT STACK
            </span>
            <button
              type="button"
              className="ss-btn ss-btn-active"
              style={{ padding: '3px 8px', fontSize: 11, fontWeight: 700 }}
              title="Currently visible panel on top"
            >
              {currentPanel.activeVersionLabel || 'Original'}
            </button>
            {currentPanel.altPanels.map((alt, aIdx) => {
              const baseLabel = alt.label || `Alternate ${String.fromCharCode(65 + aIdx)}`;
              const altName = `${baseLabel}${alt.author ? ` (${alt.author})` : ''}`;
              return (
                <span
                  key={alt.id}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}
                >
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ padding: '3px 8px', fontSize: 11 }}
                    onClick={() => handleSwapAltPanel(currentPanel.id, aIdx)}
                    title={`Click to swap ${altName} onto the top`}
                  >
                    {altName}
                  </button>
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ padding: '2px 5px', fontSize: 10, color: '#f87171' }}
                    onClick={() => handleDiscardSingleAlt(currentPanel.id, aIdx)}
                    title={`Discard ${altName}`}
                  >
                    &times;
                  </button>
                </span>
              );
            })}
            <button
              type="button"
              className="ss-btn"
              style={{ padding: '3px 7px', fontSize: 11 }}
              onClick={() => handleAddAltPanel(currentPanel.id)}
              title="Add another blank Alternate (tucks current panel underneath)"
            >
              + Alt
            </button>
            <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.14)' }} />
            <button
              type="button"
              className="ss-btn"
              style={{ padding: '3px 8px', fontSize: 11, color: '#4ade80', fontWeight: 600 }}
              onClick={() => handleKeepActiveDiscardAlts(currentPanel.id)}
              title="Make the currently visible panel official and discard all alternates underneath"
            >
              Make Current Official &amp; Discard Alts
            </button>
          </div>
        )}

      {/* SOFT-FADING 5-PANEL FLIP CAROUSEL ABOVE BOTTOM SCRIPT BAR */}
      {!hideWorkspaceForColdSplash && !showGridView && !showOutlineView && currentPanel && (
        <FlipCarousel
          panels={project.panels}
          currentIndex={safeIndex}
          aspectRatio={aspectPreset.ratio}
          canvasBgColor={project.canvasBgColor || DEFAULT_CANVAS_BG}
          navMinIndex={navMinIndex}
          navMaxIndex={navMaxIndex}
          boundaryBumpTick={carouselBoundaryBumpTick}
          onSelectPanel={(idx) => goToPanel(idx)}
        />
      )}

      {/* BOTTOM SCRIPT LINE & PANEL STEPPER + MAP BUTTON ON THE LEFT SIDE */}
      {currentPanel && (
        <div
          style={{
            position: 'fixed',
            bottom: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            maxWidth: 'calc(100vw - 28px)',
            zIndex: 25,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {!sparseMode && !hideWorkspaceForColdSplash && !showGridView && !showOutlineView && !showScriptMode && !showPitchMode && (
            <button
              type="button"
              className={`ss-panel-bar ss-btn font-script ${showTopDownStage ? 'ss-btn-active' : ''}`}
              onClick={() => setShowTopDownStage((v) => !v)}
              title="Toggle Top-Down Camera & Blocking Map"
              style={{
                borderRadius: 10,
                padding: '10px 14px',
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: '0.06em',
                flexShrink: 0,
              }}
            >
              MAP
            </button>
          )}
          <div
            className="ss-panel-bar"
            style={{
              width: 'min(820px, calc(100vw - 110px))',
              borderRadius: 10,
              padding: '8px 12px',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
            }}
          >
          {/* Prev / Next arrows */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              className="ss-btn"
              onClick={() => goToPanel(safeIndex - 1)}
              disabled={safeIndex === 0}
              title="Previous Panel (Left Arrow)"
            >
              <ChevronLeft size={18} />
            </button>
            <span
              className="font-script"
              style={{ fontSize: 12, minWidth: 58, textAlign: 'center', color: '#a1a1aa' }}
            >
              {safeIndex + 1} / {project.panels.length}
            </span>
            <button
              className="ss-btn"
              onClick={() => goToPanel(safeIndex + 1)}
              disabled={safeIndex >= project.panels.length - 1}
              title="Next Panel (Right Arrow)"
            >
              <ChevronRight size={18} />
            </button>
            {!sparseMode && (
              <>
                <div className="ss-divider" />
                <div style={{ position: 'relative' }}>
                  <button
                    className={`ss-btn ${showAddPanelMenu ? 'ss-btn-active' : ''}`}
                    onClick={() => setShowAddPanelMenu((v) => !v)}
                    title="Add Panel After Current (Same Line or Blank)"
                  >
                    <Plus size={15} />
                  </button>
                  {showAddPanelMenu && (
                    <div
                      className="ss-panel-bar"
                      style={{
                        position: 'absolute',
                        bottom: '125%',
                        left: 0,
                        width: 220,
                        borderRadius: 9,
                        padding: 5,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 3,
                        boxShadow: '0 12px 32px rgba(0,0,0,0.65)',
                        zIndex: 60,
                      }}
                    >
                      <button
                        className="ss-btn ss-btn-active"
                        style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                        onClick={() => handleAddPanelAfter('same-line')}
                      >
                        <Plus size={13} /> Same Line (split words)
                      </button>
                      <button
                        className="ss-btn"
                        style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                        onClick={() => handleAddPanelAfter('blank')}
                      >
                        <Plus size={13} /> Blank Panel (no text)
                      </button>
                    </div>
                  )}
                </div>
                <button
                  className="ss-btn"
                  onClick={handleDuplicateCurrentPanel}
                  title="Duplicate Current Panel"
                >
                  <CopyPlus size={14} />
                </button>
                <div style={{ position: 'relative' }}>
                  <button
                    className={`ss-btn ${showPanelNotePopover ? 'ss-btn-active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const selText = window.getSelection()?.toString().trim() || '';
                      setPanelNoteExcerpt(selText || currentPanel?.text?.slice(0, 72) || undefined);
                      setShowPanelNotePopover((v) => !v);
                    }}
                    title="Add Note for this Panel or Highlighted Text"
                  >
                    <StickyNote size={14} />
                  </button>
                  {showPanelNotePopover && (
                    <div
                      className="ss-panel-bar"
                      style={{
                        position: 'absolute',
                        bottom: '130%',
                        left: 0,
                        width: 270,
                        borderRadius: 9,
                        padding: 10,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 7,
                        boxShadow: '0 12px 32px rgba(0,0,0,0.68)',
                        zIndex: 62,
                      }}
                    >
                      <div style={{ fontSize: 11, color: '#a3a3a3' }}>
                        Note for Panel #{safeIndex + 1}
                        {panelNoteExcerpt ? ` · “${panelNoteExcerpt.slice(0, 34)}”` : ''}
                      </div>
                      <input
                        type="text"
                        className="ss-input"
                        value={panelNoteTitleDraft}
                        onChange={(e) => setPanelNoteTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          const combined =
                            panelNoteTitleDraft.trim() && panelNoteBodyDraft.trim()
                              ? `${panelNoteTitleDraft.trim()}\n${panelNoteBodyDraft.trim()}`
                              : panelNoteTitleDraft.trim() || panelNoteBodyDraft.trim();
                          if (e.key === 'Enter' && combined) {
                            e.preventDefault();
                            handleAddNote(
                              combined,
                              currentPanel?.id,
                              safeIndex,
                              panelNoteExcerpt
                            );
                            setPanelNoteTitleDraft('');
                            setPanelNoteBodyDraft('');
                            setShowPanelNotePopover(false);
                          } else if (e.key === 'Escape') {
                            setShowPanelNotePopover(false);
                          }
                        }}
                        autoFocus
                        style={{ fontSize: 12, fontWeight: 600, padding: '5px 8px' }}
                      />
                      <textarea
                        className="ss-input"
                        value={panelNoteBodyDraft}
                        onChange={(e) => setPanelNoteBodyDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setShowPanelNotePopover(false);
                        }}
                        rows={3}
                        style={{ fontSize: 12, padding: '5px 8px', resize: 'vertical' }}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5 }}>
                        <button
                          className="ss-btn"
                          style={{ padding: '2px 8px', fontSize: 11 }}
                          onClick={() => setShowPanelNotePopover(false)}
                        >
                          Cancel
                        </button>
                        <button
                          className="ss-btn ss-btn-active"
                          style={{ padding: '2px 9px', fontSize: 11 }}
                          disabled={!panelNoteTitleDraft.trim() && !panelNoteBodyDraft.trim()}
                          onClick={() => {
                            const combined =
                              panelNoteTitleDraft.trim() && panelNoteBodyDraft.trim()
                                ? `${panelNoteTitleDraft.trim()}\n${panelNoteBodyDraft.trim()}`
                                : panelNoteTitleDraft.trim() || panelNoteBodyDraft.trim();
                            if (!combined) return;
                            handleAddNote(
                              combined,
                              currentPanel?.id,
                              safeIndex,
                              panelNoteExcerpt
                            );
                            setPanelNoteTitleDraft('');
                            setPanelNoteBodyDraft('');
                            setShowPanelNotePopover(false);
                          }}
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <button
                  className="ss-btn"
                  onClick={handleDeleteCurrentPanel}
                  title="Delete Current Panel (moves to Recycle Bin)"
                  style={{ color: '#f87171' }}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>

          {/* Script Line Display (double-click or click Pencil to edit text / dialogue / slugline inline) */}
          <div
            className="font-script"
            onDoubleClick={() => {
              if (!isEditingBottomScript) {
                setBottomTextDraft(currentPanel.text);
                setBottomCharDraft(currentPanel.character || '');
                setIsEditingBottomScript(true);
              }
            }}
            style={{
              flex: 1,
              minWidth: 0,
              paddingLeft: 10,
              borderLeft: currentCharColor
                ? `3px solid ${currentCharColor}`
                : currentPanel.scriptType === 'slugline'
                ? '3px solid #facc15'
                : '3px solid rgba(255,255,255,0.2)',
            }}
          >
            {isEditingBottomScript ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {currentPanel.scriptType === 'dialogue' && (
                  <input
                    className="ss-input font-script"
                    value={bottomCharDraft}
                    onChange={(e) => setBottomCharDraft(e.target.value)}
                    placeholder="CHARACTER"
                    style={{ width: 110, fontSize: 11.5, fontWeight: 700 }}
                  />
                )}
                <input
                  className="ss-input font-script"
                  value={bottomTextDraft}
                  onChange={(e) => setBottomTextDraft(e.target.value)}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setIsEditingBottomScript(false);
                    } else if (e.key === 'Enter') {
                      handleUpdatePanelScript(currentPanel.id, {
                        text: bottomTextDraft,
                        character:
                          currentPanel.scriptType === 'dialogue' ? bottomCharDraft : undefined,
                      });
                      setIsEditingBottomScript(false);
                    }
                  }}
                  style={{ flex: 1, fontSize: 12.5 }}
                />
                <button
                  className="ss-btn ss-btn-active"
                  style={{ padding: '4px 8px', fontSize: 11 }}
                  onClick={() => {
                    handleUpdatePanelScript(currentPanel.id, {
                      text: bottomTextDraft,
                      character:
                        currentPanel.scriptType === 'dialogue' ? bottomCharDraft : undefined,
                    });
                    setIsEditingBottomScript(false);
                  }}
                >
                  Save
                </button>
                <button
                  className="ss-btn"
                  style={{ padding: '4px 6px', fontSize: 11 }}
                  onClick={() => setIsEditingBottomScript(false)}
                >
                  Esc
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {currentPanel.scriptType === 'dialogue' && currentPanel.character && (
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: currentCharColor || '#38bdf8',
                        letterSpacing: '0.04em',
                      }}
                    >
                      {currentPanel.character}
                      {!currentPanel.isFirstDialogueLine && (
                        <span style={{ opacity: 0.65, fontWeight: 400 }}> (cont.)</span>
                      )}
                    </div>
                  )}
                  <div
                    onPointerUp={() => {
                      wordDragAnchorRef.current = null;
                    }}
                    style={{
                      fontSize: 13,
                      color: currentPanel.scriptType === 'slugline' ? '#fde047' : '#f4f4f5',
                      fontWeight: currentPanel.scriptType === 'slugline' ? 700 : 400,
                      whiteSpace: currentPanel.lineGroupId ? 'normal' : 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      lineHeight: 1.4,
                    }}
                    title={
                      currentPanel.lineGroupId
                        ? 'Drag across words to highlight which words go with this panel • Double-click to edit text'
                        : `${currentPanel.text || '(Blank)'} — double-click to edit`
                    }
                  >
                    {currentPanel.text ? (
                      currentPanel.lineGroupId || currentPanel.highlightRange ? (
                        (() => {
                          const words = currentPanel.text.trim().split(/\s+/).filter(Boolean);
                          const hi = currentPanel.highlightRange;
                          return words.map((word, wIdx) => {
                            const isHi = !hi || (wIdx >= hi.startWord && wIdx <= hi.endWord);
                            const prevHi =
                              wIdx > 0 && (!hi || (wIdx - 1 >= hi.startWord && wIdx - 1 <= hi.endWord));
                            const nextHi =
                              wIdx < words.length - 1 &&
                              (!hi || (wIdx + 1 >= hi.startWord && wIdx + 1 <= hi.endWord));
                            const isLast = wIdx === words.length - 1;
                            return (
                              <React.Fragment key={wIdx}>
                                <span
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    wordDragAnchorRef.current = wIdx;
                                    handleSetCurrentHighlightRange(wIdx, wIdx);
                                  }}
                                  onPointerEnter={() => {
                                    if (wordDragAnchorRef.current !== null) {
                                      handleSetCurrentHighlightRange(wordDragAnchorRef.current, wIdx);
                                    }
                                  }}
                                  style={{
                                    display: 'inline',
                                    paddingLeft: isHi && !prevHi ? 4 : 0,
                                    paddingRight: isHi && !nextHi ? 4 : 0,
                                    paddingTop: 1,
                                    paddingBottom: 1,
                                    borderTopLeftRadius: isHi && !prevHi ? 3 : 0,
                                    borderBottomLeftRadius: isHi && !prevHi ? 3 : 0,
                                    borderTopRightRadius: isHi && !nextHi ? 3 : 0,
                                    borderBottomRightRadius: isHi && !nextHi ? 3 : 0,
                                    cursor: 'pointer',
                                    background: isHi ? 'rgba(250, 204, 21, 0.26)' : 'transparent',
                                    color: isHi
                                      ? currentPanel.scriptType === 'slugline'
                                        ? '#fde047'
                                        : '#ffffff'
                                      : 'rgba(244, 244, 245, 0.36)',
                                  }}
                                >
                                  {word}
                                  {!isLast && isHi && nextHi ? ' ' : ''}
                                </span>
                                {!isLast && !(isHi && nextHi) ? ' ' : ''}
                              </React.Fragment>
                            );
                          });
                        })()
                      ) : (
                        currentPanel.text
                      )
                    ) : (
                      <span style={{ color: '#777777' }}>(Blank panel)</span>
                    )}
                  </div>
                </div>
                {!sparseMode && (
                  <button
                    className="ss-btn"
                    style={{ padding: 4, opacity: 0.65, flexShrink: 0 }}
                    onClick={() => {
                      setBottomTextDraft(currentPanel.text);
                      setBottomCharDraft(currentPanel.character || '');
                      setIsEditingBottomScript(true);
                    }}
                    title="Edit panel text / dialogue / slugline"
                  >
                    <Pencil size={13} />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Panel Duration & Zoom Controls */}
          {!sparseMode && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <NumericField
                className="ss-input font-script"
                min={0.1}
                allowDecimal
                value={currentPanel.durationSeconds}
                onCommit={(val) => {
                  setProject((proj) => ({
                    ...proj,
                    panels: proj.panels.map((p, idx) =>
                      idx === safeIndex ? { ...p, durationSeconds: Math.max(0.1, val) } : p
                    ),
                  }));
                }}
                style={{ width: 58, textAlign: 'right' }}
                title="Panel Duration (seconds)"
              />
              <span style={{ fontSize: 11, color: '#9ca3af' }}>s</span>

              <div className="ss-divider" />

              <button
                className="ss-btn"
                onClick={() => setZoom((z) => Math.max(0.25, z * 0.85))}
                title="Zoom Out (-)"
              >
                <ZoomOut size={14} />
              </button>
              <button
                className="ss-btn"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                style={{ fontSize: 11, minWidth: 42 }}
                title="Reset Zoom & Pan (0)"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                className="ss-btn"
                onClick={() => setZoom((z) => Math.min(8, z * 1.18))}
                title="Zoom In (+)"
              >
                <ZoomIn size={14} />
              </button>
            </div>
          )}
          </div>
        </div>
      )}

      {/* TOP-RIGHT PROGRESS PIE CHART -> EXPANDS INTO PROJECT STATS PANEL */}
      {!hideWorkspaceForColdSplash && !showPitchMode && (
        <ProgressWidget
          drawnCount={drawnPanelCount}
          totalCount={project.panels.length}
          sequenceCount={sequenceCount}
          sceneCount={sceneMeta.length}
          shotCount={shotCount}
          totalRuntimeSeconds={totalRuntimeSeconds}
          fps={project.fps || 24}
          drawingTimeSeconds={project.drawingTimeSeconds || 0}
          sceneSlices={sceneTimeSlices}
          topOffset={sparseMode ? 52 : 58}
          rightOffset={showScriptMode ? (scriptThumbSheetMode ? 88 : 112) : 12}
        />
      )}

      {/* EXPANDABLE NOTES BUBBLE DIRECTLY UNDER THE % DONE CIRCLE GRAPH */}
      {!hideWorkspaceForColdSplash && !showPitchMode && (
        <NotesWidget
          notes={project.notes || []}
          panels={project.panels}
          topOffset={(sparseMode ? 52 : 58) + 64}
          rightOffset={showScriptMode ? (scriptThumbSheetMode ? 88 : 112) : 12}
          onAddNote={handleAddNote}
          onToggleNoteDone={handleToggleNoteDone}
          onDeleteNote={handleDeleteNote}
          onClearCompletedBin={handleClearCompletedNotes}
          onJumpToPanel={(idx) => {
            setShowOutlineView(false);
            setShowScriptMode(false);
            setShowGridView(false);
            handleJumpToPanelWithSection(idx);
          }}
        />
      )}

      {/* BOTTOM-LEFT SCRATCH PAD TOGGLE / DRAG-OUT BUTTON */}
      {!sparseMode && (
        <button
          ref={scratchBtnRef}
          className={`ss-panel-bar ss-btn ${showScratchPad ? 'ss-btn-active' : ''}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const r = e.currentTarget.getBoundingClientRect();
            scratchPullRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              btnLeft: r.left,
              btnBottom: r.bottom,
              dragging: false,
            };
          }}
          onPointerMove={(e) => {
            const p = scratchPullRef.current;
            if (!p) return;
            const dist = Math.hypot(e.clientX - p.startX, e.clientY - p.startY);
            if (!p.dragging && dist > 10) {
              p.dragging = true;
              setShowScratchPad(true);
            }
            if (p.dragging) {
              // Scale Scratch Pad dynamically to the exact size dragged out from the button!
              const w = Math.max(220, Math.min(window.innerWidth - p.btnLeft - 16, Math.round(e.clientX - p.btnLeft + 18)));
              const h = Math.max(180, Math.min(p.btnBottom - 16, Math.round(p.btnBottom - e.clientY + 18)));
              handleScratchPadRectChange({
                x: Math.max(8, Math.round(p.btnLeft)),
                y: Math.max(8, Math.round(p.btnBottom - h)),
                width: w,
                height: h,
              });
            }
          }}
          onPointerUp={() => {
            const p = scratchPullRef.current;
            scratchPullRef.current = null;
            if (p && !p.dragging) {
              setShowScratchPad((v) => !v);
            }
          }}
          onPointerCancel={() => {
            scratchPullRef.current = null;
          }}
          title="Click to toggle or drag outward to pull & scale Scratch Pad (fling back to dock)"
          style={{
            position: 'fixed',
            bottom: 12,
            left: 12,
            zIndex: 25,
            borderRadius: 9,
            padding: '8px 11px',
            touchAction: 'none',
          }}
        >
          <StickyNote size={15} /> Scratch Pad
        </button>
      )}

      {/* MOVEABLE, RESIZEABLE, HIDEABLE SCRATCH PAD (pull out from button, fling back in to dock) */}
      {showScratchPad && (
        <ScratchPad
          rect={scratchPadRect}
          onRectChange={handleScratchPadRectChange}
          dockTarget={{
            x: (scratchBtnRef.current?.getBoundingClientRect().left ?? 12) + 48,
            y: (scratchBtnRef.current?.getBoundingClientRect().top ?? window.innerHeight - 36) + 16,
          }}
          elements={project.scratchPadElements}
          onChangeElements={(next) =>
            setProject((p) => ({ ...p, scratchPadElements: next }))
          }
          tool={tool}
          color={color}
          brushSize={brushSize}
          brushMinSize={brushMinSize}
          brushMaxSize={brushMaxSize}
          smoothing={smoothing}
          fillOpacity={fillOpacity}
          pressureEnabled={pressureEnabled}
          hasClipboard={clipboard.length > 0}
          onCopyFromScratch={(selIds) => {
            const src =
              selIds.size > 0
                ? project.scratchPadElements.filter((e) => selIds.has(e.id))
                : project.scratchPadElements;
            if (src.length === 0) return;
            setClipboard(cloneVectorElements(src, uuidv4, 0, 0));
            showToast(`Copied ${src.length} vector(s) from Scratch Pad`);
          }}
          onPasteToScratch={() => {
            if (clipboard.length === 0) return;
            const cloned = cloneVectorElements(clipboard, uuidv4, 0, 0);
            setProject((p) => ({
              ...p,
              scratchPadElements: [...p.scratchPadElements, ...cloned],
            }));
            showToast(`Pasted ${cloned.length} vector(s) into Scratch Pad`);
          }}
          onClose={() => setShowScratchPad(false)}
        />
      )}

      <Suspense fallback={null}>
      {/* MULTI-FRAME GRID VIEW */}
      {showGridView && (
        <GridView
          panels={project.panels}
          currentIndex={safeIndex}
          aspectRatio={aspectPreset.ratio}
          canvasBgColor={project.canvasBgColor || DEFAULT_CANVAS_BG}
          paintBucketGapSensitivity={paintBucketGapSensitivity}
          activeLayer={
            activeDrawLayer === 'sketch' && !project.sketchModeEnabled
              ? 'character'
              : activeDrawLayer
          }
          sketchLayerEnabled={Boolean(project.sketchModeEnabled)}
          sketchLayerOpacity={project.sketchLayerOpacity ?? 0.35}
          characterColors={project.characterColors}
          sectionRange={workingSection}
          neighborRadius={gridNeighborRadius}
          onNeighborRadiusChange={setGridNeighborRadius}
          tool={tool}
          onToolChange={setTool}
          color={color}
          onColorChange={setColor}
          brushSize={brushSize}
          onBrushSizeChange={setBrushSize}
          smoothing={smoothing}
          fillOpacity={fillOpacity}
          onFillOpacityChange={setFillOpacity}
          pressureEnabled={pressureEnabled}
          palette={project.palette}
          onBatchUpdatePanels={(updates) => {
            const updateMap = new Map(updates.map((u) => [u.panelId, u.elements]));
            const targetLayer =
              activeDrawLayer === 'sketch' && !project.sketchModeEnabled
                ? 'character'
                : activeDrawLayer;
            setProject((proj) => {
              pushUndoSnapshot(proj.panels);
              return {
                ...proj,
                panels: proj.panels.map((p) => {
                  if (!updateMap.has(p.id)) return p;
                  const nextEls = updateMap.get(p.id)!;
                  if (targetLayer === 'background') return { ...p, backgroundElements: nextEls };
                  if (targetLayer === 'sketch') return { ...p, sketchElements: nextEls };
                  return { ...p, elements: nextEls };
                }),
              };
            });
          }}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          onCopyVectors={(els) => {
            if (els.length === 0) return;
            setClipboard(cloneVectorElements(els, uuidv4, 0, 0));
            showToast(`Copied ${els.length} vector element(s)`);
          }}
          onPasteToPanel={(panelId) => {
            if (clipboard.length === 0) return;
            const cloned = cloneVectorElements(clipboard, uuidv4, 16, 16);
            setProject((proj) => {
              pushUndoSnapshot(proj.panels);
              return {
                ...proj,
                panels: proj.panels.map((p) =>
                  p.id === panelId ? { ...p, elements: [...p.elements, ...cloned] } : p
                ),
              };
            });
            showToast(`Pasted ${cloned.length} vector element(s)`);
          }}
          hasClipboard={clipboard.length > 0}
          onDuplicatePanels={handleDuplicatePanels}
          onDeletePanelsToBin={handleDeletePanelsToBin}
          onUpdatePanelScript={handleUpdatePanelScript}
          onGroupShot={handleGroupShot}
          onUngroupShot={handleUngroupShot}
          onReorderPanels={handleReorderPanels}
          onReorderPanelGroup={handleReorderPanelGroup}
          onSelectPanel={(idx) => goToPanel(idx)}
          onSwapAltPanel={handleSwapAltPanel}
          onClose={() => setShowGridView(false)}
        />
      )}

      {/* SCRIPT OUTLINE VIEW (SLUGLINES + PROPORTIONAL SCENES + SEQUENCE BUBBLES) */}
      {showOutlineView && (
        <OutlineView
          panels={project.panels}
          currentIndex={safeIndex}
          workingSection={workingSection}
          characterColors={project.characterColors}
          onSetWorkingSection={(range) => {
            setWorkingSection(range);
            if (range) {
              setCurrentIndex((curr) =>
                curr < range.startIndex || curr > range.endIndex ? range.startIndex : curr
              );
            }
          }}
          onJumpToPanel={handleJumpToPanelWithSection}
          onAssignSequence={handleAssignSequence}
          onRenameSequence={handleRenameSequence}
          onMoveSequenceMarker={handleMoveSequenceMarker}
          onClose={() => setShowOutlineView(false)}
        />
      )}

      {/* SCRIPT MODE EDITOR (FORMATTED SCREENPLAY + WORD-PROCESSOR TYPING + 11×17 MARGIN THUMB SHEET) */}
      {showScriptMode && (
        <ScriptModeView
          panels={project.panels}
          currentIndex={safeIndex}
          aspectRatio={aspectPreset.ratio}
          characterColors={project.characterColors}
          workingSection={workingSection}
          thumbSheetMode={scriptThumbSheetMode}
          onToggleThumbSheetMode={() => {
            setScriptThumbSheetMode((v) => {
              const next = !v;
              if (next && (tool === 'pan' || tool === 'select')) setTool('pen');
              return next;
            });
          }}
          scriptMarkupMode={scriptMarkupMode}
          onToggleScriptMarkupMode={() => {
            setScriptMarkupMode((v) => {
              const next = !v;
              if (next) {
                prevDrawColorBeforeMarkupRef.current = color;
                setColor('#ef4444');
                setTool('pen');
              } else if (prevDrawColorBeforeMarkupRef.current) {
                setColor(prevDrawColorBeforeMarkupRef.current);
                prevDrawColorBeforeMarkupRef.current = null;
              }
              return next;
            });
          }}
          onUpdateScriptMarkup={(panelId, nextMarkup) => {
            setProject((proj) => {
              pushUndoSnapshot(proj.panels);
              return {
                ...proj,
                panels: proj.panels.map((p) =>
                  p.id === panelId
                    ? { ...p, scriptMarkupElements: nextMarkup.length > 0 ? nextMarkup : undefined }
                    : p
                ),
              };
            });
          }}
          canvasBgColor={project.canvasBgColor || DEFAULT_CANVAS_BG}
          paintBucketGapSensitivity={paintBucketGapSensitivity}
          activeLayer={
            activeDrawLayer === 'sketch' && !project.sketchModeEnabled
              ? 'character'
              : activeDrawLayer
          }
          sketchLayerEnabled={Boolean(project.sketchModeEnabled)}
          sketchLayerOpacity={project.sketchLayerOpacity ?? 0.35}
          tool={tool}
          color={color}
          brushSize={brushSize}
          brushMinSize={brushMinSize}
          brushMaxSize={brushMaxSize}
          smoothing={smoothing}
          fillOpacity={fillOpacity}
          pressureEnabled={pressureEnabled}
          pressureCurve={tool === 'charcoal' ? charcoalSizeCurve : pressureCurve}
          opacityPressureCurve={tool === 'charcoal' ? opacityPressureCurve : undefined}
          gradientEndColor={gradientEndColor}
          onBatchUpdatePanels={(updates) => {
            const defaultLayer =
              activeDrawLayer === 'sketch' && !project.sketchModeEnabled
                ? 'character'
                : activeDrawLayer;
            const grouped = new Map<
              string,
              { background?: VectorElement[]; character?: VectorElement[]; sketch?: VectorElement[] }
            >();
            for (const u of updates) {
              const entry = grouped.get(u.panelId) || {};
              const layer = u.layer || defaultLayer;
              entry[layer] = u.elements;
              grouped.set(u.panelId, entry);
            }
            setProject((proj) => {
              pushUndoSnapshot(proj.panels);
              return {
                ...proj,
                panels: proj.panels.map((p) => {
                  const patch = grouped.get(p.id);
                  if (!patch) return p;
                  return {
                    ...p,
                    ...(patch.background !== undefined ? { backgroundElements: patch.background } : {}),
                    ...(patch.character !== undefined ? { elements: patch.character } : {}),
                    ...(patch.sketch !== undefined ? { sketchElements: patch.sketch } : {}),
                  };
                }),
              };
            });
          }}
          onSelectPanel={(idx) => goToPanel(idx)}
          onAddPanel={handleAddPanelAfter}
          onDuplicatePanels={handleDuplicatePanels}
          onCopyVectors={(els) => {
            if (els.length === 0) return;
            setClipboard(cloneVectorElements(els, uuidv4, 0, 0));
            showToast(`Copied ${els.length} vector element(s)`);
          }}
          onPasteToPanel={(panelId) => {
            if (clipboard.length === 0) return;
            const cloned = cloneVectorElements(clipboard, uuidv4, 16, 16);
            const targetLayer =
              activeDrawLayer === 'sketch' && !project.sketchModeEnabled
                ? 'character'
                : activeDrawLayer;
            setProject((proj) => {
              pushUndoSnapshot(proj.panels);
              return {
                ...proj,
                panels: proj.panels.map((p) => {
                  if (p.id !== panelId) return p;
                  if (targetLayer === 'background') {
                    return { ...p, backgroundElements: [...(p.backgroundElements || []), ...cloned] };
                  }
                  if (targetLayer === 'sketch') {
                    return { ...p, sketchElements: [...(p.sketchElements || []), ...cloned] };
                  }
                  return { ...p, elements: [...p.elements, ...cloned] };
                }),
              };
            });
            showToast(`Pasted ${cloned.length} vector element(s)`);
          }}
          hasClipboard={clipboard.length > 0}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          onSetWorkingSection={(range) => {
            setWorkingSection(range);
            if (range) {
              setCurrentIndex((curr) =>
                curr < range.startIndex || curr > range.endIndex ? range.startIndex : curr
              );
            }
          }}
          onJumpToPanel={handleJumpToPanelWithSection}
          onUpdatePanelScript={handleUpdatePanelScript}
          onInsertSequenceMarker={handleInsertSequenceMarker}
          onRenameSequence={handleRenameSequence}
          onMoveSequenceMarker={handleMoveSequenceMarker}
          onGroupShot={handleGroupShot}
          onUngroupShot={handleUngroupShot}
          onAddNote={handleAddNote}
          scriptChanges={project.scriptChanges || []}
          onClearChanges={() => setProject((p) => ({ ...p, scriptChanges: [] }))}
          onApplyScript={(parsedLines, silent = false) => {
            const prevPanels = project.panels;
            const diff = mergeRevisedScript(prevPanels, parsedLines);
            const nextColors = assignCharacterColors(parsedLines, project.characterColors);

            // Compute detailed per-line Change Log entries (altered, added, deleted, rearranged)
            const newLogEntries: ScriptChangeEntry[] = [];
            const prevById = new Map(prevPanels.map((p, i) => [p.id, { panel: p, index: i }]));
            const nextIdSet = new Set(diff.panels.map((p) => p.id));

            const removedList = prevPanels
              .map((p, idx) => ({ panel: p, index: idx }))
              .filter(({ panel }) => !nextIdSet.has(panel.id) && panel.text.trim().length > 0);
            const addedList = diff.panels
              .map((p, idx) => ({ panel: p, index: idx }))
              .filter(({ panel }) => !prevById.has(panel.id) && panel.text.trim().length > 0);

            // Pair removed + added at similar positions as 'altered' lines
            const matchedRemoved = new Set<number>();
            const matchedAdded = new Set<number>();
            for (let ai = 0; ai < addedList.length; ai++) {
              const a = addedList[ai];
              let bestRi = -1;
              let bestDist = Infinity;
              for (let ri = 0; ri < removedList.length; ri++) {
                if (matchedRemoved.has(ri)) continue;
                const d = Math.abs(removedList[ri].index - a.index);
                if (d <= 2 && d < bestDist) {
                  bestDist = d;
                  bestRi = ri;
                }
              }
              if (bestRi >= 0) {
                matchedRemoved.add(bestRi);
                matchedAdded.add(ai);
                const r = removedList[bestRi];
                newLogEntries.push(
                  makeChangeEntry(
                    'altered',
                    `Raw script edit at panel #${a.index + 1}`,
                    r.panel.text,
                    a.panel.text
                  )
                );
              }
            }

            // Remaining unmatched additions
            for (let ai = 0; ai < addedList.length; ai++) {
              if (matchedAdded.has(ai)) continue;
              const a = addedList[ai];
              newLogEntries.push(
                makeChangeEntry(
                  'added',
                  `Added line at panel #${a.index + 1} (Raw edit)`,
                  undefined,
                  a.panel.text
                )
              );
            }

            // Remaining unmatched deletions
            for (let ri = 0; ri < removedList.length; ri++) {
              if (matchedRemoved.has(ri)) continue;
              const r = removedList[ri];
              newLogEntries.push(
                makeChangeEntry(
                  'deleted',
                  `Removed line from panel #${r.index + 1} (Raw edit)`,
                  r.panel.text,
                  undefined
                )
              );
            }

            // Detect rearrangements among kept panels
            const keptOldIndices = diff.panels
              .filter((p) => prevById.has(p.id))
              .map((p) => prevById.get(p.id)!.index);
            let wasRearranged = false;
            for (let i = 1; i < keptOldIndices.length; i++) {
              if (keptOldIndices[i] < keptOldIndices[i - 1]) {
                wasRearranged = true;
                break;
              }
            }
            if (wasRearranged) {
              newLogEntries.push(
                makeChangeEntry(
                  'rearranged',
                  `Rearranged script lines in Raw mode (${diff.stats.matched} matched)`
                )
              );
            }

            setProject((proj) => {
              pushUndoSnapshot(proj.panels);
              return {
                ...proj,
                characterColors: nextColors,
                panels: diff.panels,
                scrapBin: [],
                scriptChanges:
                  newLogEntries.length > 0
                    ? [...newLogEntries, ...(proj.scriptChanges || [])]
                    : proj.scriptChanges || [],
              };
            });
            if (diff.newScrapItems.length > 0) {
              void appendOffloadedScrap(diff.newScrapItems);
            }
            setCurrentIndex((idx) => Math.max(0, Math.min(idx, Math.max(0, diff.panels.length - 1))));
            setSelectedIds(new Set());
            if (!silent) {
              showToast(
                `Script updated: ${diff.stats.matched} matched, ${diff.stats.added} added, ${diff.stats.movedToScrap} to Scrap Bin`
              );
            }
          }}
          onClose={() => setShowScriptMode(false)}
        />
      )}

      {/* SCRAP BIN DRAWER (LAZY-LOADED ON DEMAND, FREED FROM MEMORY ON CLOSE) */}
      {showScrapBin && (
        <ScrapBinModal
          items={loadedScrapItems}
          aspectRatio={aspectPreset.ratio}
          onCopyItem={(item: ScrapItem) => {
            setClipboard(cloneVectorElements(item.elements, uuidv4, 0, 0));
            showToast('Copied Scrap Bin drawing to clipboard');
          }}
          onRestoreToCurrentPanel={(item: ScrapItem) => {
            if (!currentPanel) return;
            const cloned = cloneVectorElements(item.elements, uuidv4, 0, 0);
            handleUpdateCurrentElements([...currentPanel.elements, ...cloned], true);
            showToast('Pasted Scrap Bin drawing onto current panel');
          }}
          onDeleteItem={(id: string) => {
            void saveOffloadedScrap(loadedScrapItems.filter((s) => s.id !== id));
          }}
          onEmptyBin={() => {
            void saveOffloadedScrap([]);
            showToast('Scrap Bin emptied');
          }}
          onClose={closeScrapBinAndReleaseMemory}
        />
      )}

      {/* FULL-SCREEN PITCH MODE (OPAQUE BLACK OUTSIDE FRAME + TELEPROMPTER + READ-ALONG + PACE RECORDING) */}
      {showPitchMode && (
        <PitchModeView
          panels={project.panels}
          currentIndex={safeIndex}
          minIndex={navMinIndex}
          maxIndex={navMaxIndex}
          aspectRatio={aspectPreset.ratio}
          canvasBgColor={project.canvasBgColor || DEFAULT_CANVAS_BG}
          characterColors={project.characterColors}
          onSelectPanel={(idx) => goToPanel(idx)}
          onRecordPanelDuration={(panelIdx, durationSeconds) => {
            setProject((proj) => ({
              ...proj,
              panels: proj.panels.map((p, idx) =>
                idx === panelIdx ? { ...p, durationSeconds } : p
              ),
            }));
          }}
          onClose={() => setShowPitchMode(false)}
        />
      )}

      {/* RECYCLE BIN (DELETED PANELS) */}
      {showRecycleBin && (
        <RecycleBinModal
          items={project.deletedPanels || []}
          aspectRatio={aspectPreset.ratio}
          characterColors={project.characterColors}
          onRestoreItem={handleRestoreDeletedPanel}
          onPermanentDeleteItem={(id: string) => {
            setProject((p) => ({
              ...p,
              deletedPanels: (p.deletedPanels || []).filter((d) => d.id !== id),
            }));
          }}
          onEmptyBin={() => {
            setProject((p) => ({ ...p, deletedPanels: [] }));
            showToast('Recycle Bin emptied');
          }}
          onClose={() => setShowRecycleBin(false)}
        />
      )}

      {/* SCENE-AWARE SCRIPT COMPARE & MERGE MODAL */}
      {pendingScriptCompare && (
        <ScriptCompareModal
          fileName={pendingScriptCompare.fileName}
          plan={pendingScriptCompare.plan}
          aspectRatio={aspectPreset.ratio}
          onCancel={() => setPendingScriptCompare(null)}
          onApply={(overrides: ReconciliationOverrides) => {
            const pending = pendingScriptCompare;
            const applied = applyScriptComparePlan(
              pending.plan,
              overrides,
              project.sceneStages || {}
            );
            const nextColors = assignCharacterColors(pending.lines, project.characterColors);
            const titleFromFile = pending.fileName.replace(/\.(fountain|fdx|pdf|txt)$/i, '');
            const now = new Date().toISOString();
            setProject((proj) => {
              pushUndoSnapshot(proj.panels);
              return {
                ...proj,
                name: pending.title || titleFromFile || proj.name,
                characterColors: nextColors,
                panels: applied.panels,
                sceneStages: applied.nextSceneStages,
                scrapBin: [],
                scriptChanges: [
                  ...(proj.scriptChanges || []),
                  {
                    id: uuidv4(),
                    timestamp: now,
                    kind: 'altered' as const,
                    summary: `Imported "${pending.fileName}" (${applied.stats.newScenes} new scenes, ${applied.stats.movedScenes} moved, ${applied.stats.updatedLines} updated lines, ${applied.stats.preservedDrawings + applied.stats.reattachedDrawings} boards preserved)`,
                  },
                ],
              };
            });
            if (applied.newScrapItems.length > 0) {
              void appendOffloadedScrap(applied.newScrapItems);
            }
            setPendingScriptCompare(null);
            setWorkingSection(null);
            setCurrentIndex(0);
            setSelectedIds(new Set());
            showToast(
              `Applied "${pending.fileName}": ${applied.stats.preservedDrawings + applied.stats.reattachedDrawings} boards preserved · ${applied.stats.newScenes} new scenes · ${applied.stats.movedToScrap} sent to Scrap Bin`
            );
          }}
        />
      )}

      {/* OPEN / COMPARE / MERGE PROJECT MODAL */}
      {pendingMergeFile && (
        <MergeProjectModal
          currentProjectName={project.name}
          currentPanels={project.panels}
          incomingProject={pendingMergeFile.project}
          incomingFileName={pendingMergeFile.fileName}
          onConfirm={(strategy) => {
            applyOpenedProject(pendingMergeFile.project, pendingMergeFile.filePath, strategy);
            setPendingMergeFile(null);
          }}
          onConfirmSequenceMerge={(items) => {
            handleApplySequenceMerge(items, pendingMergeFile.project.characterColors || {});
            setPendingMergeFile(null);
          }}
          onCancel={() => setPendingMergeFile(null)}
        />
      )}

      {/* PDF EXPORT PAGE SETUP MODAL WITH LIVE LAYOUT PREVIEW */}
      {showPdfModal && (
        <PdfExportModal
          projectName={project.name}
          fps={project.fps || 24}
          aspectRatio={aspectPreset.ratio}
          aspectShortLabel={aspectPreset.shortLabel}
          panels={project.panels}
          characterColors={project.characterColors}
          initialOptions={pdfOptions}
          onExport={handleExportPdf}
          onClose={() => setShowPdfModal(false)}
        />
      )}

      {/* PNG IMAGE SEQUENCE EXPORT MODAL WITH CUSTOMIZABLE BLACK-BAR TEXT */}
      {showImageSeqModal && (
        <ImageSequenceExportModal
          project={project}
          currentIndex={safeIndex}
          initialOptions={imageSeqOptions}
          onExport={handleExportImageSequence}
          onClose={() => setShowImageSeqModal(false)}
        />
      )}

      {/* EDIT TIMELINE EXPORT MODAL (.otio / .xml) */}
      {showEditExportModal && (
        <EditExportModal
          projectName={project.name}
          panelCount={project.panels.length}
          fps={project.fps || 24}
          initialOptions={editExportOptions}
          onExport={handleExportEditTimeline}
          onClose={() => setShowEditExportModal(false)}
        />
      )}

      {/* TIMED MOVIE EXPORT MODAL (Full / Half Res, Scene & Sequence Selection) */}
      {showMovieExportModal && (
        <MovieExportModal
          project={project}
          onComplete={(msg) => showToast(msg)}
          onClose={() => setShowMovieExportModal(false)}
        />
      )}

      {/* 17" × 11" SCRIPT + ALIGNED THUMBNAILS PDF EXPORT MODAL */}
      {showScriptAlignedPdfModal && (
        <ScriptAlignedPdfModal
          project={project}
          cachedOriginalPdf={cachedOriginalPdf}
          onComplete={(msg) => showToast(msg)}
          onClose={() => setShowScriptAlignedPdfModal(false)}
        />
      )}
      </Suspense>

      {/* 10-MINUTE SAVE REMINDER BANNER */}
      {showSaveReminder && !showSplash && (
        <div
          className="ss-panel-bar"
          style={{
            position: 'fixed',
            top: `calc(${sparseMode ? 14 : 60}px + var(--ss-safe-top))`,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 68,
            padding: '8px 14px',
            borderRadius: 10,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            border: '1px solid rgba(250, 204, 21, 0.45)',
            boxShadow: '0 12px 32px rgba(0,0,0,0.55)',
            fontSize: 12,
          }}
        >
          <span style={{ color: '#fde047', fontWeight: 600 }}>
            10 minutes since last save — save your progress?
          </span>
          <button
            className="ss-btn ss-btn-active"
            onClick={() => handleSave()}
          >
            <Save size={13} /> Save
          </button>
          <button
            className="ss-btn"
            onClick={() => handleVersionUp()}
          >
            <GitBranch size={13} /> v++
          </button>
          <button
            className="ss-btn"
            onClick={() => {
              lastSaveTimeRef.current = Date.now();
              setShowSaveReminder(false);
            }}
          >
            Later
          </button>
        </div>
      )}

      {/* SAVE BEFORE RETURNING TO SPLASH SCREEN MODAL */}
      {showSplashSavePrompt && !showSplash && (
        <div
          onClick={() => setShowSplashSavePrompt(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 140,
            background: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            className="ss-panel-bar"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(400px, 92vw)',
              borderRadius: 12,
              padding: '18px 20px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              border: '1px solid rgba(255,255,255,0.14)',
              boxShadow: '0 20px 56px rgba(0,0,0,0.72)',
            }}
          >
            <div style={{ fontSize: 14.5, fontWeight: 700, color: '#f4f4f5' }}>
              Save before going to Splash Screen?
            </div>
            <div style={{ fontSize: 12.5, color: '#bdbdbd', lineHeight: 1.45 }}>
              Would you like to save <strong style={{ color: '#f4f4f5' }}>{project.name}</strong> before returning to the Splash Screen?
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="ss-btn"
                onClick={() => setShowSplashSavePrompt(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ss-btn"
                onClick={() => {
                  setShowSplashSavePrompt(false);
                  setShowSplash(true);
                }}
              >
                Don&apos;t Save
              </button>
              <button
                type="button"
                className="ss-btn ss-btn-active"
                style={{ fontWeight: 700 }}
                onClick={async () => {
                  setShowSplashSavePrompt(false);
                  await handleSave();
                  setShowSplash(true);
                }}
              >
                <Save size={13} /> Save &amp; Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          className="ss-panel-bar"
          style={{
            position: 'fixed',
            top: sparseMode ? 14 : 58,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 70,
            padding: '7px 14px',
            borderRadius: 8,
            fontSize: 12,
            color: '#f4f4f5',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};

function isTypingElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

function downloadTextFile(content: string, filename: string) {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
