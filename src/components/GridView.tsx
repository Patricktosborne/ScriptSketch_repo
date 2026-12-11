import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  Brush,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  CopyPlus,
  Eraser,
  GripVertical,
  Lasso,
  Link2,
  Maximize2,
  Paintbrush,
  Pencil,
  PenTool,
  Redo2,
  Trash2,
  Undo2,
  Unlink2,
  X,
} from 'lucide-react';
import {
  getCharacterColor,
  getFrameBounds,
  ProjectPalette,
  StoryboardPanel,
  ToolType,
  VectorElement,
  VectorPoint,
  VectorStroke,
} from '../types';
import {
  cloneVectorElements,
  computeVectorPaintBucketFill,
  drawVectorElements,
  drawVectorStroke,
  getElementsBoundingBox,
  hitTestVectorElement,
  selectElementsInLasso,
  smoothPolygonPoints,
  smoothStrokePoints,
} from '../drawing/vectorRenderer';
import { PanelThumbnail } from './PanelThumbnail';

interface GridViewProps {
  panels: StoryboardPanel[];
  currentIndex: number;
  aspectRatio: number;
  canvasBgColor?: string;
  paintBucketGapSensitivity?: number;
  activeLayer?: 'background' | 'character' | 'sketch';
  sketchLayerEnabled?: boolean;
  sketchLayerOpacity?: number;
  characterColors: Record<string, string>;
  /** Optional active Working Section bounds — restricts Grid View to only load this section of a long script */
  sectionRange?: { startIndex: number; endIndex: number } | null;
  neighborRadius: number;
  onNeighborRadiusChange: (radius: number) => void;
  tool: ToolType;
  onToolChange: (tool: ToolType) => void;
  color: string;
  onColorChange: (color: string) => void;
  brushSize: number;
  onBrushSizeChange: (size: number) => void;
  smoothing: number;
  fillOpacity: number;
  onFillOpacityChange: (opacity: number) => void;
  pressureEnabled: boolean;
  palette: ProjectPalette;
  onBatchUpdatePanels: (updates: { panelId: string; elements: VectorElement[] }[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onCopyVectors: (elements: VectorElement[]) => void;
  onPasteToPanel: (panelId: string) => void;
  hasClipboard: boolean;
  onDuplicatePanels: (panelIndices: number[]) => void;
  onDeletePanelsToBin: (panelIndices: number[]) => void;
  onUpdatePanelScript: (panelId: string, patch: { text: string; character?: string }) => void;
  onGroupShot: (panelIndices: number[]) => void;
  onUngroupShot: (panelIndices: number[]) => void;
  onReorderPanels: (fromIndex: number, toIndex: number) => void;
  onReorderPanelGroup?: (fromIndices: number[], insertBeforeIndex: number) => void;
  onSelectPanel: (index: number) => void;
  onSwapAltPanel?: (panelId: string, altIndex: number) => void;
  onClose: () => void;
}

interface ScreenPoint {
  clientX: number;
  clientY: number;
  pressure: number;
}

export const GridView: React.FC<GridViewProps> = ({
  panels,
  currentIndex,
  aspectRatio,
  canvasBgColor,
  paintBucketGapSensitivity = 4,
  activeLayer = 'character',
  sketchLayerEnabled = false,
  sketchLayerOpacity = 0.35,
  characterColors,
  sectionRange = null,
  neighborRadius,
  onNeighborRadiusChange,
  tool,
  onToolChange,
  color,
  onColorChange,
  brushSize,
  onBrushSizeChange,
  smoothing,
  fillOpacity,
  onFillOpacityChange,
  pressureEnabled,
  palette,
  onBatchUpdatePanels,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onCopyVectors,
  onPasteToPanel,
  hasClipboard,
  onDuplicatePanels,
  onDeletePanelsToBin,
  onUpdatePanelScript,
  onGroupShot,
  onUngroupShot,
  onReorderPanels,
  onReorderPanelGroup,
  onSelectPanel,
  onSwapAltPanel,
  onClose,
}) => {
  const [columns, setColumns] = useState(3);
  const [gridZoom, setGridZoom] = useState(1);
  const gridZoomRef = useRef(1);
  gridZoomRef.current = gridZoom;
  const [collapsedSequences, setCollapsedSequences] = useState<Set<string>>(() => new Set());
  const [collapsedScenes, setCollapsedScenes] = useState<Set<number>>(() => new Set());
  // Selection in Grid View is optional (used for Shift-click / Marquee multi-select actions like Group Shot, Duplicate, Delete)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(() => new Set());
  const lastClickedIndexRef = useRef<number | null>(null);
  const [dragFromIndex, setDragFromIndex] = useState<number | null>(null);
  const [dragGroupIndices, setDragGroupIndices] = useState<Set<number>>(() => new Set());
  const [dragShotLabel, setDragShotLabel] = useState<string | null>(null);
  const [holdingIndices, setHoldingIndices] = useState<Set<number>>(() => new Set());
  const [dropSlot, setDropSlot] = useState<{ index: number; side: 'before' | 'after' } | null>(null);
  const [dragGhostPos, setDragGhostPos] = useState<{ x: number; y: number } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null);
  const panelDragRef = useRef<{
    mode: 'panel' | 'shot';
    fromIndex: number;
    indices: number[];
    shotLabel: string | null;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    active: boolean;
    holdTimer: number | null;
  } | null>(null);
  const [editingPanelId, setEditingPanelId] = useState<string | null>(null);
  const [editTextDraft, setEditTextDraft] = useState('');
  const [editCharDraft, setEditCharDraft] = useState('');
  const [gridVectorSel, setGridVectorSel] = useState<{ panelId: string; ids: Set<string> } | null>(null);
  const draggingVectorsRef = useRef<{
    sourcePanelId: string;
    elements: VectorElement[];
    startClientX: number;
    startClientY: number;
    currClientX: number;
    currClientY: number;
    sourceRect: DOMRect;
  } | null>(null);
  const pointerDownInfoRef = useRef<{
    clientX: number;
    clientY: number;
    panelIndex: number | null;
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    moved: boolean;
  } | null>(null);
  const currentCardRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const scrollAnimRef = useRef<number | null>(null);
  const momentumVelYRef = useRef<number>(0);
  const momentumRafRef = useRef<number | null>(null);
  const glideTargetTopRef = useRef<number | null>(null);
  const glideRafRef = useRef<number | null>(null);
  const isPanScrollingRef = useRef<{ startY: number; lastY: number; lastTime: number } | null>(null);
  const cardRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());
  const hasMountedRef = useRef(false);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const thumbWrapRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Live drawing state for drawing across grid squares
  const activeScreenPointsRef = useRef<ScreenPoint[] | null>(null);
  const isErasingRef = useRef(false);
  const shiftEraseFilterRef = useRef<'line' | 'fill' | 'gradient' | null>(null);
  const gridTouchesRef = useRef<Map<number, { x: number; y: number; startX: number; startY: number }>>(
    new Map()
  );
  const gridGestureRef = useRef<{
    maxFingers: number;
    startTime: number;
    moved: boolean;
    prevDist: number | null;
    prevMidX: number | null;
    prevMidY: number | null;
  }>({ maxFingers: 0, startTime: 0, moved: false, prevDist: null, prevMidX: null, prevMidY: null });
  const panelsRef = useRef(panels);
  panelsRef.current = panels;

  // Active tool in grid mode: pen, charcoal, lasso-fill, paint-bucket, eraser, or select
  const activeDrawTool: 'pen' | 'charcoal' | 'lasso-fill' | 'paint-bucket' | 'eraser' | 'select' =
    tool === 'charcoal' ||
    tool === 'lasso-fill' ||
    tool === 'paint-bucket' ||
    tool === 'eraser' ||
    tool === 'select'
      ? tool
      : 'pen';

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

  // Compute human-readable shot numbers (SHOT 01, SHOT 02...) for panels with a shotId
  const shotNumberById = useMemo(() => {
    const map = new Map<string, number>();
    let count = 0;
    for (const p of panels) {
      if (p.shotId && !map.has(p.shotId)) {
        count++;
        map.set(p.shotId, count);
      }
    }
    return map;
  }, [panels]);

  const selectedIndicesArray = useMemo(
    () => Array.from(selectedIndices).sort((a, b) => a - b),
    [selectedIndices]
  );
  const canGroupSelected = selectedIndicesArray.length >= 2;
  const canUngroupSelected = selectedIndicesArray.some((i) => Boolean(panels[i]?.shotId));

  const handleCardSelectClick = (idx: number, e: React.MouseEvent) => {
    if (e.shiftKey && lastClickedIndexRef.current !== null) {
      const start = Math.min(lastClickedIndexRef.current, idx);
      const end = Math.max(lastClickedIndexRef.current, idx);
      const range = new Set<number>();
      for (let i = start; i <= end; i++) range.add(i);
      setSelectedIndices(range);
      onSelectPanel(idx);
    } else if (e.ctrlKey || e.metaKey) {
      setSelectedIndices((prev) => {
        const next = new Set(prev);
        if (next.has(idx)) next.delete(idx);
        else next.add(idx);
        return next;
      });
      lastClickedIndexRef.current = idx;
      onSelectPanel(idx);
    } else {
      setSelectedIndices(new Set([idx]));
      lastClickedIndexRef.current = idx;
      onSelectPanel(idx);
    }
  };

  // Compute scene index for every panel (increments on each slugline) so cards alternate dark/light neutral grey by scene
  const sceneIndexByPanel = useMemo(() => {
    const indices: number[] = [];
    let currentScene = -1;
    for (let i = 0; i < panels.length; i++) {
      if (panels[i].scriptType === 'slugline' || i === 0) {
        currentScene++;
      }
      indices.push(Math.max(0, currentScene));
    }
    return indices;
  }, [panels]);

  // Stable window anchor so stepping with arrows NEVER shifts DOM rows above the viewport and glitches scrollTop!
  const [windowAnchorIndex, setWindowAnchorIndex] = useState(currentIndex);

  // Always load MORE panels than visible on screen (at least 6 full rows above & below anchor),
  // clamped cleanly to `sectionRange` when a Working Section is active so long scripts stay fast!
  const visibleSlice = useMemo(() => {
    const minBound = sectionRange ? Math.max(0, sectionRange.startIndex) : 0;
    const maxBound = sectionRange
      ? Math.min(panels.length - 1, sectionRange.endIndex)
      : panels.length - 1;
    // When a Working Section is active, load the entire working section stably so DOM height never shifts!
    if (sectionRange) {
      const items: { panel: StoryboardPanel; index: number }[] = [];
      for (let i = minBound; i <= maxBound; i++) {
        items.push({ panel: panels[i], index: i });
      }
      return { start: minBound, end: maxBound, items };
    }
    const effectiveRadius = Math.max(neighborRadius, columns * 6);
    const rawStart = Math.max(minBound, windowAnchorIndex - effectiveRadius);
    const start = Math.floor(rawStart / columns) * columns;
    const rawEnd = Math.min(maxBound, windowAnchorIndex + effectiveRadius);
    const end = Math.min(maxBound, Math.ceil((rawEnd + 1) / columns) * columns - 1);
    const items: { panel: StoryboardPanel; index: number }[] = [];
    for (let i = start; i <= end; i++) {
      items.push({ panel: panels[i], index: i });
    }
    return { start, end, items };
  }, [panels, windowAnchorIndex, neighborRadius, columns, sectionRange]);

  // Only re-anchor the virtual window when currentIndex approaches the edge of the loaded slice
  useEffect(() => {
    if (sectionRange) return;
    const margin = Math.max(columns * 2, 6);
    if (
      (currentIndex < visibleSlice.start + margin && visibleSlice.start > 0) ||
      (currentIndex > visibleSlice.end - margin && visibleSlice.end < panels.length - 1)
    ) {
      setWindowAnchorIndex(currentIndex);
    }
  }, [currentIndex, visibleSlice.start, visibleSlice.end, columns, panels.length, sectionRange]);

  // Group visible panels by Sequence -> Scene so both Sequences and Scenes can be collapsed cleanly in Grid Mode!
  const groupedHierarchy = useMemo(() => {
    interface GridSceneGroup {
      sceneIdx: number;
      slugline: string;
      items: { panel: StoryboardPanel; index: number }[];
    }
    interface GridSequenceGroup {
      key: string;
      sequenceCode?: string;
      scenes: GridSceneGroup[];
      totalPanels: number;
    }

    const seqGroups: GridSequenceGroup[] = [];
    for (const item of visibleSlice.items) {
      const seqCode = item.panel.sequenceCode;
      const scIdx = sceneIndexByPanel[item.index] ?? 0;
      let seqGroup = seqGroups.length > 0 ? seqGroups[seqGroups.length - 1] : null;
      if (!seqGroup || seqGroup.sequenceCode !== seqCode) {
        seqGroup = {
          key: seqCode ? `seq-${seqCode}-${item.index}` : `noseq-${item.index}`,
          sequenceCode: seqCode,
          scenes: [],
          totalPanels: 0,
        };
        seqGroups.push(seqGroup);
      }
      seqGroup.totalPanels++;

      let scGroup =
        seqGroup.scenes.length > 0 ? seqGroup.scenes[seqGroup.scenes.length - 1] : null;
      if (!scGroup || scGroup.sceneIdx !== scIdx) {
        // Find slugline text for this scene
        let slug = `SCENE ${scIdx + 1}`;
        for (let k = item.index; k >= 0; k--) {
          if (sceneIndexByPanel[k] !== scIdx) break;
          if (panels[k]?.scriptType === 'slugline') {
            slug = panels[k].text || slug;
            break;
          }
        }
        scGroup = {
          sceneIdx: scIdx,
          slugline: slug,
          items: [],
        };
        seqGroup.scenes.push(scGroup);
      }
      scGroup.items.push(item);
    }
    return seqGroups;
  }, [visibleSlice.items, sceneIndexByPanel, panels]);

  const toggleSequenceCollapse = (seqCode: string) => {
    setCollapsedSequences((prev) => {
      const next = new Set(prev);
      if (next.has(seqCode)) next.delete(seqCode);
      else next.add(seqCode);
      return next;
    });
  };

  const toggleSceneCollapse = (sceneIdx: number) => {
    setCollapsedScenes((prev) => {
      const next = new Set(prev);
      if (next.has(sceneIdx)) next.delete(sceneIdx);
      else next.add(sceneIdx);
      return next;
    });
  };
  const smoothScrollTo = useCallback((container: HTMLDivElement, targetTop: number, targetLeft: number) => {
    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const maxLeft = Math.max(0, container.scrollWidth - container.clientWidth);
    const clampedTop = Math.max(0, Math.min(maxTop, targetTop));
    const clampedLeft = Math.max(0, Math.min(maxLeft, targetLeft));

    const startTop = container.scrollTop;
    const startLeft = container.scrollLeft;
    const deltaTop = clampedTop - startTop;
    const deltaLeft = clampedLeft - startLeft;

    if (Math.abs(deltaTop) < 1 && Math.abs(deltaLeft) < 1) return;

    const duration = 650;
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      // Smooth sine/cubic ease-out curve for gentle deceleration
      const ease = 1 - Math.pow(1 - t, 3);
      container.scrollTop = startTop + deltaTop * ease;
      container.scrollLeft = startLeft + deltaLeft * ease;
      if (t < 1) {
        scrollAnimRef.current = requestAnimationFrame(step);
      } else {
        scrollAnimRef.current = null;
      }
    };

    scrollAnimRef.current = requestAnimationFrame(step);
  }, []);

  // Cancel any in-flight scroll or momentum animation on unmount
  useEffect(() => {
    return () => {
      if (scrollAnimRef.current !== null) cancelAnimationFrame(scrollAnimRef.current);
      if (momentumRafRef.current !== null) cancelAnimationFrame(momentumRafRef.current);
      if (glideRafRef.current !== null) cancelAnimationFrame(glideRafRef.current);
    };
  }, []);

  // Monotonic damped glide for arrow-key navigation — zero oscillation, zero snap-back glitch!
  const stepArrowGlide = useCallback((direction: 1 | -1) => {
    const container = scrollAreaRef.current;
    if (!container) return;

    // Cancel any competing wheel momentum or snap animation immediately
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
      momentumVelYRef.current = 0;
    }
    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }

    // Measure actual card row height (+ 18px grid gap) so each arrow tap advances cleanly by ~1 row
    let rowStep = 260;
    const firstCard = cardRefsMap.current.values().next().value as HTMLDivElement | undefined;
    if (firstCard) {
      const h = firstCard.getBoundingClientRect().height;
      if (h > 60) rowStep = Math.round(h + 18);
    }

    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const baseTop = glideTargetTopRef.current !== null ? glideTargetTopRef.current : container.scrollTop;
    glideTargetTopRef.current = Math.max(0, Math.min(maxTop, baseTop + direction * rowStep));

    if (glideRafRef.current !== null) return;

    const tick = () => {
      const c = scrollAreaRef.current;
      const target = glideTargetTopRef.current;
      if (!c || target === null) {
        glideRafRef.current = null;
        return;
      }
      const diff = target - c.scrollTop;
      if (Math.abs(diff) < 0.8) {
        c.scrollTop = target;
        glideTargetTopRef.current = null;
        glideRafRef.current = null;
        return;
      }
      c.scrollTop += diff * 0.14;
      glideRafRef.current = requestAnimationFrame(tick);
    };

    glideRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Gentle scroll-snap: finds the row closest to the viewport center and softly eases it into alignment
  const snapToNearestRow = useCallback(() => {
    const container = scrollAreaRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    const viewMidY = cRect.top + cRect.height * 0.5;
    let bestCardTop: number | null = null;
    let bestCardHeight = 0;
    let bestDist = Infinity;

    cardRefsMap.current.forEach((el) => {
      const r = el.getBoundingClientRect();
      const mid = r.top + r.height * 0.5;
      const dist = Math.abs(mid - viewMidY);
      if (dist < bestDist) {
        bestDist = dist;
        bestCardTop = r.top - cRect.top + container.scrollTop;
        bestCardHeight = r.height;
      }
    });

    if (bestCardTop !== null && bestDist > 14) {
      const targetTop = bestCardTop - (container.clientHeight - bestCardHeight) / 2;
      smoothScrollTo(container, targetTop, container.scrollLeft);
    }
  }, [smoothScrollTo]);

  // Fluid, frame-rate-independent inertial momentum scroll (smooth on both 60Hz & 120Hz displays, zero stop hitch!)
  const kickMomentumScroll = useCallback((addVelocityY: number) => {
    const container = scrollAreaRef.current;
    if (!container) return;
    if (glideRafRef.current !== null) {
      cancelAnimationFrame(glideRafRef.current);
      glideRafRef.current = null;
      glideTargetTopRef.current = null;
    }
    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }
    momentumVelYRef.current = Math.max(-65, Math.min(65, momentumVelYRef.current + addVelocityY));
    if (momentumRafRef.current !== null) return;

    let lastTs = performance.now();
    let floatTop = container.scrollTop;

    const tick = (now: number) => {
      const c = scrollAreaRef.current;
      if (!c) {
        momentumRafRef.current = null;
        return;
      }
      const dt = Math.max(1, Math.min(40, now - lastTs));
      lastTs = now;

      const v = momentumVelYRef.current;
      if (Math.abs(v) < 0.08) {
        momentumVelYRef.current = 0;
        momentumRafRef.current = null;
        return;
      }

      const maxTop = Math.max(0, c.scrollHeight - c.clientHeight);
      const step = v * (dt / 16.667);
      floatTop = Math.max(0, Math.min(maxTop, floatTop + step));
      c.scrollTop = floatTop;

      // Stop cleanly if we hit the top or bottom boundary
      if ((floatTop <= 0 && v < 0) || (floatTop >= maxTop && v > 0)) {
        momentumVelYRef.current = 0;
        momentumRafRef.current = null;
        return;
      }

      // Smooth frame-rate-independent exponential friction (identical feel on 60Hz & 120Hz iPad Pro)
      momentumVelYRef.current = v * Math.exp(-dt / 260);
      momentumRafRef.current = requestAnimationFrame(tick);
    };

    momentumRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Center the initial panel cleanly on mount ONLY (no forced jumping while drawing or scrolling!)
  useLayoutEffect(() => {
    const container = scrollAreaRef.current;
    const card = currentCardRef.current;
    if (!container || !card || hasMountedRef.current) return;
    hasMountedRef.current = true;
    const cRect = container.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const offsetTop = cardRect.top - cRect.top + container.scrollTop;
    container.scrollTop = Math.max(0, offsetTop - (container.clientHeight - cardRect.height) / 2);
  }, []);

  // Softly glide scrollTop to keep a specific card comfortably framed (single rAF loop, zero fighting/jumping!)
  const glideToPanelCard = useCallback((panelId: string) => {
    const container = scrollAreaRef.current;
    const cardEl = cardRefsMap.current.get(panelId);
    if (!container || !cardEl) return;

    const cRect = container.getBoundingClientRect();
    const cardRect = cardEl.getBoundingClientRect();
    const marginY = Math.min(110, cRect.height * 0.18);

    // If the highlighted card is already comfortably inside the viewport, don't nudge scroll at all!
    if (cardRect.top >= cRect.top + marginY && cardRect.bottom <= cRect.bottom - marginY) {
      return;
    }

    // Cancel any competing scroll animations so nothing ever fights or snaps back
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
      momentumVelYRef.current = 0;
    }
    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }

    const offsetTop = cardRect.top - cRect.top + container.scrollTop;
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const desiredTop = Math.max(
      0,
      Math.min(maxTop, offsetTop - (container.clientHeight - cardRect.height) / 2)
    );
    glideTargetTopRef.current = desiredTop;

    if (glideRafRef.current !== null) return;

    const tick = () => {
      const c = scrollAreaRef.current;
      const target = glideTargetTopRef.current;
      if (!c || target === null) {
        glideRafRef.current = null;
        return;
      }
      const diff = target - c.scrollTop;
      if (Math.abs(diff) < 0.75) {
        c.scrollTop = target;
        glideTargetTopRef.current = null;
        glideRafRef.current = null;
        return;
      }
      // Smooth exponential lag-follow (never overshoots, never jumps!)
      c.scrollTop += diff * 0.12;
      glideRafRef.current = requestAnimationFrame(tick);
    };

    glideRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Find the visually closest card in the row directly above (-1) or below (+1) the current card
  const findVerticalNeighborIndex = useCallback(
    (fromIndex: number, dir: -1 | 1): number => {
      const fromPanel = panels[fromIndex];
      if (!fromPanel) return fromIndex;
      const fromEl = cardRefsMap.current.get(fromPanel.id);
      if (!fromEl) {
        return Math.max(
          visibleSlice.start,
          Math.min(visibleSlice.end, fromIndex + dir * columns)
        );
      }
      const fromRect = fromEl.getBoundingClientRect();
      const fromMidX = fromRect.left + fromRect.width * 0.5;
      const fromMidY = fromRect.top + fromRect.height * 0.5;

      // Collect candidate cards strictly in the desired vertical direction
      let bestRowY: number | null = null;
      const candidates: { idx: number; midX: number; midY: number }[] = [];

      for (const item of visibleSlice.items) {
        if (item.index === fromIndex) continue;
        const el = cardRefsMap.current.get(item.panel.id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const midY = r.top + r.height * 0.5;
        const dy = dir * (midY - fromMidY);
        if (dy > fromRect.height * 0.45) {
          candidates.push({ idx: item.index, midX: r.left + r.width * 0.5, midY });
          if (bestRowY === null || dir * (midY - bestRowY) < 0) {
            bestRowY = midY;
          }
        }
      }

      if (bestRowY === null) return fromIndex;

      // Among cards in the closest row, pick the one closest horizontally to fromMidX
      let bestIdx = fromIndex;
      let bestDx = Infinity;
      for (const c of candidates) {
        if (Math.abs(c.midY - bestRowY) <= fromRect.height * 0.55) {
          const dx = Math.abs(c.midX - fromMidX);
          if (dx < bestDx) {
            bestDx = dx;
            bestIdx = c.idx;
          }
        }
      }
      return bestIdx;
    },
    [panels, visibleSlice.items, visibleSlice.start, visibleSlice.end, columns]
  );

  // Arrow keys in Grid View: Left/Right/Up/Down highlight the target panel and softly glide to keep it framed!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)
      ) {
        return;
      }
      const minBound = sectionRange ? Math.max(0, sectionRange.startIndex) : 0;
      const maxBound = sectionRange
        ? Math.min(panels.length - 1, sectionRange.endIndex)
        : panels.length - 1;

      let nextIdx: number | null = null;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        nextIdx = Math.min(maxBound, currentIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        nextIdx = Math.max(minBound, currentIndex - 1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        nextIdx = Math.max(minBound, Math.min(maxBound, findVerticalNeighborIndex(currentIndex, 1)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        nextIdx = Math.max(minBound, Math.min(maxBound, findVerticalNeighborIndex(currentIndex, -1)));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      } else if (e.key === 'Escape' && selectedIndices.size > 0) {
        setSelectedIndices(new Set());
        return;
      }

      if (nextIdx !== null && nextIdx !== currentIndex) {
        onSelectPanel(nextIdx);
        if (e.shiftKey) {
          const anchor = lastClickedIndexRef.current ?? currentIndex;
          const start = Math.min(anchor, nextIdx);
          const end = Math.max(anchor, nextIdx);
          const range = new Set<number>();
          for (let i = start; i <= end; i++) range.add(i);
          setSelectedIndices(range);
        } else {
          setSelectedIndices(new Set([nextIdx]));
          lastClickedIndexRef.current = nextIdx;
        }
        const targetPanel = panels[nextIdx];
        if (targetPanel) {
          requestAnimationFrame(() => glideToPanelCard(targetPanel.id));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    currentIndex,
    panels,
    sectionRange,
    findVerticalNeighborIndex,
    glideToPanelCard,
    onSelectPanel,
    onClose,
    selectedIndices.size,
  ]);

  const handleGridScroll = useCallback(() => {
    // Scroll position managed smoothly by momentum + gentle row snap
  }, []);

  // Render live stroke/lasso/dragged-vector preview across grid squares on fixed viewport overlay
  const renderOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const cRect = canvas.getBoundingClientRect();
    const w = Math.max(1, cRect.width);
    const h = Math.max(1, cRect.height);
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    // Align clientX/clientY coordinates strictly to the overlay canvas's actual bounding rect
    // (fixes iPad Safari viewport-offset line jump after pen release!)
    ctx.translate(-cRect.left, -cRect.top);

    const frame = getFrameBounds(aspectRatio);

    // 1. Highlight selected vectors' bounding box in Grid View
    if (gridVectorSel && gridVectorSel.ids.size > 0 && !draggingVectorsRef.current) {
      const thumbEl = thumbWrapRefs.current.get(gridVectorSel.panelId);
      const panel = panelsRef.current.find((p) => p.id === gridVectorSel.panelId);
      if (thumbEl && panel) {
        const rect = thumbEl.getBoundingClientRect();
        const selEls = panel.elements.filter((e) => gridVectorSel.ids.has(e.id));
        const box = getElementsBoundingBox(selEls);
        if (box) {
          const sx = rect.width / frame.width;
          const sy = rect.height / frame.height;
          const bx = rect.left + (box.minX - frame.left) * sx;
          const by = rect.top + (box.minY - frame.top) * sy;
          const bw = (box.maxX - box.minX) * sx;
          const bh = (box.maxY - box.minY) * sy;
          ctx.save();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(bx - 5, by - 5, bw + 10, bh + 10);
          ctx.restore();
        }
      }
    }

    // 2. Live ghost of vectors being dragged between grid panels
    if (draggingVectorsRef.current) {
      const drag = draggingVectorsRef.current;
      const dx = drag.currClientX - drag.startClientX;
      const dy = drag.currClientY - drag.startClientY;
      const sx = drag.sourceRect.width / frame.width;
      const sy = drag.sourceRect.height / frame.height;
      ctx.save();
      ctx.translate(
        drag.sourceRect.left + drag.sourceRect.width / 2 + dx,
        drag.sourceRect.top + drag.sourceRect.height / 2 + dy
      );
      ctx.scale(sx, sy);
      drawVectorElements(ctx, drag.elements, { alpha: 0.85 });
      ctx.restore();
    }

    const pts = activeScreenPointsRef.current;
    if (!pts || pts.length === 0) {
      ctx.restore();
      return;
    }

    const sampleThumb = thumbWrapRefs.current.values().next().value as HTMLDivElement | undefined;
    const approxScale = sampleThumb
      ? sampleThumb.getBoundingClientRect().width / frame.width
      : 0.25;

    if (activeDrawTool === 'pen' || activeDrawTool === 'charcoal') {
      const previewStroke: VectorStroke = {
        id: 'preview',
        kind: 'stroke',
        brushType: activeDrawTool === 'charcoal' ? 'charcoal' : 'pen',
        color,
        size: Math.max(1.5, brushSize * approxScale),
        pressureEnabled,
        points: pts.map((p) => ({ x: p.clientX, y: p.clientY, pressure: p.pressure })),
      };
      drawVectorStroke(ctx, previewStroke);
    } else if (activeDrawTool === 'lasso-fill' && pts.length > 1) {
      ctx.beginPath();
      ctx.moveTo(pts[0].clientX, pts[0].clientY);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].clientX, pts[i].clientY);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      // Keep lines underneath clearly visible while lasso-filling in Grid Mode
      ctx.globalAlpha = Math.min(fillOpacity, 0.55);
      ctx.fill();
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
      ctx.stroke();
    }

    ctx.restore();
  }, [aspectRatio, activeDrawTool, color, fillOpacity, brushSize, pressureEnabled, gridVectorSel]);

  useEffect(() => {
    renderOverlay();
  }, [renderOverlay, gridVectorSel, panels]);

  // Keyboard shortcuts in Grid View for copying/deleting selected vectors
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (gridVectorSel && gridVectorSel.ids.size > 0) {
          e.preventDefault();
          e.stopPropagation();
          const p = panelsRef.current.find((x) => x.id === gridVectorSel.panelId);
          if (p) {
            const picked = p.elements.filter((el) => gridVectorSel.ids.has(el.id));
            if (picked.length > 0) onCopyVectors(picked);
          }
        }
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        gridVectorSel &&
        gridVectorSel.ids.size > 0
      ) {
        e.preventDefault();
        e.stopPropagation();
        const p = panelsRef.current.find((x) => x.id === gridVectorSel.panelId);
        if (p) {
          onBatchUpdatePanels([
            {
              panelId: p.id,
              elements: getLayerElements(p).filter((el) => !gridVectorSel.ids.has(el.id)),
            },
          ]);
          setGridVectorSel(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [gridVectorSel, onCopyVectors, onBatchUpdatePanels]);

  // Erase whole vector under pointer in whichever grid square it touches
  // Holding Shift locks erasing to the first vector type encountered (line, fill, or gradient)
  const eraseAtClientPoint = useCallback(
    (clientX: number, clientY: number, shiftHeld = false) => {
      const getEraseCategory = (el: VectorElement): 'line' | 'fill' | 'gradient' => {
        if (el.kind === 'stroke') return 'line';
        return el.gradient ? 'gradient' : 'fill';
      };
      const frame = getFrameBounds(aspectRatio);
      for (const { panel } of visibleSlice.items) {
        const el = thumbWrapRefs.current.get(panel.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const wx = frame.left + ((clientX - rect.left) / rect.width) * frame.width;
          const wy = frame.top + ((clientY - rect.top) / rect.height) * frame.height;
          const scale = rect.width / frame.width;
          const hitTol = Math.max(14, 14 / Math.max(0.05, scale));
          const latestPanel = panelsRef.current.find((p) => p.id === panel.id);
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
          return;
        }
      }
    },
    [aspectRatio, visibleSlice.items, onBatchUpdatePanels]
  );

  // Find which visible panel thumbnail contains (clientX, clientY)
  const findPanelAtClient = useCallback(
    (clientX: number, clientY: number) => {
      for (const { panel, index } of visibleSlice.items) {
        const el = thumbWrapRefs.current.get(panel.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          return { panel, index, rect };
        }
      }
      return null;
    },
    [visibleSlice.items]
  );

  const cancelPanelDrag = () => {
    const drag = panelDragRef.current;
    if (drag?.holdTimer !== null && drag?.holdTimer !== undefined) {
      window.clearTimeout(drag.holdTimer);
    }
    panelDragRef.current = null;
    setHoldingIndices(new Set());
    setDragFromIndex(null);
    setDragGroupIndices(new Set());
    setDragShotLabel(null);
    setDropSlot(null);
    setDragGhostPos(null);
  };

  // Start a 1-second press-and-hold before popping a panel (or grouped shot) out to move
  const beginHoldToMove = (
    mode: 'panel' | 'shot',
    fromIndex: number,
    indices: number[],
    shotLabel: string | null,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    cancelPanelDrag();

    const startX = e.clientX;
    const startY = e.clientY;
    setHoldingIndices(new Set(indices));

    const holdTimer = window.setTimeout(() => {
      const curr = panelDragRef.current;
      if (!curr || curr.active) return;
      curr.active = true;
      curr.holdTimer = null;
      setHoldingIndices(new Set());
      setDragFromIndex(curr.fromIndex);
      setDragGroupIndices(new Set(curr.indices));
      setDragShotLabel(curr.shotLabel);
      setDragGhostPos({ x: curr.lastX, y: curr.lastY });
    }, 1000);

    panelDragRef.current = {
      mode,
      fromIndex,
      indices,
      shotLabel,
      startX,
      startY,
      lastX: startX,
      lastY: startY,
      active: false,
      holdTimer,
    };
  };

  // Pointer-based panel header 1-second press-and-hold drag-and-drop
  const handleHeaderPointerDown = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    beginHoldToMove('panel', idx, [idx], null, e);
  };

  // Pointer-based lighter shot-frame 1-second press-and-hold to move an entire grouped shot together
  const handleShotFramePointerDown = (
    shotId: string,
    clickedIdx: number,
    shotNum: number | undefined,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const groupIndices: number[] = [];
    panels.forEach((p, i) => {
      if (p.shotId === shotId) groupIndices.push(i);
    });
    if (groupIndices.length === 0) return;
    const label = shotNum ? `SH${String(shotNum).padStart(2, '0')}` : 'Shot';
    beginHoldToMove('shot', groupIndices[0], groupIndices, label, e);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = panelDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;

    // Before the 1-second hold completes, moving > 12px cancels the hold so accidental drags don't pop out
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 12) {
        cancelPanelDrag();
      }
      return;
    }

    setDragGhostPos({ x: e.clientX, y: e.clientY });

    // Hit-test visible cards to show insertion line between two panels
    let found: { index: number; side: 'before' | 'after' } | null = null;
    for (const { panel, index } of visibleSlice.items) {
      const cardEl = cardRefsMap.current.get(panel.id);
      if (!cardEl) continue;
      const rect = cardEl.getBoundingClientRect();
      if (
        e.clientX >= rect.left - 12 &&
        e.clientX <= rect.right + 12 &&
        e.clientY >= rect.top - 10 &&
        e.clientY <= rect.bottom + 10
      ) {
        const side: 'before' | 'after' =
          e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
        found = { index, side };
        break;
      }
    }
    setDropSlot(found);
  };

  const handleHeaderPointerUp = (idx: number, e: React.PointerEvent<HTMLDivElement>) => {
    const drag = panelDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    if (drag.holdTimer !== null) {
      window.clearTimeout(drag.holdTimer);
    }
    panelDragRef.current = null;
    setHoldingIndices(new Set());

    if (drag.active) {
      if (dropSlot) {
        const insertBefore = dropSlot.side === 'before' ? dropSlot.index : dropSlot.index + 1;
        if (drag.indices.length > 1 && onReorderPanelGroup) {
          onReorderPanelGroup(drag.indices, insertBefore);
        } else {
          let targetIndex = insertBefore;
          if (drag.fromIndex < targetIndex) targetIndex -= 1;
          if (targetIndex !== drag.fromIndex) {
            onReorderPanels(drag.fromIndex, targetIndex);
          }
        }
        // Deselect all other panels/shots — only the first panel of the moved shot/panel remains highlighted via currentIndex
        setSelectedIndices(new Set());
        lastClickedIndexRef.current = null;
      }
      setDragFromIndex(null);
      setDragGroupIndices(new Set());
      setDragShotLabel(null);
      setDropSlot(null);
      setDragGhostPos(null);
    } else if (drag.mode === 'panel') {
      // Released before 1 second -> normal click to select panel
      handleCardSelectClick(idx, e as unknown as React.MouseEvent);
    }
  };

  // Start drawing, lasso-selecting/moving vectors, marquee-selecting cards, or inertial pan-scrolling
  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Multi-touch iPad gestures in Grid Mode: 2-finger pinch-zoom & scroll, 2-finger tap Undo, 3-finger tap Redo
    if (e.pointerType === 'touch') {
      gridTouchesRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
      });
      const count = gridTouchesRef.current.size;
      if (count === 1) {
        gridGestureRef.current = {
          maxFingers: 1,
          startTime: performance.now(),
          moved: false,
          prevDist: null,
          prevMidX: null,
          prevMidY: null,
        };
      } else {
        gridGestureRef.current.maxFingers = Math.max(gridGestureRef.current.maxFingers, count);
        isPanScrollingRef.current = null;
        activeScreenPointsRef.current = null;
        isErasingRef.current = false;
        marqueeStartRef.current = null;
        setMarqueeRect(null);
        if (count === 2) {
          const pts = Array.from(gridTouchesRef.current.values());
          gridGestureRef.current.prevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          gridGestureRef.current.prevMidX = (pts[0].x + pts[1].x) / 2;
          gridGestureRef.current.prevMidY = (pts[0].y + pts[1].y) / 2;
        }
        renderOverlay();
        return;
      }
    }

    if (e.button === 1 || tool === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      isPanScrollingRef.current = { startY: e.clientY, lastY: e.clientY, lastTime: performance.now() };
      momentumVelYRef.current = 0;
      return;
    }

    const isPenEraser = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);
    if (e.button !== 0 && !isPenEraser) return;
    const target = e.target as HTMLElement;
    if (target.closest('[data-grid-nodraw="true"]')) return;

    e.currentTarget.setPointerCapture(e.pointerId);

    const hitPanel = findPanelAtClient(e.clientX, e.clientY);

    // Click-and-drag on the empty grid background starts a Marquee Selection!
    if (!hitPanel && !isPenEraser) {
      marqueeStartRef.current = { x: e.clientX, y: e.clientY };
      setMarqueeRect({ x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY });
      setSelectedIndices(new Set());
      return;
    }

    pointerDownInfoRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panelIndex: hitPanel ? hitPanel.index : null,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      moved: false,
    };

    if (activeDrawTool === 'paint-bucket' && hitPanel) {
      const frame = getFrameBounds(aspectRatio);
      const worldX = frame.left + ((e.clientX - hitPanel.rect.left) / Math.max(1, hitPanel.rect.width)) * frame.width;
      const worldY = frame.top + ((e.clientY - hitPanel.rect.top) / Math.max(1, hitPanel.rect.height)) * frame.height;
      const boundaryEls: VectorElement[] = [
        ...(hitPanel.panel.backgroundElements || []),
        ...hitPanel.panel.elements,
      ];
      const fillEl = computeVectorPaintBucketFill(
        boundaryEls,
        aspectRatio,
        worldX,
        worldY,
        color,
        fillOpacity,
        uuidv4(),
        paintBucketGapSensitivity
      );
      if (fillEl) {
        onBatchUpdatePanels([
          { panelId: hitPanel.panel.id, elements: [...getLayerElements(hitPanel.panel), fillEl] },
        ]);
      }
      return;
    }

    if (activeDrawTool === 'eraser' || isPenEraser) {
      isErasingRef.current = true;
      shiftEraseFilterRef.current = null;
      eraseAtClientPoint(e.clientX, e.clientY, e.shiftKey);
      return;
    }

    if (activeDrawTool === 'select' && gridVectorSel && gridVectorSel.ids.size > 0) {
      const thumbEl = thumbWrapRefs.current.get(gridVectorSel.panelId);
      const srcPanel = panelsRef.current.find((p) => p.id === gridVectorSel.panelId);
      if (thumbEl && srcPanel) {
        const rect = thumbEl.getBoundingClientRect();
        const frame = getFrameBounds(aspectRatio);
        const selEls = srcPanel.elements.filter((el) => gridVectorSel.ids.has(el.id));
        const box = getElementsBoundingBox(selEls);
        if (box) {
          const sx = rect.width / frame.width;
          const sy = rect.height / frame.height;
          const bx = rect.left + (box.minX - frame.left) * sx;
          const by = rect.top + (box.minY - frame.top) * sy;
          const bw = (box.maxX - box.minX) * sx;
          const bh = (box.maxY - box.minY) * sy;
          if (
            e.clientX >= bx - 8 &&
            e.clientX <= bx + bw + 8 &&
            e.clientY >= by - 8 &&
            e.clientY <= by + bh + 8
          ) {
            draggingVectorsRef.current = {
              sourcePanelId: srcPanel.id,
              elements: selEls,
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

    const rawPressure = e.pointerType === 'pen' ? e.pressure : 0.65;
    activeScreenPointsRef.current = [
      {
        clientX: e.clientX,
        clientY: e.clientY,
        pressure: rawPressure > 0 ? rawPressure : 0.5,
      },
    ];
    renderOverlay();
  };

  const handleGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && gridTouchesRef.current.has(e.pointerId)) {
      const t = gridTouchesRef.current.get(e.pointerId)!;
      t.x = e.clientX;
      t.y = e.clientY;
      if (Math.hypot(t.x - t.startX, t.y - t.startY) > 14) {
        gridGestureRef.current.moved = true;
      }
      if (gridTouchesRef.current.size === 2) {
        const pts = Array.from(gridTouchesRef.current.values());
        const currDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const currMidX = (pts[0].x + pts[1].x) / 2;
        const currMidY = (pts[0].y + pts[1].y) / 2;
        const g = gridGestureRef.current;
        const scroller = scrollAreaRef.current;

        if (scroller && g.prevDist && g.prevMidX !== null && g.prevMidY !== null) {
          const dx = g.prevMidX - currMidX;
          const dy = g.prevMidY - currMidY;
          const distDelta = Math.abs(currDist - g.prevDist);
          if (Math.hypot(dx, dy) > 1 || distDelta > 1.5) {
            g.moved = true;
          }

          // 2-finger pinch-to-zoom anchored around midpoint + 2-finger X/Y pan!
          const oldZoom = gridZoomRef.current;
          const nextZoom = Math.max(
            0.45,
            Math.min(2.5, oldZoom * (currDist / Math.max(12, g.prevDist)))
          );
          const zoomRatio = nextZoom / oldZoom;
          const rect = scroller.getBoundingClientRect();
          const relX = currMidX - rect.left;
          const relY = currMidY - rect.top;

          if (Math.abs(nextZoom - oldZoom) > 0.002) {
            gridZoomRef.current = nextZoom;
            setGridZoom(nextZoom);
            scroller.scrollLeft = (scroller.scrollLeft + relX) * zoomRatio - relX + dx;
            scroller.scrollTop = (scroller.scrollTop + relY) * zoomRatio - relY + dy;
          } else {
            scroller.scrollLeft += dx;
            scroller.scrollTop += dy;
          }
        }

        g.prevDist = currDist;
        g.prevMidX = currMidX;
        g.prevMidY = currMidY;
        return;
      }
      if (gridTouchesRef.current.size > 2) return;
    }

    if (isPanScrollingRef.current && scrollAreaRef.current) {
      const now = performance.now();
      const dt = Math.max(4, now - isPanScrollingRef.current.lastTime);
      const dy = isPanScrollingRef.current.lastY - e.clientY;
      scrollAreaRef.current.scrollTop += dy;
      // Exponential moving average velocity normalized to 60fps px/frame for silky release momentum
      const instVel = (dy / dt) * 16.667;
      momentumVelYRef.current = momentumVelYRef.current * 0.55 + instVel * 0.45;
      isPanScrollingRef.current.lastY = e.clientY;
      isPanScrollingRef.current.lastTime = now;
      return;
    }

    if (marqueeStartRef.current) {
      const mRect = {
        x1: marqueeStartRef.current.x,
        y1: marqueeStartRef.current.y,
        x2: e.clientX,
        y2: e.clientY,
      };
      setMarqueeRect(mRect);
      const left = Math.min(mRect.x1, mRect.x2);
      const right = Math.max(mRect.x1, mRect.x2);
      const top = Math.min(mRect.y1, mRect.y2);
      const bottom = Math.max(mRect.y1, mRect.y2);
      const picked = new Set<number>();
      for (const { panel, index } of visibleSlice.items) {
        const cardEl = cardRefsMap.current.get(panel.id);
        if (!cardEl) continue;
        const r = cardEl.getBoundingClientRect();
        if (r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom) {
          picked.add(index);
        }
      }
      setSelectedIndices(picked);
      return;
    }

    if (pointerDownInfoRef.current && !pointerDownInfoRef.current.moved) {
      if (
        Math.hypot(
          e.clientX - pointerDownInfoRef.current.clientX,
          e.clientY - pointerDownInfoRef.current.clientY
        ) >= 5
      ) {
        pointerDownInfoRef.current.moved = true;
      }
    }

    if (draggingVectorsRef.current) {
      draggingVectorsRef.current.currClientX = e.clientX;
      draggingVectorsRef.current.currClientY = e.clientY;
      renderOverlay();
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
      if (!last || Math.hypot(ev.clientX - last.clientX, ev.clientY - last.clientY) >= 1.5) {
        const rawPressure = ev.pointerType === 'pen' ? ev.pressure : 0.65;
        pts.push({
          clientX: ev.clientX,
          clientY: ev.clientY,
          pressure: rawPressure > 0 ? rawPressure : 0.5,
        });
      }
    }
    renderOverlay();
  };

  const handleGridPointerUp = (e?: React.PointerEvent<HTMLDivElement>) => {
    if (e && e.pointerType === 'touch') {
      gridTouchesRef.current.delete(e.pointerId);
      gridGestureRef.current.prevDist = null;
      gridGestureRef.current.prevMidX = null;
      gridGestureRef.current.prevMidY = null;
      if (gridTouchesRef.current.size === 0) {
        const g = gridGestureRef.current;
        const elapsed = performance.now() - g.startTime;
        if (!g.moved && elapsed < 360) {
          if (g.maxFingers === 2) onUndo();
          else if (g.maxFingers === 3) onRedo();
        }
        const wasMulti = g.maxFingers >= 2;
        gridGestureRef.current.maxFingers = 0;
        if (wasMulti) {
          activeScreenPointsRef.current = null;
          renderOverlay();
          return;
        }
      } else {
        return;
      }
    }

    if (isPanScrollingRef.current) {
      const panInfo = isPanScrollingRef.current;
      isPanScrollingRef.current = null;
      const movedY = e ? Math.abs(e.clientY - panInfo.startY) : 999;
      const idleMs = performance.now() - panInfo.lastTime;
      if (e && movedY < 6) {
        // Quick tap with Hand tool -> select/highlight the tapped panel!
        const hit = findPanelAtClient(e.clientX, e.clientY);
        if (hit) {
          handleCardSelectClick(hit.index, e as unknown as React.MouseEvent);
        }
      } else if (idleMs < 90 && Math.abs(momentumVelYRef.current) > 0.4) {
        // Only coast if the user flicked/released while moving (zero lurch if they paused before lifting!)
        kickMomentumScroll(0);
      } else {
        momentumVelYRef.current = 0;
      }
      return;
    }

    if (marqueeStartRef.current) {
      marqueeStartRef.current = null;
      setMarqueeRect(null);
      return;
    }

    const downInfo = pointerDownInfoRef.current;
    pointerDownInfoRef.current = null;

    if (draggingVectorsRef.current) {
      const drag = draggingVectorsRef.current;
      draggingVectorsRef.current = null;
      const dxScreen = drag.currClientX - drag.startClientX;
      const dyScreen = drag.currClientY - drag.startClientY;

      if (Math.hypot(dxScreen, dyScreen) >= 3) {
        const frame = getFrameBounds(aspectRatio);
        const dropTarget = findPanelAtClient(drag.currClientX, drag.currClientY);
        const srcPanel = panelsRef.current.find((p) => p.id === drag.sourcePanelId);

        if (srcPanel) {
          const movedIds = new Set(drag.elements.map((el) => el.id));
          if (!dropTarget || dropTarget.panel.id === srcPanel.id) {
            const dxWorld = (dxScreen / drag.sourceRect.width) * frame.width;
            const dyWorld = (dyScreen / drag.sourceRect.height) * frame.height;
            const movedEls = cloneVectorElements(drag.elements, uuidv4, dxWorld, dyWorld);
            const remaining = srcPanel.elements.filter((el) => !movedIds.has(el.id));
            onBatchUpdatePanels([
              { panelId: srcPanel.id, elements: [...remaining, ...movedEls] },
            ]);
            setGridVectorSel({ panelId: srcPanel.id, ids: new Set(movedEls.map((e) => e.id)) });
          } else {
            const dstPanel = panelsRef.current.find((p) => p.id === dropTarget.panel.id);
            if (dstPanel) {
              const dstRect = dropTarget.rect;
              const remapPt = (wx: number, wy: number) => {
                const screenX =
                  drag.sourceRect.left +
                  ((wx - frame.left) / frame.width) * drag.sourceRect.width +
                  dxScreen;
                const screenY =
                  drag.sourceRect.top +
                  ((wy - frame.top) / frame.height) * drag.sourceRect.height +
                  dyScreen;
                return {
                  x: frame.left + ((screenX - dstRect.left) / dstRect.width) * frame.width,
                  y: frame.top + ((screenY - dstRect.top) / dstRect.height) * frame.height,
                };
              };

              const transferred: VectorElement[] = drag.elements.map((el) => {
                if (el.kind === 'stroke') {
                  return {
                    ...el,
                    id: uuidv4(),
                    points: el.points.map((p) => {
                      const mp = remapPt(p.x, p.y);
                      return { x: mp.x, y: mp.y, pressure: p.pressure };
                    }),
                  };
                }
                return {
                  ...el,
                  id: uuidv4(),
                  points: el.points.map((p) => remapPt(p.x, p.y)),
                  polygons: el.polygons
                    ? el.polygons.map((poly) => poly.map((p) => remapPt(p.x, p.y)))
                    : undefined,
                  gradient: el.gradient
                    ? (() => {
                        const g1 = remapPt(el.gradient.x1, el.gradient.y1);
                        const g2 = remapPt(el.gradient.x2, el.gradient.y2);
                        return { x1: g1.x, y1: g1.y, x2: g2.x, y2: g2.y };
                      })()
                    : undefined,
                };
              });

              const remainingSrc = srcPanel.elements.filter((el) => !movedIds.has(el.id));
              onBatchUpdatePanels([
                { panelId: srcPanel.id, elements: remainingSrc },
                { panelId: dstPanel.id, elements: [...dstPanel.elements, ...transferred] },
              ]);
              setGridVectorSel({
                panelId: dstPanel.id,
                ids: new Set(transferred.map((e) => e.id)),
              });
              onSelectPanel(dropTarget.index);
            }
          }
        }
      }
      renderOverlay();
      return;
    }

    if (isErasingRef.current) {
      isErasingRef.current = false;
      shiftEraseFilterRef.current = null;
      return;
    }

    const screenPts = activeScreenPointsRef.current;
    activeScreenPointsRef.current = null;
    renderOverlay();

    // Clicking anywhere on a panel without dragging selects that panel!
    if (downInfo && !downInfo.moved) {
      if (downInfo.panelIndex !== null) {
        const fakeEvent = {
          shiftKey: downInfo.shiftKey,
          ctrlKey: downInfo.ctrlKey,
          metaKey: downInfo.metaKey,
        } as React.MouseEvent;
        handleCardSelectClick(downInfo.panelIndex, fakeEvent);

        if (activeDrawTool === 'select') {
          const hit = findPanelAtClient(downInfo.clientX, downInfo.clientY);
          if (hit) {
            const frame = getFrameBounds(aspectRatio);
            const wx =
              frame.left + ((downInfo.clientX - hit.rect.left) / hit.rect.width) * frame.width;
            const wy =
              frame.top + ((downInfo.clientY - hit.rect.top) / hit.rect.height) * frame.height;
            const latest = panelsRef.current.find((p) => p.id === hit.panel.id);
            const hitId = latest ? hitTestVectorElement(latest.elements, wx, wy, 20) : null;
            setGridVectorSel(hitId && latest ? { panelId: latest.id, ids: new Set([hitId]) } : null);
          }
        } else {
          setGridVectorSel(null);
        }
      }
      return;
    }

    if (!screenPts || screenPts.length === 0) return;

    if (activeDrawTool === 'select') {
      const startHit = findPanelAtClient(screenPts[0].clientX, screenPts[0].clientY);
      if (startHit && screenPts.length >= 3) {
        const frame = getFrameBounds(aspectRatio);
        const lassoWorld = screenPts.map((p) => ({
          x: frame.left + ((p.clientX - startHit.rect.left) / startHit.rect.width) * frame.width,
          y: frame.top + ((p.clientY - startHit.rect.top) / startHit.rect.height) * frame.height,
        }));
        const latest = panelsRef.current.find((p) => p.id === startHit.panel.id);
        if (latest) {
          const picked = selectElementsInLasso(latest.elements, lassoWorld);
          setGridVectorSel(picked.size > 0 ? { panelId: latest.id, ids: picked } : null);
          onSelectPanel(startHit.index);
        }
      } else {
        setGridVectorSel(null);
      }
      return;
    }

    // Compute bounding box of the drawn stroke in viewport coordinates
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
    const batchUpdates: { panelId: string; elements: VectorElement[] }[] = [];

    // Project the continuous stroke onto EVERY grid square it crosses!
    for (const { panel } of visibleSlice.items) {
      const el = thumbWrapRefs.current.get(panel.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      // Bounding box intersection test (with small margin so strokes grazing the border register)
      const pad = 4;
      const intersects =
        maxX >= rect.left - pad &&
        minX <= rect.right + pad &&
        maxY >= rect.top - pad &&
        minY <= rect.bottom + pad;

      if (!intersects) continue;

      const mappedPoints: VectorPoint[] = screenPts.map((p) => ({
        x: frame.left + ((p.clientX - rect.left) / rect.width) * frame.width,
        y: frame.top + ((p.clientY - rect.top) / rect.height) * frame.height,
        pressure: p.pressure,
      }));

      const latestPanel = panelsRef.current.find((p) => p.id === panel.id);
      if (!latestPanel) continue;

      if (activeDrawTool === 'lasso-fill' && mappedPoints.length >= 3) {
        const rawPoly = mappedPoints.map((pt) => ({ x: pt.x, y: pt.y }));
        const smoothedPoly = smoothing > 0 ? smoothPolygonPoints(rawPoly, smoothing) : rawPoly;
        const newFill: VectorElement = {
          id: uuidv4(),
          kind: 'fill',
          points: smoothedPoly,
          color,
          opacity: fillOpacity,
        };
        batchUpdates.push({
          panelId: latestPanel.id,
          elements: [...getLayerElements(latestPanel), newFill],
        });
      } else if (activeDrawTool === 'pen' || activeDrawTool === 'charcoal') {
        const finalPoints =
          smoothing > 0 ? smoothStrokePoints(mappedPoints, smoothing) : mappedPoints;
        const newStroke: VectorStroke = {
          id: uuidv4(),
          kind: 'stroke',
          brushType: activeDrawTool === 'charcoal' ? 'charcoal' : 'pen',
          points: finalPoints,
          color,
          size: brushSize,
          pressureEnabled,
        };
        batchUpdates.push({
          panelId: latestPanel.id,
          elements: [...getLayerElements(latestPanel), newStroke],
        });
      }
    }

    if (batchUpdates.length > 0) {
      onBatchUpdatePanels(batchUpdates);
    }
  };

  // Choose card min width based on column count so drawings are never squashed or cropped
  const cardMinWidth = Math.max(220, Math.round(980 / columns));

  return (
    <div
      style={{
        position: 'fixed',
        top: 52,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 44,
        background: '#141414',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Compact Grid-Specific Controls Bar (sits cleanly below the unified app Top Bar!) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '6px 16px 6px 68px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          background: '#1a1a1a',
          flexWrap: 'wrap',
          gap: 10,
          zIndex: 2,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <strong style={{ fontSize: 14 }}>Storyboard Grid</strong>
          <span style={{ fontSize: 11.5, color: '#999999' }}>
            #{visibleSlice.start + 1}–#{visibleSlice.end + 1} of {panels.length} (±{neighborRadius})
          </span>
        </div>

        {/* Grid-specific panel & shot management controls (drawing tools & palette stay in the shared left/right docks!) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="ss-btn"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={14} />
          </button>
          <button
            className="ss-btn"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={14} />
          </button>

          <div className="ss-divider" />

          {/* Shot Grouping Controls (Shift+Click or Ctrl+Click to select multiple) */}
          <button
            className={`ss-btn ${canGroupSelected ? 'ss-btn-active' : ''}`}
            onClick={() => onGroupShot(selectedIndicesArray)}
            disabled={!canGroupSelected}
            title="Group selected panels into one Shot (Shift+Click or Ctrl+Click to multi-select)"
          >
            <Link2 size={14} /> Group Shot
          </button>
          <button
            className="ss-btn"
            onClick={() => onUngroupShot(selectedIndicesArray)}
            disabled={!canUngroupSelected}
            title="Remove selected panel(s) from their Shot group"
          >
            <Unlink2 size={14} />
          </button>

          <div className="ss-divider" />

          {/* Copy / Paste Drawings, Duplicate Panel, Send to Recycle Bin */}
          <button
            className="ss-btn"
            onClick={() => {
              if (gridVectorSel && gridVectorSel.ids.size > 0) {
                const p = panels.find((x) => x.id === gridVectorSel.panelId);
                if (p) onCopyVectors(p.elements.filter((el) => gridVectorSel.ids.has(el.id)));
              } else if (panels[currentIndex]) {
                onCopyVectors(panels[currentIndex].elements);
              }
            }}
            title="Copy selected vectors or current panel's drawing (Ctrl+C)"
          >
            <Copy size={14} />
          </button>
          <button
            className="ss-btn"
            onClick={() => {
              if (panels[currentIndex]) onPasteToPanel(panels[currentIndex].id);
            }}
            disabled={!hasClipboard}
            title="Paste drawing onto selected panel (Ctrl+V)"
          >
            <ClipboardPaste size={14} />
          </button>
          <button
            className="ss-btn"
            onClick={() => onDuplicatePanels(selectedIndicesArray)}
            disabled={selectedIndicesArray.length === 0}
            title="Duplicate selected panel(s)"
          >
            <CopyPlus size={14} />
          </button>
          <button
            className="ss-btn"
            onClick={() => {
              onDeletePanelsToBin(selectedIndicesArray);
              setGridVectorSel(null);
            }}
            disabled={selectedIndicesArray.length === 0}
            style={{ color: '#f87171' }}
            title="Send selected panel(s) to Recycle Bin"
          >
            <Trash2 size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <label
            style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#d4d4dc' }}
            title="Number of panels to load before and after the current panel"
          >
            ±
            <input
              type="range"
              min={1}
              max={30}
              value={neighborRadius}
              onChange={(e) => onNeighborRadiusChange(Number(e.target.value))}
              style={{ width: 70 }}
            />
            <span className="font-script" style={{ minWidth: 18 }}>
              {neighborRadius}
            </span>
          </label>

          <label
            style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#a1a1aa' }}
          >
            Cols
            <input
              type="range"
              min={1}
              max={5}
              value={columns}
              onChange={(e) => setColumns(Number(e.target.value))}
              style={{ width: 64 }}
            />
            <span>{columns}</span>
          </label>
        </div>
      </div>

      {/* Scrollable Grid — fluid momentum wheel + draw directly on/across panels + marquee background drag */}
      <div
        ref={scrollAreaRef}
        onScroll={handleGridScroll}
        onWheel={(e) => {
          e.preventDefault();
          if (e.ctrlKey || e.metaKey) {
            const oldZoom = gridZoomRef.current;
            const factor = e.deltaY < 0 ? 1.08 : 0.92;
            const nextZoom = Math.max(0.45, Math.min(2.5, oldZoom * factor));
            gridZoomRef.current = nextZoom;
            setGridZoom(nextZoom);
          } else {
            kickMomentumScroll(e.deltaY * 0.18);
          }
        }}
        onPointerDown={handleGridPointerDown}
        onPointerMove={handleGridPointerMove}
        onPointerUp={handleGridPointerUp}
        onPointerCancel={handleGridPointerUp}
        style={{
          flex: 1,
          overflow: 'auto',
          padding: '18px 68px 40px',
          background: '#161616',
          touchAction: 'none',
          userSelect: 'none',
          cursor:
            activeDrawTool === 'eraser'
              ? 'cell'
              : activeDrawTool === 'select'
              ? 'default'
              : 'crosshair',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
            transform: `scale(${gridZoom})`,
            transformOrigin: 'top left',
            width: gridZoom < 1 ? `${100 / gridZoom}%` : '100%',
          }}
        >
          {groupedHierarchy.map((seqGroup) => {
            const isSeqCollapsed = Boolean(
              seqGroup.sequenceCode && collapsedSequences.has(seqGroup.sequenceCode)
            );
            return (
              <div key={seqGroup.key} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {/* Collapsible Sequence Header (when panels belong to a 4-digit Sequence) */}
                {seqGroup.sequenceCode && (
                  <div
                    data-grid-nodraw="true"
                    onClick={() => toggleSequenceCollapse(seqGroup.sequenceCode!)}
                    className="font-script"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '7px 14px',
                      borderRadius: 8,
                      background: '#242424',
                      color: '#e5e5e5',
                      cursor: 'pointer',
                      fontSize: 12,
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      {isSeqCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      SEQ {seqGroup.sequenceCode}
                    </span>
                    <span style={{ fontSize: 10.5, fontWeight: 400, color: '#999999' }}>
                      {seqGroup.scenes.length} scene{seqGroup.scenes.length === 1 ? '' : 's'} ·{' '}
                      {seqGroup.totalPanels} panel{seqGroup.totalPanels === 1 ? '' : 's'}
                    </span>
                  </div>
                )}

                {!isSeqCollapsed &&
                  seqGroup.scenes.map((sceneGroup) => {
                    const isSceneCollapsed = collapsedScenes.has(sceneGroup.sceneIdx);
                    const isLightScene = sceneGroup.sceneIdx % 2 === 1;
                    return (
                      <div
                        key={`scene-${sceneGroup.sceneIdx}`}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                          paddingLeft: seqGroup.sequenceCode ? 10 : 0,
                        }}
                      >
                        {/* Collapsible Scene Header */}
                        <div
                          data-grid-nodraw="true"
                          onClick={() => toggleSceneCollapse(sceneGroup.sceneIdx)}
                          className="font-script"
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '5px 10px',
                            borderRadius: 6,
                            background: isLightScene ? '#222222' : '#1c1c1c',
                            color: '#d4d4d4',
                            cursor: 'pointer',
                            fontSize: 11,
                            fontWeight: 700,
                          }}
                        >
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              minWidth: 0,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {isSceneCollapsed ? (
                              <ChevronRight size={13} color="#8c8c8c" />
                            ) : (
                              <ChevronDown size={13} color="#8c8c8c" />
                            )}
                            <span style={{ color: '#888888' }}>
                              SC {String(sceneGroup.sceneIdx + 1).padStart(2, '0')}
                            </span>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {sceneGroup.slugline}
                            </span>
                          </span>
                          <span style={{ fontSize: 10, fontWeight: 400, color: '#808080', flexShrink: 0 }}>
                            {sceneGroup.items.length} panel{sceneGroup.items.length === 1 ? '' : 's'}
                          </span>
                        </div>

                        {!isSceneCollapsed && (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: `repeat(${columns}, minmax(${cardMinWidth}px, 1fr))`,
                              gap: 18,
                              alignItems: 'stretch',
                              padding: '6px 4px',
                            }}
                          >
                            {sceneGroup.items.map(({ panel, index: idx }, localPos) => {
                              const isCurrent = idx === currentIndex;
                              const isMultiSelected = selectedIndices.has(idx);
                              const cardBg = isLightScene ? '#2a2a2a' : '#1e1e1e';
                              const headerBg = isLightScene ? '#232323' : '#181818';
                              const showLineBefore =
                                dropSlot?.index === idx &&
                                dropSlot.side === 'before' &&
                                dragFromIndex !== null;
                              const showLineAfter =
                                dropSlot?.index === idx &&
                                dropSlot.side === 'after' &&
                                dragFromIndex !== null;
                              const charColor = getCharacterColor(panel.character, characterColors);

                              // Shot grouping connection flags (within this scene grid):
                              // Panels in the same shot sit closer together on a refined 50% neutral grey backdrop
                              // and wrap cleanly onto the next row!
                              const shotId = panel.shotId;
                              const shotNum = shotId ? shotNumberById.get(shotId) : undefined;
                              const colPos = localPos % columns;
                              const prevInScene = localPos > 0 ? sceneGroup.items[localPos - 1] : null;
                              const nextInScene =
                                localPos < sceneGroup.items.length - 1
                                  ? sceneGroup.items[localPos + 1]
                                  : null;
                              const prevPanelInShot = Boolean(
                                shotId && prevInScene?.panel.shotId === shotId
                              );
                              const nextPanelInShot = Boolean(
                                shotId && nextInScene?.panel.shotId === shotId
                              );
                              const connectsLeft = prevPanelInShot && colPos > 0;
                              const connectsRight = nextPanelInShot && colPos < columns - 1;
                              const wrapsFromPrevRow = prevPanelInShot && colPos === 0;
                              const wrapsToNextRow = nextPanelInShot && colPos === columns - 1;

                              // Highlight surrounds selected or arrow-focused panel using outline (zero layout shift!)
                              const isHighlighted = isMultiSelected || isCurrent;

                              return (
                                <div
                                  key={panel.id}
                                  ref={(node) => {
                                    if (node) cardRefsMap.current.set(panel.id, node);
                                    else cardRefsMap.current.delete(panel.id);
                                    if (isCurrent) {
                                      (
                                        currentCardRef as React.MutableRefObject<HTMLDivElement | null>
                                      ).current = node;
                                    }
                                  }}
                                  style={{
                                    position: 'relative',
                                    background: cardBg,
                                    borderRadius: 6,
                                    border: 'none',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    marginLeft: connectsLeft ? -7 : 0,
                                    marginRight: connectsRight ? -7 : 0,
                                    transform: dragGroupIndices.has(idx)
                                      ? 'scale(1.06) translateY(-7px)'
                                      : holdingIndices.has(idx)
                                      ? 'scale(1.015)'
                                      : 'none',
                                    boxShadow: dragGroupIndices.has(idx)
                                      ? '0 22px 46px rgba(0, 0, 0, 0.78), 0 0 0 2.5px #38bdf8'
                                      : holdingIndices.has(idx)
                                      ? '0 0 0 1.5px rgba(56, 189, 248, 0.6)'
                                      : 'none',
                                    transition:
                                      'transform 170ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 170ms ease',
                                    opacity: 1,
                                    zIndex: dragGroupIndices.has(idx) ? 25 : isHighlighted ? 6 : 1,
                                  }}
                                >
                                  {/* Top-layer highlight frame so selection ALWAYS renders cleanly OVER shot group backdrops */}
                                  {isHighlighted && (
                                    <div
                                      style={{
                                        position: 'absolute',
                                        inset: -2,
                                        borderRadius: 7,
                                        border: '2.5px solid #ffffff',
                                        boxShadow:
                                          '0 0 0 1.5px rgba(0, 0, 0, 0.75), 0 0 12px rgba(255, 255, 255, 0.45)',
                                        pointerEvents: 'none',
                                        zIndex: 12,
                                      }}
                                    />
                                  )}
                                  {/* Elegant 50% neutral grey backdrop surrounding cards in a Shot group — click & hold 1s to move entire shot! */}
                                  {shotId && (
                                    <div
                                      data-grid-nodraw="true"
                                      onPointerDown={(e) =>
                                        handleShotFramePointerDown(shotId, idx, shotNum, e)
                                      }
                                      onPointerMove={handleHeaderPointerMove}
                                      onPointerUp={(e) => handleHeaderPointerUp(idx, e)}
                                      onPointerCancel={cancelPanelDrag}
                                      title="Click and hold 1 second on shot frame to pop out & move entire grouped shot"
                                      style={{
                                        position: 'absolute',
                                        top: -7,
                                        bottom: -7,
                                        left: connectsLeft ? -11 : wrapsFromPrevRow ? -14 : -7,
                                        right: connectsRight ? -11 : wrapsToNextRow ? -14 : -7,
                                        borderTopLeftRadius:
                                          connectsLeft || wrapsFromPrevRow ? 0 : 10,
                                        borderBottomLeftRadius:
                                          connectsLeft || wrapsFromPrevRow ? 0 : 10,
                                        borderTopRightRadius:
                                          connectsRight || wrapsToNextRow ? 0 : 10,
                                        borderBottomRightRadius:
                                          connectsRight || wrapsToNextRow ? 0 : 10,
                                        background: '#808080',
                                        pointerEvents: 'auto',
                                        cursor: dragGroupIndices.has(idx) ? 'grabbing' : 'grab',
                                        touchAction: 'none',
                                        zIndex: 0,
                                      }}
                                    >
                                      {wrapsToNextRow && (
                                        <span
                                          className="font-script"
                                          style={{
                                            position: 'absolute',
                                            right: 1,
                                            top: '50%',
                                            transform: 'translateY(-50%)',
                                            color: '#1a1a1a',
                                            fontSize: 10,
                                            fontWeight: 800,
                                          }}
                                        >
                                          ↳
                                        </span>
                                      )}
                                      {wrapsFromPrevRow && (
                                        <span
                                          className="font-script"
                                          style={{
                                            position: 'absolute',
                                            left: 1,
                                            top: '50%',
                                            transform: 'translateY(-50%)',
                                            color: '#1a1a1a',
                                            fontSize: 10,
                                            fontWeight: 800,
                                          }}
                                        >
                                          ↪
                                        </span>
                                      )}
                                    </div>
                                  )}

                                    {/* Stacked-paper visual edge underneath card when Alt versions exist */}
                                    {panel.altPanels && panel.altPanels.length > 0 && (
                                      <>
                                        <div
                                          style={{
                                            position: 'absolute',
                                            left: 6,
                                            right: 6,
                                            bottom: -5,
                                            height: 5,
                                            background: '#2b2b2b',
                                            borderBottomLeftRadius: 6,
                                            borderBottomRightRadius: 6,
                                            border: '1px solid rgba(250, 204, 21, 0.35)',
                                            borderTop: 'none',
                                            pointerEvents: 'none',
                                            zIndex: 0,
                                          }}
                                        />
                                        {panel.altPanels.length > 1 && (
                                          <div
                                            style={{
                                              position: 'absolute',
                                              left: 12,
                                              right: 12,
                                              bottom: -9,
                                              height: 4,
                                              background: '#222222',
                                              borderBottomLeftRadius: 5,
                                              borderBottomRightRadius: 5,
                                              border: '1px solid rgba(250, 204, 21, 0.22)',
                                              borderTop: 'none',
                                              pointerEvents: 'none',
                                              zIndex: 0,
                                            }}
                                          />
                                        )}
                                      </>
                                    )}

                                    {/* Vertical insertion indicator line between panels (neutral white) */}
                                  {showLineBefore && (
                                    <div
                                      style={{
                                        position: 'absolute',
                                        top: -4,
                                        bottom: -4,
                                        left: -12,
                                        width: 3,
                                        borderRadius: 4,
                                        background: '#ffffff',
                                        boxShadow: '0 0 8px rgba(255, 255, 255, 0.7)',
                                        pointerEvents: 'none',
                                        zIndex: 10,
                                      }}
                                    />
                                  )}
                                  {showLineAfter && (
                                    <div
                                      style={{
                                        position: 'absolute',
                                        top: -4,
                                        bottom: -4,
                                        right: -12,
                                        width: 3,
                                        borderRadius: 4,
                                        background: '#ffffff',
                                        boxShadow: '0 0 8px rgba(255, 255, 255, 0.7)',
                                        pointerEvents: 'none',
                                        zIndex: 10,
                                      }}
                                    />
                                  )}

                                  {/* Top bar: pointer-drag with PEN or mouse to reorder, tap to select, double-click to draw full-size */}
                                  <div
                                    data-grid-nodraw="true"
                                    onPointerDown={(e) => handleHeaderPointerDown(idx, e)}
                                    onPointerMove={handleHeaderPointerMove}
                                    onPointerUp={(e) => handleHeaderPointerUp(idx, e)}
                                    onPointerCancel={cancelPanelDrag}
                                    onDoubleClick={() => {
                                      onSelectPanel(idx);
                                      onClose();
                                    }}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      padding: '4px 7px',
                                      fontSize: 10,
                                      color: '#a8a8a8',
                                      background: headerBg,
                                      borderTopLeftRadius: 6,
                                      borderTopRightRadius: 6,
                                      cursor: 'grab',
                                      touchAction: 'none',
                                      position: 'relative',
                                      zIndex: 1,
                                    }}
                                    title="Drag with pen or mouse to reorder • Tap to select • Double-click to open full-size"
                                  >
                                    <span
                                      className="font-script"
                                      style={{
                                        fontWeight: 700,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                      }}
                                    >
                                      <GripVertical size={11} opacity={0.55} />
                                      #{String(idx + 1).padStart(3, '0')}
                                      {shotNum !== undefined && (
                                        <span
                                          style={{
                                            fontSize: 9,
                                            padding: '0px 5px',
                                            borderRadius: 99,
                                            background: 'rgba(255,255,255,0.12)',
                                            color: '#d4d4d4',
                                            fontWeight: 600,
                                          }}
                                        >
                                          SH{String(shotNum).padStart(2, '0')}
                                        </span>
                                      )}
                                    </span>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                      {panel.altPanels && panel.altPanels.length > 0 && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onSwapAltPanel?.(panel.id, 0);
                                          }}
                                          className="font-script"
                                          style={{
                                            fontSize: 9,
                                            fontWeight: 700,
                                            padding: '0px 5px',
                                            borderRadius: 4,
                                            background: 'rgba(250, 204, 21, 0.2)',
                                            border: '1px solid rgba(250, 204, 21, 0.55)',
                                            color: '#fde047',
                                            cursor: 'pointer',
                                          }}
                                          title={`Alt version stacked behind (${panel.altPanels[0].label}) — Click to swap A/B, or open in Draw Mode to keep & discard`}
                                        >
                                          A/B ({panel.altPanels.length + 1})
                                        </button>
                                      )}
                                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                                        <Clock size={9.5} />
                                        {panel.durationSeconds.toFixed(1)}s
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onSelectPanel(idx);
                                          onClose();
                                        }}
                                        style={{ display: 'inline-flex', alignItems: 'center', padding: 1 }}
                                        title="Open panel in drawing mode"
                                      >
                                        <Maximize2 size={10} opacity={0.7} />
                                      </button>
                                    </span>
                                  </div>

                                  {/* Full uncropped, unsquashed drawing — drawable directly or across squares */}
                                  <div
                                    style={{
                                      background: '#0d0d0d',
                                      padding: '6px 0',
                                      width: '100%',
                                      position: 'relative',
                                      zIndex: 1,
                                    }}
                                  >
                                    <div
                                      ref={(node) => {
                                        if (node) thumbWrapRefs.current.set(panel.id, node);
                                        else thumbWrapRefs.current.delete(panel.id);
                                      }}
                                      style={{ width: '100%' }}
                                    >
                                      <PanelThumbnail
                                        elements={panel.elements}
                                        backgroundElements={panel.backgroundElements}
                                        sketchElements={panel.sketchElements}
                                        sketchLayerEnabled={sketchLayerEnabled}
                                        sketchLayerOpacity={sketchLayerOpacity}
                                        aspectRatio={aspectRatio}
                                        canvasBgColor={panel.bgColor || canvasBgColor}
                                        strokeBoost={columns >= 5 ? Math.min(7, (columns - 4) * 1.45) : 0}
                                        width={560}
                                      />
                                    </div>
                                  </div>

                                  {/* Compact fixed-height script footer so ALL cards stay the exact same vertical size.
                                      Color is ONLY used on the speaking character's name! */}
                                  <div
                                    data-grid-nodraw="true"
                                    onClick={(e) => {
                                      if (editingPanelId === panel.id) return;
                                      handleCardSelectClick(idx, e);
                                    }}
                                    onDoubleClick={() => {
                                      if (editingPanelId === panel.id) return;
                                      onSelectPanel(idx);
                                      onClose();
                                    }}
                                    className="font-script"
                                    style={{
                                      padding: '5px 8px',
                                      height: editingPanelId === panel.id ? 'auto' : 40,
                                      overflow: editingPanelId === panel.id ? 'visible' : 'hidden',
                                      fontSize: 9.5,
                                      lineHeight: 1.32,
                                      color: '#d4d4d4',
                                      fontWeight: panel.scriptType === 'slugline' ? 700 : 400,
                                      wordBreak: 'break-word',
                                      cursor: editingPanelId === panel.id ? 'text' : 'pointer',
                                      position: 'relative',
                                      zIndex: 1,
                                      background: cardBg,
                                      borderBottomLeftRadius: 6,
                                      borderBottomRightRadius: 6,
                                    }}
                                    title={panel.text || 'Single-click to select • Double-click to open drawing mode'}
                                  >
                                    {editingPanelId === panel.id ? (
                                      <div
                                        style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        {panel.scriptType === 'dialogue' && (
                                          <input
                                            className="ss-input font-script"
                                            value={editCharDraft}
                                            onChange={(e) => setEditCharDraft(e.target.value)}
                                            placeholder="CHARACTER"
                                            style={{ fontSize: 10, fontWeight: 700, padding: '2px 5px' }}
                                          />
                                        )}
                                        <textarea
                                          className="ss-input font-script"
                                          value={editTextDraft}
                                          onChange={(e) => setEditTextDraft(e.target.value)}
                                          rows={3}
                                          autoFocus
                                          onKeyDown={(e) => {
                                            if (e.key === 'Escape') {
                                              setEditingPanelId(null);
                                            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                              onUpdatePanelScript(panel.id, {
                                                text: editTextDraft,
                                                character:
                                                  panel.scriptType === 'dialogue'
                                                    ? editCharDraft
                                                    : undefined,
                                              });
                                              setEditingPanelId(null);
                                            }
                                          }}
                                          style={{
                                            width: '100%',
                                            fontSize: 10,
                                            resize: 'vertical',
                                            padding: '3px 5px',
                                          }}
                                        />
                                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
                                          <button
                                            className="ss-btn"
                                            style={{ padding: '2px 7px', fontSize: 10 }}
                                            onClick={() => setEditingPanelId(null)}
                                          >
                                            Cancel
                                          </button>
                                          <button
                                            className="ss-btn ss-btn-active"
                                            style={{ padding: '2px 8px', fontSize: 10 }}
                                            onClick={() => {
                                              onUpdatePanelScript(panel.id, {
                                                text: editTextDraft,
                                                character:
                                                  panel.scriptType === 'dialogue'
                                                    ? editCharDraft
                                                    : undefined,
                                              });
                                              setEditingPanelId(null);
                                            }}
                                          >
                                            Save
                                          </button>
                                        </div>
                                      </div>
                                    ) : (
                                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 5 }}>
                                        <div
                                          style={{
                                            flex: 1,
                                            minWidth: 0,
                                            display: '-webkit-box',
                                            WebkitLineClamp: 2,
                                            WebkitBoxOrient: 'vertical',
                                            overflow: 'hidden',
                                          }}
                                        >
                                          {panel.scriptType === 'dialogue' && panel.character && (
                                            <span
                                              style={{
                                                color: charColor || '#e5e5e5',
                                                fontWeight: 700,
                                                marginRight: 5,
                                              }}
                                            >
                                              {panel.character}:
                                            </span>
                                          )}
                                          <span>
                                            {panel.text ? (
                                              panel.text
                                            ) : (
                                              <span style={{ color: '#666666' }}>(Blank)</span>
                                            )}
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          className="ss-btn"
                                          style={{ padding: 2, opacity: 0.55, flexShrink: 0 }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setEditingPanelId(panel.id);
                                            setEditTextDraft(panel.text);
                                            setEditCharDraft(panel.character || '');
                                          }}
                                          title="Edit panel text / dialogue / slugline"
                                        >
                                          <Pencil size={10} />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Click-and-drag Marquee Selection Box (neutral monochrome) */}
      {marqueeRect && (
        <div
          style={{
            position: 'fixed',
            left: Math.min(marqueeRect.x1, marqueeRect.x2),
            top: Math.min(marqueeRect.y1, marqueeRect.y2),
            width: Math.abs(marqueeRect.x2 - marqueeRect.x1),
            height: Math.abs(marqueeRect.y2 - marqueeRect.y1),
            background: 'rgba(255, 255, 255, 0.10)',
            border: '1.5px solid rgba(255, 255, 255, 0.55)',
            borderRadius: 4,
            pointerEvents: 'none',
            zIndex: 65,
          }}
        />
      )}

      {/* Floating drag pill when moving a panel with pen or mouse */}
      {dragFromIndex !== null && dragGhostPos && (
        <div
          className="ss-panel-bar font-script"
          style={{
            position: 'fixed',
            left: dragGhostPos.x + 14,
            top: dragGhostPos.y - 14,
            zIndex: 70,
            padding: '4px 10px',
            borderRadius: 6,
            fontSize: 11,
            fontWeight: 700,
            color: '#ffffff',
            pointerEvents: 'none',
            boxShadow: '0 8px 20px rgba(0,0,0,0.55)',
          }}
        >
          {dragShotLabel
            ? `Moving ${dragShotLabel} (${dragGroupIndices.size} panels)`
            : `Moving #${String(dragFromIndex + 1).padStart(3, '0')}`}
        </div>
      )}

      {/* Live continuous stroke overlay when drawing across grid squares */}
      <canvas
        ref={overlayCanvasRef}
        style={{
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: 60,
        }}
      />
    </div>
  );
};
