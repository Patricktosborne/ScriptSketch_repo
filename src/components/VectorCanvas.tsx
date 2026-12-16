import React, { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Undo2, Redo2, Copy, ClipboardPaste } from 'lucide-react';
import {
  DEFAULT_CANVAS_BG,
  evaluatePressureCurve,
  getFrameBounds,
  OnionSkinSettings,
  PerspectiveGuide,
  PressureCurve,
  ToolType,
  VectorElement,
  VectorPoint,
  VectorStroke,
} from '../types';
import {
  computeVectorPaintBucketFill,
  drawVectorElements,
  drawVectorFill,
  drawVectorStroke,
  ensureClockwise,
  getElementsBoundingBox,
  hitTestVectorElement,
  selectElementsInLasso,
  smoothPolygonPoints,
  smoothStrokePoints,
} from '../drawing/vectorRenderer';

interface VectorCanvasProps {
  panelId?: string;
  elements: VectorElement[];
  prevElements?: VectorElement[];
  nextElements?: VectorElement[];
  aspectRatio: number;
  tool: ToolType;
  color: string;
  brushSize: number;
  brushMinSize?: number;
  brushMaxSize?: number;
  smoothing: number;
  fillOpacity?: number;
  pressureEnabled: boolean;
  pressureCurve?: PressureCurve;
  opacityPressureCurve?: PressureCurve;
  onionSkin: OnionSkinSettings;
  selectedIds: Set<string>;
  onSelectedIdsChange: (ids: Set<string>) => void;
  onChangeElements: (next: VectorElement[], commitHistory?: boolean) => void;
  zoom: number;
  pan: { x: number; y: number };
  onZoomChange: (zoom: number) => void;
  onPanChange: (pan: { x: number; y: number }) => void;
  /** Panel hold duration in seconds, displayed in the bottom-right corner of the panel */
  durationSeconds?: number;
  /** When true, highlights the drawing area outline in red */
  isRecordingTiming?: boolean;
  /** When true (e.g. Scratch Pad), renders without a cinema passepartout frame */
  isScratchPad?: boolean;
  /** Background layer rendered underneath the Character layer */
  backgroundElements?: VectorElement[];
  onChangeBackgroundElements?: (next: VectorElement[], commitHistory?: boolean) => void;
  /** Optional Draw Mode faded sketch layer overlaid on top of Character layer */
  sketchElements?: VectorElement[];
  sketchLayerEnabled?: boolean;
  sketchLayerOpacity?: number;
  activeLayer?: 'background' | 'character' | 'sketch';
  onChangeSketchElements?: (next: VectorElement[], commitHistory?: boolean) => void;
  /** Optional Draw Mode per-panel 1/2/3-point perspective guide */
  perspectiveGuide?: PerspectiveGuide;
  isEditingPerspective?: boolean;
  onChangePerspectiveGuide?: (next: PerspectiveGuide) => void;
  /** Optional Undo / Redo callbacks for iPad 2-finger tap Undo & 3-finger tap Redo */
  onUndo?: () => void;
  onRedo?: () => void;
  /** Inline eyedropper mode: clicking/tapping the canvas samples the pixel color under the pointer */
  isEyedropping?: boolean;
  onEyedropColor?: (hex: string) => void;
  /** Custom paper background color for this panel (defaults to 18% neutral grey) */
  canvasBgColor?: string;
  /** Paint bucket gap-closing forgiveness radius (0 = watertight, higher = ignores bigger gaps) */
  paintBucketGapSensitivity?: number;
  /** Non-interactive script text rendered in the passepartout directly below the drawing frame */
  panelText?: string;
  panelCharacter?: string;
  panelCharacterColor?: string;
  panelScriptType?: 'slugline' | 'action' | 'dialogue' | 'transition' | 'blank';
  /** Draw Mode frame action bar (Undo / Redo / Copy / Paste / Clear / + Alt Drawing) anchored just below the seconds info */
  showFrameActions?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  canPaste?: boolean;
  onCopy?: () => void;
  onPaste?: () => void;
  onClear?: () => void;
  onAddAlt?: () => void;
  hasAlts?: boolean;
  /** Optional second color for the Gradient Lasso end stop (null = transparent default) */
  gradientEndColor?: string | null;
  activeGradientStop?: 'start' | 'end';
  onSelectGradientStop?: (stop: 'start' | 'end') => void;
  onResetGradientEndColor?: () => void;
}

export const VectorCanvas: React.FC<VectorCanvasProps> = ({
  panelId,
  elements,
  prevElements,
  nextElements,
  aspectRatio,
  tool,
  color,
  brushSize,
  brushMinSize,
  brushMaxSize,
  smoothing,
  fillOpacity = 1,
  pressureEnabled,
  pressureCurve,
  opacityPressureCurve,
  onionSkin,
  selectedIds,
  onSelectedIdsChange,
  onChangeElements,
  zoom,
  pan,
  onZoomChange,
  onPanChange,
  durationSeconds,
  isRecordingTiming = false,
  isScratchPad = false,
  backgroundElements = [],
  onChangeBackgroundElements,
  sketchElements = [],
  sketchLayerEnabled = false,
  sketchLayerOpacity = 0.35,
  activeLayer = 'character',
  onChangeSketchElements,
  perspectiveGuide,
  isEditingPerspective = false,
  onChangePerspectiveGuide,
  onUndo,
  onRedo,
  isEyedropping = false,
  onEyedropColor,
  canvasBgColor = DEFAULT_CANVAS_BG,
  paintBucketGapSensitivity = 4,
  panelText,
  panelCharacter,
  panelCharacterColor,
  panelScriptType,
  showFrameActions = false,
  canUndo = true,
  canRedo = true,
  canPaste = false,
  onCopy,
  onPaste,
  onClear,
  onAddAlt,
  hasAlts = false,
  gradientEndColor = null,
  activeGradientStop = 'start',
  onSelectGradientStop,
  onResetGradientEndColor,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameActionBarRef = useRef<HTMLDivElement>(null);
  const sketchOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const [viewport, setViewport] = useState({ width: 800, height: 600 });
  const [hoveringVP, setHoveringVP] = useState(false);
  const [draggingVP, setDraggingVP] = useState(false);

  // Active interaction refs for zero-lag stylus drawing
  const activeStrokeRef = useRef<VectorStroke | null>(null);
  const activeLassoRef = useRef<{ x: number; y: number }[] | null>(null);
  // Shift-free Gradient Lasso state:
  // Draw shapes freely to accumulate into one unified shape, live Start/End handles default to
  // first pen touch -> farthest point, drag handles anytime, auto-cement on tool or frame switch!
  const pendingGradientPolygonsRef = useRef<{ x: number; y: number }[][]>([]);
  const activeGradientLineRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const draggingGradHandleRef = useRef<'start' | 'end' | null>(null);
  const gradFirstTouchRef = useRef<{ x: number; y: number } | null>(null);
  const gradManuallyEditedRef = useRef<boolean>(false);
  const lastEndHandleTapRef = useRef<number>(0);
  const isPanningRef = useRef(false);
  const spaceHeldRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const isDraggingSelectionRef = useRef(false);
  const dragSelectionLastRef = useRef<{ x: number; y: number } | null>(null);
  const scalingSelectionRef = useRef<{
    handle: 'tl' | 'tr' | 'bl' | 'br';
    anchorX: number;
    anchorY: number;
    origCornerDx: number;
    origCornerDy: number;
    origElements: VectorElement[];
  } | null>(null);
  const rotatingSelectionRef = useRef<{
    centerX: number;
    centerY: number;
    startAngle: number;
    origElements: VectorElement[];
  } | null>(null);
  const isErasingRef = useRef(false);
  const shiftEraseFilterRef = useRef<'line' | 'fill' | 'gradient' | null>(null);
  const draggingVPIndexRef = useRef<number | null>(null);
  const lastVPClickRef = useRef<{ idx: number; time: number; x: number; y: number } | null>(null);
  const straightLineModeRef = useRef(false);
  // Multi-touch iPad gesture tracking: 2-finger pinch-zoom + pan, 2-finger tap Undo, 3-finger tap Redo
  const activeTouchesRef = useRef<
    Map<number, { x: number; y: number; startX: number; startY: number }>
  >(new Map());
  const touchGestureRef = useRef<{
    maxFingers: number;
    startTime: number;
    moved: boolean;
    prevDist: number | null;
    prevMidX: number | null;
    prevMidY: number | null;
  }>({
    maxFingers: 0,
    startTime: 0,
    moved: false,
    prevDist: null,
    prevMidX: null,
    prevMidY: null,
  });
  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const backgroundElementsRef = useRef(backgroundElements);
  backgroundElementsRef.current = backgroundElements;
  const sketchElementsRef = useRef(sketchElements);
  sketchElementsRef.current = sketchElements;
  const isBgTarget = !isScratchPad && activeLayer === 'background';
  const isSketchTarget = !isScratchPad && sketchLayerEnabled && activeLayer === 'sketch';
  const isCharTarget = !isBgTarget && !isSketchTarget;
  const getTargetElements = () => {
    if (isBgTarget) return backgroundElementsRef.current;
    if (isSketchTarget) return sketchElementsRef.current;
    return elementsRef.current;
  };
  const emitTargetElements = (next: VectorElement[], commitHistory?: boolean) => {
    if (isBgTarget && onChangeBackgroundElements) {
      backgroundElementsRef.current = next;
      onChangeBackgroundElements(next, commitHistory);
    } else if (isSketchTarget && onChangeSketchElements) {
      sketchElementsRef.current = next;
      onChangeSketchElements(next, commitHistory);
    } else {
      elementsRef.current = next;
      onChangeElements(next, commitHistory);
    }
  };

  // Observe container size
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setViewport({ width: Math.floor(width), height: Math.floor(height) });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const commitPendingGradientRef = useRef<() => void>(() => {});
  commitPendingGradientRef.current = () => {
    const polys = pendingGradientPolygonsRef.current;
    const gLine = activeGradientLineRef.current;
    if (polys.length === 0 || !gLine) return;
    pendingGradientPolygonsRef.current = [];
    activeGradientLineRef.current = null;
    draggingGradHandleRef.current = null;
    gradFirstTouchRef.current = null;
    gradManuallyEditedRef.current = false;

    const dist = Math.hypot(gLine.x2 - gLine.x1, gLine.y2 - gLine.y1);
    const finalGradient =
      dist < 2
        ? {
            x1: gLine.x1,
            y1: gLine.y1,
            x2: gLine.x1,
            y2: gLine.y1 + 200,
            ...(gradientEndColor ? { endColor: gradientEndColor } : {}),
          }
        : {
            ...gLine,
            ...(gradientEndColor ? { endColor: gradientEndColor } : {}),
          };

    const newFill: VectorElement = {
      id: uuidv4(),
      kind: 'fill',
      points: polys[0],
      polygons: polys.length > 1 ? polys : undefined,
      color,
      opacity: fillOpacity,
      gradient: finalGradient,
    };
    const next = [...getTargetElements(), newFill];
    emitTargetElements(next, true);
    onResetGradientEndColor?.();
    onSelectGradientStop?.('start');
  };

  // Track Spacebar for temporary pan, Enter to cement gradient, Escape to cancel gradient
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTypingTarget(e.target)) {
        spaceHeldRef.current = true;
      } else if (e.key === 'Enter' && pendingGradientPolygonsRef.current.length > 0) {
        commitPendingGradientRef.current();
        render();
      } else if (e.key === 'Escape' && pendingGradientPolygonsRef.current.length > 0) {
        pendingGradientPolygonsRef.current = [];
        activeGradientLineRef.current = null;
        draggingGradHandleRef.current = null;
        gradFirstTouchRef.current = null;
        gradManuallyEditedRef.current = false;
        render();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeldRef.current = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Auto-cement pending gradient when switching to another tool!
  useEffect(() => {
    if (tool !== 'gradient-lasso' && pendingGradientPolygonsRef.current.length > 0) {
      commitPendingGradientRef.current();
    }
  }, [tool]);

  // Auto-cement pending gradient onto the previous panel when switching frames!
  const prevPanelIdRef = useRef(panelId);
  const prevPanelCommitRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (prevPanelIdRef.current !== panelId) {
      if (pendingGradientPolygonsRef.current.length > 0) {
        prevPanelCommitRef.current();
      }
      prevPanelIdRef.current = panelId;
    }
    prevPanelCommitRef.current = commitPendingGradientRef.current;
  }, [panelId]);

  /**
   * Compute base scale so the frame NEVER takes up the whole viewport:
   * At zoom = 1.0, the cinema frame occupies at most ~66% of the viewport width/height,
   * guaranteeing a generous passepartout / overscan scratch area around all 4 sides!
   */
  const getBaseScale = useCallback(() => {
    const frame = getFrameBounds(aspectRatio);
    const maxW = viewport.width * (isScratchPad ? 0.9 : 0.66);
    const maxH = viewport.height * (isScratchPad ? 0.9 : 0.66);
    return Math.min(maxW / frame.width, maxH / frame.height);
  }, [aspectRatio, viewport.width, viewport.height, isScratchPad]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const scale = getBaseScale() * zoom;
      const cx = viewport.width / 2 + pan.x;
      const cy = viewport.height / 2 + pan.y;
      return {
        x: (sx - cx) / scale,
        y: (sy - cy) / scale,
      };
    },
    [getBaseScale, zoom, viewport.width, viewport.height, pan.x, pan.y]
  );

  // Main render loop
  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = viewport.width;
    const h = viewport.height;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Neutral overscan surface outside the frame; panel BG color is strictly clipped inside the drawing area!
    ctx.fillStyle = isScratchPad ? '#6e6e6e' : DEFAULT_CANVAS_BG;
    ctx.fillRect(0, 0, w, h);

    const scale = getBaseScale() * zoom;
    const cx = w / 2 + pan.x;
    const cy = h / 2 + pan.y;
    const frameWorld = getFrameBounds(aspectRatio);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    if (!isScratchPad) {
      ctx.fillStyle = canvasBgColor;
      ctx.fillRect(frameWorld.left, frameWorld.top, frameWorld.width, frameWorld.height);
    }

    // 2. Onion skin (previous = pink default, next = green default)
    // Only show drawn lines (pen & brush strokes), never fills (lasso-fill, gradient-lasso, paint-bucket)
    if (!isScratchPad && onionSkin.enabled) {
      if (onionSkin.showPrev && prevElements && prevElements.length > 0) {
        const prevLines = prevElements.filter((el) => el.kind === 'stroke');
        if (prevLines.length > 0) {
          drawVectorElements(ctx, prevLines, {
            overrideColor: onionSkin.prevColor,
            alpha: onionSkin.opacity,
          });
        }
      }
      if (onionSkin.showNext && nextElements && nextElements.length > 0) {
        const nextLines = nextElements.filter((el) => el.kind === 'stroke');
        if (nextLines.length > 0) {
          drawVectorElements(ctx, nextLines, {
            overrideColor: onionSkin.nextColor,
            alpha: onionSkin.opacity,
          });
        }
      }
    }

    // 3. Current panel vector elements (fills strictly behind lines)
    // Both Lasso Fill AND Gradient Lasso render their live fill preview STRICTLY BEHIND strokes!
    const isLiveSolidLasso =
      Boolean(activeLassoRef.current && activeLassoRef.current.length > 2 && tool === 'lasso-fill');

    const gradPreviewPolys: { x: number; y: number }[][] = [
      ...pendingGradientPolygonsRef.current,
      ...(tool === 'gradient-lasso' && activeLassoRef.current && activeLassoRef.current.length > 2
        ? [activeLassoRef.current]
        : []),
    ];
    const validGradPolys = gradPreviewPolys.filter((p) => p.length >= 3);
    const isLiveGradLasso = validGradPolys.length > 0;
    const hasLiveFillPreview = isLiveSolidLasso || isLiveGradLasso;

    const drawLiveFillBehindLines = (targetCtx: CanvasRenderingContext2D) => {
      if (isLiveSolidLasso && activeLassoRef.current) {
        const pts = activeLassoRef.current;
        targetCtx.save();
        targetCtx.beginPath();
        targetCtx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) targetCtx.lineTo(pts[i].x, pts[i].y);
        targetCtx.closePath();
        targetCtx.fillStyle = color;
        targetCtx.globalAlpha = fillOpacity;
        targetCtx.fill();
        targetCtx.restore();
      }
      if (isLiveGradLasso) {
        const gLine = activeGradientLineRef.current;
        targetCtx.save();
        if (gLine) {
          drawVectorFill(targetCtx, {
            id: 'grad-preview',
            kind: 'fill',
            points: validGradPolys[0],
            polygons: validGradPolys,
            color,
            opacity: fillOpacity,
            gradient: {
              ...gLine,
              ...(gradientEndColor ? { endColor: gradientEndColor } : {}),
            },
          });
        } else {
          targetCtx.beginPath();
          for (const rawPoly of validGradPolys) {
            const poly = ensureClockwise(rawPoly);
            targetCtx.moveTo(poly[0].x, poly[0].y);
            for (let i = 1; i < poly.length; i++) targetCtx.lineTo(poly[i].x, poly[i].y);
            targetCtx.closePath();
          }
          targetCtx.fillStyle = 'rgba(255, 145, 200, 0.34)';
          targetCtx.fill('nonzero');
        }
        targetCtx.restore();
      }
    };

    // 3a. Background Layer (always rendered UNDERNEATH Character and strictly clipped inside the drawing area!)
    if (!isScratchPad) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(frameWorld.left, frameWorld.top, frameWorld.width, frameWorld.height);
      ctx.clip();
      if (hasLiveFillPreview && isBgTarget) {
        drawVectorElements(
          ctx,
          backgroundElementsRef.current.filter((e) => e.kind === 'fill')
        );
        drawLiveFillBehindLines(ctx);
        drawVectorElements(
          ctx,
          backgroundElementsRef.current.filter((e) => e.kind === 'stroke'),
          { selectedIds }
        );
      } else {
        drawVectorElements(ctx, backgroundElementsRef.current, {
          selectedIds: isBgTarget ? selectedIds : undefined,
        });
      }
      if (activeStrokeRef.current && isBgTarget) {
        drawVectorStroke(ctx, activeStrokeRef.current);
      }
      ctx.restore();
    }

    // 3b. Character Layer (primary draw layer, rendered ON TOP of Background!)
    if (hasLiveFillPreview && isCharTarget) {
      drawVectorElements(
        ctx,
        elementsRef.current.filter((e) => e.kind === 'fill')
      );
      drawLiveFillBehindLines(ctx);
      drawVectorElements(
        ctx,
        elementsRef.current.filter((e) => e.kind === 'stroke'),
        { selectedIds }
      );
    } else {
      drawVectorElements(ctx, elementsRef.current, {
        selectedIds: isCharTarget ? selectedIds : undefined,
      });
    }

    // 3c. Optional Draw Mode Sketch Layer — rendered at FULL 1.0 alpha into a reusable offscreen
    // buffer and composited ONCE at `sketchLayerOpacity` so segment joints & crossing strokes
    // NEVER compound alpha or show irregular color mixing!
    if (!isScratchPad && sketchLayerEnabled) {
      if (!sketchOffscreenRef.current) {
        sketchOffscreenRef.current = document.createElement('canvas');
      }
      const off = sketchOffscreenRef.current;
      const pw = Math.floor(w * dpr);
      const ph = Math.floor(h * dpr);
      if (off.width !== pw || off.height !== ph) {
        off.width = pw;
        off.height = ph;
      }
      const oCtx = off.getContext('2d');
      if (oCtx) {
        oCtx.setTransform(1, 0, 0, 1, 0, 0);
        oCtx.clearRect(0, 0, pw, ph);
        oCtx.save();
        oCtx.scale(dpr, dpr);
        oCtx.translate(cx, cy);
        oCtx.scale(scale, scale);

        if (hasLiveFillPreview && isSketchTarget) {
          drawVectorElements(
            oCtx,
            sketchElementsRef.current.filter((e) => e.kind === 'fill')
          );
          drawLiveFillBehindLines(oCtx);
          drawVectorElements(
            oCtx,
            sketchElementsRef.current.filter((e) => e.kind === 'stroke'),
            { selectedIds }
          );
        } else {
          drawVectorElements(oCtx, sketchElementsRef.current, {
            selectedIds: isSketchTarget ? selectedIds : undefined,
          });
        }
        if (activeStrokeRef.current && isSketchTarget) {
          drawVectorStroke(oCtx, activeStrokeRef.current);
        }
        oCtx.restore();

        // Composite the entire Sketch Layer ONCE onto the main canvas at uniform opacity!
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = Math.max(0.05, Math.min(1, sketchLayerOpacity));
        ctx.drawImage(off, 0, 0, w, h);
        ctx.restore();
      }
    }

    // 4. Live stroke preview (when drawing on Character layer)
    if (activeStrokeRef.current && isCharTarget) {
      drawVectorStroke(ctx, activeStrokeRef.current);
    }

    // 4b. Per-panel 1/2/3-point Perspective Guide Layer (Draw Mode only)
    if (!isScratchPad && perspectiveGuide?.visible) {
      const vpList = perspectiveGuide.points || [];
      if (vpList.length > 0) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, Math.min(1, perspectiveGuide.opacity));
        const rayLen = 6000;
        const vpColors = ['#38bdf8', '#f472b6', '#4ade80'];

        // Horizon line (horizontal through P1 for 1-point, connecting P1 & P2 for 2/3-point)
        ctx.save();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = Math.max(1.2, 1.8 / scale);
        ctx.setLineDash([10 / scale, 6 / scale]);
        ctx.beginPath();
        if (vpList.length === 1) {
          ctx.moveTo(vpList[0].x - rayLen, vpList[0].y);
          ctx.lineTo(vpList[0].x + rayLen, vpList[0].y);
        } else {
          const dx = vpList[1].x - vpList[0].x;
          const dy = vpList[1].y - vpList[0].y;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          ctx.moveTo(vpList[0].x - ux * rayLen, vpList[0].y - uy * rayLen);
          ctx.lineTo(vpList[0].x + ux * rayLen, vpList[0].y + uy * rayLen);
        }
        ctx.stroke();
        ctx.restore();

        // Radial perspective rays from each vanishing point (1, 2, or 3 points!)
        vpList.forEach((vp, vpIdx) => {
          ctx.save();
          ctx.strokeStyle = vpColors[vpIdx % vpColors.length];
          ctx.lineWidth = Math.max(0.9, 1.15 / scale);
          const rayCount = 24;
          ctx.beginPath();
          for (let r = 0; r < rayCount; r++) {
            const angle = (r / rayCount) * Math.PI * 2;
            ctx.moveTo(vp.x, vp.y);
            ctx.lineTo(vp.x + Math.cos(angle) * rayLen, vp.y + Math.sin(angle) * rayLen);
          }
          ctx.stroke();
          ctx.restore();
        });

        // Draggable vanishing point handles (always visible when editing, subtle dot when drawing)
        vpList.forEach((vp, vpIdx) => {
          const handleR = (isEditingPerspective ? 11 : 5) / scale;
          ctx.save();
          ctx.globalAlpha = isEditingPerspective ? 1 : Math.max(0.4, perspectiveGuide.opacity);
          ctx.fillStyle = vpColors[vpIdx % vpColors.length];
          ctx.strokeStyle = '#111111';
          ctx.lineWidth = 2 / scale;
          ctx.beginPath();
          ctx.arc(vp.x, vp.y, handleR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (isEditingPerspective) {
            ctx.fillStyle = '#111111';
            ctx.font = `bold ${Math.round(11 / scale)}px "Courier New", monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(vpIdx + 1), vp.x, vp.y + 0.5 / scale);
          }
          ctx.restore();
        });

        ctx.restore();
      }
    }

    // 5. Live lasso-select outline (solid thin line; lasso-fill already shows its live fill color with no dotted border)
    if (activeLassoRef.current && activeLassoRef.current.length > 1 && tool === 'select') {
      const pts = activeLassoRef.current;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = Math.max(1.5, 2 / scale);
      ctx.stroke();
      ctx.restore();
    }

    // 5b. Live draggable Gradient Extreme Handles ONLY (gradient fill itself was already drawn BEHIND strokes above!)
    if (isLiveGradLasso && activeGradientLineRef.current) {
      const gLine = activeGradientLineRef.current;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.lineWidth = Math.max(1.2, 1.5 / scale);
      ctx.beginPath();
      ctx.moveTo(gLine.x1, gLine.y1);
      ctx.lineTo(gLine.x2, gLine.y2);
      ctx.stroke();

      const dotR = Math.max(6, 10 / scale);

      // Start handle (color 1)
      ctx.fillStyle = color;
      ctx.strokeStyle = activeGradientStop === 'start' ? '#38bdf8' : '#ffffff';
      ctx.lineWidth = Math.max(2, (activeGradientStop === 'start' ? 3.2 : 2.2) / scale);
      ctx.beginPath();
      ctx.arc(gLine.x1, gLine.y1, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // End handle (transparent by default, or second color when selected & colored)
      ctx.fillStyle = gradientEndColor || 'rgba(20, 20, 20, 0.72)';
      ctx.strokeStyle = activeGradientStop === 'end' ? '#38bdf8' : '#ffffff';
      ctx.lineWidth = Math.max(2, (activeGradientStop === 'end' ? 3.2 : 2.2) / scale);
      ctx.beginPath();
      ctx.arc(gLine.x2, gLine.y2, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Subtle diagonal slash inside End circle when it is Transparent (no endColor set)
      if (!gradientEndColor) {
        const sr = dotR * 0.62;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.lineWidth = Math.max(1.2, 1.5 / scale);
        ctx.beginPath();
        ctx.moveTo(gLine.x2 - sr, gLine.y2 + sr);
        ctx.lineTo(gLine.x2 + sr, gLine.y2 - sr);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5c. Corner Scale Handles + Top-Center Rotate Handle on active Lasso Selection
    if (selectedIds.size > 0) {
      const selEls = getTargetElements().filter((el) => selectedIds.has(el.id));
      const box = getElementsBoundingBox(selEls);
      if (box) {
        const pad = 10;
        const corners = [
          { x: box.minX - pad, y: box.minY - pad },
          { x: box.maxX + pad, y: box.minY - pad },
          { x: box.minX - pad, y: box.maxY + pad },
          { x: box.maxX + pad, y: box.maxY + pad },
        ];
        const hr = Math.max(5.5, 6.5 / scale);
        const topCx = (box.minX + box.maxX) * 0.5;
        const topY = box.minY - pad;
        const stemLen = Math.max(22, 28 / scale);
        const rotY = topY - stemLen;
        const rotR = Math.max(6.5, 7.5 / scale);

        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(1.8, 2.2 / scale);

        // Rotate stem + circular handle above top-center
        ctx.beginPath();
        ctx.moveTo(topCx, topY);
        ctx.lineTo(topCx, rotY + rotR);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(topCx, rotY, rotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Corner scale handles
        for (const c of corners) {
          ctx.beginPath();
          ctx.rect(c.x - hr, c.y - hr, hr * 2, hr * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Subtle center pivot dot while actively rotating
        if (rotatingSelectionRef.current) {
          const { centerX, centerY } = rotatingSelectionRef.current;
          ctx.fillStyle = '#38bdf8';
          ctx.beginPath();
          ctx.arc(centerX, centerY, Math.max(3.5, 4.5 / scale), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    ctx.restore(); // back to screen pixels

    // 6. 70% Neutral Dark Grey Passepartout around the cinema frame so overscan lines
    // drawn outside the box remain clearly visible while framing the shot!
    if (!isScratchPad) {
      const frame = getFrameBounds(aspectRatio);
      const fx = cx + frame.left * scale;
      const fy = cy + frame.top * scale;
      const fw = frame.width * scale;
      const fh = frame.height * scale;

      ctx.save();
      ctx.fillStyle = 'rgba(38, 38, 38, 0.70)';
      ctx.beginPath();
      // Outer viewport rect
      ctx.rect(0, 0, w, h);
      // Inner cinema frame hole (even-odd rule)
      ctx.rect(fx, fy, fw, fh);
      ctx.fill('evenodd');

      // Crisp border around active frame — bright RED while recording timing!
      if (isRecordingTiming) {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
      } else {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1;
      }
      ctx.strokeRect(fx, fy, fw, fh);

      // Panel hold time in seconds (to the tenths decimal place) in the bottom-right of the panel
      if (durationSeconds !== undefined) {
        const label = `${durationSeconds.toFixed(1)}s`;
        ctx.font = 'bold 12px "Courier New", Courier, monospace';
        const metrics = ctx.measureText(label);
        const padX = 7;
        const boxW = metrics.width + padX * 2;
        const boxH = 20;
        const bx = fx + fw - boxW - 8;
        const by = fy + fh - boxH - 8;

        ctx.fillStyle = isRecordingTiming
          ? 'rgba(239, 68, 68, 0.85)'
          : 'rgba(16, 16, 20, 0.72)';
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 4);
        ctx.fill();

        ctx.fillStyle = '#f4f4f7';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + boxW - padX, by + boxH / 2 + 0.5);
      }

      // Non-interactive script text below the bottom of the drawing area in the passepartout.
      // Reserve space for the right-aligned Undo/Redo/Clear/+Alt action bar so long text wraps cleanly and never runs under it.
      const trimmedText = (panelText || '').trim();
      const hasChar = panelScriptType === 'dialogue' && Boolean(panelCharacter);
      if (trimmedText || hasChar) {
        const hasActionBar = Boolean(onUndo || onRedo || onCopy || onPaste || onClear || onAddAlt);
        const actionBarW = hasActionBar ? (frameActionBarRef.current?.offsetWidth || 295) + 18 : 0;
        const textLeft = Math.max(16, fx);
        const safeRight = Math.min(w - 16, fx + fw - actionBarW);
        const sideBySideAvailW = safeRight - textLeft;
        const placeBelowActionBar = hasActionBar && sideBySideAvailW < 180;

        const maxTextW = placeBelowActionBar
          ? Math.max(160, Math.min(fw, w - 32))
          : Math.max(180, sideBySideAvailW);
        const textX = placeBelowActionBar ? fx + fw / 2 : textLeft;
        let textY = placeBelowActionBar ? fy + fh + 46 : fy + fh + 14;

        ctx.save();
        ctx.textAlign = placeBelowActionBar ? 'center' : 'left';
        ctx.textBaseline = 'top';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = 4;

        if (hasChar && panelCharacter) {
          ctx.font = 'bold 12px "Courier New", Courier, monospace';
          ctx.fillStyle = panelCharacterColor || '#38bdf8';
          ctx.fillText(panelCharacter.toUpperCase(), textX, textY, maxTextW);
          textY += 16;
        }

        if (trimmedText) {
          const isSlug = panelScriptType === 'slugline';
          ctx.font = isSlug
            ? 'bold 13px "Courier New", Courier, monospace'
            : '13px "Courier New", Courier, monospace';
          ctx.fillStyle = isSlug ? 'rgba(253, 224, 71, 0.9)' : 'rgba(240, 240, 240, 0.86)';

          // Word-wrap cleanly up to 4 lines inside the safe passepartout width
          const maxLines = 4;
          const words = trimmedText.split(/\s+/);
          const lines: string[] = [];
          let currLine = '';
          let truncated = false;
          for (let wi = 0; wi < words.length; wi++) {
            const word = words[wi];
            const test = currLine ? `${currLine} ${word}` : word;
            if (ctx.measureText(test).width > maxTextW && currLine) {
              lines.push(currLine);
              currLine = word;
              if (lines.length === maxLines) {
                truncated = true;
                break;
              }
            } else {
              currLine = test;
            }
          }
          if (!truncated && lines.length < maxLines && currLine) {
            lines.push(currLine);
          } else if (truncated && lines.length === maxLines) {
            lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.,;:\s]+$/, '')}...`;
          }

          for (let li = 0; li < lines.length; li++) {
            ctx.fillText(lines[li], textX, textY + li * 17, maxTextW);
          }
        }
        ctx.restore();
      }
      ctx.restore();
    }

    ctx.restore();
  }, [
    viewport,
    aspectRatio,
    getBaseScale,
    zoom,
    pan,
    onionSkin,
    prevElements,
    nextElements,
    selectedIds,
    tool,
    color,
    fillOpacity,
    durationSeconds,
    isRecordingTiming,
    isScratchPad,
    sketchLayerEnabled,
    sketchLayerOpacity,
    isBgTarget,
    isCharTarget,
    isSketchTarget,
    perspectiveGuide,
    isEditingPerspective,
    canvasBgColor,
    panelText,
    panelCharacter,
    panelCharacterColor,
    panelScriptType,
    gradientEndColor,
    activeGradientStop,
  ]);

  // Coalesce high-frequency (120-240Hz) Apple Pencil / Wacom pointermove renders to 1 per display frame
  const renderRafRef = useRef<number | null>(null);
  const renderLatestRef = useRef(render);
  renderLatestRef.current = render;
  const scheduleRender = useCallback(() => {
    if (renderRafRef.current !== null) return;
    renderRafRef.current = requestAnimationFrame(() => {
      renderRafRef.current = null;
      renderLatestRef.current();
    });
  }, []);
  useEffect(() => {
    return () => {
      if (renderRafRef.current !== null) cancelAnimationFrame(renderRafRef.current);
    };
  }, []);

  useEffect(() => {
    render();
  }, [render, elements, backgroundElements, sketchElements]);

  const getEraseCategory = (el: VectorElement): 'line' | 'fill' | 'gradient' => {
    if (el.kind === 'stroke') return 'line';
    return el.gradient ? 'gradient' : 'fill';
  };

  const eraseAtPoint = (worldX: number, worldY: number, shiftHeld = false) => {
    const scale = getBaseScale() * zoom;
    const hitTol = Math.max(12, 14 / scale);
    const target = getTargetElements();
    const lockedType = shiftHeld ? shiftEraseFilterRef.current : null;
    const candidates = lockedType
      ? target.filter((el) => getEraseCategory(el) === lockedType)
      : target;
    const hitId = hitTestVectorElement(candidates, worldX, worldY, hitTol);
    if (hitId) {
      if (shiftHeld && shiftEraseFilterRef.current === null) {
        const hitEl = candidates.find((el) => el.id === hitId);
        if (hitEl) shiftEraseFilterRef.current = getEraseCategory(hitEl);
      }
      const next = target.filter((e) => e.id !== hitId);
      emitTargetElements(next, true);
      if (selectedIds.has(hitId)) {
        const nextSel = new Set(selectedIds);
        nextSel.delete(hitId);
        onSelectedIdsChange(nextSel);
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);

    // Multi-touch tracking for iPad gestures (2-finger pan & pinch-zoom, 2-finger tap Undo, 3-finger tap Redo)
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
      });
      const count = activeTouchesRef.current.size;
      if (count === 1) {
        touchGestureRef.current = {
          maxFingers: 1,
          startTime: performance.now(),
          moved: false,
          prevDist: null,
          prevMidX: null,
          prevMidY: null,
        };
      } else {
        touchGestureRef.current.maxFingers = Math.max(touchGestureRef.current.maxFingers, count);
        // Cancel any accidental 1-finger stroke/lasso/erase that began just before the 2nd finger landed
        activeStrokeRef.current = null;
        activeLassoRef.current = null;
        activeGradientLineRef.current = null;
        isErasingRef.current = false;
        isDraggingSelectionRef.current = false;
        if (count === 2) {
          const pts = Array.from(activeTouchesRef.current.values());
          touchGestureRef.current.prevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          touchGestureRef.current.prevMidX = (pts[0].x + pts[1].x) / 2;
          touchGestureRef.current.prevMidY = (pts[0].y + pts[1].y) / 2;
        }
        render();
        return;
      }
    }

    // Eyedropper color sampling (armed Pipette button or Alt+Click on canvas)
    if ((isEyedropping || e.altKey) && onEyedropColor && e.button === 0) {
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const px = Math.max(0, Math.min(canvas.width - 1, Math.round((e.clientX - rect.left) * dpr)));
        const py = Math.max(0, Math.min(canvas.height - 1, Math.round((e.clientY - rect.top) * dpr)));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const data = ctx.getImageData(px, py, 1, 1).data;
          const hex = `#${[data[0], data[1], data[2]]
            .map((v) => v.toString(16).padStart(2, '0'))
            .join('')}`;
          onEyedropColor(hex);
          return;
        }
      }
    }

    // Middle mouse, right-click, pan tool, or Spacebar+drag -> pan
    if (e.button === 1 || e.button === 2 || tool === 'pan' || spaceHeldRef.current) {
      isPanningRef.current = true;
      panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      return;
    }

    const pt = screenToWorld(e.clientX, e.clientY);

    // Draw Mode Perspective Guide editing: click to add 1, 2, or 3 vanishing points, or drag existing points!
    if (!isScratchPad && isEditingPerspective && onChangePerspectiveGuide) {
      const currentGuide: PerspectiveGuide = perspectiveGuide || {
        visible: true,
        opacity: 0.35,
        points: [],
      };
      const scale = getBaseScale() * zoom;
      const hitRadius = 18 / Math.max(0.2, scale);
      const hitIdx = currentGuide.points.findIndex(
        (vp) => Math.hypot(vp.x - pt.x, vp.y - pt.y) <= hitRadius
      );
      if (hitIdx >= 0) {
        const now = performance.now();
        const prevClick = lastVPClickRef.current;
        if (
          prevClick &&
          prevClick.idx === hitIdx &&
          now - prevClick.time < 380 &&
          Math.hypot(pt.x - prevClick.x, pt.y - prevClick.y) <= hitRadius * 1.5
        ) {
          // Double-clicking a vanishing point removes it
          lastVPClickRef.current = null;
          draggingVPIndexRef.current = null;
          setDraggingVP(false);
          onChangePerspectiveGuide({
            ...currentGuide,
            points: currentGuide.points.filter((_, i) => i !== hitIdx),
          });
          return;
        }
        lastVPClickRef.current = { idx: hitIdx, time: now, x: pt.x, y: pt.y };
        draggingVPIndexRef.current = hitIdx;
        setDraggingVP(true);
        return;
      }
      if (currentGuide.points.length < 3) {
        const nextPoints = [...currentGuide.points, { x: pt.x, y: pt.y }];
        onChangePerspectiveGuide({
          ...currentGuide,
          visible: true,
          points: nextPoints,
        });
        draggingVPIndexRef.current = nextPoints.length - 1;
        setDraggingVP(true);
        return;
      }
      return;
    }

    // Wacom pen barrel eraser button (pointerType === 'pen' && e.buttons === 32)
    const isPenEraser = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);

    if (tool === 'paint-bucket') {
      // Flood-fill bounded by all visible strokes on the panel; commit as a clean VectorFill behind lines!
      const boundaryEls: VectorElement[] = [
        ...backgroundElementsRef.current,
        ...elementsRef.current,
        ...(sketchLayerEnabled ? sketchElementsRef.current : []),
      ];
      const fillEl = computeVectorPaintBucketFill(
        boundaryEls,
        aspectRatio,
        pt.x,
        pt.y,
        color,
        fillOpacity,
        uuidv4(),
        paintBucketGapSensitivity
      );
      if (fillEl) {
        emitTargetElements([...getTargetElements(), fillEl], true);
      }
      return;
    }

    if (tool === 'eraser' || isPenEraser) {
      isErasingRef.current = true;
      shiftEraseFilterRef.current = null;
      eraseAtPoint(pt.x, pt.y, e.shiftKey);
      return;
    }

    if (tool === 'select') {
      // 1. Check top-center rotate handle and corner scale handles first!
      if (selectedIds.size > 0) {
        const targetEls = getTargetElements();
        const selEls = targetEls.filter((el) => selectedIds.has(el.id));
        const box = getElementsBoundingBox(selEls);
        if (box) {
          const pad = 10;
          const scale = getBaseScale() * zoom;
          const hitR = 20 / Math.max(0.2, scale);
          const topCx = (box.minX + box.maxX) * 0.5;
          const stemLen = Math.max(22, 28 / scale);
          const rotY = box.minY - pad - stemLen;
          if (Math.hypot(pt.x - topCx, pt.y - rotY) <= hitR * 1.15) {
            const centerX = (box.minX + box.maxX) * 0.5;
            const centerY = (box.minY + box.maxY) * 0.5;
            rotatingSelectionRef.current = {
              centerX,
              centerY,
              startAngle: Math.atan2(pt.y - centerY, pt.x - centerX),
              origElements: targetEls,
            };
            render();
            return;
          }
          const handles: {
            id: 'tl' | 'tr' | 'bl' | 'br';
            hx: number;
            hy: number;
            ax: number;
            ay: number;
          }[] = [
            { id: 'tl', hx: box.minX - pad, hy: box.minY - pad, ax: box.maxX + pad, ay: box.maxY + pad },
            { id: 'tr', hx: box.maxX + pad, hy: box.minY - pad, ax: box.minX - pad, ay: box.maxY + pad },
            { id: 'bl', hx: box.minX - pad, hy: box.maxY + pad, ax: box.maxX + pad, ay: box.minY - pad },
            { id: 'br', hx: box.maxX + pad, hy: box.maxY + pad, ax: box.minX - pad, ay: box.minY - pad },
          ];
          for (const h of handles) {
            if (Math.hypot(pt.x - h.hx, pt.y - h.hy) <= hitR) {
              scalingSelectionRef.current = {
                handle: h.id,
                anchorX: h.ax,
                anchorY: h.ay,
                origCornerDx: h.hx - h.ax || (h.id === 'tl' || h.id === 'bl' ? -1 : 1),
                origCornerDy: h.hy - h.ay || (h.id === 'tl' || h.id === 'tr' ? -1 : 1),
                origElements: targetEls,
              };
              return;
            }
          }
          // 2. Otherwise check if clicking inside selection bounding box to drag-move
          if (
            pt.x >= box.minX - 14 &&
            pt.x <= box.maxX + 14 &&
            pt.y >= box.minY - 14 &&
            pt.y <= box.maxY + 14
          ) {
            isDraggingSelectionRef.current = true;
            dragSelectionLastRef.current = pt;
            return;
          }
        }
      }
      // Otherwise start a lasso selection
      activeLassoRef.current = [pt];
      render();
      return;
    }

    if (tool === 'lasso-fill') {
      activeLassoRef.current = [pt];
      render();
      return;
    }

    if (tool === 'gradient-lasso') {
      // Check if grabbing either live gradient handle (Start or End) to move it!
      if (activeGradientLineRef.current) {
        const gLine = activeGradientLineRef.current;
        const scale = getBaseScale() * zoom;
        const hitR = 24 / Math.max(0.2, scale);
        if (Math.hypot(pt.x - gLine.x1, pt.y - gLine.y1) <= hitR) {
          draggingGradHandleRef.current = 'start';
          gradManuallyEditedRef.current = true;
          onSelectGradientStop?.('start');
          render();
          return;
        }
        if (Math.hypot(pt.x - gLine.x2, pt.y - gLine.y2) <= hitR) {
          const now = performance.now();
          if (now - lastEndHandleTapRef.current < 350 && gradientEndColor) {
            lastEndHandleTapRef.current = 0;
            onResetGradientEndColor?.();
          } else {
            lastEndHandleTapRef.current = now;
          }
          draggingGradHandleRef.current = 'end';
          gradManuallyEditedRef.current = true;
          onSelectGradientStop?.('end');
          render();
          return;
        }
      }
      // Otherwise start drawing a new shape to add to the gradient selection (no Shift key needed!)
      if (!gradFirstTouchRef.current) {
        gradFirstTouchRef.current = { x: pt.x, y: pt.y };
      }
      activeLassoRef.current = [pt];
      render();
      return;
    }

    // Pen or Charcoal tool (holding Shift draws a straight line while obeying pen pressure!)
    const rawPressure = e.pointerType === 'pen' ? e.pressure : 0.65;
    straightLineModeRef.current = e.shiftKey;
    const baseP = rawPressure > 0 ? Math.min(1, rawPressure) : 0.5;
    const mappedOp =
      pressureEnabled && opacityPressureCurve
        ? evaluatePressureCurve(baseP, opacityPressureCurve)
        : undefined;
    const p: VectorPoint = {
      x: pt.x,
      y: pt.y,
      pressure: evaluatePressureCurve(baseP, pressureCurve),
      ...(mappedOp !== undefined && mappedOp < 0.995 ? { opacity: mappedOp } : {}),
    };
    activeStrokeRef.current = {
      id: uuidv4(),
      kind: 'stroke',
      brushType: tool === 'charcoal' ? 'charcoal' : 'pen',
      points: [p],
      color,
      size: brushSize,
      ...(brushMinSize !== undefined && brushMaxSize !== undefined
        ? { minSize: brushMinSize, maxSize: brushMaxSize }
        : {}),
      pressureEnabled,
    };
    render();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch' && activeTouchesRef.current.has(e.pointerId)) {
      const t = activeTouchesRef.current.get(e.pointerId)!;
      t.x = e.clientX;
      t.y = e.clientY;
      if (Math.hypot(t.x - t.startX, t.y - t.startY) > 14) {
        touchGestureRef.current.moved = true;
      }

      if (activeTouchesRef.current.size === 2) {
        const pts = Array.from(activeTouchesRef.current.values());
        const currDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const currMidX = (pts[0].x + pts[1].x) / 2;
        const currMidY = (pts[0].y + pts[1].y) / 2;
        const g = touchGestureRef.current;

        if (g.prevDist && g.prevMidX !== null && g.prevMidY !== null) {
          const scaleFactor = currDist / Math.max(12, g.prevDist);
          const nextZoom = Math.max(0.25, Math.min(8, zoom * scaleFactor));
          const zoomRatio = nextZoom / zoom;
          const canvas = canvasRef.current;
          const rect = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
          const midRelX = currMidX - rect.left - viewport.width / 2;
          const midRelY = currMidY - rect.top - viewport.height / 2;
          const dx = currMidX - g.prevMidX;
          const dy = currMidY - g.prevMidY;
          const nextPanX = midRelX - (midRelX - pan.x) * zoomRatio + dx;
          const nextPanY = midRelY - (midRelY - pan.y) * zoomRatio + dy;

          if (Math.abs(currDist - g.prevDist) > 1.5 || Math.hypot(dx, dy) > 1) {
            touchGestureRef.current.moved = true;
          }
          onZoomChange(nextZoom);
          onPanChange({ x: nextPanX, y: nextPanY });
        }

        g.prevDist = currDist;
        g.prevMidX = currMidX;
        g.prevMidY = currMidY;
        return;
      }

      if (activeTouchesRef.current.size > 2) {
        return;
      }
    }

    if (isPanningRef.current && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      onPanChange({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
      return;
    }

    if (
      draggingVPIndexRef.current !== null &&
      perspectiveGuide &&
      onChangePerspectiveGuide
    ) {
      const pt = screenToWorld(e.clientX, e.clientY);
      const vpIdx = draggingVPIndexRef.current;
      if (
        lastVPClickRef.current &&
        Math.hypot(pt.x - lastVPClickRef.current.x, pt.y - lastVPClickRef.current.y) > 6
      ) {
        lastVPClickRef.current = null;
      }
      onChangePerspectiveGuide({
        ...perspectiveGuide,
        points: perspectiveGuide.points.map((vp, i) =>
          i === vpIdx ? { x: pt.x, y: pt.y } : vp
        ),
      });
      return;
    }

    // Hover feedback in Perspective Mode: turn cursor to a grab hand when over a vanishing point handle
    if (!isScratchPad && isEditingPerspective && perspectiveGuide?.points?.length) {
      const pt = screenToWorld(e.clientX, e.clientY);
      const scale = getBaseScale() * zoom;
      const hitRadius = 18 / Math.max(0.2, scale);
      const isOver = perspectiveGuide.points.some(
        (vp) => Math.hypot(vp.x - pt.x, vp.y - pt.y) <= hitRadius
      );
      if (isOver !== hoveringVP) setHoveringVP(isOver);
    } else if (hoveringVP) {
      setHoveringVP(false);
    }

    if (isErasingRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      eraseAtPoint(pt.x, pt.y, e.shiftKey);
      return;
    }

    if (rotatingSelectionRef.current) {
      const rot = rotatingSelectionRef.current;
      const pt = screenToWorld(e.clientX, e.clientY);
      let delta = Math.atan2(pt.y - rot.centerY, pt.x - rot.centerX) - rot.startAngle;
      if (e.shiftKey) {
        // Hold Shift to snap rotation to 15-degree increments
        const snap = Math.PI / 12;
        delta = Math.round(delta / snap) * snap;
      }
      const cos = Math.cos(delta);
      const sin = Math.sin(delta);
      const rotPt = (x: number, y: number) => {
        const dx = x - rot.centerX;
        const dy = y - rot.centerY;
        return {
          x: rot.centerX + dx * cos - dy * sin,
          y: rot.centerY + dx * sin + dy * cos,
        };
      };

      const rotated = rot.origElements.map((el) => {
        if (!selectedIds.has(el.id)) return el;
        if (el.kind === 'stroke') {
          return {
            ...el,
            points: el.points.map((p) => {
              const rp = rotPt(p.x, p.y);
              return { ...p, x: rp.x, y: rp.y };
            }),
          };
        }
        return {
          ...el,
          points: el.points.map((p) => rotPt(p.x, p.y)),
          polygons: el.polygons
            ? el.polygons.map((poly) => poly.map((p) => rotPt(p.x, p.y)))
            : undefined,
          gradient: el.gradient
            ? (() => {
                const g1 = rotPt(el.gradient.x1, el.gradient.y1);
                const g2 = rotPt(el.gradient.x2, el.gradient.y2);
                return {
                  x1: g1.x,
                  y1: g1.y,
                  x2: g2.x,
                  y2: g2.y,
                  ...(el.gradient.endColor ? { endColor: el.gradient.endColor } : {}),
                };
              })()
            : undefined,
        };
      });
      emitTargetElements(rotated, false);
      return;
    }

    if (scalingSelectionRef.current) {
      const sc = scalingSelectionRef.current;
      const pt = screenToWorld(e.clientX, e.clientY);
      const rx = (pt.x - sc.anchorX) / sc.origCornerDx;
      const ry = (pt.y - sc.anchorY) / sc.origCornerDy;
      let sx: number;
      let sy: number;
      if (e.shiftKey) {
        // Hold Shift for free non-uniform horizontal/vertical stretch
        sx = Math.max(0.08, Math.min(12, rx));
        sy = Math.max(0.08, Math.min(12, ry));
      } else {
        // Default: smooth proportional uniform scale
        const uniform = Math.max(0.08, Math.min(12, (rx + ry) * 0.5));
        sx = uniform;
        sy = uniform;
      }

      const scaleX = (x: number) => sc.anchorX + (x - sc.anchorX) * sx;
      const scaleY = (y: number) => sc.anchorY + (y - sc.anchorY) * sy;

      const scaled = sc.origElements.map((el) => {
        if (!selectedIds.has(el.id)) return el;
        if (el.kind === 'stroke') {
          // Keep stroke.size / minSize / maxSize completely unchanged while scaling geometry!
          return {
            ...el,
            points: el.points.map((p) => ({
              ...p,
              x: scaleX(p.x),
              y: scaleY(p.y),
            })),
          };
        }
        return {
          ...el,
          points: el.points.map((p) => ({ x: scaleX(p.x), y: scaleY(p.y) })),
          polygons: el.polygons
            ? el.polygons.map((poly) =>
                poly.map((p) => ({ x: scaleX(p.x), y: scaleY(p.y) }))
              )
            : undefined,
          gradient: el.gradient
            ? {
                x1: scaleX(el.gradient.x1),
                y1: scaleY(el.gradient.y1),
                x2: scaleX(el.gradient.x2),
                y2: scaleY(el.gradient.y2),
                ...(el.gradient.endColor ? { endColor: el.gradient.endColor } : {}),
              }
            : undefined,
        };
      });
      emitTargetElements(scaled, false);
      return;
    }

    if (isDraggingSelectionRef.current && dragSelectionLastRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      const dx = pt.x - dragSelectionLastRef.current.x;
      const dy = pt.y - dragSelectionLastRef.current.y;
      dragSelectionLastRef.current = pt;

      const moved = getTargetElements().map((el) => {
        if (!selectedIds.has(el.id)) return el;
        if (el.kind === 'stroke') {
          return {
            ...el,
            points: el.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
          };
        }
        return {
          ...el,
          points: el.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          polygons: el.polygons
            ? el.polygons.map((poly) =>
                poly.map((p) => ({ x: p.x + dx, y: p.y + dy }))
              )
            : undefined,
          gradient: el.gradient
            ? {
                x1: el.gradient.x1 + dx,
                y1: el.gradient.y1 + dy,
                x2: el.gradient.x2 + dx,
                y2: el.gradient.y2 + dy,
                ...(el.gradient.endColor ? { endColor: el.gradient.endColor } : {}),
              }
            : undefined,
        };
      });
      emitTargetElements(moved, false);
      return;
    }

    if (draggingGradHandleRef.current && activeGradientLineRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      if (draggingGradHandleRef.current === 'start') {
        activeGradientLineRef.current = {
          ...activeGradientLineRef.current,
          x1: pt.x,
          y1: pt.y,
        };
      } else {
        activeGradientLineRef.current = {
          ...activeGradientLineRef.current,
          x2: pt.x,
          y2: pt.y,
        };
      }
      scheduleRender();
      return;
    }

    if (activeLassoRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      const last = activeLassoRef.current[activeLassoRef.current.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
        activeLassoRef.current.push(pt);
        scheduleRender();
      }
      return;
    }

    if (activeStrokeRef.current) {
      // Use getCoalescedEvents for ultra-high-frequency Wacom pen tracking
      const nativeEvent = e.nativeEvent as PointerEvent;
      const events =
        typeof nativeEvent.getCoalescedEvents === 'function'
          ? nativeEvent.getCoalescedEvents()
          : [nativeEvent];
      const list = events.length > 0 ? events : [nativeEvent];
      if (e.shiftKey) straightLineModeRef.current = true;

      for (const ev of list) {
        const pt = screenToWorld(ev.clientX, ev.clientY);
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        const pts = activeStrokeRef.current.points;
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
          const rawP = ev.pointerType === 'pen' ? ev.pressure : 0.65;
          const validRawP = Number.isFinite(rawP) && rawP > 0 ? Math.min(1, rawP) : null;
          const safePressure =
            validRawP !== null
              ? evaluatePressureCurve(validRawP, pressureCurve)
              : last?.pressure ?? evaluatePressureCurve(0.5, pressureCurve);
          const safeOp =
            pressureEnabled && opacityPressureCurve
              ? validRawP !== null
                ? evaluatePressureCurve(validRawP, opacityPressureCurve)
                : last?.opacity ?? evaluatePressureCurve(0.5, opacityPressureCurve)
              : undefined;
          pts.push({
            x: pt.x,
            y: pt.y,
            pressure: safePressure,
            ...(safeOp !== undefined && safeOp < 0.995 ? { opacity: safeOp } : {}),
          });
        }
      }

      // Holding Shift snaps all recorded points onto a razor-straight line from start -> end
      // while preserving every individual point's pen pressure!
      if ((e.shiftKey || straightLineModeRef.current) && activeStrokeRef.current.points.length >= 2) {
        const pts = activeStrokeRef.current.points;
        const start = pts[0];
        const end = pts[pts.length - 1];
        const n = pts.length - 1;
        for (let i = 1; i < n; i++) {
          const t = i / n;
          pts[i] = {
            x: start.x + (end.x - start.x) * t,
            y: start.y + (end.y - start.y) * t,
            pressure: pts[i].pressure,
            ...(pts[i].opacity !== undefined ? { opacity: pts[i].opacity } : {}),
          };
        }
      }
      scheduleRender();
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (e && e.pointerType === 'touch') {
      activeTouchesRef.current.delete(e.pointerId);
      touchGestureRef.current.prevDist = null;
      touchGestureRef.current.prevMidX = null;
      touchGestureRef.current.prevMidY = null;

      if (activeTouchesRef.current.size === 0) {
        const g = touchGestureRef.current;
        const elapsed = performance.now() - g.startTime;
        if (!g.moved && elapsed < 360) {
          if (g.maxFingers === 2) {
            onUndo?.();
          } else if (g.maxFingers === 3) {
            onRedo?.();
          }
        }
        const wasMulti = g.maxFingers >= 2;
        touchGestureRef.current.maxFingers = 0;
        if (wasMulti) {
          activeStrokeRef.current = null;
          activeLassoRef.current = null;
          render();
          return;
        }
      } else {
        return;
      }
    }

    if (draggingVPIndexRef.current !== null) {
      draggingVPIndexRef.current = null;
      setDraggingVP(false);
      return;
    }
    straightLineModeRef.current = false;
    if (isPanningRef.current) {
      isPanningRef.current = false;
      panStartRef.current = null;
      return;
    }

    if (isErasingRef.current) {
      isErasingRef.current = false;
      shiftEraseFilterRef.current = null;
      return;
    }

    if (rotatingSelectionRef.current) {
      rotatingSelectionRef.current = null;
      emitTargetElements(getTargetElements(), true);
      return;
    }

    if (scalingSelectionRef.current) {
      scalingSelectionRef.current = null;
      emitTargetElements(getTargetElements(), true);
      return;
    }

    if (isDraggingSelectionRef.current) {
      isDraggingSelectionRef.current = false;
      dragSelectionLastRef.current = null;
      emitTargetElements(getTargetElements(), true);
      return;
    }

    if (draggingGradHandleRef.current) {
      draggingGradHandleRef.current = null;
      render();
      return;
    }

    if (activeLassoRef.current) {
      const pts = activeLassoRef.current;
      activeLassoRef.current = null;
      if (tool === 'lasso-fill' && pts.length >= 3) {
        const smoothed = smoothing > 0 ? smoothPolygonPoints(pts, smoothing) : pts;
        const newFill: VectorElement = {
          id: uuidv4(),
          kind: 'fill',
          points: smoothed,
          color,
          opacity: fillOpacity,
        };
        const next = [...getTargetElements(), newFill];
        emitTargetElements(next, true);
      } else if (tool === 'gradient-lasso' && pts.length >= 3) {
        // Add smoothed shape to unified gradient selection (no Shift key needed!)
        const smoothed = smoothing > 0 ? smoothPolygonPoints(pts, smoothing) : pts;
        const nextPolys = [...pendingGradientPolygonsRef.current, smoothed];
        pendingGradientPolygonsRef.current = nextPolys;

        // Auto-position gradient Start (first pen touch point) -> End (farthest point in selection)
        // unless the artist has already manually dragged the handles!
        if (!gradManuallyEditedRef.current || !activeGradientLineRef.current) {
          const startPt = gradFirstTouchRef.current || nextPolys[0][0];
          let farthestPt = startPt;
          let maxD2 = -1;
          for (const poly of nextPolys) {
            for (const v of poly) {
              const d2 = (v.x - startPt.x) ** 2 + (v.y - startPt.y) ** 2;
              if (d2 > maxD2) {
                maxD2 = d2;
                farthestPt = v;
              }
            }
          }
          activeGradientLineRef.current = {
            x1: startPt.x,
            y1: startPt.y,
            x2: farthestPt.x,
            y2: farthestPt.y,
          };
        }
      } else if (tool === 'select') {
        const target = getTargetElements();
        if (pts.length >= 3) {
          const picked = selectElementsInLasso(target, pts);
          onSelectedIdsChange(picked);
        } else if (pts.length >= 1) {
          const hit = hitTestVectorElement(target, pts[0].x, pts[0].y, 16);
          onSelectedIdsChange(hit ? new Set([hit]) : new Set());
        }
      }
      render();
      return;
    }

    if (activeStrokeRef.current) {
      const rawStroke = activeStrokeRef.current;
      activeStrokeRef.current = null;
      const finished: VectorStroke =
        smoothing > 0
          ? { ...rawStroke, points: smoothStrokePoints(rawStroke.points, smoothing) }
          : rawStroke;
      const next = [...getTargetElements(), finished];
      emitTargetElements(next, true);
      scheduleRender();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.25, Math.min(8, zoom * factor));
    onZoomChange(nextZoom);
  };

  const cursorStyle = isEyedropping
    ? 'crosshair'
    : !isScratchPad && isEditingPerspective && draggingVP
    ? 'grabbing'
    : !isScratchPad && isEditingPerspective && hoveringVP
    ? 'grab'
    : tool === 'pan'
    ? 'grab'
    : tool === 'eraser'
    ? 'cell'
    : tool === 'select'
    ? 'default'
    : 'crosshair';

  // Compute the screen-space bottom-right corner of the cinema frame so the Draw Mode action bar
  // sits cleanly outside the drawing area, directly below the seconds badge.
  const frameActionPos = (() => {
    if (!showFrameActions || isScratchPad) return null;
    const { width: frameW, height: frameH } = getFrameBounds(aspectRatio);
    const scale = getBaseScale() * zoom;
    const fw = frameW * scale;
    const fh = frameH * scale;
    const fx = viewport.width / 2 + pan.x - fw / 2;
    const fy = viewport.height / 2 + pan.y - fh / 2;
    const right = Math.max(76, Math.min(viewport.width - 360, viewport.width - (fx + fw)));
    const top = Math.max(64, Math.min(viewport.height - 118, fy + fh + 8));
    return { right, top };
  })();

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        touchAction: 'none',
        userSelect: 'none',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          display: 'block',
          width: '100%',
          height: '100%',
          touchAction: 'none',
          cursor: cursorStyle,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      />

      {/* Draw Mode Frame Action Bar (Undo / Redo / Copy / Paste / Clear) just below the seconds badge */}
      {frameActionPos && (
        <div
          ref={frameActionBarRef}
          className="ss-panel-bar"
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          style={{
            position: 'absolute',
            right: frameActionPos.right,
            top: frameActionPos.top,
            zIndex: 28,
            borderRadius: 8,
            padding: '3px 5px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 3,
            boxShadow: '0 6px 18px rgba(0,0,0,0.45)',
          }}
        >
          {onUndo && (
            <button
              type="button"
              className="ss-btn"
              onClick={onUndo}
              disabled={!canUndo}
              style={{ padding: '4px 6px' }}
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={14} />
            </button>
          )}
          {onRedo && (
            <button
              type="button"
              className="ss-btn"
              onClick={onRedo}
              disabled={!canRedo}
              style={{ padding: '4px 6px' }}
              title="Redo (Ctrl+Y)"
            >
              <Redo2 size={14} />
            </button>
          )}
          {(onCopy || onPaste) && (
            <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.12)', margin: '0 2px' }} />
          )}
          {onCopy && (
            <button
              type="button"
              className="ss-btn"
              onClick={onCopy}
              style={{ padding: '4px 6px' }}
              title="Copy Selected or Entire Panel (Ctrl+C)"
            >
              <Copy size={14} />
            </button>
          )}
          {onPaste && (
            <button
              type="button"
              className="ss-btn"
              onClick={onPaste}
              disabled={!canPaste}
              style={{ padding: '4px 6px' }}
              title="Paste Vectors (Ctrl+V)"
            >
              <ClipboardPaste size={14} />
            </button>
          )}
          {onClear && (
            <>
              <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.12)', margin: '0 2px' }} />
              <button
                type="button"
                className="ss-btn"
                onClick={onClear}
                style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 7px', color: '#fca5a5' }}
                title="Clear All artwork on current panel (undoable)"
              >
                Clear
              </button>
            </>
          )}
          {onAddAlt && (
            <>
              <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.12)', margin: '0 2px' }} />
              <button
                type="button"
                className={`ss-btn ${hasAlts ? 'ss-btn-active' : ''}`}
                onClick={onAddAlt}
                style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', whiteSpace: 'nowrap' }}
                title="Add Alt drawing — tucks current drawing underneath in the Alt stack and opens a fresh slate on top"
              >
                + Alt Drawing
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}
