import React, { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  DEFAULT_CANVAS_BG,
  getFrameBounds,
  OnionSkinSettings,
  PerspectiveGuide,
  ToolType,
  VectorElement,
  VectorPoint,
  VectorStroke,
} from '../types';
import {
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
  elements: VectorElement[];
  prevElements?: VectorElement[];
  nextElements?: VectorElement[];
  aspectRatio: number;
  tool: ToolType;
  color: string;
  brushSize: number;
  smoothing: number;
  fillOpacity?: number;
  pressureEnabled: boolean;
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
}

export const VectorCanvas: React.FC<VectorCanvasProps> = ({
  elements,
  prevElements,
  nextElements,
  aspectRatio,
  tool,
  color,
  brushSize,
  smoothing,
  fillOpacity = 1,
  pressureEnabled,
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
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [viewport, setViewport] = useState({ width: 800, height: 600 });

  // Active interaction refs for zero-lag stylus drawing
  const activeStrokeRef = useRef<VectorStroke | null>(null);
  const activeLassoRef = useRef<{ x: number; y: number }[] | null>(null);
  // Two-step Gradient Lasso state:
  // Step 1 = one or more polygons (hold Shift to add additional shapes), Step 2 = start->end gradient vector
  const pendingGradientPolygonsRef = useRef<{ x: number; y: number }[][]>([]);
  const activeGradientLineRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const isPanningRef = useRef(false);
  const spaceHeldRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const isDraggingSelectionRef = useRef(false);
  const dragSelectionLastRef = useRef<{ x: number; y: number } | null>(null);
  const isErasingRef = useRef(false);
  const shiftEraseFilterRef = useRef<'line' | 'fill' | 'gradient' | null>(null);
  const draggingVPIndexRef = useRef<number | null>(null);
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

  // Track Spacebar for temporary pan, and Escape to cancel pending gradient lasso shape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTypingTarget(e.target)) {
        spaceHeldRef.current = true;
      } else if (e.key === 'Escape' && pendingGradientPolygonsRef.current.length > 0) {
        pendingGradientPolygonsRef.current = [];
        activeGradientLineRef.current = null;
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

  // Cancel pending gradient lasso if tool switches away
  useEffect(() => {
    if (tool !== 'gradient-lasso' && pendingGradientPolygonsRef.current.length > 0) {
      pendingGradientPolygonsRef.current = [];
      activeGradientLineRef.current = null;
    }
  }, [tool]);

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

    // 1. Drawing paper surface across the entire canvas (18% neutral grey default)
    ctx.fillStyle = isScratchPad ? '#6e6e6e' : DEFAULT_CANVAS_BG;
    ctx.fillRect(0, 0, w, h);

    const scale = getBaseScale() * zoom;
    const cx = w / 2 + pan.x;
    const cy = h / 2 + pan.y;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    // 2. Onion skin (previous = pink default, next = green default)
    if (!isScratchPad && onionSkin.enabled) {
      if (onionSkin.showPrev && prevElements && prevElements.length > 0) {
        drawVectorElements(ctx, prevElements, {
          overrideColor: onionSkin.prevColor,
          alpha: onionSkin.opacity,
        });
      }
      if (onionSkin.showNext && nextElements && nextElements.length > 0) {
        drawVectorElements(ctx, nextElements, {
          overrideColor: onionSkin.nextColor,
          alpha: onionSkin.opacity,
        });
      }
    }

    // 3. Current panel vector elements (fills strictly behind lines)
    // If actively drawing a solid lasso-fill, render its live fill color BEHIND strokes!
    const isLiveSolidLasso =
      activeLassoRef.current &&
      activeLassoRef.current.length > 2 &&
      tool === 'lasso-fill';

    // 3a. Background Layer (always rendered UNDERNEATH the Character layer!)
    if (!isScratchPad) {
      if (isLiveSolidLasso && isBgTarget) {
        drawVectorElements(
          ctx,
          backgroundElementsRef.current.filter((e) => e.kind === 'fill')
        );
        const pts = activeLassoRef.current!;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.globalAlpha = fillOpacity;
        ctx.fill();
        ctx.restore();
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
    }

    // 3b. Character Layer (primary draw layer, rendered ON TOP of Background!)
    if (isLiveSolidLasso && isCharTarget) {
      // Pass 1: existing fills
      drawVectorElements(
        ctx,
        elementsRef.current.filter((e) => e.kind === 'fill')
      );
      // Live lasso fill in actual fill color & opacity behind lines
      const pts = activeLassoRef.current!;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.globalAlpha = fillOpacity;
      ctx.fill();
      ctx.restore();
      // Pass 2: existing strokes on top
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

    // 3c. Optional Draw Mode Sketch Layer (faded opacity overlaid OVER the Character layer!)
    if (!isScratchPad && sketchLayerEnabled) {
      ctx.save();
      ctx.globalAlpha = Math.max(0.05, Math.min(1, sketchLayerOpacity));
      if (isLiveSolidLasso && isSketchTarget) {
        drawVectorElements(
          ctx,
          sketchElementsRef.current.filter((e) => e.kind === 'fill')
        );
        const pts = activeLassoRef.current!;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.globalAlpha = fillOpacity * Math.max(0.05, Math.min(1, sketchLayerOpacity));
        ctx.fill();
        ctx.restore();
        drawVectorElements(
          ctx,
          sketchElementsRef.current.filter((e) => e.kind === 'stroke'),
          { selectedIds }
        );
      } else {
        drawVectorElements(ctx, sketchElementsRef.current, {
          selectedIds: isSketchTarget ? selectedIds : undefined,
        });
      }
      if (activeStrokeRef.current && isSketchTarget) {
        drawVectorStroke(ctx, activeStrokeRef.current);
      }
      ctx.restore();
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

    // 5. Live lasso outline (for lasso-fill or lasso-select)
    if (activeLassoRef.current && activeLassoRef.current.length > 1 && tool !== 'gradient-lasso') {
      const pts = activeLassoRef.current;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();
      if (tool === 'lasso-fill') {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      } else {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
      }
      ctx.lineWidth = Math.max(1.5, 2 / scale);
      ctx.setLineDash([8 / scale, 6 / scale]);
      ctx.stroke();
      ctx.restore();
    }

    // 5b. Gradient Lasso unified non-overlapping preview:
    // - While selecting shapes (including Shift-added shapes): ONE light-pink transparent fill (no overlap compounding!)
    // - While dragging gradient line: ONE unified linear gradient across all shapes (no overlap compounding!)
    const gradPreviewPolys: { x: number; y: number }[][] = [
      ...pendingGradientPolygonsRef.current,
      ...(tool === 'gradient-lasso' && activeLassoRef.current && activeLassoRef.current.length > 1
        ? [activeLassoRef.current]
        : []),
    ];

    if (gradPreviewPolys.length > 0) {
      const gLine = activeGradientLineRef.current;
      const validPolys = gradPreviewPolys.filter((p) => p.length >= 3);

      ctx.save();
      if (gLine && validPolys.length > 0) {
        // Unified live gradient preview across all polygons in ONE non-overlapping pass
        drawVectorFill(ctx, {
          id: 'grad-preview',
          kind: 'fill',
          points: validPolys[0],
          polygons: validPolys,
          color,
          opacity: fillOpacity,
          gradient: gLine,
        });
      } else if (validPolys.length > 0) {
        // Unified light-pink transparent selection preview in ONE non-overlapping fill pass
        // (No internal dotted lines!)
        ctx.beginPath();
        for (const rawPoly of validPolys) {
          const poly = ensureClockwise(rawPoly);
          ctx.moveTo(poly[0].x, poly[0].y);
          for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
          ctx.closePath();
        }
        ctx.fillStyle = 'rgba(255, 145, 200, 0.34)';
        ctx.fill('nonzero');
      }

      // Gradient direction handle (Start -> End)
      if (gLine) {
        ctx.setLineDash([]);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(1.5, 2 / scale);
        ctx.beginPath();
        ctx.moveTo(gLine.x1, gLine.y1);
        ctx.lineTo(gLine.x2, gLine.y2);
        ctx.stroke();

        const dotR = Math.max(3, 5 / scale);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(gLine.x1, gLine.y1, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = 'rgba(255,255,255,0.2)';
        ctx.beginPath();
        ctx.arc(gLine.x2, gLine.y2, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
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
  ]);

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
        draggingVPIndexRef.current = hitIdx;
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
        return;
      }
      return;
    }

    // Wacom pen barrel eraser button (pointerType === 'pen' && e.buttons === 32)
    const isPenEraser = e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);

    if (tool === 'eraser' || isPenEraser) {
      isErasingRef.current = true;
      shiftEraseFilterRef.current = null;
      eraseAtPoint(pt.x, pt.y, e.shiftKey);
      return;
    }

    if (tool === 'select') {
      // Check if clicking inside current selection bounding box to drag-move selected vectors
      if (selectedIds.size > 0) {
        const selEls = getTargetElements().filter((el) => selectedIds.has(el.id));
        const box = getElementsBoundingBox(selEls);
        if (
          box &&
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
      if (pendingGradientPolygonsRef.current.length > 0 && !e.shiftKey) {
        // Step 2 (Shift released): drag start -> end of the gradient across all accumulated shapes
        activeGradientLineRef.current = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      } else {
        // Step 1 (or holding Shift to add another shape to the selection)
        activeLassoRef.current = [pt];
      }
      render();
      return;
    }

    // Pen or Charcoal tool (holding Shift draws a straight line while obeying pen pressure!)
    const rawPressure = e.pointerType === 'pen' ? e.pressure : 0.65;
    straightLineModeRef.current = e.shiftKey;
    const p: VectorPoint = {
      x: pt.x,
      y: pt.y,
      pressure: rawPressure > 0 ? rawPressure : 0.5,
    };
    activeStrokeRef.current = {
      id: uuidv4(),
      kind: 'stroke',
      brushType: tool === 'charcoal' ? 'charcoal' : 'pen',
      points: [p],
      color,
      size: brushSize,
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
      onChangePerspectiveGuide({
        ...perspectiveGuide,
        points: perspectiveGuide.points.map((vp, i) =>
          i === vpIdx ? { x: pt.x, y: pt.y } : vp
        ),
      });
      return;
    }

    if (isErasingRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      eraseAtPoint(pt.x, pt.y, e.shiftKey);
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
              }
            : undefined,
        };
      });
      emitTargetElements(moved, false);
      return;
    }

    if (activeGradientLineRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      activeGradientLineRef.current = {
        ...activeGradientLineRef.current,
        x2: pt.x,
        y2: pt.y,
      };
      render();
      return;
    }

    if (activeLassoRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      const last = activeLassoRef.current[activeLassoRef.current.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
        activeLassoRef.current.push(pt);
        render();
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
        const pts = activeStrokeRef.current.points;
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
          const rawPressure = ev.pointerType === 'pen' ? ev.pressure : 0.65;
          pts.push({
            x: pt.x,
            y: pt.y,
            pressure: rawPressure > 0 ? rawPressure : 0.5,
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
          };
        }
      }
      render();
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

    if (isDraggingSelectionRef.current) {
      isDraggingSelectionRef.current = false;
      dragSelectionLastRef.current = null;
      emitTargetElements(getTargetElements(), true);
      return;
    }

    if (activeGradientLineRef.current && pendingGradientPolygonsRef.current.length > 0) {
      const gLine = activeGradientLineRef.current;
      const polys = pendingGradientPolygonsRef.current;
      activeGradientLineRef.current = null;
      pendingGradientPolygonsRef.current = [];

      const dist = Math.hypot(gLine.x2 - gLine.x1, gLine.y2 - gLine.y1);
      const finalGradient =
        dist < 2
          ? { x1: gLine.x1, y1: gLine.y1, x2: gLine.x1, y2: gLine.y1 + 200 }
          : gLine;

      // Commit ONE unified VectorFill with all polygons so overlapping shapes never compound darkness!
      const newFill: VectorElement = {
        id: uuidv4(),
        kind: 'fill',
        points: polys[0],
        polygons: polys.length > 1 ? polys : undefined,
        color,
        opacity: fillOpacity,
        gradient: { ...finalGradient },
      };
      const next = [...getTargetElements(), newFill];
      emitTargetElements(next, true);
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
        // Step 1 (or Shift-added shape): append smoothed polygon; hold Shift to add more, or release Shift for Step 2 gradient line
        const smoothed = smoothing > 0 ? smoothPolygonPoints(pts, smoothing) : pts;
        pendingGradientPolygonsRef.current = [...pendingGradientPolygonsRef.current, smoothed];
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
      render();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.25, Math.min(8, zoom * factor));
    onZoomChange(nextZoom);
  };

  const cursorStyle =
    tool === 'pan'
      ? 'grab'
      : tool === 'eraser'
      ? 'cell'
      : tool === 'select'
      ? 'default'
      : 'crosshair';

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
