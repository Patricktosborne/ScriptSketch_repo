import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Columns2, Maximize2, Redo2, Undo2 } from 'lucide-react';
import {
  DEFAULT_CANVAS_BG,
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
  computeVectorPaintBucketFill,
  drawVectorStroke,
  hitTestVectorElement,
  optimizeVectorElement,
  smoothPolygonPoints,
  smoothStrokePoints,
} from '../drawing/vectorRenderer';
import { PanelThumbnail } from './PanelThumbnail';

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
  gradientEndColor?: string | null;
  onBatchUpdatePanels: (updates: { panelId: string; elements: VectorElement[] }[]) => void;
  onSelectPanel: (index: number) => void;
  onJumpToPanel: (index: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onExitSheetMode: () => void;
  onClose: () => void;
}

/** Memoized individual drawable thumbnail card so sketching only re-renders touched panels */
const MarginThumbCard = React.memo<{
  panel: StoryboardPanel;
  index: number;
  isHighlighted: boolean;
  shotNum?: number;
  thumbWidth: number;
  aspectRatio: number;
  canvasBgColor: string;
  sketchLayerEnabled: boolean;
  sketchLayerOpacity: number;
  registerWrapRef: (panelId: string, node: HTMLDivElement | null) => void;
  onSelect: (index: number) => void;
  onOpenFullDraw: (index: number) => void;
}>(({
  panel,
  index,
  isHighlighted,
  shotNum,
  thumbWidth,
  aspectRatio,
  canvasBgColor,
  sketchLayerEnabled,
  sketchLayerOpacity,
  registerWrapRef,
  onSelect,
  onOpenFullDraw,
}) => {
  const strokeBoost = thumbWidth < 130 ? 2.2 : thumbWidth < 180 ? 1.4 : thumbWidth < 240 ? 0.8 : 0;

  return (
    <div
      data-margin-panel-index={index}
      style={{
        width: '100%',
        minWidth: 0,
        padding: shotNum !== undefined ? 3 : 0,
        borderRadius: 5,
        background: shotNum !== undefined ? '#6e6e6e' : 'transparent',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          width: '100%',
          background: '#111111',
          borderRadius: 4,
          overflow: 'hidden',
          border: isHighlighted
            ? '2px solid #fde047'
            : panel.elements.length > 0
            ? '1px solid rgba(255,255,255,0.24)'
            : '1px solid rgba(255,255,255,0.11)',
          boxShadow: isHighlighted
            ? '0 0 0 2px rgba(253, 224, 71, 0.28), 0 3px 8px rgba(0,0,0,0.45)'
            : '0 1px 4px rgba(0,0,0,0.32)',
          transition: 'border-color 110ms ease, box-shadow 110ms ease',
        }}
      >
        {/* Ultra-compact clickable header so thumbs stay trim and don't stretch script spacing */}
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            onSelect(index);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onOpenFullDraw(index);
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1px 4px',
            background: isHighlighted ? '#2b2818' : '#1b1b1b',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            cursor: 'pointer',
            userSelect: 'none',
            fontSize: 8.5,
            lineHeight: 1.2,
            fontFamily: "'Courier New', Courier, monospace",
            color: isHighlighted ? '#fde047' : '#a8a8a8',
            fontWeight: isHighlighted ? 700 : 500,
          }}
          title="Click to highlight associated script words · Double-click to open in full Draw Mode"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span>#{index + 1}</span>
            {shotNum !== undefined && (
              <span
                style={{
                  fontSize: 7.5,
                  padding: '0 3px',
                  borderRadius: 2,
                  background: 'rgba(255,255,255,0.14)',
                  color: '#f0f0f0',
                  fontWeight: 700,
                }}
              >
                SH{String(shotNum).padStart(2, '0')}
              </span>
            )}
          </span>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onOpenFullDraw(index);
            }}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'inherit',
              padding: 0,
              cursor: 'pointer',
              display: 'inline-flex',
              opacity: isHighlighted ? 0.95 : 0.45,
            }}
            title="Open panel in full Draw Mode"
          >
            <Maximize2 size={9} />
          </button>
        </div>

        {/* Live Drawable Thumbnail Canvas Surface */}
        <div
          ref={(node) => registerWrapRef(panel.id, node)}
          style={{
            position: 'relative',
            width: '100%',
            userSelect: 'none',
            touchAction: 'none',
          }}
        >
          <PanelThumbnail
            elements={panel.elements}
            backgroundElements={panel.backgroundElements}
            sketchElements={panel.sketchElements}
            sketchLayerEnabled={sketchLayerEnabled}
            sketchLayerOpacity={sketchLayerOpacity}
            aspectRatio={aspectRatio}
            width={Math.max(200, Math.min(420, Math.round(thumbWidth * 2)))}
            canvasBgColor={canvasBgColor}
            strokeBoost={strokeBoost}
          />
        </div>
      </div>
    </div>
  );
});

/** Render sentence text with optional word-range highlighting when its associated panel is highlighted */
function renderHighlightedWords(
  text: string,
  isSentenceHighlighted: boolean,
  highlightRange?: { startWord: number; endWord: number }
): React.ReactNode {
  if (!isSentenceHighlighted) return text;

  const words = text.split(/(\s+)/);
  if (
    highlightRange &&
    highlightRange.startWord >= 0 &&
    highlightRange.endWord >= highlightRange.startWord
  ) {
    let wordIdx = 0;
    return words.map((token, idx) => {
      const isSpace = /^\s+$/.test(token);
      if (isSpace) {
        return <React.Fragment key={idx}>{token}</React.Fragment>;
      }
      const inRange =
        wordIdx >= highlightRange.startWord && wordIdx <= highlightRange.endWord;
      wordIdx++;
      if (!inRange) {
        return <React.Fragment key={idx}>{token}</React.Fragment>;
      }
      return (
        <span
          key={idx}
          style={{
            background: 'rgba(250, 204, 21, 0.34)',
            color: '#fef08a',
            borderBottom: '2px solid #facc15',
            borderRadius: 3,
            padding: '0 2px',
          }}
        >
          {token}
        </span>
      );
    });
  }

  return (
    <span
      style={{
        background: 'rgba(250, 204, 21, 0.24)',
        color: '#fef9c3',
        borderBottom: '2px solid rgba(250, 204, 21, 0.85)',
        borderRadius: 3,
        padding: '1px 3px',
      }}
    >
      {text}
    </span>
  );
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
  gradientEndColor = null,
  onBatchUpdatePanels,
  onSelectPanel,
  onJumpToPanel,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExitSheetMode,
  onClose,
}) => {
  const [thumbCols, setThumbCols] = useState<number>(5);
  const [entered, setEntered] = useState<boolean>(false);
  const approxThumbWidth = Math.round(620 / Math.max(3, thumbCols));
  const scrollRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const thumbWrapRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const rowRefsMap = useRef<Map<number, HTMLDivElement>>(new Map());
  const panelsRef = useRef(panels);
  panelsRef.current = panels;

  // Cross-panel drawing state (matches GridView architecture!)
  const activeScreenPointsRef = useRef<ScreenPoint[] | null>(null);
  const isErasingRef = useRef(false);
  const shiftEraseFilterRef = useRef<'line' | 'fill' | 'gradient' | null>(null);
  const isPanScrollRef = useRef<{ lastY: number } | null>(null);
  const touchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const touchGestureRef = useRef<{
    maxFingers: number;
    startTime: number;
    moved: boolean;
    prevMidY: number | null;
  }>({ maxFingers: 0, startTime: 0, moved: false, prevMidY: null });

  // Smooth slide-in entrance transition when opening 11×17 Margin Thumbs mode
  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  // Scroll to keep the active highlighted panel comfortably visible on mount & keyboard arrow stepping
  useEffect(() => {
    const targetPanel = panels[currentIndex];
    if (!targetPanel) return;
    const thumbEl = thumbWrapRefs.current.get(targetPanel.id);
    if (thumbEl) {
      thumbEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [currentIndex, panels]);

  const registerWrapRef = useCallback((panelId: string, node: HTMLDivElement | null) => {
    if (node) thumbWrapRefs.current.set(panelId, node);
    else thumbWrapRefs.current.delete(panelId);
  }, []);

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

  const activeDrawTool:
    | 'pen'
    | 'charcoal'
    | 'lasso-fill'
    | 'gradient-lasso'
    | 'paint-bucket'
    | 'eraser'
    | 'pan' =
    tool === 'charcoal' ||
    tool === 'lasso-fill' ||
    tool === 'gradient-lasso' ||
    tool === 'paint-bucket' ||
    tool === 'eraser' ||
    tool === 'pan'
      ? tool
      : 'pen';

  const findPanelAtClient = useCallback((clientX: number, clientY: number) => {
    const list = panelsRef.current;
    for (let i = 0; i < list.length; i++) {
      const panel = list[i];
      const el = thumbWrapRefs.current.get(panel.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return { panel, index: i, rect };
      }
    }
    return null;
  }, []);

  // Live stroke / lasso preview across panels on transparent viewport overlay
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
    ctx.translate(-cRect.left, -cRect.top);

    const pts = activeScreenPointsRef.current;
    if (!pts || pts.length === 0) {
      ctx.restore();
      return;
    }

    const frame = getFrameBounds(aspectRatio);
    const sampleThumb = thumbWrapRefs.current.values().next().value as HTMLDivElement | undefined;
    const approxScale = sampleThumb
      ? sampleThumb.getBoundingClientRect().width / frame.width
      : approxThumbWidth / frame.width;

    if (activeDrawTool === 'pen' || activeDrawTool === 'charcoal') {
      const previewStroke: VectorStroke = {
        id: 'preview',
        kind: 'stroke',
        brushType: activeDrawTool === 'charcoal' ? 'charcoal' : 'pen',
        color,
        size: Math.max(1.2, brushSize * approxScale),
        minSize: brushMinSize !== undefined ? Math.max(0.6, brushMinSize * approxScale) : undefined,
        maxSize: brushMaxSize !== undefined ? Math.max(1.8, brushMaxSize * approxScale) : undefined,
        pressureEnabled,
        points: pts.map((p) => ({ x: p.clientX, y: p.clientY, pressure: p.pressure })),
      };
      drawVectorStroke(ctx, previewStroke);
    } else if (
      (activeDrawTool === 'lasso-fill' || activeDrawTool === 'gradient-lasso') &&
      pts.length > 1
    ) {
      ctx.beginPath();
      ctx.moveTo(pts[0].clientX, pts[0].clientY);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].clientX, pts[i].clientY);
      }
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.globalAlpha = Math.min(fillOpacity, 0.55);
      ctx.fill();
    }

    ctx.restore();
  }, [
    aspectRatio,
    approxThumbWidth,
    activeDrawTool,
    color,
    fillOpacity,
    brushSize,
    brushMinSize,
    brushMaxSize,
    pressureEnabled,
  ]);

  const eraseAtClientPoint = useCallback(
    (clientX: number, clientY: number, shiftHeld = false) => {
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
    [aspectRatio, findPanelAtClient, getLayerElements, onBatchUpdatePanels]
  );

  const handleRightMarginPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 2-finger touch scroll + 2/3-finger tap Undo/Redo on iPad
    if (e.pointerType === 'touch') {
      touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const count = touchesRef.current.size;
      if (count === 1) {
        touchGestureRef.current = {
          maxFingers: 1,
          startTime: performance.now(),
          moved: false,
          prevMidY: null,
        };
      } else {
        touchGestureRef.current.maxFingers = Math.max(touchGestureRef.current.maxFingers, count);
        activeScreenPointsRef.current = null;
        isErasingRef.current = false;
        if (count === 2) {
          const pts = Array.from(touchesRef.current.values());
          touchGestureRef.current.prevMidY = (pts[0].y + pts[1].y) * 0.5;
        }
        renderOverlay();
        return;
      }
    }

    // Middle mouse or Hand tool -> smooth vertical scroll
    if (e.button === 1 || activeDrawTool === 'pan') {
      e.currentTarget.setPointerCapture(e.pointerId);
      isPanScrollRef.current = { lastY: e.clientY };
      const hit = findPanelAtClient(e.clientX, e.clientY);
      if (hit) onSelectPanel(hit.index);
      return;
    }

    if (e.button !== 0) return;

    // Immediately highlight whichever panel we touched so its script words light up on the left!
    const startHit = findPanelAtClient(e.clientX, e.clientY);
    if (startHit) {
      onSelectPanel(startHit.index);
    }

    // Paint Bucket: single click floods enclosed region inside that thumbnail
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
    activeScreenPointsRef.current = [
      {
        clientX: e.clientX,
        clientY: e.clientY,
        pressure: mappedP,
      },
    ];
    renderOverlay();
  };

  const handleRightMarginPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      if (touchesRef.current.has(e.pointerId)) {
        touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (touchesRef.current.size === 2 && scrollRef.current) {
        const pts = Array.from(touchesRef.current.values());
        const midY = (pts[0].y + pts[1].y) * 0.5;
        if (touchGestureRef.current.prevMidY !== null) {
          const dy = touchGestureRef.current.prevMidY - midY;
          if (Math.abs(dy) > 1.5) touchGestureRef.current.moved = true;
          scrollRef.current.scrollTop += dy;
        }
        touchGestureRef.current.prevMidY = midY;
        return;
      }
      if (touchesRef.current.size > 2) return;
    }

    if (isPanScrollRef.current && scrollRef.current) {
      const dy = isPanScrollRef.current.lastY - e.clientY;
      scrollRef.current.scrollTop += dy;
      isPanScrollRef.current.lastY = e.clientY;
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
        const rawP =
          ev.pointerType === 'pen' ? Math.max(0.05, Math.min(1, ev.pressure || 0.5)) : 0.65;
        const mappedP = pressureEnabled ? evaluatePressureCurve(rawP, pressureCurve) : 0.5;
        pts.push({
          clientX: ev.clientX,
          clientY: ev.clientY,
          pressure: mappedP,
        });
      }
    }
    renderOverlay();
  };

  const handleRightMarginPointerUp = (e?: React.PointerEvent<HTMLDivElement>) => {
    if (e && e.pointerType === 'touch') {
      touchesRef.current.delete(e.pointerId);
      touchGestureRef.current.prevMidY = null;
      if (touchesRef.current.size === 0) {
        const g = touchGestureRef.current;
        const elapsed = performance.now() - g.startTime;
        if (!g.moved && elapsed < 360) {
          if (g.maxFingers === 2) onUndo();
          else if (g.maxFingers === 3) onRedo();
        }
        const wasMulti = g.maxFingers >= 2;
        touchGestureRef.current.maxFingers = 0;
        if (wasMulti) {
          activeScreenPointsRef.current = null;
          renderOverlay();
          return;
        }
      } else {
        return;
      }
    }

    if (isPanScrollRef.current) {
      isPanScrollRef.current = null;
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

    if (!screenPts || screenPts.length === 0) return;

    // Bounding box of the continuous stroke in viewport coordinates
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
    let lastTouchedPanelIndex: number | null = null;

    // Project the continuous stroke across EVERY thumbnail box it crosses!
    const allPanels = panelsRef.current;
    for (let i = 0; i < allPanels.length; i++) {
      const panel = allPanels[i];
      const el = thumbWrapRefs.current.get(panel.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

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
        // Place fills behind lines just like Draw Mode!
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

  const highlightedPanel = panels[currentIndex] || null;
  const marginCursor =
    activeDrawTool === 'pan'
      ? 'grab'
      : activeDrawTool === 'eraser'
      ? 'cell'
      : 'crosshair';

  const activeLayerLabel = useMemo(() => {
    if (effectiveLayer === 'background') return 'BG';
    if (effectiveLayer === 'sketch') return 'Sketch';
    return 'Draw';
  }, [effectiveLayer]);

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        // Leave clean space for Left Color Palette Dock (left: 12) and Right Draw Tool Dock (right: 12)
        padding: '6px 76px 10px 68px',
        boxSizing: 'border-box',
        gap: 8,
      }}
    >
      {/* Compact 11×17 Sheet Top Strip */}
      <div
        className="ss-panel-bar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '5px 12px',
          borderRadius: 9,
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <button
          type="button"
          className="ss-btn ss-btn-active"
          style={{ fontSize: 11, padding: '3px 9px' }}
          onClick={onExitSheetMode}
          title="Slide script back to centered Page Editor"
        >
          <Columns2 size={12} /> 11×17 Margin Sheet
        </button>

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

        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 10.5,
            color: '#bdbdbd',
            marginLeft: 4,
          }}
        >
          <span>Cols: {thumbCols}</span>
          <input
            type="range"
            min={3}
            max={8}
            step={1}
            value={thumbCols}
            onChange={(e) => setThumbCols(Number(e.target.value))}
            style={{ width: 84 }}
          />
        </label>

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
          }}
        >
          Panel #{currentIndex + 1} / {panels.length} · {activeLayerLabel}
        </span>

        <span
          style={{
            marginLeft: 'auto',
            fontSize: 10,
            color: '#949494',
            whiteSpace: 'nowrap',
          }}
        >
          Sketch directly across margin thumbs · Click panel bar or ←/→ to highlight script words
        </span>
      </div>

      {/* Unified 11×17 Spread: Left Formatted Script + Right Aligned Drawable Margin Thumbnails */}
      <div
        ref={scrollRef}
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
          background: '#191919',
          border: '1px solid rgba(255,255,255,0.11)',
          borderRadius: 10,
          position: 'relative',
          transform: entered ? 'translateX(0)' : 'translateX(28px)',
          opacity: entered ? 1 : 0.55,
          transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: 1640,
            margin: '0 auto',
            padding: '18px 0 80px',
            position: 'relative',
          }}
        >
          {paragraphBlocks.map((block, bIdx) => {
            const idx = block.firstPanelIndex;
            const firstPanel = block.sentences[0].primaryPanel;
            const prevBlock = bIdx > 0 ? paragraphBlocks[bIdx - 1] : null;
            const inWorkingSection =
              block.lastPanelIndex >= activeStart && block.firstPanelIndex <= activeEnd;
            const charColor = getCharacterColor(block.character, characterColors);
            const showCharHeader =
              block.scriptType === 'dialogue' &&
              block.character &&
              (firstPanel.isFirstDialogueLine ||
                !prevBlock ||
                prevBlock.scriptType !== 'dialogue' ||
                prevBlock.character !== block.character);

            const showSequenceBanner =
              Boolean(firstPanel.sequenceCode) &&
              (!prevBlock ||
                prevBlock.sentences[0].primaryPanel.sequenceCode !== firstPanel.sequenceCode);

            const blockContainsHighlighted = block.allPanels.some(
              (ap) => ap.index === currentIndex
            );

            const blockTopPad =
              bIdx === 0 ? 8 : block.scriptType === 'slugline' ? 20 : 8;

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
                const activeRange = matchedAssoc?.panel.highlightRange;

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
                      onClick={() => onSelectPanel(sent.primaryIndex)}
                      style={{
                        cursor: 'pointer',
                        borderRadius: 3,
                        transition: 'background 110ms ease',
                      }}
                      title="Click to highlight this line's thumbnail on the right"
                    >
                      {renderHighlightedWords(textToShow, isSentHighlighted, activeRange)}
                    </span>
                    {sIdx < block.sentences.length - 1 ? ' ' : ''}
                  </React.Fragment>
                );
              });

            return (
              <React.Fragment key={block.key}>
                {showSequenceBanner && firstPanel.sequenceCode && (
                  <div
                    className="font-script"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 20px 4px 20px',
                      background: inWorkingSection ? '#222222' : '#191919',
                    }}
                  >
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        letterSpacing: '0.06em',
                        color: '#141414',
                        background: '#d4d4d4',
                        padding: '1px 8px',
                        borderRadius: 99,
                      }}
                    >
                      SEQ {firstPanel.sequenceCode}
                    </span>
                    <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.12)' }} />
                  </div>
                )}

                <div
                  ref={(node) => {
                    if (node) rowRefsMap.current.set(idx, node);
                    else rowRefsMap.current.delete(idx);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    background: blockContainsHighlighted
                      ? 'rgba(253, 224, 71, 0.05)'
                      : inWorkingSection
                      ? '#212121'
                      : '#191919',
                    borderBottom: '1px solid rgba(255,255,255,0.04)',
                    transition: 'background 120ms ease',
                  }}
                >
                  {/* LEFT SIDE: Slid-left authentic screenplay page column (preserves natural script flow) */}
                  <div
                    className="font-script"
                    style={{
                      flex: '0 0 42%',
                      maxWidth: 540,
                      minWidth: 260,
                      paddingTop: blockTopPad,
                      paddingBottom: 4,
                      paddingLeft: 20,
                      paddingRight: 16,
                      boxSizing: 'border-box',
                      opacity: inWorkingSection || blockContainsHighlighted ? 1 : 0.68,
                      boxShadow: blockContainsHighlighted
                        ? 'inset 3px 0 0 #fde047'
                        : 'none',
                    }}
                  >
                    {block.scriptType === 'slugline' && (
                      <div
                        style={{
                          fontSize: 13,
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
                          fontSize: 13,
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
                      <div style={{ fontSize: 13, lineHeight: 1.42, color: '#ebebeb' }}>
                        {renderSentencesWithWordHighlight(false)}
                      </div>
                    )}

                    {block.scriptType === 'dialogue' && (
                      <div>
                        {showCharHeader && (
                          <div
                            style={{
                              marginLeft: '34%',
                              fontSize: 13,
                              lineHeight: 1.3,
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
                            marginLeft: '14%',
                            width: '70%',
                            fontSize: 13,
                            lineHeight: 1.38,
                            color: '#f0f0f0',
                          }}
                        >
                          {renderSentencesWithWordHighlight(true)}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* RIGHT SIDE: 11×17 Margin Thumbnails aligned beside their script lines (at least 5 across by default!) */}
                  <div
                    onPointerDown={handleRightMarginPointerDown}
                    onPointerMove={handleRightMarginPointerMove}
                    onPointerUp={handleRightMarginPointerUp}
                    onPointerCancel={handleRightMarginPointerUp}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      borderLeft: '1px solid rgba(255,255,255,0.1)',
                      paddingTop: Math.max(4, blockTopPad - 4),
                      paddingBottom: 4,
                      paddingLeft: 12,
                      paddingRight: 12,
                      display: 'grid',
                      gridTemplateColumns: `repeat(${thumbCols}, minmax(0, 1fr))`,
                      alignItems: 'start',
                      gap: 6,
                      cursor: marginCursor,
                      touchAction: 'none',
                      userSelect: 'none',
                    }}
                  >
                    {block.allPanels.map((ap) => (
                      <MarginThumbCard
                        key={ap.panel.id}
                        panel={ap.panel}
                        index={ap.index}
                        isHighlighted={highlightedPanel?.id === ap.panel.id}
                        shotNum={
                          ap.panel.shotId ? shotNumberById.get(ap.panel.shotId) : undefined
                        }
                        thumbWidth={approxThumbWidth}
                        aspectRatio={aspectRatio}
                        canvasBgColor={canvasBgColor}
                        sketchLayerEnabled={sketchLayerEnabled}
                        sketchLayerOpacity={sketchLayerOpacity}
                        registerWrapRef={registerWrapRef}
                        onSelect={onSelectPanel}
                        onOpenFullDraw={(pIdx) => {
                          onJumpToPanel(pIdx);
                          onClose();
                        }}
                      />
                    ))}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Viewport-aligned transparent overlay canvas for continuous live drawing across panels */}
      <canvas
        ref={overlayCanvasRef}
        style={{
          position: 'fixed',
          inset: 0,
          width: '100vw',
          height: '100vh',
          pointerEvents: 'none',
          zIndex: 46,
        }}
      />
    </div>
  );
};
