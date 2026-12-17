import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { ClipboardPaste, Code2, Copy, CopyPlus, FileText, Link2, PenTool, Plus, Redo2, RotateCcw, Trash2, Undo2, Unlink2, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  DEFAULT_CANVAS_BG,
  DEFAULT_OPACITY_PRESSURE_CURVE,
  DEFAULT_PRESSURE_CURVE,
  evaluatePressureCurve,
  getCharacterColor,
  getFrameBounds,
  PressureCurve,
  StoryboardPanel,
  ToolType,
  VectorElement,
  VectorFill,
  VectorPoint,
  VectorStroke,
} from '../types';
import {
  cloneVectorElements,
  computeVectorPaintBucketFill,
  drawVectorElements,
  drawVectorFill,
  drawVectorStroke,
  getElementsBoundingBox,
  hitTestVectorElement,
  optimizeVectorElement,
  selectElementsInLasso,
  smoothPolygonPoints,
  smoothStrokePoints,
} from '../drawing/vectorRenderer';
import { PanelThumbnail } from './PanelThumbnail';
import {
  eraseScriptMarkupAtClient,
  findNearestScriptAnchor,
  scaleBrushForScript,
  SCRIPT_MARKUP_BRUSH_SCALE,
  ScriptMarkupOverlay,
} from './ScriptMarkupOverlay';

export interface ScriptMarginLineGroup {
  primaryIndex: number;
  primaryPanel: StoryboardPanel;
  associatedPanels: { panel: StoryboardPanel; index: number }[];
}

export interface ScriptMarginParagraphBlock {
  key: string;
  scriptType: StoryboardPanel['scriptType'];
  character?: string;
  firstPanelIndex: number;
  lastPanelIndex: number;
  sentences: ScriptMarginLineGroup[];
  allPanels: { panel: StoryboardPanel; index: number }[];
}

interface ScreenPoint {
  clientX: number;
  clientY: number;
  pressure: number;
  opacity?: number;
}

interface PlacedMarginThumb {
  panel: StoryboardPanel;
  index: number;
  rowIdx: number;
  x: number;
  y: number;
  w: number;
  inWorkArea: boolean;
  fadeOpacity: number;
}

interface SequencePageGroup {
  key: string;
  sequenceCode?: string;
  blocks: ScriptMarginParagraphBlock[];
  inWorkArea: boolean;
  fadeOpacity: number;
}

interface ScriptMarginSheetProps {
  panels: StoryboardPanel[];
  paragraphBlocks: ScriptMarginParagraphBlock[];
  currentIndex: number;
  aspectRatio: number;
  characterColors: Record<string, string>;
  activeStart: number;
  activeEnd: number;
  shotNumberById: Map<string, number>;
  canvasBgColor?: string;
  paintBucketGapSensitivity?: number;
  activeLayer?: 'background' | 'character' | 'sketch';
  sketchLayerEnabled?: boolean;
  sketchLayerOpacity?: number;
  tool: ToolType;
  color: string;
  brushSize: number;
  brushMinSize?: number;
  brushMaxSize?: number;
  smoothing: number;
  fillOpacity: number;
  pressureEnabled: boolean;
  pressureCurve?: PressureCurve;
  opacityPressureCurve?: PressureCurve;
  gradientEndColor?: string | null;
  onBatchUpdatePanels: (
    updates: {
      panelId: string;
      elements: VectorElement[];
      layer?: 'background' | 'character' | 'sketch';
    }[]
  ) => void;
  onSelectPanel: (index: number) => void;
  onJumpToPanel: (index: number) => void;
  onAddPanel?: (mode?: 'same-line' | 'blank') => void;
  onDuplicatePanels?: (panelIndices: number[]) => void;
  onCopyVectors?: (elements: VectorElement[]) => void;
  onPasteToPanel?: (panelId: string) => void;
  hasClipboard?: boolean;
  onGroupShot: (panelIndices: number[]) => void;
  onUngroupShot: (panelIndices: number[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onExitSheetMode: () => void;
  onSwitchToRaw?: () => void;
  scriptMarkupMode?: boolean;
  onToggleScriptMarkupMode?: () => void;
  onUpdateScriptMarkup?: (panelId: string, nextElements: VectorElement[]) => void;
  onClose: () => void;
}

// Fixed logical 11×17 studio spread dimensions (scales cleanly as one single image without reflowing text!)
// 26px left pad + 492px text (matches Script Page 1:1) + 56px right markup margin = 574px
const SHEET_SCRIPT_COL_W = 574;
const SHEET_MARGIN_COL_W = 780;
const SHEET_TOTAL_W = SHEET_SCRIPT_COL_W + SHEET_MARGIN_COL_W;
const MARGIN_PAD_X = 16;
const MARGIN_GAP = 6;
/** ~1 screenplay page of panels loaded above & below the Working Area (fades smoothly to 0 beyond this) */
const ONE_PAGE_BUFFER_PANELS = 24;

function computeWorkAreaFade(
  panelIdx: number,
  activeStart: number,
  activeEnd: number
): { inWorkArea: boolean; opacity: number } {
  if (panelIdx >= activeStart && panelIdx <= activeEnd) {
    return { inWorkArea: true, opacity: 1 };
  }
  const dist = panelIdx < activeStart ? activeStart - panelIdx : panelIdx - activeEnd;
  const t = Math.min(1, dist / ONE_PAGE_BUFFER_PANELS);
  // Smooth quadratic fade from muted 0.42 right outside the work area down to 0 at 1 page away
  const opacity = Math.max(0, 0.42 * (1 - t) * (1 - t));
  return { inWorkArea: false, opacity };
}

/** Pure, frameless-header drawable thumbnail box (no top bar, no numbers!) */
const MarginThumbBox = React.memo<{
  panel: StoryboardPanel;
  index: number;
  x: number;
  y: number;
  w: number;
  inWorkArea: boolean;
  fadeOpacity: number;
  isHighlighted: boolean;
  isMultiSelected: boolean;
  isDraggingRow?: boolean;
  renderWidth: number;
  aspectRatio: number;
  canvasBgColor: string;
  sketchLayerEnabled: boolean;
  sketchLayerOpacity: number;
  registerWrapRef: (panelId: string, node: HTMLDivElement | null) => void;
}>(({
  panel,
  index,
  x,
  y,
  w,
  inWorkArea,
  fadeOpacity,
  isHighlighted,
  isMultiSelected,
  isDraggingRow = false,
  renderWidth,
  aspectRatio,
  canvasBgColor,
  sketchLayerEnabled,
  sketchLayerOpacity,
  registerWrapRef,
}) => {
  const strokeBoost = w < 130 ? 2.0 : w < 180 ? 1.2 : 0.4;

  return (
    <div
      data-margin-panel-index={index}
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: w,
        boxSizing: 'border-box',
        zIndex: isDraggingRow ? 20 : isMultiSelected ? 3 : isHighlighted ? 2 : 1,
        opacity: isDraggingRow ? 0.94 : fadeOpacity,
        filter: inWorkArea ? 'none' : 'grayscale(1) brightness(0.88)',
        transform: isDraggingRow ? 'scale(1.045) translateY(-3px)' : 'none',
        transition: 'opacity 140ms ease, transform 120ms ease',
      }}
    >
      <div
        ref={(node) => registerWrapRef(panel.id, node)}
        style={{
          position: 'relative',
          width: '100%',
          borderRadius: 2,
          overflow: 'hidden',
          userSelect: 'none',
          touchAction: 'none',
          boxSizing: 'border-box',
          border: '1px solid #0d0d0d',
          boxShadow: isDraggingRow
            ? '0 0 0 1.5px rgba(245, 245, 245, 0.72), 0 10px 22px rgba(0, 0, 0, 0.72)'
            : isMultiSelected
            ? '0 0 0 1.5px rgba(235, 235, 235, 0.58), 0 0 7px 1px rgba(235, 235, 235, 0.2)'
            : isHighlighted
            ? '0 0 0 1px rgba(225, 225, 225, 0.44), 0 0 9px 1.5px rgba(235, 235, 235, 0.22)'
            : '0 1px 3px rgba(0,0,0,0.35)',
          transition: 'box-shadow 140ms ease',
        }}
      >
        <PanelThumbnail
          elements={panel.elements}
          backgroundElements={panel.backgroundElements}
          sketchElements={panel.sketchElements}
          sketchLayerEnabled={sketchLayerEnabled}
          sketchLayerOpacity={sketchLayerOpacity}
          aspectRatio={aspectRatio}
          width={renderWidth}
          canvasBgColor={canvasBgColor}
          strokeBoost={strokeBoost}
        />
      </div>
    </div>
  );
});

/** Render sentence text with a single continuous word-range (or full-sentence) highlight when its panel is active */
function renderHighlightedWords(
  text: string,
  isSentenceHighlighted: boolean,
  highlightRange?: { startWord: number; endWord: number }
): React.ReactNode {
  if (!isSentenceHighlighted) return text;

  const highlightStyle: React.CSSProperties = {
    background: 'rgba(250, 204, 21, 0.26)',
    color: '#fef9c3',
    borderRadius: 2,
    boxShadow: '0 1px 0 rgba(250, 204, 21, 0.85)',
  };

  if (
    highlightRange &&
    highlightRange.startWord >= 0 &&
    highlightRange.endWord >= highlightRange.startWord
  ) {
    const tokens = text.split(/(\s+)/);
    let wordIdx = 0;
    let startTokenIdx = -1;
    let endTokenIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok || /^\s+$/.test(tok)) continue;
      if (wordIdx === highlightRange.startWord) startTokenIdx = i;
      if (wordIdx <= highlightRange.endWord) endTokenIdx = i;
      wordIdx++;
    }
    if (startTokenIdx !== -1 && endTokenIdx >= startTokenIdx) {
      const before = tokens.slice(0, startTokenIdx).join('');
      const highlighted = tokens.slice(startTokenIdx, endTokenIdx + 1).join('');
      const after = tokens.slice(endTokenIdx + 1).join('');
      return (
        <>
          {before}
          <span style={highlightStyle}>{highlighted}</span>
          {after}
        </>
      );
    }
  }

  return <span style={highlightStyle}>{text}</span>;
}

export const ScriptMarginSheet: React.FC<ScriptMarginSheetProps> = ({
  panels,
  paragraphBlocks,
  currentIndex,
  aspectRatio,
  characterColors,
  activeStart,
  activeEnd,
  shotNumberById,
  canvasBgColor = DEFAULT_CANVAS_BG,
  paintBucketGapSensitivity = 4,
  activeLayer = 'character',
  sketchLayerEnabled = false,
  sketchLayerOpacity = 0.35,
  tool,
  color,
  brushSize,
  brushMinSize,
  brushMaxSize,
  smoothing,
  fillOpacity,
  pressureEnabled,
  pressureCurve = DEFAULT_PRESSURE_CURVE,
  opacityPressureCurve,
  gradientEndColor = null,
  onBatchUpdatePanels,
  onSelectPanel,
  onJumpToPanel,
  onAddPanel,
  onDuplicatePanels,
  onCopyVectors,
  onPasteToPanel,
  hasClipboard = false,
  onGroupShot,
  onUngroupShot,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExitSheetMode,
  onSwitchToRaw,
  scriptMarkupMode = false,
  onToggleScriptMarkupMode,
  onUpdateScriptMarkup,
  onClose,
}) => {
  // Only load the active Working Area + ~1 screenplay page above and below (fading smoothly to nothing)
  const { visibleBlocks, sequencePages, windowStart, windowEnd } = useMemo(() => {
    const wStart = Math.max(0, activeStart - ONE_PAGE_BUFFER_PANELS);
    const wEnd = Math.min(panels.length - 1, activeEnd + ONE_PAGE_BUFFER_PANELS);
    const sliced = paragraphBlocks.filter(
      (b) => b.lastPanelIndex >= wStart && b.firstPanelIndex <= wEnd
    );

    const pages: SequencePageGroup[] = [];
    for (const block of sliced) {
      const seq = block.sentences[0]?.primaryPanel.sequenceCode;
      const prev = pages.length > 0 ? pages[pages.length - 1] : null;
      if (!prev || (seq && seq !== prev.sequenceCode)) {
        const blockMidIdx =
          block.lastPanelIndex < activeStart
            ? block.lastPanelIndex
            : block.firstPanelIndex > activeEnd
            ? block.firstPanelIndex
            : activeStart;
        const fade = computeWorkAreaFade(blockMidIdx, activeStart, activeEnd);
        pages.push({
          key: `seq-page-${seq || 'start'}-${block.firstPanelIndex}`,
          sequenceCode: seq,
          blocks: [block],
          inWorkArea: fade.inWorkArea,
          fadeOpacity: fade.opacity,
        });
      } else {
        prev.blocks.push(block);
        if (block.lastPanelIndex >= activeStart && block.firstPanelIndex <= activeEnd) {
          prev.inWorkArea = true;
          prev.fadeOpacity = 1;
        }
      }
    }

    return { visibleBlocks: sliced, sequencePages: pages, windowStart: wStart, windowEnd: wEnd };
  }, [paragraphBlocks, activeStart, activeEnd, panels.length]);

  const [thumbCols, setThumbCols] = useState<number>(5);
  const [entered, setEntered] = useState<boolean>(false);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(() => new Set());
  const lastSelectAnchorRef = useRef<number | null>(currentIndex);

  // Manual row override per panel ID (-N pulls up to earlier row, +N pushes down to next row)
  const [rowOverrides, setRowOverrides] = useState<Record<string, number>>({});
  const [rowDragUi, setRowDragUi] = useState<{
    panelId: string;
    clientX: number;
    clientY: number;
    dir: -1 | 0 | 1;
  } | null>(null);
  const placedRowByPanelIdRef = useRef<Map<string, number>>(new Map());
  const visualRowsRef = useRef<PlacedMarginThumb[][]>([]);
  const rowDragRef = useRef<{
    panelId: string;
    panelIdx: number;
    startClientX: number;
    startClientY: number;
    currentRowIdx: number;
    active: boolean;
    holdTimer: number | null;
    dir: -1 | 0 | 1;
  } | null>(null);

  // Unified Lasso Select group: supports selecting ANY visible lines across thumbnails AND script markup!
  const [vectorSel, setVectorSel] = useState<{
    panelId: string;
    ids: Set<string>;
    thumbGroups?: Record<string, Set<string>>;
    markupGroups?: Record<string, Set<string>>;
  } | null>(null);
  const vectorSelRef = useRef<{
    panelId: string;
    ids: Set<string>;
    thumbGroups?: Record<string, Set<string>>;
    markupGroups?: Record<string, Set<string>>;
  } | null>(null);
  vectorSelRef.current = vectorSel;

  const totalSelectedVectorCount = useMemo(() => {
    if (!vectorSel) return 0;
    let count = 0;
    if (vectorSel.thumbGroups) {
      for (const s of Object.values(vectorSel.thumbGroups)) count += s.size;
    } else {
      count += vectorSel.ids.size;
    }
    if (vectorSel.markupGroups) {
      for (const s of Object.values(vectorSel.markupGroups)) count += s.size;
    }
    return count;
  }, [vectorSel]);
  const draggingVectorsRef = useRef<{
    sourcePanelId: string;
    selectedIds: Set<string>;
    selectedElements: VectorElement[];
    startClientX: number;
    startClientY: number;
    currClientX: number;
    currClientY: number;
    sourceRect: DOMRect;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (rowDragRef.current?.holdTimer !== null && rowDragRef.current?.holdTimer !== undefined) {
        window.clearTimeout(rowDragRef.current.holdTimer);
      }
    };
  }, []);

  const selectedIndicesArray = useMemo(
    () => Array.from(selectedIndices).sort((a, b) => a - b),
    [selectedIndices]
  );
  const canGroupSelected = selectedIndicesArray.length >= 2;
  const canUngroupSelected =
    selectedIndicesArray.some((i) => Boolean(panels[i]?.shotId)) ||
    (selectedIndicesArray.length === 0 && Boolean(panels[currentIndex]?.shotId));

  const applyThumbSelection = useCallback(
    (panelIdx: number, shiftKey: boolean, toggleKey: boolean) => {
      if (shiftKey) {
        const anchor = lastSelectAnchorRef.current ?? currentIndex;
        const lo = Math.min(anchor, panelIdx);
        const hi = Math.max(anchor, panelIdx);
        setSelectedIndices((prev) => {
          const next = new Set(prev);
          next.add(anchor);
          for (let i = lo; i <= hi; i++) next.add(i);
          return next;
        });
        onSelectPanel(panelIdx);
        return;
      }
      if (toggleKey) {
        setSelectedIndices((prev) => {
          const next = new Set(prev);
          if (next.has(panelIdx)) next.delete(panelIdx);
          else next.add(panelIdx);
          return next;
        });
        lastSelectAnchorRef.current = panelIdx;
        onSelectPanel(panelIdx);
        return;
      }
      setSelectedIndices(new Set());
      lastSelectAnchorRef.current = panelIdx;
      onSelectPanel(panelIdx);
    },
    [currentIndex, onSelectPanel]
  );

  // Continuous single-image 2D pan & zoom state for the entire 11×17 page
  const [sheetZoom, setSheetZoom] = useState<number>(1);
  const [sheetPan, setSheetPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const sheetZoomRef = useRef(1);
  const sheetPanRef = useRef({ x: 0, y: 0 });
  sheetZoomRef.current = sheetZoom;
  sheetPanRef.current = sheetPan;

  // Horizontally packed, text-aligned thumbnail positions grouped per Sequence page
  const [placedByPage, setPlacedByPage] = useState<Record<string, PlacedMarginThumb[]>>({});
  const [pageMinHeights, setPageMinHeights] = useState<Record<string, number>>({});
  const [sheetMinHeight, setSheetMinHeight] = useState<number>(600);
  const sheetMinHeightRef = useRef<number>(600);
  sheetMinHeightRef.current = sheetMinHeight;

  const viewportRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const pageLeftColRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Clamp pan cleanly to the 11×17 sheet edges so you never scroll past top/bottom/sides into blank space
  const clampSheetPan = useCallback((x: number, y: number, zoom: number) => {
    const vp = viewportRef.current;
    if (!vp) return { x, y };
    const vpW = vp.clientWidth;
    const vpH = vp.clientHeight;
    const scaledW = SHEET_TOTAL_W * zoom;
    const scaledH = sheetMinHeightRef.current * zoom;

    const pad = 12;
    let clampedY: number;
    if (scaledH + pad * 2 <= vpH) {
      clampedY = pad;
    } else {
      const minY = vpH - scaledH - pad;
      const maxY = pad;
      clampedY = Math.max(minY, Math.min(maxY, y));
    }

    let clampedX: number;
    if (scaledW + pad * 2 <= vpW) {
      clampedX = Math.round((vpW - scaledW) * 0.5);
    } else {
      const minX = vpW - scaledW - pad;
      const maxX = pad;
      clampedX = Math.max(minX, Math.min(maxX, x));
    }

    return { x: clampedX, y: clampedY };
  }, []);
  const sentenceRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const blockRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const thumbWrapRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const panelsRef = useRef(panels);
  panelsRef.current = panels;
  const hasFitInitialRef = useRef(false);

  // Smooth rAF glide for softly centering edge-clicked thumbnails (cancelled immediately on user pan/wheel/pinch)
  const panGlideTargetRef = useRef<{ x: number; y: number } | null>(null);
  const panGlideRafRef = useRef<number | null>(null);
  const panInertiaVelRef = useRef<{ vx: number; vy: number; lastTime: number } | null>(null);

  const cancelPanGlide = useCallback(() => {
    panGlideTargetRef.current = null;
    panInertiaVelRef.current = null;
    if (panGlideRafRef.current !== null) {
      cancelAnimationFrame(panGlideRafRef.current);
      panGlideRafRef.current = null;
    }
  }, []);

  const startPanInertia = useCallback(
    (initVx: number, initVy: number) => {
      const speed = Math.hypot(initVx, initVy);
      if (speed < 0.14) return;
      // Gentle, controlled inertia cap so flicks feel natural on iPad without flying off-page
      const maxSpeed = 2.2;
      const scale = speed > maxSpeed ? maxSpeed / speed : 1;
      cancelPanGlide();
      panInertiaVelRef.current = {
        vx: initVx * scale,
        vy: initVy * scale,
        lastTime: performance.now(),
      };
      const step = (now: number) => {
        const st = panInertiaVelRef.current;
        if (!st) {
          panGlideRafRef.current = null;
          return;
        }
        const dt = Math.max(4, Math.min(34, now - st.lastTime));
        st.lastTime = now;
        const cur = sheetPanRef.current;
        const rawX = cur.x + st.vx * dt;
        const rawY = cur.y + st.vy * dt;
        const next = clampSheetPan(rawX, rawY, sheetZoomRef.current);
        // If clamped against a page edge, zero that axis's momentum cleanly
        if (Math.abs(next.x - rawX) > 0.5) st.vx = 0;
        if (Math.abs(next.y - rawY) > 0.5) st.vy = 0;

        sheetPanRef.current = next;
        setSheetPan(next);

        const decay = Math.pow(0.915, dt / 16.67);
        st.vx *= decay;
        st.vy *= decay;

        if (Math.hypot(st.vx, st.vy) < 0.025) {
          panInertiaVelRef.current = null;
          panGlideRafRef.current = null;
          return;
        }
        panGlideRafRef.current = requestAnimationFrame(step);
      };
      panGlideRafRef.current = requestAnimationFrame(step);
    },
    [cancelPanGlide, clampSheetPan]
  );

  const glideSheetPanTo = useCallback(
    (targetX: number, targetY: number) => {
      const clamped = clampSheetPan(targetX, targetY, sheetZoomRef.current);
      panGlideTargetRef.current = clamped;
      if (panGlideRafRef.current !== null) return;
      const step = () => {
        const target = panGlideTargetRef.current;
        if (!target) {
          panGlideRafRef.current = null;
          return;
        }
        const cur = sheetPanRef.current;
        const dx = target.x - cur.x;
        const dy = target.y - cur.y;
        if (Math.hypot(dx, dy) < 0.6) {
          const fin = clampSheetPan(target.x, target.y, sheetZoomRef.current);
          sheetPanRef.current = fin;
          setSheetPan(fin);
          panGlideTargetRef.current = null;
          panGlideRafRef.current = null;
          return;
        }
        const next = clampSheetPan(cur.x + dx * 0.14, cur.y + dy * 0.14, sheetZoomRef.current);
        sheetPanRef.current = next;
        setSheetPan(next);
        panGlideRafRef.current = requestAnimationFrame(step);
      };
      panGlideRafRef.current = requestAnimationFrame(step);
    },
    [clampSheetPan]
  );

  useEffect(() => () => cancelPanGlide(), [cancelPanGlide]);

  // Drawing, Spacebar-pan, & locked-anchor 2-finger pinch-zoom/pan state
  const spaceHeldRef = useRef(false);
  const activeScreenPointsRef = useRef<ScreenPoint[] | null>(null);
  const activeStrokeIsScriptMarkupRef = useRef(false);
  const isErasingRef = useRef(false);
  const shiftEraseFilterRef = useRef<'line' | 'fill' | 'gradient' | null>(null);
  const panDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    lastClientX: number;
    lastClientY: number;
    lastTime: number;
    vx: number;
    vy: number;
    moved: boolean;
  } | null>(null);
  const touchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    maxFingers: number;
    startTime: number;
    moved: boolean;
    active: boolean;
    startDist: number;
    startZoom: number;
    /** Exact sheet-space coordinate locked under the initial 2-finger midpoint (zero drift!) */
    worldAnchorX: number;
    worldAnchorY: number;
    lastPanX: number;
    lastPanY: number;
    lastPanTime: number;
    vx: number;
    vy: number;
  }>({
    maxFingers: 0,
    startTime: 0,
    moved: false,
    active: false,
    startDist: 1,
    startZoom: 1,
    worldAnchorX: 0,
    worldAnchorY: 0,
    lastPanX: 0,
    lastPanY: 0,
    lastPanTime: 0,
    vx: 0,
    vy: 0,
  });

  const boxWidth = useMemo(() => {
    const usable = SHEET_MARGIN_COL_W - MARGIN_PAD_X * 2 - MARGIN_GAP * (thumbCols - 1);
    return Math.max(60, usable / thumbCols);
  }, [thumbCols]);

  const boxHeight = useMemo(() => boxWidth / Math.max(0.5, aspectRatio), [boxWidth, aspectRatio]);
  /** Sequence page break height: ~half a thumbnail tall */
  const sequencePageGap = useMemo(() => Math.max(24, Math.round(boxHeight * 0.52)), [boxHeight]);

  // Quantized hi-res backing width so zoomed-in strokes stay razor sharp without re-rendering every frame
  const renderThumbWidth = useMemo(() => {
    const zoomBucket = sheetZoom > 2.1 ? 3 : sheetZoom > 1.25 ? 2 : 1.5;
    return Math.max(220, Math.min(540, Math.round((boxWidth * zoomBucket) / 20) * 20));
  }, [boxWidth, sheetZoom]);

  // Fit the 11×17 sheet width cleanly into the viewport (framing the top of the active Working Area!)
  const fitSheetToViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 40) return;
    const fitZ = Math.max(0.45, Math.min(1.25, (rect.width - 20) / SHEET_TOTAL_W));
    const centeredX = Math.max(10, Math.round((rect.width - SHEET_TOTAL_W * fitZ) * 0.5));
    const firstActivePanel = panelsRef.current[activeStart];
    const firstActiveEl = firstActivePanel ? thumbWrapRefs.current.get(firstActivePanel.id) : null;
    let targetY = 12;
    if (firstActiveEl && stackRef.current) {
      const sRect = stackRef.current.getBoundingClientRect();
      const tRect = firstActiveEl.getBoundingClientRect();
      const relY = (tRect.top - sRect.top) / Math.max(0.1, sheetZoomRef.current);
      targetY = 20 - relY * fitZ;
    }
    const clamped = clampSheetPan(centeredX, targetY, fitZ);
    sheetZoomRef.current = fitZ;
    sheetPanRef.current = clamped;
    setSheetZoom(fitZ);
    setSheetPan(clamped);
  }, [activeStart, clampSheetPan]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      setEntered(true);
      if (!hasFitInitialRef.current) {
        hasFitInitialRef.current = true;
        fitSheetToViewport();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [fitSheetToViewport]);

  // Measure every script sentence's natural Y coordinate inside its Sequence page's untouched left column,
  // then flow thumbnails horizontally across all 5+ columns aligned to their text within each Sequence page,
  // honoring any manual rowOverrides (dragging a thumb up to the previous row or down to the next row)!
  useLayoutEffect(() => {
    const rowStepY = boxHeight + 7 + MARGIN_GAP;
    const nextPlacedByPage: Record<string, PlacedMarginThumb[]> = {};
    const nextPageHeights: Record<string, number> = {};
    const nextRowMap = new Map<string, number>();
    const nextVisualRows: PlacedMarginThumb[][] = [];
    let totalStackH = 0;

    for (let pIdx = 0; pIdx < sequencePages.length; pIdx++) {
      const page = sequencePages[pIdx];
      const leftCol = pageLeftColRefs.current.get(page.key) || null;

      const getRelTop = (el: HTMLElement | null): number | null => {
        if (!el || !leftCol) return null;
        let y = 0;
        let cur: HTMLElement | null = el;
        while (cur && cur !== leftCol) {
          y += cur.offsetTop;
          cur = cur.offsetParent as HTMLElement | null;
        }
        return y;
      };

      // Pass 1: compute natural row index & Y for each panel in this Sequence page
      const naturalRowY: number[] = [];
      const rowBuckets = new Map<
        number,
        {
          panel: StoryboardPanel;
          index: number;
          inWorkArea: boolean;
          fadeOpacity: number;
        }[]
      >();
      let natRowIdx = -1;
      let natRowTop = 16;
      let natCol = 0;

      for (const block of page.blocks) {
        const blockEl = blockRefs.current.get(block.key) || null;
        const blockTop = getRelTop(blockEl) ?? natRowTop;

        for (const sent of block.sentences) {
          const sentEl = sentenceRefs.current.get(sent.primaryPanel.id) || null;
          const targetY = getRelTop(sentEl) ?? blockTop;

          for (const ap of sent.associatedPanels) {
            if (ap.index < windowStart || ap.index > windowEnd) continue;
            if (natRowIdx < 0) {
              natRowIdx = 0;
              natRowTop = Math.max(12, targetY);
              naturalRowY[0] = natRowTop;
              natCol = 0;
            } else if (natCol >= thumbCols || targetY >= natRowTop + rowStepY * 0.72) {
              natRowIdx++;
              natRowTop = Math.max(natRowTop + rowStepY, targetY);
              naturalRowY[natRowIdx] = natRowTop;
              natCol = 0;
            }

            const override = rowOverrides[ap.panel.id] ?? 0;
            const targetRow = Math.max(0, natRowIdx + override);
            const fade = computeWorkAreaFade(ap.index, activeStart, activeEnd);
            let bucket = rowBuckets.get(targetRow);
            if (!bucket) {
              bucket = [];
              rowBuckets.set(targetRow, bucket);
            }
            bucket.push({
              panel: ap.panel,
              index: ap.index,
              inWorkArea: fade.inWorkArea,
              fadeOpacity: fade.opacity,
            });
            natCol++;
          }
        }
      }

      // Pass 2: assign clean non-overlapping Y & auto-fit width for every occupied row
      const pagePlaced: PlacedMarginThumb[] = [];
      const sortedRowKeys = Array.from(rowBuckets.keys()).sort((a, b) => a - b);
      let lastRowY = -Infinity;
      let bottomY = 120;

      for (const rKey of sortedRowKeys) {
        const items = rowBuckets.get(rKey);
        if (!items || items.length === 0) continue;
        items.sort((a, b) => a.index - b.index);

        let idealY: number;
        if (rKey < naturalRowY.length && naturalRowY[rKey] !== undefined) {
          idealY = naturalRowY[rKey];
        } else if (naturalRowY.length > 0) {
          idealY =
            naturalRowY[naturalRowY.length - 1] +
            (rKey - (naturalRowY.length - 1)) * rowStepY;
        } else {
          idealY = 16 + rKey * rowStepY;
        }

        const y = lastRowY === -Infinity ? idealY : Math.max(idealY, lastRowY + rowStepY);
        lastRowY = y;

        // If the user pulled extra thumbs onto this row beyond thumbCols, smoothly fit them inside SHEET_MARGIN_COL_W
        const rowW =
          items.length > thumbCols
            ? Math.max(
                48,
                (SHEET_MARGIN_COL_W - MARGIN_PAD_X * 2 - MARGIN_GAP * (items.length - 1)) /
                  items.length
              )
            : boxWidth;
        const rowColStepX = rowW + MARGIN_GAP;

        const rowPlaced: PlacedMarginThumb[] = [];
        for (let c = 0; c < items.length; c++) {
          const item = items[c];
          nextRowMap.set(item.panel.id, rKey);
          const placedThumb: PlacedMarginThumb = {
            panel: item.panel,
            index: item.index,
            rowIdx: rKey,
            x: MARGIN_PAD_X + c * rowColStepX,
            y,
            w: rowW,
            inWorkArea: item.inWorkArea,
            fadeOpacity: item.fadeOpacity,
          };
          pagePlaced.push(placedThumb);
          rowPlaced.push(placedThumb);
        }
        if (rowPlaced.length > 0) nextVisualRows.push(rowPlaced);
        bottomY = Math.max(bottomY, y + rowStepY + 18);
      }

      const leftH = leftCol?.scrollHeight || 0;
      const pageBodyH = Math.max(leftH, bottomY, 120);
      nextPlacedByPage[page.key] = pagePlaced;
      nextPageHeights[page.key] = pageBodyH;

      const headerH = page.sequenceCode ? 46 : 0;
      totalStackH += headerH + pageBodyH + (pIdx > 0 ? sequencePageGap : 0);
    }

    placedRowByPanelIdRef.current = nextRowMap;
    visualRowsRef.current = nextVisualRows;
    const nextMinH = Math.max(totalStackH, 400);
    sheetMinHeightRef.current = nextMinH;
    setPlacedByPage(nextPlacedByPage);
    setPageMinHeights(nextPageHeights);
    setSheetMinHeight(nextMinH);
    setSheetPan((p) => {
      const c = clampSheetPan(p.x, p.y, sheetZoomRef.current);
      sheetPanRef.current = c;
      return c;
    });
  }, [
    sequencePages,
    visibleBlocks,
    windowStart,
    windowEnd,
    activeStart,
    activeEnd,
    thumbCols,
    boxWidth,
    boxHeight,
    sequencePageGap,
    rowOverrides,
    clampSheetPan,
  ]);

  const effectiveLayer: 'background' | 'character' | 'sketch' =
    activeLayer === 'sketch' && !sketchLayerEnabled ? 'character' : activeLayer;

  const getLayerElements = useCallback(
    (panel: StoryboardPanel): VectorElement[] => {
      if (effectiveLayer === 'background') return panel.backgroundElements || [];
      if (effectiveLayer === 'sketch') return panel.sketchElements || [];
      return panel.elements;
    },
    [effectiveLayer]
  );

  const getAllVisibleThumbElements = useCallback(
    (panel: StoryboardPanel): VectorElement[] => [
      ...(panel.backgroundElements || []),
      ...panel.elements,
      ...(sketchLayerEnabled ? panel.sketchElements || [] : []),
    ],
    [sketchLayerEnabled]
  );

  const handleDeleteSelectedVectors = useCallback(() => {
    const sel = vectorSelRef.current;
    if (!sel) return;
    const batchThumbUpdates: {
      panelId: string;
      elements: VectorElement[];
      layer?: 'background' | 'character' | 'sketch';
    }[] = [];
    const thumbMap = sel.thumbGroups || (sel.ids.size > 0 && sel.panelId ? { [sel.panelId]: sel.ids } : {});
    for (const [pid, idSet] of Object.entries(thumbMap)) {
      if (idSet.size === 0) continue;
      const panel = panelsRef.current.find((p) => p.id === pid);
      if (!panel) continue;
      if (panel.elements.some((el) => idSet.has(el.id))) {
        batchThumbUpdates.push({
          panelId: pid,
          layer: 'character',
          elements: panel.elements.filter((el) => !idSet.has(el.id)),
        });
      }
      if ((panel.backgroundElements || []).some((el) => idSet.has(el.id))) {
        batchThumbUpdates.push({
          panelId: pid,
          layer: 'background',
          elements: (panel.backgroundElements || []).filter((el) => !idSet.has(el.id)),
        });
      }
      if ((panel.sketchElements || []).some((el) => idSet.has(el.id))) {
        batchThumbUpdates.push({
          panelId: pid,
          layer: 'sketch',
          elements: (panel.sketchElements || []).filter((el) => !idSet.has(el.id)),
        });
      }
    }
    if (batchThumbUpdates.length > 0) {
      onBatchUpdatePanels(batchThumbUpdates);
    }
    if (sel.markupGroups && onUpdateScriptMarkup) {
      for (const [pid, idSet] of Object.entries(sel.markupGroups)) {
        if (idSet.size === 0) continue;
        const panel = panelsRef.current.find((p) => p.id === pid);
        if (!panel || !panel.scriptMarkupElements) continue;
        const remaining = panel.scriptMarkupElements.filter((el) => !idSet.has(el.id));
        onUpdateScriptMarkup(pid, remaining);
      }
    }
    setVectorSel(null);
  }, [onBatchUpdatePanels, onUpdateScriptMarkup]);

  const handleCopyDrawing = useCallback(() => {
    if (!onCopyVectors) return;
    const sel = vectorSelRef.current;
    if (sel) {
      const thumbMap = sel.thumbGroups || (sel.ids.size > 0 && sel.panelId ? { [sel.panelId]: sel.ids } : {});
      for (const [pid, idSet] of Object.entries(thumbMap)) {
        if (idSet.size === 0) continue;
        const panel = panelsRef.current.find((p) => p.id === pid);
        if (panel) {
          const picked = getAllVisibleThumbElements(panel).filter((el) => idSet.has(el.id));
          if (picked.length > 0) {
            onCopyVectors(picked);
            return;
          }
        }
      }
    }
    const activePanel = panelsRef.current[currentIndex];
    if (activePanel) {
      const els = getLayerElements(activePanel);
      if (els.length > 0) {
        onCopyVectors(els);
      }
    }
  }, [currentIndex, getAllVisibleThumbElements, getLayerElements, onCopyVectors]);

  const handlePasteDrawing = useCallback(() => {
    if (!onPasteToPanel || !hasClipboard) return;
    const activePanel = panelsRef.current[currentIndex];
    if (!activePanel) return;
    onPasteToPanel(activePanel.id);
  }, [currentIndex, hasClipboard, onPasteToPanel]);

  const nudgePanelRow = useCallback((panelId: string, dir: -1 | 1) => {
    const curRow = placedRowByPanelIdRef.current.get(panelId) ?? 0;
    if (dir === -1 && curRow <= 0) return;
    setRowOverrides((prev) => {
      const nextVal = Math.max(-6, Math.min(6, (prev[panelId] ?? 0) + dir));
      const copy = { ...prev };
      if (nextVal === 0) delete copy[panelId];
      else copy[panelId] = nextVal;
      return copy;
    });
  }, []);

  // iPadOS Safari: prevent native Scribble / text-callout / rubber-band scroll from cancelling
  // Apple Pencil strokes over the script column or thumbnails in Page-Thumbs mode
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onTouch = (ev: TouchEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target && target.closest('button, input, textarea, select')) return;
      ev.preventDefault();
    };
    el.addEventListener('touchstart', onTouch, { passive: false });
    el.addEventListener('touchmove', onTouch, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouch);
      el.removeEventListener('touchmove', onTouch);
    };
  }, []);

  // Track Spacebar for 2D pan, Ctrl/Cmd+C/V for Copy/Paste drawings, Delete for Lasso selection,
  // Alt+Up/Down for row nudge, Escape to clear selection, & Enter to open Draw Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        e.stopImmediatePropagation();
        handleCopyDrawing();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        if (hasClipboard && onPasteToPanel) {
          e.preventDefault();
          e.stopImmediatePropagation();
          handlePasteDrawing();
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && vectorSelRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        handleDeleteSelectedVectors();
        return;
      }
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const activePanel = panelsRef.current[currentIndex];
        if (activePanel) {
          e.preventDefault();
          e.stopImmediatePropagation();
          nudgePanelRow(activePanel.id, e.key === 'ArrowUp' ? -1 : 1);
        }
        return;
      }
      if (!e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const rows = visualRowsRef.current;
        if (rows.length > 0) {
          let curRowIdx = -1;
          let curThumb: PlacedMarginThumb | null = null;
          for (let r = 0; r < rows.length; r++) {
            const found = rows[r].find((t) => t.index === currentIndex);
            if (found) {
              curRowIdx = r;
              curThumb = found;
              break;
            }
          }
          if (curRowIdx >= 0 && curThumb) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const targetRowIdx = curRowIdx + (e.key === 'ArrowDown' ? 1 : -1);
            if (targetRowIdx >= 0 && targetRowIdx < rows.length) {
              const targetRow = rows[targetRowIdx];
              const curCenterX = curThumb.x + curThumb.w * 0.5;
              let best = targetRow[0];
              let bestDist = Infinity;
              for (const cand of targetRow) {
                const dist = Math.abs(cand.x + cand.w * 0.5 - curCenterX);
                if (dist < bestDist) {
                  bestDist = dist;
                  best = cand;
                }
              }
              if (best) {
                setSelectedIndices(new Set());
                lastSelectAnchorRef.current = best.index;
                onSelectPanel(best.index);
              }
            }
            return;
          }
        }
      }
      if (!e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const nextIdx = Math.max(
          0,
          Math.min(panelsRef.current.length - 1, currentIndex + (e.key === 'ArrowRight' ? 1 : -1))
        );
        e.preventDefault();
        e.stopImmediatePropagation();
        if (nextIdx !== currentIndex) {
          setSelectedIndices(new Set());
          lastSelectAnchorRef.current = nextIdx;
          onSelectPanel(nextIdx);
        }
        return;
      }
      if (e.code === 'Space') {
        spaceHeldRef.current = true;
      } else if (e.key === 'Escape') {
        if (vectorSelRef.current) setVectorSel(null);
        if (selectedIndices.size > 0) setSelectedIndices(new Set());
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onJumpToPanel(currentIndex);
        onClose();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeldRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    currentIndex,
    onSelectPanel,
    onJumpToPanel,
    onClose,
    selectedIndices.size,
    hasClipboard,
    onPasteToPanel,
    handleCopyDrawing,
    handlePasteDrawing,
    handleDeleteSelectedVectors,
    getLayerElements,
    onBatchUpdatePanels,
    nudgePanelRow,
  ]);

  // Wheel scroll (vertical/horizontal) & Ctrl+Wheel / Trackpad pinch-zoom strictly anchored at cursor (zero drift!)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelPanGlide();
      const rect = vp.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const oldZ = sheetZoomRef.current;
        const oldPan = sheetPanRef.current;
        const factor = Math.exp(-e.deltaY * 0.005);
        const nextZ = Math.max(0.3, Math.min(4.2, oldZ * factor));
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        // Exact world point under cursor stays pinned to (mx, my)
        const worldX = (mx - oldPan.x) / oldZ;
        const worldY = (my - oldPan.y) / oldZ;
        const rawPanX = mx - worldX * nextZ;
        const rawPanY = my - worldY * nextZ;
        const nextPan =
          nextZ < oldZ ? clampSheetPan(rawPanX, rawPanY, nextZ) : { x: rawPanX, y: rawPanY };
        sheetZoomRef.current = nextZ;
        sheetPanRef.current = nextPan;
        setSheetZoom(nextZ);
        setSheetPan(nextPan);
      } else {
        const dx = e.shiftKey && Math.abs(e.deltaX) < 1 ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && Math.abs(e.deltaX) < 1 ? 0 : e.deltaY;
        const nextPan = clampSheetPan(
          sheetPanRef.current.x - dx,
          sheetPanRef.current.y - dy,
          sheetZoomRef.current
        );
        sheetPanRef.current = nextPan;
        setSheetPan(nextPan);
      }
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [clampSheetPan, cancelPanGlide]);

  // Frame the start of the active Working Area cleanly on first mount (skipping the faded 1-page lead-in above)
  const hasFramedWorkAreaRef = useRef(false);
  useEffect(() => {
    if (hasFramedWorkAreaRef.current || Object.keys(placedByPage).length === 0) return;
    const firstActivePanel = panelsRef.current[activeStart];
    const firstActiveEl = firstActivePanel ? thumbWrapRefs.current.get(firstActivePanel.id) : null;
    if (!firstActiveEl || !stackRef.current) return;
    hasFramedWorkAreaRef.current = true;
    const zoom = sheetZoomRef.current;
    const sRect = stackRef.current.getBoundingClientRect();
    const tRect = firstActiveEl.getBoundingClientRect();
    const relY = (tRect.top - sRect.top) / Math.max(0.1, zoom);
    const desiredY = 20 - relY * zoom;
    const clamped = clampSheetPan(sheetPanRef.current.x, desiredY, zoom);
    sheetPanRef.current = clamped;
    setSheetPan(clamped);
  }, [placedByPage, activeStart, clampSheetPan]);
  // Softly glide-center a thumbnail VERTICALLY if it sits near the top/bottom edge of the viewport
  // (never auto-pan horizontally so the user keeps the left script column visible while clicking far-right thumbs!)
  const softCenterPanelIfNearEdge = useCallback(
    (panelIndex: number) => {
      const vp = viewportRef.current;
      const targetPanel = panelsRef.current[panelIndex];
      if (!vp || !targetPanel) return;
      const thumbEl = thumbWrapRefs.current.get(targetPanel.id);
      if (!thumbEl) return;
      const vpRect = vp.getBoundingClientRect();
      const tRect = thumbEl.getBoundingClientRect();
      const edgePadY = Math.min(115, vpRect.height * 0.22);

      const nearTopOrBottom =
        tRect.top < vpRect.top + edgePadY || tRect.bottom > vpRect.bottom - edgePadY;

      if (!nearTopOrBottom) return;

      const cur = sheetPanRef.current;
      const tMidY = tRect.top + tRect.height * 0.5;
      const vpMidY = vpRect.top + vpRect.height * 0.5;

      glideSheetPanTo(cur.x, cur.y + (vpMidY - tMidY));
    },
    [glideSheetPanTo]
  );

  // Softly glide-center any clicked/highlighted thumbnail that sits near the edge of the viewport
  // (skip while actively mid-stroke so the sheet never moves underneath your pen!)
  useEffect(() => {
    if (activeScreenPointsRef.current || isErasingRef.current) return;
    softCenterPanelIfNearEdge(currentIndex);
  }, [currentIndex, panels, softCenterPanelIfNearEdge]);

  const registerWrapRef = useCallback((panelId: string, node: HTMLDivElement | null) => {
    if (node) thumbWrapRefs.current.set(panelId, node);
    else thumbWrapRefs.current.delete(panelId);
  }, []);

  const activeDrawTool:
    | 'pen'
    | 'charcoal'
    | 'lasso-fill'
    | 'gradient-lasso'
    | 'paint-bucket'
    | 'eraser'
    | 'select'
    | 'pan' =
    tool === 'charcoal' ||
    tool === 'lasso-fill' ||
    tool === 'gradient-lasso' ||
    tool === 'paint-bucket' ||
    tool === 'eraser' ||
    tool === 'select' ||
    tool === 'pan'
      ? tool
      : 'pen';

  const getThumbCanvasRect = useCallback((panelId: string): DOMRect | null => {
    const wrap = thumbWrapRefs.current.get(panelId);
    if (!wrap) return null;
    const canvasEl = wrap.querySelector('canvas');
    const rect = (canvasEl || wrap).getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? rect : null;
  }, []);

  const findPanelAtClient = useCallback(
    (clientX: number, clientY: number) => {
      const list = panelsRef.current;
      for (let i = 0; i < list.length; i++) {
        const panel = list[i];
        const rect = getThumbCanvasRect(panel.id);
        if (!rect) continue;
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          return { panel, index: i, rect };
        }
      }
      return null;
    },
    [getThumbCanvasRect]
  );

  const renderOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const cRect = canvas.getBoundingClientRect();
    const w = Math.max(1, cRect.width);
    const h = Math.max(1, cRect.height);
    const targetW = Math.max(1, Math.round(w * dpr));
    const targetH = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(canvas.width / w, canvas.height / h);
    ctx.clearRect(0, 0, w, h);
    ctx.translate(-cRect.left, -cRect.top);

    const frame = getFrameBounds(aspectRatio);

    // 1. Live ghost of lasso-selected vectors being dragged (within or across thumbnails)
    const drag = draggingVectorsRef.current;
    if (drag && drag.selectedElements.length > 0) {
      const sdx = drag.currClientX - drag.startClientX;
      const sdy = drag.currClientY - drag.startClientY;
      const sx = drag.sourceRect.width / frame.width;
      const sy = drag.sourceRect.height / frame.height;

      ctx.save();
      ctx.translate(
        drag.sourceRect.left + sdx - frame.left * sx,
        drag.sourceRect.top + sdy - frame.top * sy
      );
      ctx.scale(sx, sy);
      drawVectorElements(ctx, drag.selectedElements, { alpha: 0.85 });
      const b = getElementsBoundingBox(drag.selectedElements);
      if (b) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(1.5 / Math.max(0.05, sx), 6);
        ctx.setLineDash([12 / Math.max(0.05, sx), 8 / Math.max(0.05, sx)]);
        ctx.strokeRect(b.minX - 10, b.minY - 10, b.maxX - b.minX + 20, b.maxY - b.minY + 20);
      }
      ctx.restore();
    } else if (vectorSelRef.current) {
      // 2. Persistent dashed selection box around ALL Lasso-selected vectors (thumbnails + script markup!)
      const sel = vectorSelRef.current;
      let sMinX = Infinity;
      let sMinY = Infinity;
      let sMaxX = -Infinity;
      let sMaxY = -Infinity;

      const thumbMap =
        sel.thumbGroups || (sel.ids.size > 0 && sel.panelId ? { [sel.panelId]: sel.ids } : {});
      for (const [pid, idSet] of Object.entries(thumbMap)) {
        if (idSet.size === 0) continue;
        const selPanel = panelsRef.current.find((p) => p.id === pid);
        const rect = getThumbCanvasRect(pid);
        if (!selPanel || !rect) continue;
        const picked = getAllVisibleThumbElements(selPanel).filter((el) => idSet.has(el.id));
        const b = getElementsBoundingBox(picked);
        if (!b) continue;
        const x1 = rect.left + ((b.minX - frame.left) / frame.width) * rect.width;
        const y1 = rect.top + ((b.minY - frame.top) / frame.height) * rect.height;
        const x2 = rect.left + ((b.maxX - frame.left) / frame.width) * rect.width;
        const y2 = rect.top + ((b.maxY - frame.top) / frame.height) * rect.height;
        if (x1 < sMinX) sMinX = x1;
        if (y1 < sMinY) sMinY = y1;
        if (x2 > sMaxX) sMaxX = x2;
        if (y2 > sMaxY) sMaxY = y2;
      }

      if (sel.markupGroups) {
        const z = Math.max(0.2, sheetZoomRef.current);
        for (const [pid, idSet] of Object.entries(sel.markupGroups)) {
          if (idSet.size === 0) continue;
          const selPanel = panelsRef.current.find((p) => p.id === pid);
          const anchorEl = sentenceRefs.current.get(pid);
          if (!selPanel?.scriptMarkupElements || !anchorEl || !anchorEl.isConnected) continue;
          const aRect = anchorEl.getBoundingClientRect();
          const picked = selPanel.scriptMarkupElements.filter((el) => idSet.has(el.id));
          const b = getElementsBoundingBox(picked);
          if (!b) continue;
          const x1 = aRect.left + b.minX * z;
          const y1 = aRect.top + b.minY * z;
          const x2 = aRect.left + b.maxX * z;
          const y2 = aRect.top + b.maxY * z;
          if (x1 < sMinX) sMinX = x1;
          if (y1 < sMinY) sMinY = y1;
          if (x2 > sMaxX) sMaxX = x2;
          if (y2 > sMaxY) sMaxY = y2;
        }
      }

      if (Number.isFinite(sMinX) && Number.isFinite(sMinY)) {
        ctx.save();
        ctx.fillStyle = 'rgba(56, 189, 248, 0.11)';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.fillRect(sMinX - 5, sMinY - 5, sMaxX - sMinX + 10, sMaxY - sMinY + 10);
        ctx.strokeRect(sMinX - 5, sMinY - 5, sMaxX - sMinX + 10, sMaxY - sMinY + 10);
        ctx.restore();
      }
    }

    const pts = activeScreenPointsRef.current;
    if (!pts || pts.length === 0) {
      ctx.restore();
      return;
    }

    const isMarkupStroke = activeStrokeIsScriptMarkupRef.current;
    const firstId = thumbWrapRefs.current.keys().next().value as string | undefined;
    const sampleRect = firstId ? getThumbCanvasRect(firstId) : null;
    const approxScale = isMarkupStroke
      ? SCRIPT_MARKUP_BRUSH_SCALE * sheetZoomRef.current
      : sampleRect
      ? sampleRect.width / frame.width
      : (boxWidth * sheetZoomRef.current) / frame.width;
    const thumbStrokeBoost = isMarkupStroke
      ? 0
      : boxWidth < 130
      ? 2.0
      : boxWidth < 180
      ? 1.2
      : 0.4;

    if (activeDrawTool === 'pen' || activeDrawTool === 'charcoal') {
      // Match the exact Laplacian smoothing passes applied on commit so strokes NEVER jump on pointerUp!
      let previewPts: VectorPoint[] = pts.map((p) => ({
        x: p.clientX,
        y: p.clientY,
        pressure: p.pressure,
        ...(p.opacity !== undefined ? { opacity: p.opacity } : {}),
      }));
      if (smoothing > 0 && previewPts.length >= 3) {
        const passes = Math.max(1, Math.round(smoothing * 1.2));
        const weight = Math.min(0.45, 0.16 + smoothing * 0.025);
        for (let pass = 0; pass < passes; pass++) {
          const next: VectorPoint[] = [previewPts[0]];
          for (let i = 1; i < previewPts.length - 1; i++) {
            const prev = previewPts[i - 1];
            const p = previewPts[i];
            const nxt = previewPts[i + 1];
            next.push({
              x: p.x + ((prev.x + nxt.x) * 0.5 - p.x) * weight,
              y: p.y + ((prev.y + nxt.y) * 0.5 - p.y) * weight,
              pressure: p.pressure + ((prev.pressure + nxt.pressure) * 0.5 - p.pressure) * weight,
            });
          }
          next.push(previewPts[previewPts.length - 1]);
          previewPts = next;
        }
      }

      const previewStroke: VectorStroke = {
        id: 'preview',
        kind: 'stroke',
        brushType: activeDrawTool === 'charcoal' ? 'charcoal' : 'pen',
        color,
        size: Math.max(0.8, (brushSize + thumbStrokeBoost) * approxScale),
        minSize:
          brushMinSize !== undefined
            ? Math.max(0.4, (brushMinSize + thumbStrokeBoost) * approxScale)
            : undefined,
        maxSize:
          brushMaxSize !== undefined
            ? Math.max(1.2, (brushMaxSize + thumbStrokeBoost) * approxScale)
            : undefined,
        pressureEnabled,
        points: previewPts,
      };
      ctx.save();
      if (effectiveLayer === 'sketch') {
        ctx.globalAlpha = Math.max(0.05, Math.min(1, sketchLayerOpacity));
      }
      drawVectorStroke(ctx, previewStroke);
      ctx.restore();
    } else if (
      (activeDrawTool === 'lasso-fill' || activeDrawTool === 'gradient-lasso') &&
      pts.length > 1
    ) {
      const polyPts = pts.map((p) => ({ x: p.clientX, y: p.clientY }));
      let gradientSpec: VectorFill['gradient'] = undefined;
      if (activeDrawTool === 'gradient-lasso') {
        const p0 = polyPts[0];
        let far = polyPts[Math.floor(polyPts.length / 2)] || p0;
        let maxD = 0;
        for (const q of polyPts) {
          const d = Math.hypot(q.x - p0.x, q.y - p0.y);
          if (d > maxD) {
            maxD = d;
            far = q;
          }
        }
        gradientSpec = {
          x1: p0.x,
          y1: p0.y,
          x2: far.x,
          y2: far.y,
          endColor: gradientEndColor || undefined,
        };
      }
      if (polyPts.length >= 3) {
        ctx.save();
        if (effectiveLayer === 'sketch') {
          ctx.globalAlpha = Math.max(0.05, Math.min(1, sketchLayerOpacity));
        }
        drawVectorFill(ctx, {
          id: 'preview-fill',
          kind: 'fill',
          points: polyPts,
          color,
          opacity: fillOpacity,
          gradient: gradientSpec,
        });
        ctx.restore();
      }
    } else if (activeDrawTool === 'select' && pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(pts[0].clientX, pts[0].clientY);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].clientX, pts[i].clientY);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
    }

    ctx.restore();
  }, [
    aspectRatio,
    boxWidth,
    activeDrawTool,
    color,
    fillOpacity,
    brushSize,
    brushMinSize,
    brushMaxSize,
    pressureEnabled,
    smoothing,
    gradientEndColor,
    effectiveLayer,
    sketchLayerOpacity,
    getAllVisibleThumbElements,
    getThumbCanvasRect,
  ]);

  useEffect(() => {
    renderOverlay();
  }, [renderOverlay, vectorSel, panels, sheetPan, sheetZoom, placedByPage]);

    const eraseAtClientPoint = useCallback(
    (clientX: number, clientY: number, shiftHeld = false) => {
      if (activeStrokeIsScriptMarkupRef.current && onUpdateScriptMarkup) {
        eraseScriptMarkupAtClient(
          panelsRef.current,
          sentenceRefs.current,
          clientX,
          clientY,
          sheetZoomRef.current,
          onUpdateScriptMarkup
        );
        return;
      }
      const getEraseCategory = (el: VectorElement): 'line' | 'fill' | 'gradient' => {
        if (el.kind === 'stroke') return 'line';
        return el.gradient ? 'gradient' : 'fill';
      };
      const hit = findPanelAtClient(clientX, clientY);
      if (!hit) return;
      const frame = getFrameBounds(aspectRatio);
      const wx = frame.left + ((clientX - hit.rect.left) / hit.rect.width) * frame.width;
      const wy = frame.top + ((clientY - hit.rect.top) / hit.rect.height) * frame.height;
      const scale = hit.rect.width / frame.width;
      const hitTol = Math.max(14, 14 / Math.max(0.05, scale));
      const latestPanel = panelsRef.current.find((p) => p.id === hit.panel.id);
      if (!latestPanel) return;
      const latestLayerEls = getLayerElements(latestPanel);
      const lockedType = shiftHeld ? shiftEraseFilterRef.current : null;
      const candidates = lockedType
        ? latestLayerEls.filter((item) => getEraseCategory(item) === lockedType)
        : latestLayerEls;
      const hitId = hitTestVectorElement(candidates, wx, wy, hitTol);
      if (hitId) {
        if (shiftHeld && shiftEraseFilterRef.current === null) {
          const hitEl = candidates.find((item) => item.id === hitId);
          if (hitEl) shiftEraseFilterRef.current = getEraseCategory(hitEl);
        }
        onBatchUpdatePanels([
          {
            panelId: latestPanel.id,
            elements: latestLayerEls.filter((e) => e.id !== hitId),
          },
        ]);
      }
    },
    [aspectRatio, findPanelAtClient, getLayerElements, onBatchUpdatePanels, onUpdateScriptMarkup]
  );

  // Unified pointer handlers on the entire 11×17 viewport:
  // - 2-finger pinch-zoom locks the exact world point under the initial midpoint (ZERO center drift!)
  // - Spacebar / Middle-click / Right-click / Hand tool / Left-script drag pans in 2D
  // - Left-click on right margin draws continuously across thumbnails (auto-highlighting words on left!)
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    cancelPanGlide();
    if (e.pointerType === 'touch') {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const count = touchesRef.current.size;
      if (count === 1) {
        pinchRef.current = {
          maxFingers: 1,
          startTime: performance.now(),
          moved: false,
          active: false,
          startDist: 1,
          startZoom: sheetZoomRef.current,
          worldAnchorX: 0,
          worldAnchorY: 0,
          lastPanX: sheetPanRef.current.x,
          lastPanY: sheetPanRef.current.y,
          lastPanTime: performance.now(),
          vx: 0,
          vy: 0,
        };
      } else {
        pinchRef.current.maxFingers = Math.max(pinchRef.current.maxFingers, count);
        activeScreenPointsRef.current = null;
        isErasingRef.current = false;
        panDragRef.current = null;
        draggingVectorsRef.current = null;
        if (rowDragRef.current) {
          if (rowDragRef.current.holdTimer !== null) window.clearTimeout(rowDragRef.current.holdTimer);
          rowDragRef.current = null;
          setRowDragUi(null);
        }
        if (count === 2 && viewportRef.current) {
          const pts = Array.from(touchesRef.current.values());
          const rect = viewportRef.current.getBoundingClientRect();
          const midX = (pts[0].x + pts[1].x) * 0.5;
          const midY = (pts[0].y + pts[1].y) * 0.5;
          const startDist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
          const startZ = sheetZoomRef.current;
          const startPan = sheetPanRef.current;
          pinchRef.current.active = true;
          pinchRef.current.startDist = startDist;
          pinchRef.current.startZoom = startZ;
          // Lock the exact sheet-world point directly beneath the midpoint of the two fingers!
          pinchRef.current.worldAnchorX = (midX - rect.left - startPan.x) / startZ;
          pinchRef.current.worldAnchorY = (midY - rect.top - startPan.y) / startZ;
          pinchRef.current.lastPanX = startPan.x;
          pinchRef.current.lastPanY = startPan.y;
          pinchRef.current.lastPanTime = performance.now();
          pinchRef.current.vx = 0;
          pinchRef.current.vy = 0;
        }
        renderOverlay();
        return;
      }
    }

    const startHit = findPanelAtClient(e.clientX, e.clientY);

    // Alt + Left-Drag on any thumbnail immediately pops it out to drag to the previous or next row!
    if (e.button === 0 && e.altKey && startHit) {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      const curRow = placedRowByPanelIdRef.current.get(startHit.panel.id) ?? 0;
      rowDragRef.current = {
        panelId: startHit.panel.id,
        panelIdx: startHit.index,
        startClientX: e.clientX,
        startClientY: e.clientY,
        currentRowIdx: curRow,
        active: true,
        holdTimer: null,
        dir: 0,
      };
      onSelectPanel(startHit.index);
      setRowDragUi({
        panelId: startHit.panel.id,
        clientX: e.clientX,
        clientY: e.clientY,
        dir: 0,
      });
      return;
    }

    if (e.button === 1 || e.button === 2 || spaceHeldRef.current || activeDrawTool === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: sheetPanRef.current.x,
        startPanY: sheetPanRef.current.y,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        lastTime: performance.now(),
        vx: 0,
        vy: 0,
        moved: false,
      };
      // In Hand/Pan tool, press-and-hold on a thumbnail (~0.38s) pops it out to drag up/down a row
      if (e.button === 0 && !spaceHeldRef.current && activeDrawTool === 'pan' && startHit) {
        const panelId = startHit.panel.id;
        const panelIdx = startHit.index;
        const startX = e.clientX;
        const startY = e.clientY;
        const curRow = placedRowByPanelIdRef.current.get(panelId) ?? 0;
        const timerId = window.setTimeout(() => {
          if (!rowDragRef.current || rowDragRef.current.panelId !== panelId) return;
          panDragRef.current = null;
          rowDragRef.current.active = true;
          rowDragRef.current.holdTimer = null;
          onSelectPanel(panelIdx);
          setRowDragUi({ panelId, clientX: startX, clientY: startY, dir: 0 });
        }, 380);
        rowDragRef.current = {
          panelId,
          panelIdx,
          startClientX: startX,
          startClientY: startY,
          currentRowIdx: curRow,
          active: false,
          holdTimer: timerId,
          dir: 0,
        };
      }
      return;
    }

    if (e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    const isInMargin = Boolean(target?.closest('[data-script-margin-col="true"]'));

    // Shift+Click or Ctrl/Cmd+Click on any thumbnail selects / adds to Shot Group selection (even when Pen is active!)
    if (startHit && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      applyThumbSelection(startHit.index, e.shiftKey, e.ctrlKey || e.metaKey);
      softCenterPanelIfNearEdge(startHit.index);
      return;
    }

    const isInScriptCol = Boolean(target?.closest('[data-script-text-col="true"]'));
    // In Script Markup mode, fingers (touch) ALWAYS pan/scroll with inertia; Apple Pencil & mouse draw markup
    const fingerScrollInMarkup = scriptMarkupMode && e.pointerType === 'touch';
    const wantsScriptMarkup =
      !fingerScrollInMarkup &&
      Boolean(onUpdateScriptMarkup) &&
      (isInScriptCol || (scriptMarkupMode && !startHit)) &&
      (scriptMarkupMode || e.pointerType === 'pen') &&
      (activeDrawTool === 'pen' ||
        activeDrawTool === 'charcoal' ||
        activeDrawTool === 'eraser' ||
        activeDrawTool === 'lasso-fill' ||
        activeDrawTool === 'gradient-lasso');

    if (
      fingerScrollInMarkup ||
      (!isInMargin && !startHit && !wantsScriptMarkup && activeDrawTool !== 'select')
    ) {
      activeStrokeIsScriptMarkupRef.current = false;
      if (vectorSelRef.current) setVectorSel(null);
      panDragRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: sheetPanRef.current.x,
        startPanY: sheetPanRef.current.y,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        lastTime: performance.now(),
        vx: 0,
        vy: 0,
        moved: false,
      };
      return;
    }

    activeStrokeIsScriptMarkupRef.current = wantsScriptMarkup;

    // Lasso Select tool: if clicking inside an existing vector selection box, drag-move those vectors (same or cross-panel!)
    if (activeDrawTool === 'select' && vectorSelRef.current && vectorSelRef.current.ids.size > 0) {
      const sel = vectorSelRef.current;
      const selPanel = panelsRef.current.find((p) => p.id === sel.panelId);
      const rect = getThumbCanvasRect(sel.panelId);
      if (selPanel && rect) {
        const picked = getLayerElements(selPanel).filter((el) => sel.ids.has(el.id));
        const b = getElementsBoundingBox(picked);
        if (b) {
          const frame = getFrameBounds(aspectRatio);
          const x1 = rect.left + ((b.minX - frame.left) / frame.width) * rect.width - 8;
          const y1 = rect.top + ((b.minY - frame.top) / frame.height) * rect.height - 8;
          const x2 = rect.left + ((b.maxX - frame.left) / frame.width) * rect.width + 8;
          const y2 = rect.top + ((b.maxY - frame.top) / frame.height) * rect.height + 8;
          if (e.clientX >= x1 && e.clientX <= x2 && e.clientY >= y1 && e.clientY <= y2) {
            e.currentTarget.setPointerCapture(e.pointerId);
            draggingVectorsRef.current = {
              sourcePanelId: sel.panelId,
              selectedIds: new Set(sel.ids),
              selectedElements: picked,
              startClientX: e.clientX,
              startClientY: e.clientY,
              currClientX: e.clientX,
              currClientY: e.clientY,
              sourceRect: rect,
            };
            renderOverlay();
            return;
          }
        }
      }
    }

    if (vectorSelRef.current) {
      setVectorSel(null);
    }

    if (startHit) {
      if (selectedIndices.size > 0) setSelectedIndices(new Set());
      lastSelectAnchorRef.current = startHit.index;
      onSelectPanel(startHit.index);
    }

    if (activeDrawTool === 'paint-bucket') {
      if (!startHit) return;
      const frame = getFrameBounds(aspectRatio);
      const wx =
        frame.left + ((e.clientX - startHit.rect.left) / startHit.rect.width) * frame.width;
      const wy =
        frame.top + ((e.clientY - startHit.rect.top) / startHit.rect.height) * frame.height;
      const latestPanel = panelsRef.current.find((p) => p.id === startHit.panel.id);
      if (!latestPanel) return;
      const allBoundaryEls: VectorElement[] = [
        ...(latestPanel.backgroundElements || []),
        ...latestPanel.elements,
      ];
      const fillEl = computeVectorPaintBucketFill(
        allBoundaryEls,
        aspectRatio,
        wx,
        wy,
        color,
        fillOpacity,
        uuidv4(),
        paintBucketGapSensitivity
      );
      if (fillEl) {
        const layerEls = getLayerElements(latestPanel);
        onBatchUpdatePanels([
          {
            panelId: latestPanel.id,
            elements: [...layerEls, fillEl],
          },
        ]);
      }
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);

    if (activeDrawTool === 'eraser') {
      isErasingRef.current = true;
      shiftEraseFilterRef.current = null;
      eraseAtClientPoint(e.clientX, e.clientY, e.shiftKey);
      return;
    }

    const rawP = e.pointerType === 'pen' ? Math.max(0.05, Math.min(1, e.pressure || 0.5)) : 0.65;
    const mappedP = pressureEnabled ? evaluatePressureCurve(rawP, pressureCurve) : 0.5;
    const mappedOp =
      pressureEnabled && opacityPressureCurve
        ? evaluatePressureCurve(rawP, opacityPressureCurve)
        : undefined;
    activeScreenPointsRef.current = [
      {
        clientX: e.clientX,
        clientY: e.clientY,
        pressure: mappedP,
        ...(mappedOp !== undefined && mappedOp < 0.995 ? { opacity: mappedOp } : {}),
      },
    ];
    renderOverlay();
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // Locked-anchor 2-finger pinch-zoom & pan: the world point under the initial midpoint NEVER drifts!
    if (e.pointerType === 'touch') {
      if (touchesRef.current.has(e.pointerId)) {
        touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (touchesRef.current.size === 2) {
        const pts = Array.from(touchesRef.current.values());
        const g = pinchRef.current;
        const vp = viewportRef.current;
        if (vp && g.active) {
          const rect = vp.getBoundingClientRect();
          const currDist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
          const currMidX = (pts[0].x + pts[1].x) * 0.5;
          const currMidY = (pts[0].y + pts[1].y) * 0.5;

          const nextZ = Math.max(0.3, Math.min(4.2, g.startZoom * (currDist / g.startDist)));
          const nextPan = {
            x: currMidX - rect.left - g.worldAnchorX * nextZ,
            y: currMidY - rect.top - g.worldAnchorY * nextZ,
          };

          if (
            Math.abs(nextZ - sheetZoomRef.current) > 0.002 ||
            Math.hypot(nextPan.x - sheetPanRef.current.x, nextPan.y - sheetPanRef.current.y) > 1.5
          ) {
            g.moved = true;
          }

          const now = performance.now();
          const dt = now - g.lastPanTime;
          if (dt >= 4) {
            const instVx = (nextPan.x - g.lastPanX) / dt;
            const instVy = (nextPan.y - g.lastPanY) / dt;
            g.vx = g.vx * 0.35 + instVx * 0.65;
            g.vy = g.vy * 0.35 + instVy * 0.65;
            g.lastPanX = nextPan.x;
            g.lastPanY = nextPan.y;
            g.lastPanTime = now;
          }

          sheetZoomRef.current = nextZ;
          sheetPanRef.current = nextPan;
          setSheetZoom(nextZ);
          setSheetPan(nextPan);
        }
        return;
      }
      if (touchesRef.current.size > 2) return;
    }

    if (rowDragRef.current) {
      if (rowDragRef.current.active) {
        const dy = e.clientY - rowDragRef.current.startClientY;
        const dir: -1 | 0 | 1 = dy <= -20 ? -1 : dy >= 20 ? 1 : 0;
        rowDragRef.current.dir = dir;
        setRowDragUi({
          panelId: rowDragRef.current.panelId,
          clientX: e.clientX,
          clientY: e.clientY,
          dir,
        });
        return;
      }
      if (
        Math.hypot(
          e.clientX - rowDragRef.current.startClientX,
          e.clientY - rowDragRef.current.startClientY
        ) >= 6
      ) {
        if (rowDragRef.current.holdTimer !== null) {
          window.clearTimeout(rowDragRef.current.holdTimer);
        }
        rowDragRef.current = null;
      }
    }

    if (draggingVectorsRef.current) {
      draggingVectorsRef.current.currClientX = e.clientX;
      draggingVectorsRef.current.currClientY = e.clientY;
      renderOverlay();
      return;
    }

    if (panDragRef.current) {
      const pd = panDragRef.current;
      const dx = e.clientX - pd.startClientX;
      const dy = e.clientY - pd.startClientY;
      if (!pd.moved && Math.hypot(dx, dy) >= 5) {
        pd.moved = true;
      }
      if (pd.moved) {
        const now = performance.now();
        const dt = now - pd.lastTime;
        if (dt >= 4) {
          const instVx = (e.clientX - pd.lastClientX) / dt;
          const instVy = (e.clientY - pd.lastClientY) / dt;
          pd.vx = pd.vx * 0.35 + instVx * 0.65;
          pd.vy = pd.vy * 0.35 + instVy * 0.65;
          pd.lastClientX = e.clientX;
          pd.lastClientY = e.clientY;
          pd.lastTime = now;
        }
        const nextPan = clampSheetPan(
          pd.startPanX + dx,
          pd.startPanY + dy,
          sheetZoomRef.current
        );
        sheetPanRef.current = nextPan;
        setSheetPan(nextPan);
      }
      return;
    }

    if (isErasingRef.current) {
      eraseAtClientPoint(e.clientX, e.clientY, e.shiftKey);
      return;
    }

    if (!activeScreenPointsRef.current) return;
    const nativeEvent = e.nativeEvent as PointerEvent;
    const events =
      typeof nativeEvent.getCoalescedEvents === 'function'
        ? nativeEvent.getCoalescedEvents()
        : [nativeEvent];
    const list = events.length > 0 ? events : [nativeEvent];

    for (const ev of list) {
      const pts = activeScreenPointsRef.current;
      const last = pts[pts.length - 1];
      if (ev.clientX === 0 && ev.clientY === 0 && last && Math.hypot(last.clientX, last.clientY) > 20) {
        continue;
      }
      if (!last || Math.hypot(ev.clientX - last.clientX, ev.clientY - last.clientY) >= 0.75) {
        const rawP =
          ev.pointerType === 'pen' ? Math.max(0.05, Math.min(1, ev.pressure || 0.5)) : 0.65;
        const mappedP = pressureEnabled ? evaluatePressureCurve(rawP, pressureCurve) : 0.5;
        const mappedOp =
          pressureEnabled && opacityPressureCurve
            ? evaluatePressureCurve(rawP, opacityPressureCurve)
            : undefined;
        pts.push({
          clientX: ev.clientX,
          clientY: ev.clientY,
          pressure: mappedP,
          ...(mappedOp !== undefined && mappedOp < 0.995 ? { opacity: mappedOp } : {}),
        });
      }
    }
    renderOverlay();
  };

  const handleViewportPointerUp = (e?: React.PointerEvent<HTMLDivElement>) => {
    if (e && e.pointerType === 'touch') {
      touchesRef.current.delete(e.pointerId);
      if (touchesRef.current.size < 2) {
        pinchRef.current.active = false;
      }
      if (touchesRef.current.size === 0) {
        const g = pinchRef.current;
        const elapsed = performance.now() - g.startTime;
        if (!g.moved && elapsed < 360) {
          if (g.maxFingers === 2) onUndo();
          else if (g.maxFingers === 3) onRedo();
        }
        const wasMulti = g.maxFingers >= 2;
        pinchRef.current.maxFingers = 0;
        if (wasMulti) {
          // Gently settle within page bounds after pinch completes (zero drift during active pinch!)
          const clamped = clampSheetPan(
            sheetPanRef.current.x,
            sheetPanRef.current.y,
            sheetZoomRef.current
          );
          if (
            Math.hypot(clamped.x - sheetPanRef.current.x, clamped.y - sheetPanRef.current.y) > 1
          ) {
            glideSheetPanTo(clamped.x, clamped.y);
          } else if (g.moved && performance.now() - g.lastPanTime < 90) {
            startPanInertia(g.vx, g.vy);
          }
          activeScreenPointsRef.current = null;
          renderOverlay();
          return;
        }
      } else {
        return;
      }
    }

    if (rowDragRef.current) {
      if (rowDragRef.current.holdTimer !== null) {
        window.clearTimeout(rowDragRef.current.holdTimer);
      }
      const dragInfo = rowDragRef.current;
      rowDragRef.current = null;
      if (dragInfo.active) {
        setRowDragUi(null);
        if (dragInfo.dir !== 0) {
          nudgePanelRow(dragInfo.panelId, dragInfo.dir);
        }
        return;
      }
    }

    if (draggingVectorsRef.current) {
      const drag = draggingVectorsRef.current;
      draggingVectorsRef.current = null;
      const screenDx = drag.currClientX - drag.startClientX;
      const screenDy = drag.currClientY - drag.startClientY;

      if (Math.hypot(screenDx, screenDy) >= 2) {
        const srcPanel = panelsRef.current.find((p) => p.id === drag.sourcePanelId);
        if (srcPanel) {
          const frame = getFrameBounds(aspectRatio);
          const targetHit = findPanelAtClient(drag.currClientX, drag.currClientY);
          const srcLayerEls = getLayerElements(srcPanel);

          if (targetHit && targetHit.panel.id !== drag.sourcePanelId) {
            // Cross-panel vector transfer: remap from source thumb world coords -> target thumb world coords
            const dstPanel = panelsRef.current.find((p) => p.id === targetHit.panel.id);
            if (dstPanel) {
              const sRect = drag.sourceRect;
              const dRect = targetHit.rect;
              const remapPt = (wx: number, wy: number) => {
                const screenX = sRect.left + ((wx - frame.left) / frame.width) * sRect.width + screenDx;
                const screenY = sRect.top + ((wy - frame.top) / frame.height) * sRect.height + screenDy;
                return {
                  x: frame.left + ((screenX - dRect.left) / dRect.width) * frame.width,
                  y: frame.top + ((screenY - dRect.top) / dRect.height) * frame.height,
                };
              };

              const movedEls: VectorElement[] = cloneVectorElements(
                drag.selectedElements,
                () => uuidv4()
              ).map((el) => {
                if (el.kind === 'stroke') {
                  return {
                    ...el,
                    points: el.points.map((pt) => {
                      const mapped = remapPt(pt.x, pt.y);
                      return { x: mapped.x, y: mapped.y, pressure: pt.pressure };
                    }),
                  };
                }
                return {
                  ...el,
                  points: el.points.map((pt) => remapPt(pt.x, pt.y)),
                  polygons: el.polygons
                    ? el.polygons.map((poly) => poly.map((pt) => remapPt(pt.x, pt.y)))
                    : undefined,
                  gradient: el.gradient
                    ? (() => {
                        const g1 = remapPt(el.gradient.x1, el.gradient.y1);
                        const g2 = remapPt(el.gradient.x2, el.gradient.y2);
                        return { ...el.gradient, x1: g1.x, y1: g1.y, x2: g2.x, y2: g2.y };
                      })()
                    : undefined,
                };
              });

              const remainingSrc = srcLayerEls.filter((el) => !drag.selectedIds.has(el.id));
              const dstLayerEls = getLayerElements(dstPanel);
              onBatchUpdatePanels([
                { panelId: srcPanel.id, elements: remainingSrc },
                { panelId: dstPanel.id, elements: [...dstLayerEls, ...movedEls] },
              ]);
              onSelectPanel(targetHit.index);
              setVectorSel({
                panelId: dstPanel.id,
                ids: new Set(movedEls.map((el) => el.id)),
              });
            }
          } else {
            // Same-panel vector move
            const worldDx = (screenDx / drag.sourceRect.width) * frame.width;
            const worldDy = (screenDy / drag.sourceRect.height) * frame.height;
            const updatedEls = srcLayerEls.map((el) => {
              if (!drag.selectedIds.has(el.id)) return el;
              if (el.kind === 'stroke') {
                return {
                  ...el,
                  points: el.points.map((pt) => ({
                    ...pt,
                    x: pt.x + worldDx,
                    y: pt.y + worldDy,
                  })),
                };
              }
              return {
                ...el,
                points: el.points.map((pt) => ({ x: pt.x + worldDx, y: pt.y + worldDy })),
                polygons: el.polygons
                  ? el.polygons.map((poly) =>
                      poly.map((pt) => ({ x: pt.x + worldDx, y: pt.y + worldDy }))
                    )
                  : undefined,
                gradient: el.gradient
                  ? {
                      ...el.gradient,
                      x1: el.gradient.x1 + worldDx,
                      y1: el.gradient.y1 + worldDy,
                      x2: el.gradient.x2 + worldDx,
                      y2: el.gradient.y2 + worldDy,
                    }
                  : undefined,
              };
            });
            onBatchUpdatePanels([{ panelId: srcPanel.id, elements: updatedEls }]);
          }
        }
      }
      renderOverlay();
      return;
    }

    if (panDragRef.current) {
      const pd = panDragRef.current;
      const wasMoved = pd.moved;
      panDragRef.current = null;
      if (wasMoved) {
        // Apply gentle momentum inertia if the finger/pointer was still moving on release
        if (performance.now() - pd.lastTime < 90) {
          startPanInertia(pd.vx, pd.vy);
        }
      } else if (e) {
        const hit = findPanelAtClient(e.clientX, e.clientY);
        if (hit) {
          applyThumbSelection(hit.index, e.shiftKey, e.ctrlKey || e.metaKey);
          softCenterPanelIfNearEdge(hit.index);
        } else if (selectedIndices.size > 0) {
          setSelectedIndices(new Set());
        }
      }
      return;
    }

    if (isErasingRef.current) {
      isErasingRef.current = false;
      shiftEraseFilterRef.current = null;
      activeStrokeIsScriptMarkupRef.current = false;
      return;
    }

    const screenPts = activeScreenPointsRef.current;
    const wasScriptMarkup = activeStrokeIsScriptMarkupRef.current;
    activeScreenPointsRef.current = null;
    activeStrokeIsScriptMarkupRef.current = false;
    renderOverlay();

    if (!screenPts || screenPts.length === 0) return;

    // Commit freehand Script Markup anchored to the nearest script line (moves with text on script updates!)
    if (wasScriptMarkup && onUpdateScriptMarkup) {
      const midPt = screenPts[Math.floor(screenPts.length * 0.5)] || screenPts[0];
      const anchor = findNearestScriptAnchor(sentenceRefs.current, midPt.clientX, midPt.clientY);
      if (anchor) {
        const targetPanel = panelsRef.current.find((p) => p.id === anchor.panelId);
        if (targetPanel) {
          const z = Math.max(0.2, sheetZoomRef.current);
          const localPts: VectorPoint[] = screenPts.map((p) => ({
            x: (p.clientX - anchor.rect.left) / z,
            y: (p.clientY - anchor.rect.top) / z,
            pressure: p.pressure,
            ...(p.opacity !== undefined ? { opacity: p.opacity } : {}),
          }));
          if (
            (activeDrawTool === 'lasso-fill' || activeDrawTool === 'gradient-lasso') &&
            localPts.length >= 3
          ) {
            const rawPoly = localPts.map((pt) => ({ x: pt.x, y: pt.y }));
            const smoothedPoly = smoothing > 0 ? smoothPolygonPoints(rawPoly, smoothing) : rawPoly;
            let gradientSpec: VectorFill['gradient'] = undefined;
            if (activeDrawTool === 'gradient-lasso') {
              const p0 = smoothedPoly[0];
              let far = smoothedPoly[Math.floor(smoothedPoly.length / 2)] || p0;
              let maxD = 0;
              for (const q of smoothedPoly) {
                const d = Math.hypot(q.x - p0.x, q.y - p0.y);
                if (d > maxD) {
                  maxD = d;
                  far = q;
                }
              }
              gradientSpec = {
                x1: p0.x,
                y1: p0.y,
                x2: far.x,
                y2: far.y,
                endColor: gradientEndColor || undefined,
              };
            }
            const newFill = optimizeVectorElement(
              {
                id: uuidv4(),
                kind: 'fill',
                points: smoothedPoly,
                color,
                opacity: fillOpacity,
                gradient: gradientSpec,
              },
              0.15
            );
            onUpdateScriptMarkup(targetPanel.id, [
              newFill,
              ...(targetPanel.scriptMarkupElements || []),
            ]);
          } else if (activeDrawTool === 'pen' || activeDrawTool === 'charcoal') {
            const finalPts =
              smoothing > 0 ? smoothStrokePoints(localPts, smoothing) : localPts;
            const newStroke = optimizeVectorElement(
              {
                id: uuidv4(),
                kind: 'stroke',
                brushType: activeDrawTool === 'charcoal' ? 'charcoal' : 'pen',
                points: finalPts,
                color,
                size: scaleBrushForScript(brushSize, 1.0),
                minSize: brushMinSize !== undefined ? scaleBrushForScript(brushMinSize, 0.5) : undefined,
                maxSize: brushMaxSize !== undefined ? scaleBrushForScript(brushMaxSize, 1.4) : undefined,
                pressureEnabled,
              },
              0.15
            );
            onUpdateScriptMarkup(targetPanel.id, [
              ...(targetPanel.scriptMarkupElements || []),
              newStroke,
            ]);
          }
        }
      }
      return;
    }

    if (
      screenPts.length <= 2 &&
      Math.hypot(
        screenPts[screenPts.length - 1].clientX - screenPts[0].clientX,
        screenPts[screenPts.length - 1].clientY - screenPts[0].clientY
      ) < 3
    ) {
      const hit = findPanelAtClient(screenPts[0].clientX, screenPts[0].clientY);
      if (hit) {
        onSelectPanel(hit.index);
        softCenterPanelIfNearEdge(hit.index);
        if (activeDrawTool === 'select') {
          const frame = getFrameBounds(aspectRatio);
          const wx =
            frame.left + ((screenPts[0].clientX - hit.rect.left) / hit.rect.width) * frame.width;
          const wy =
            frame.top + ((screenPts[0].clientY - hit.rect.top) / hit.rect.height) * frame.height;
          const scale = hit.rect.width / frame.width;
          const hitTol = Math.max(18, 22 / Math.max(0.05, scale));
          const latestPanel = panelsRef.current.find((p) => p.id === hit.panel.id);
          if (latestPanel) {
            const hitId = hitTestVectorElement(getAllVisibleThumbElements(latestPanel), wx, wy, hitTol);
            if (hitId) {
              const idSet = new Set([hitId]);
              setVectorSel({
                panelId: latestPanel.id,
                ids: idSet,
                thumbGroups: { [latestPanel.id]: idSet },
              });
              return;
            }
          }
          setVectorSel(null);
        }
      } else if (activeDrawTool === 'select') {
        // Check if user tapped a Script Markup stroke on the script side
        const z = Math.max(0.2, sheetZoomRef.current);
        const hitTol = Math.max(12, 16 / z);
        for (const panel of panelsRef.current) {
          if (!panel.scriptMarkupElements || panel.scriptMarkupElements.length === 0) continue;
          const anchorEl = sentenceRefs.current.get(panel.id);
          if (!anchorEl || !anchorEl.isConnected) continue;
          const aRect = anchorEl.getBoundingClientRect();
          const lx = (screenPts[0].clientX - aRect.left) / z;
          const ly = (screenPts[0].clientY - aRect.top) / z;
          const hitId = hitTestVectorElement(panel.scriptMarkupElements, lx, ly, hitTol);
          if (hitId) {
            setVectorSel({
              panelId: '',
              ids: new Set(),
              markupGroups: { [panel.id]: new Set([hitId]) },
            });
            return;
          }
        }
        setVectorSel(null);
      }
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of screenPts) {
      if (p.clientX < minX) minX = p.clientX;
      if (p.clientY < minY) minY = p.clientY;
      if (p.clientX > maxX) maxX = p.clientX;
      if (p.clientY > maxY) maxY = p.clientY;
    }

    const frame = getFrameBounds(aspectRatio);

    // Lasso Select completion: select ANY visible vectors across ALL intersecting thumbnails (all visible layers) AND script markups into one group!
    if (activeDrawTool === 'select') {
      if (screenPts.length >= 2) {
        const allPanels = panelsRef.current;
        const thumbGroups: Record<string, Set<string>> = {};
        const markupGroups: Record<string, Set<string>> = {};
        let primaryPanelId = '';
        let primaryIds = new Set<string>();
        let firstPanelIndex: number | null = null;
        const z = Math.max(0.2, sheetZoomRef.current);

        for (let i = 0; i < allPanels.length; i++) {
          const panel = allPanels[i];

          // 1. Check thumbnail elements across ALL visible layers (Background, Character, Sketch)
          const rect = getThumbCanvasRect(panel.id);
          if (
            rect &&
            maxX >= rect.left - 4 &&
            minX <= rect.right + 4 &&
            maxY >= rect.top - 4 &&
            minY <= rect.bottom + 4
          ) {
            const worldLasso = screenPts.map((p) => ({
              x: frame.left + ((p.clientX - rect.left) / rect.width) * frame.width,
              y: frame.top + ((p.clientY - rect.top) / rect.height) * frame.height,
            }));
            const matched = selectElementsInLasso(getAllVisibleThumbElements(panel), worldLasso);
            if (matched.size > 0) {
              thumbGroups[panel.id] = matched;
              if (!primaryPanelId) {
                primaryPanelId = panel.id;
                primaryIds = matched;
                firstPanelIndex = i;
              }
            }
          }

          // 2. Check script markup elements
          if (panel.scriptMarkupElements && panel.scriptMarkupElements.length > 0) {
            const anchorEl = sentenceRefs.current.get(panel.id);
            if (anchorEl && anchorEl.isConnected) {
              const aRect = anchorEl.getBoundingClientRect();
              const localLasso = screenPts.map((p) => ({
                x: (p.clientX - aRect.left) / z,
                y: (p.clientY - aRect.top) / z,
              }));
              const matchedMarkup = selectElementsInLasso(panel.scriptMarkupElements, localLasso);
              if (matchedMarkup.size > 0) {
                markupGroups[panel.id] = matchedMarkup;
              }
            }
          }
        }

        const hasAny =
          Object.keys(thumbGroups).length > 0 || Object.keys(markupGroups).length > 0;
        if (hasAny) {
          if (firstPanelIndex !== null) onSelectPanel(firstPanelIndex);
          setVectorSel({
            panelId: primaryPanelId,
            ids: primaryIds,
            thumbGroups: Object.keys(thumbGroups).length > 0 ? thumbGroups : undefined,
            markupGroups: Object.keys(markupGroups).length > 0 ? markupGroups : undefined,
          });
        } else {
          setVectorSel(null);
        }
      } else {
        setVectorSel(null);
      }
      return;
    }

    const batchUpdates: { panelId: string; elements: VectorElement[] }[] = [];
    let lastTouchedPanelIndex: number | null = null;

    // Project continuous stroke across EVERY thumbnail canvas it crosses!
    const allPanels = panelsRef.current;
    for (let i = 0; i < allPanels.length; i++) {
      const panel = allPanels[i];
      const rect = getThumbCanvasRect(panel.id);
      if (!rect) continue;

      const pad = 4;
      const intersects =
        maxX >= rect.left - pad &&
        minX <= rect.right + pad &&
        maxY >= rect.top - pad &&
        minY <= rect.bottom + pad;
      if (!intersects) continue;

      lastTouchedPanelIndex = i;

      const mappedPoints: VectorPoint[] = screenPts.map((p) => ({
        x: frame.left + ((p.clientX - rect.left) / rect.width) * frame.width,
        y: frame.top + ((p.clientY - rect.top) / rect.height) * frame.height,
        pressure: p.pressure,
        ...(p.opacity !== undefined ? { opacity: p.opacity } : {}),
      }));

      if (
        (activeDrawTool === 'lasso-fill' || activeDrawTool === 'gradient-lasso') &&
        mappedPoints.length >= 3
      ) {
        const rawPoly = mappedPoints.map((pt) => ({ x: pt.x, y: pt.y }));
        const smoothedPoly = smoothing > 0 ? smoothPolygonPoints(rawPoly, smoothing) : rawPoly;
        let gradientSpec: VectorFill['gradient'] = undefined;
        if (activeDrawTool === 'gradient-lasso') {
          const p0 = smoothedPoly[0];
          let far = smoothedPoly[Math.floor(smoothedPoly.length / 2)] || p0;
          let maxD = 0;
          for (const q of smoothedPoly) {
            const d = Math.hypot(q.x - p0.x, q.y - p0.y);
            if (d > maxD) {
              maxD = d;
              far = q;
            }
          }
          gradientSpec = {
            x1: p0.x,
            y1: p0.y,
            x2: far.x,
            y2: far.y,
            endColor: gradientEndColor || undefined,
          };
        }
        const newFill = optimizeVectorElement({
          id: uuidv4(),
          kind: 'fill',
          points: smoothedPoly,
          color,
          opacity: fillOpacity,
          gradient: gradientSpec,
        });
        batchUpdates.push({
          panelId: panel.id,
          elements: [newFill, ...getLayerElements(panel)],
        });
      } else if (activeDrawTool === 'pen' || activeDrawTool === 'charcoal') {
        const finalPoints =
          smoothing > 0 ? smoothStrokePoints(mappedPoints, smoothing) : mappedPoints;
        const newStroke = optimizeVectorElement({
          id: uuidv4(),
          kind: 'stroke',
          brushType: activeDrawTool === 'charcoal' ? 'charcoal' : 'pen',
          points: finalPoints,
          color,
          size: brushSize,
          minSize: brushMinSize,
          maxSize: brushMaxSize,
          pressureEnabled,
        });
        batchUpdates.push({
          panelId: panel.id,
          elements: [...getLayerElements(panel), newStroke],
        });
      }
    }

    if (batchUpdates.length > 0) {
      onBatchUpdatePanels(batchUpdates);
      if (lastTouchedPanelIndex !== null) {
        onSelectPanel(lastTouchedPanelIndex);
      }
    }
  };

  const nudgeZoom = (factor: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.5;
    const oldZ = sheetZoomRef.current;
    const oldPan = sheetPanRef.current;
    const nextZ = Math.max(0.3, Math.min(4.2, oldZ * factor));
    const worldX = (cx - oldPan.x) / oldZ;
    const worldY = (cy - oldPan.y) / oldZ;
    const nextPan = clampSheetPan(
      cx - worldX * nextZ,
      cy - worldY * nextZ,
      nextZ
    );
    sheetZoomRef.current = nextZ;
    sheetPanRef.current = nextPan;
    setSheetZoom(nextZ);
    setSheetPan(nextPan);
  };

  const highlightedPanel = panels[currentIndex] || null;
  const marginCursor = rowDragUi
    ? 'ns-resize'
    : activeDrawTool === 'pan'
    ? 'grab'
    : activeDrawTool === 'select'
    ? 'default'
    : activeDrawTool === 'eraser'
    ? 'cell'
    : 'crosshair';

  const activeLayerLabel = useMemo(() => {
    if (effectiveLayer === 'background') return 'BG';
    if (effectiveLayer === 'sketch') return 'Sketch';
    return 'Draw';
  }, [effectiveLayer]);

  // Compute unified lighter-grey shot boxes per Sequence page (matches Grid Mode!)
  const shotGroupBoxesByPage = useMemo(() => {
    const out: Record<
      string,
      {
        key: string;
        x: number;
        y: number;
        w: number;
        h: number;
        continuesLeft: boolean;
        continuesRight: boolean;
        inWorkArea: boolean;
        fadeOpacity: number;
      }[]
    > = {};
    const pad = 3.5;

    for (const [pageKey, list] of Object.entries(placedByPage)) {
      const boxes: {
        key: string;
        x: number;
        y: number;
        w: number;
        h: number;
        continuesLeft: boolean;
        continuesRight: boolean;
        inWorkArea: boolean;
        fadeOpacity: number;
      }[] = [];
      let i = 0;
      while (i < list.length) {
        const sid = list[i].panel.shotId;
        if (!sid || !shotNumberById.has(sid)) {
          i++;
          continue;
        }
        let end = i;
        while (end + 1 < list.length && list[end + 1].panel.shotId === sid) {
          end++;
        }
        let segStart = i;
        while (segStart <= end) {
          const rowY = list[segStart].y;
          let segEnd = segStart;
          while (segEnd + 1 <= end && Math.abs(list[segEnd + 1].y - rowY) < 1) {
            segEnd++;
          }
          const first = list[segStart];
          const last = list[segEnd];
          const rowBoxH = (first.w - 2) / Math.max(0.5, aspectRatio) + 2;
          boxes.push({
            key: `shot-${pageKey}-${sid}-${segStart}`,
            x: first.x - pad,
            y: rowY - pad,
            w: last.x + last.w - first.x + pad * 2,
            h: rowBoxH + pad * 2,
            continuesLeft: segStart > i,
            continuesRight: segEnd < end,
            inWorkArea: first.inWorkArea || last.inWorkArea,
            fadeOpacity: Math.max(first.fadeOpacity, last.fadeOpacity),
          });
          segStart = segEnd + 1;
        }
        i = end + 1;
      }
      out[pageKey] = boxes;
    }
    return out;
  }, [placedByPage, aspectRatio, shotNumberById]);

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        padding: '6px 76px 10px 68px',
        boxSizing: 'border-box',
        gap: 8,
      }}
    >
      {/* Compact 11×17 Sheet Controls Strip */}
      <div
        className="ss-panel-bar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '5px 12px',
          borderRadius: 9,
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            background: '#141414',
            borderRadius: 7,
            padding: 2,
            border: '1px solid rgba(255,255,255,0.08)',
            gap: 2,
          }}
        >
          <button
            type="button"
            className="ss-btn"
            style={{ fontSize: 10.5, padding: '2px 7px' }}
            onClick={onExitSheetMode}
            title="Switch to centered Page Editor"
          >
            <FileText size={11} /> Page
          </button>
          <button
            type="button"
            className="ss-btn ss-btn-active"
            style={{ fontSize: 10.5, padding: '2px 8px' }}
            title="Page-Thumbs 11×17 drawing view"
          >
            Page-Thumbs
          </button>
          {onSwitchToRaw && (
            <button
              type="button"
              className="ss-btn"
              style={{ fontSize: 10.5, padding: '2px 7px' }}
              onClick={onSwitchToRaw}
              title="Switch to Raw script text editor"
            >
              <Code2 size={11} /> Raw
            </button>
          )}
        </div>

        {onToggleScriptMarkupMode && (
          <button
            type="button"
            className={`ss-btn ${scriptMarkupMode ? 'ss-btn-active' : ''}`}
            style={{ fontSize: 10.5, padding: '2px 8px' }}
            onClick={onToggleScriptMarkupMode}
            title="Draw / scribble directly on top of the script text (Apple Pencil always marks up automatically)"
          >
            <PenTool size={11} /> Markup
          </button>
        )}

        <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)' }} />

        <button
          type="button"
          className="ss-btn"
          style={{ padding: '3px 7px', fontSize: 11 }}
          disabled={!canUndo}
          onClick={onUndo}
          title="Undo (Ctrl+Z)"
        >
          <Undo2 size={12} />
        </button>
        <button
          type="button"
          className="ss-btn"
          style={{ padding: '3px 7px', fontSize: 11 }}
          disabled={!canRedo}
          onClick={onRedo}
          title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
        >
          <Redo2 size={12} />
        </button>

        {onCopyVectors && (
          <>
            <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)' }} />
            <button
              type="button"
              className="ss-btn"
              style={{ padding: '2px 7px', fontSize: 10.5 }}
              onClick={handleCopyDrawing}
              title={
                vectorSel && vectorSel.ids.size > 0
                  ? 'Copy Lasso-selected strokes (Ctrl+C)'
                  : 'Copy active panel drawing (Ctrl+C)'
              }
            >
              <Copy size={11} /> Copy
            </button>
            <button
              type="button"
              className="ss-btn"
              style={{ padding: '2px 7px', fontSize: 10.5, opacity: hasClipboard ? 1 : 0.45 }}
              disabled={!hasClipboard || !onPasteToPanel}
              onClick={handlePasteDrawing}
              title="Paste copied drawing into active panel (Ctrl+V)"
            >
              <ClipboardPaste size={11} /> Paste
            </button>
          </>
        )}

        {totalSelectedVectorCount > 0 && (
          <>
            <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)' }} />
            <button
              type="button"
              className="ss-btn ss-btn-danger"
              style={{ padding: '2px 8px', fontSize: 10.5, fontWeight: 600 }}
              onClick={handleDeleteSelectedVectors}
              title="Delete Lasso-selected lines (Delete / Backspace)"
            >
              <Trash2 size={11} /> Delete ({totalSelectedVectorCount})
            </button>
            <button
              type="button"
              className="ss-btn"
              style={{ padding: '2px 5px', fontSize: 10 }}
              onClick={() => setVectorSel(null)}
              title="Clear line selection (Esc)"
            >
              <X size={11} />
            </button>
          </>
        )}

        {onAddPanel && (
          <>
            <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)' }} />
            <button
              type="button"
              className="ss-btn"
              style={{ padding: '2px 8px', fontSize: 10.5 }}
              onClick={() => onAddPanel('same-line')}
              title="Add a new panel on the same script line (auto-splits highlighted words)"
            >
              <Plus size={12} /> Panel
            </button>
            <button
              type="button"
              className="ss-btn"
              style={{ padding: '2px 7px', fontSize: 10.5, color: '#bdbdbd' }}
              onClick={() => onAddPanel('blank')}
              title="Add a blank panel after the active panel"
            >
              + Blank
            </button>
            {onDuplicatePanels && (
              <button
                type="button"
                className="ss-btn"
                style={{ padding: '2px 7px', fontSize: 10.5 }}
                onClick={() => {
                  const targets =
                    selectedIndicesArray.length > 0 ? selectedIndicesArray : [currentIndex];
                  onDuplicatePanels(targets);
                  setSelectedIndices(new Set());
                }}
                title="Duplicate active or selected panel(s)"
              >
                <CopyPlus size={11} /> Dup
              </button>
            )}
          </>
        )}

        <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)' }} />

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 10.5,
            color: '#bdbdbd',
          }}
        >
          <span>Cols: {thumbCols}</span>
          <input
            type="range"
            min={5}
            max={9}
            step={1}
            value={thumbCols}
            onChange={(e) => setThumbCols(Number(e.target.value))}
            style={{ width: 72 }}
          />
        </label>

        <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)' }} />

        <button
          type="button"
          className="ss-btn"
          style={{ padding: '3px 6px', fontSize: 11 }}
          onClick={() => nudgeZoom(0.84)}
          title="Zoom Out (Ctrl + Scroll / Pinch)"
        >
          <ZoomOut size={12} />
        </button>
        <span
          className="font-script"
          style={{ fontSize: 10.5, color: '#d4d4d4', minWidth: 38, textAlign: 'center' }}
        >
          {Math.round(sheetZoom * 100)}%
        </span>
        <button
          type="button"
          className="ss-btn"
          style={{ padding: '3px 6px', fontSize: 11 }}
          onClick={() => nudgeZoom(1.19)}
          title="Zoom In (Ctrl + Scroll / Pinch)"
        >
          <ZoomIn size={12} />
        </button>
        <button
          type="button"
          className="ss-btn"
          style={{ padding: '2px 7px', fontSize: 10 }}
          onClick={fitSheetToViewport}
          title="Fit 11×17 sheet to view"
        >
          <RotateCcw size={10} /> Fit
        </button>

        {/* Shot Grouping controls (Shift+Click thumbnails to select a range and Group Shot) */}
        {(selectedIndices.size > 0 || canUngroupSelected) && (
          <>
            <div style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.12)' }} />
            {selectedIndices.size > 0 && (
              <span className="font-script" style={{ fontSize: 10.5, color: '#e5e5e5' }}>
                {selectedIndices.size} selected
              </span>
            )}
            <button
              type="button"
              className={`ss-btn ${canGroupSelected ? 'ss-btn-active' : ''}`}
              style={{ fontSize: 10.5, padding: '2px 7px', opacity: canGroupSelected ? 1 : 0.45 }}
              disabled={!canGroupSelected}
              onClick={() => {
                onGroupShot(selectedIndicesArray);
                setSelectedIndices(new Set());
              }}
              title="Group Shift-selected thumbnails as a single Shot"
            >
              <Link2 size={11} /> Group as Shot
            </button>
            {canUngroupSelected && (
              <button
                type="button"
                className="ss-btn"
                style={{ fontSize: 10.5, padding: '2px 7px' }}
                onClick={() => {
                  const targets =
                    selectedIndicesArray.length > 0 ? selectedIndicesArray : [currentIndex];
                  onUngroupShot(targets);
                  setSelectedIndices(new Set());
                }}
                title="Remove selected thumbnail(s) from their Shot group"
              >
                <Unlink2 size={11} /> Ungroup
              </button>
            )}
            {selectedIndices.size > 0 && (
              <button
                type="button"
                className="ss-btn"
                style={{ fontSize: 10, padding: '2px 5px' }}
                onClick={() => setSelectedIndices(new Set())}
                title="Clear selection (Esc)"
              >
                <X size={11} />
              </button>
            )}
          </>
        )}

        <span
          className="font-script"
          style={{
            fontSize: 10.5,
            color: '#fde047',
            fontWeight: 700,
            padding: '1px 7px',
            borderRadius: 5,
            background: 'rgba(253, 224, 71, 0.12)',
            border: '1px solid rgba(253, 224, 71, 0.3)',
            marginLeft: 'auto',
          }}
        >
          {activeLayerLabel} · Alt+Drag thumb to shift row · Ctrl+C/V copy/paste
        </span>
      </div>

      {/* Continuous Zoomable & Pannable 11×17 Studio Viewport */}
      <div
        ref={viewportRef}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onDoubleClick={(e) => {
          const hit = findPanelAtClient(e.clientX, e.clientY);
          if (hit && activeDrawTool === 'pan') {
            onJumpToPanel(hit.index);
            onClose();
          }
        }}
        style={{
          flex: 1,
          overflow: 'hidden',
          background: '#131313',
          border: '1px solid rgba(255,255,255,0.1)',
          borderRadius: 10,
          position: 'relative',
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
        }}
      >
        {/* Zoomable Stack of Physical 11×17 Sequence Pages (half-thumbnail drop-shadow page breaks + 50% grey SEQ headlines!) */}
        <div
          ref={stackRef}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: SHEET_TOTAL_W,
            transform: `translate3d(${sheetPan.x}px, ${sheetPan.y}px, 0) scale(${sheetZoom})`,
            transformOrigin: '0 0',
            display: 'flex',
            flexDirection: 'column',
            gap: sequencePageGap,
            opacity: entered ? 1 : 0.4,
            transition: 'opacity 180ms ease',
          }}
        >
          {sequencePages.map((page) => {
            const pageThumbs = placedByPage[page.key] || [];
            const pageShotBoxes = shotGroupBoxesByPage[page.key] || [];
            const pageBodyMinH = pageMinHeights[page.key] || 140;
            return (
              <div
                key={page.key}
                style={{
                  width: SHEET_TOTAL_W,
                  background: '#1a1a1a',
                  border: '1px solid rgba(255,255,255,0.11)',
                  borderRadius: 6,
                  boxShadow:
                    '0 14px 30px rgba(0,0,0,0.72), 0 4px 10px rgba(0,0,0,0.52)',
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                {/* Larger 50% grey Sequence Headline at the top of each Sequence page */}
                {page.sequenceCode && (
                  <div
                    className="font-script"
                    style={{
                      padding: '12px 26px 8px',
                      borderBottom: '1px solid rgba(255,255,255,0.07)',
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: 12,
                      opacity: page.fadeOpacity,
                      filter: page.inWorkArea ? 'none' : 'grayscale(1)',
                    }}
                  >
                    <span
                      style={{
                        fontSize: 22,
                        fontWeight: 800,
                        letterSpacing: '0.09em',
                        color: '#808080',
                        lineHeight: 1.1,
                        textTransform: 'uppercase',
                      }}
                    >
                      SEQ {page.sequenceCode}
                    </span>
                  </div>
                )}

                {/* Two-column 11×17 Page Body: Pure Script Left + Horizontally Packed Margin Thumbs Right */}
                <div
                  style={{
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'stretch',
                    minHeight: pageBodyMinH,
                  }}
                >
                  {/* LEFT COLUMN: 100% Pure, Unaltered Screenplay Formatting */}
                  <div
                    data-script-text-col="true"
                    ref={(node) => {
                      if (node) pageLeftColRefs.current.set(page.key, node);
                      else pageLeftColRefs.current.delete(page.key);
                    }}
                    className="font-script"
                    style={{
                      width: SHEET_SCRIPT_COL_W,
                      flexShrink: 0,
                      padding: '18px 56px 24px 26px',
                      boxSizing: 'border-box',
                      position: 'relative',
                      overflow: 'hidden',
                      cursor: scriptMarkupMode ? marginCursor : undefined,
                    }}
                  >
                    {/* Script Markup canvas scoped strictly to the script column so markups NEVER cover the thumbnail panels */}
                    <ScriptMarkupOverlay
                      panels={page.blocks.flatMap((b) => b.sentences.map((s) => s.primaryPanel))}
                      anchorMap={sentenceRefs.current}
                      zoomScale={sheetZoom}
                      layoutKey={`${pageBodyMinH}-${sheetZoom}-${panels.length}`}
                    />
                    {page.blocks.map((block, bIdx) => {
                      const firstPanel = block.sentences[0].primaryPanel;
                      const prevBlock = bIdx > 0 ? page.blocks[bIdx - 1] : null;
                      const inWorkingSection =
                        block.lastPanelIndex >= activeStart && block.firstPanelIndex <= activeEnd;
                      const blockMidIdx =
                        block.lastPanelIndex < activeStart
                          ? block.lastPanelIndex
                          : block.firstPanelIndex > activeEnd
                          ? block.firstPanelIndex
                          : activeStart;
                      const blockFade = computeWorkAreaFade(blockMidIdx, activeStart, activeEnd);
                      const charColor = getCharacterColor(block.character, characterColors);
                      const showCharHeader =
                        block.scriptType === 'dialogue' &&
                        block.character &&
                        (firstPanel.isFirstDialogueLine ||
                          !prevBlock ||
                          prevBlock.scriptType !== 'dialogue' ||
                          prevBlock.character !== block.character);

                      const blockMarginTop =
                        bIdx === 0 ? 0 : block.scriptType === 'slugline' ? 22 : 11;

                      const renderSentencesWithWordHighlight = (isDialogue = false) =>
                        block.sentences.map((sent, sIdx) => {
                          let textToShow = sent.primaryPanel.text;
                          let parenthetical: string | null = null;
                          if (isDialogue) {
                            const m = textToShow.match(/^(\([^)]+\))\s*(.*)$/);
                            if (m) {
                              parenthetical = m[1];
                              textToShow = m[2];
                            }
                          }
                          const matchedAssoc = sent.associatedPanels.find(
                            (ap) => ap.index === currentIndex
                          );
                          const isSentHighlighted = Boolean(matchedAssoc);
                          const parenWordOffset = parenthetical
                            ? parenthetical.trim().split(/\s+/).filter(Boolean).length
                            : 0;
                          const rawRange = matchedAssoc?.panel.highlightRange;
                          const activeRange =
                            rawRange && parenWordOffset > 0
                              ? {
                                  startWord: Math.max(0, rawRange.startWord - parenWordOffset),
                                  endWord: Math.max(0, rawRange.endWord - parenWordOffset),
                                }
                              : rawRange;

                          return (
                            <React.Fragment key={sent.primaryPanel.id}>
                              {parenthetical && (
                                <span
                                  style={{
                                    display: 'block',
                                    marginLeft: '16%',
                                    width: '62%',
                                    fontSize: 12.5,
                                    lineHeight: 1.35,
                                    color: '#a3a3a3',
                                  }}
                                >
                                  {parenthetical}
                                </span>
                              )}
                              <span
                                ref={(node) => {
                                  if (node) sentenceRefs.current.set(sent.primaryPanel.id, node);
                                  else sentenceRefs.current.delete(sent.primaryPanel.id);
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectPanel(sent.primaryIndex);
                                }}
                                style={{ cursor: 'pointer' }}
                              >
                                {renderHighlightedWords(
                                  textToShow,
                                  isSentHighlighted,
                                  activeRange
                                )}
                              </span>
                              {sIdx < block.sentences.length - 1 ? ' ' : ''}
                            </React.Fragment>
                          );
                        });

                      return (
                        <div
                          key={block.key}
                          ref={(node) => {
                            if (node) blockRefs.current.set(block.key, node);
                            else blockRefs.current.delete(block.key);
                          }}
                          style={{
                            marginTop: blockMarginTop,
                            opacity: blockFade.opacity,
                            filter: inWorkingSection ? 'none' : 'grayscale(1)',
                            transition: 'opacity 140ms ease',
                          }}
                        >
                          {block.scriptType === 'slugline' && (
                            <div
                              style={{
                                fontSize: 12.5,
                                lineHeight: 1.35,
                                fontWeight: 700,
                                color: '#fde047',
                                letterSpacing: '0.02em',
                                textTransform: 'uppercase',
                                textDecoration: 'underline',
                                textUnderlineOffset: '3px',
                              }}
                            >
                              {renderSentencesWithWordHighlight(false)}
                            </div>
                          )}

                          {block.scriptType === 'transition' && (
                            <div
                              style={{
                                fontSize: 12.5,
                                lineHeight: 1.35,
                                fontWeight: 700,
                                color: '#d4d4d4',
                                textAlign: 'right',
                                textTransform: 'uppercase',
                              }}
                            >
                              {renderSentencesWithWordHighlight(false)}
                            </div>
                          )}

                          {block.scriptType === 'action' && (
                            <div style={{ fontSize: 12.5, lineHeight: 1.38, color: '#ebebeb' }}>
                              {renderSentencesWithWordHighlight(false)}
                            </div>
                          )}

                          {block.scriptType === 'dialogue' && (
                            <div>
                              {showCharHeader && (
                                <div
                                  style={{
                                    marginLeft: '36%',
                                    fontSize: 12.5,
                                    lineHeight: 1.28,
                                    fontWeight: 700,
                                    color: charColor || '#ebebeb',
                                    textTransform: 'uppercase',
                                  }}
                                >
                                  {block.character}
                                </div>
                              )}
                              <div
                                style={{
                                  marginLeft: '16%',
                                  width: '62%',
                                  fontSize: 12.5,
                                  lineHeight: 1.35,
                                  color: '#f0f0f0',
                                }}
                              >
                                {renderSentencesWithWordHighlight(true)}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* RIGHT COLUMN: Horizontally-packed 5+ column Margin Thumbnails aligned to their associated script lines */}
                  <div
                    data-script-margin-col="true"
                    style={{
                      width: SHEET_MARGIN_COL_W,
                      flexShrink: 0,
                      position: 'relative',
                      borderLeft: '1px solid rgba(255,255,255,0.1)',
                      cursor: marginCursor,
                    }}
                  >
                    {/* Unified lighter-grey Shot Group boxes behind grouped thumbnails */}
                    {pageShotBoxes.map((b) => (
                      <div
                        key={b.key}
                        style={{
                          position: 'absolute',
                          left: b.x,
                          top: b.y,
                          width: b.w,
                          height: b.h,
                          background: '#757575',
                          border: '1px solid rgba(255,255,255,0.16)',
                          borderRadius: `${b.continuesLeft ? 2 : 5}px ${
                            b.continuesRight ? 2 : 5
                          }px ${b.continuesRight ? 2 : 5}px ${b.continuesLeft ? 2 : 5}px`,
                          boxSizing: 'border-box',
                          pointerEvents: 'none',
                          zIndex: 0,
                          opacity: b.fadeOpacity,
                          filter: b.inWorkArea ? 'none' : 'grayscale(1)',
                        }}
                      />
                    ))}
                    {pageThumbs.map((item) => (
                      <MarginThumbBox
                        key={item.panel.id}
                        panel={item.panel}
                        index={item.index}
                        x={item.x}
                        y={item.y}
                        w={item.w}
                        inWorkArea={item.inWorkArea}
                        fadeOpacity={item.fadeOpacity}
                        isHighlighted={highlightedPanel?.id === item.panel.id}
                        isMultiSelected={selectedIndices.has(item.index)}
                        isDraggingRow={rowDragUi?.panelId === item.panel.id}
                        renderWidth={renderThumbWidth}
                        aspectRatio={aspectRatio}
                        canvasBgColor={canvasBgColor}
                        sketchLayerEnabled={sketchLayerEnabled}
                        sketchLayerOpacity={sketchLayerOpacity}
                        registerWrapRef={registerWrapRef}
                      />
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Viewport-aligned transparent overlay canvas for continuous live cross-panel drawing at any zoom */}
      <canvas
        ref={overlayCanvasRef}
        style={{
          position: 'fixed',
          left: 0,
          top: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: 46,
        }}
      />

      {/* Floating pill while manually dragging a thumbnail to the previous or next row */}
      {rowDragUi && (
        <div
          className="font-script"
          style={{
            position: 'fixed',
            left: rowDragUi.clientX + 14,
            top: rowDragUi.clientY - 14,
            zIndex: 60,
            pointerEvents: 'none',
            background: '#222222',
            color: rowDragUi.dir !== 0 ? '#f5f5f5' : '#b5b5b5',
            border: '1px solid rgba(255,255,255,0.22)',
            borderRadius: 6,
            padding: '4px 9px',
            fontSize: 11,
            fontWeight: 700,
            boxShadow: '0 6px 18px rgba(0,0,0,0.65)',
            whiteSpace: 'nowrap',
          }}
        >
          {rowDragUi.dir === -1
            ? '↑ Drop to Previous Row'
            : rowDragUi.dir === 1
            ? '↓ Drop to Next Row'
            : 'Drag ↑ / ↓ to move row'}
        </div>
      )}
    </div>
  );
};
