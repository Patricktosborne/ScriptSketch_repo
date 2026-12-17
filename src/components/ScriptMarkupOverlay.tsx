import React, { useEffect, useRef } from 'react';
import { StoryboardPanel, VectorElement } from '../types';
import { drawVectorElements, hitTestVectorElement } from '../drawing/vectorRenderer';

/**
 * Shared brush-to-script scale factor so Pen & Brush strokes on the screenplay
 * match the exact visual line weight of the thumbnails right beside them.
 */
export const SCRIPT_MARKUP_BRUSH_SCALE = 0.14;

export function scaleBrushForScript(size: number, floor = 1.0): number {
  return Math.max(floor, size * SCRIPT_MARKUP_BRUSH_SCALE);
}

/**
 * Find the nearest rendered script sentence anchor `<span>` to a screen pointer coordinate.
 * Weights vertical distance more strongly than horizontal distance so margin scribbles
 * to the left or right of a line attach cleanly to that exact line.
 */
export function findNearestScriptAnchor(
  anchorMap: Map<string, HTMLElement>,
  clientX: number,
  clientY: number
): { panelId: string; rect: DOMRect } | null {
  let bestId: string | null = null;
  let bestRect: DOMRect | null = null;
  let bestScore = Infinity;

  for (const [panelId, el] of anchorMap.entries()) {
    if (!el.isConnected) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const clampedX = Math.max(rect.left, Math.min(rect.right, clientX));
    const clampedY = Math.max(rect.top, Math.min(rect.bottom, clientY));
    const dx = clientX - clampedX;
    const dy = clientY - clampedY;
    const score = dx * dx + dy * dy * 9;
    if (score < bestScore) {
      bestScore = score;
      bestId = panelId;
      bestRect = rect;
    }
  }

  return bestId && bestRect ? { panelId: bestId, rect: bestRect } : null;
}

/**
 * Hit-test and erase a script markup stroke at a screen coordinate.
 * Returns true if a stroke was erased.
 */
export function eraseScriptMarkupAtClient(
  panels: StoryboardPanel[],
  anchorMap: Map<string, HTMLElement>,
  clientX: number,
  clientY: number,
  zoomScale: number,
  onUpdateScriptMarkup: (panelId: string, nextElements: VectorElement[]) => void
): boolean {
  const safeZoom = Math.max(0.2, zoomScale);
  const hitTol = Math.max(10, 12 / safeZoom);

  for (const panel of panels) {
    const markup = panel.scriptMarkupElements;
    if (!markup || markup.length === 0) continue;
    const el = anchorMap.get(panel.id);
    if (!el || !el.isConnected) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const lx = (clientX - rect.left) / safeZoom;
    const ly = (clientY - rect.top) / safeZoom;
    const hitId = hitTestVectorElement(markup, lx, ly, hitTol);
    if (hitId) {
      onUpdateScriptMarkup(
        panel.id,
        markup.filter((item) => item.id !== hitId)
      );
      return true;
    }
  }
  return false;
}

interface ScriptMarkupOverlayProps {
  /** Panels whose `scriptMarkupElements` should be rendered on this page/container */
  panels: StoryboardPanel[];
  /** Map of panelId -> sentence anchor HTMLElement */
  anchorMap: Map<string, HTMLElement>;
  /** Current CSS zoom scale of the container (1 for Script Page, sheetZoom for Page-Thumbs) */
  zoomScale?: number;
  /** Revision/layout trigger so markup repositions immediately after reflow */
  layoutKey: string | number;
  /**
   * When true (for tall scrollable Script Page), sizes the canvas ONLY to the visible
   * viewport (`clientWidth × clientHeight`) and repositions on scroll with off-screen culling.
   * Dramatically faster and avoids iPadOS Safari's GPU canvas memory ceiling!
   */
  viewportScrollMode?: boolean;
}

/**
 * Unclipped transparent canvas overlay that renders freehand script markups directly
 * on top of the screenplay page, anchored to each sentence's top-left via exact bounding rects
 * so strokes NEVER disappear and move automatically whenever the script is edited or revised!
 */
export const ScriptMarkupOverlay: React.FC<ScriptMarkupOverlayProps> = ({
  panels,
  anchorMap,
  zoomScale = 1,
  layoutKey,
  viewportScrollMode = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const hasAnyMarkup = panels.some(
    (p) => p.scriptMarkupElements && p.scriptMarkupElements.length > 0
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !hasAnyMarkup) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    let scrollRaf: number | null = null;

    const renderNow = () => {
      const w = Math.max(1, parent.clientWidth);
      const rawH = viewportScrollMode ? Math.max(1, parent.clientHeight) : Math.max(1, parent.scrollHeight);
      const maxDim = 16000;
      const clampedH = Math.min(rawH, maxDim);
      const baseDpr = Math.min(2, window.devicePixelRatio || 1);
      // Cap total backing pixels (~8M px) so iPadOS Safari stays fast & well under GPU memory limits
      const maxPixels = 8_000_000;
      const dpr = Math.max(1, Math.min(baseDpr, Math.sqrt(maxPixels / Math.max(1, w * clampedH))));
      const safeZoom = Math.max(0.1, zoomScale);

      const targetW = Math.max(1, Math.round(w * dpr));
      const targetH = Math.max(1, Math.round(clampedH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      canvas.style.height = `${clampedH}px`;

      const scrollTop = viewportScrollMode ? parent.scrollTop : 0;
      const scrollLeft = viewportScrollMode ? parent.scrollLeft : 0;
      if (viewportScrollMode) {
        canvas.style.transform = `translate3d(${scrollLeft}px, ${scrollTop}px, 0)`;
      } else if (canvas.style.transform) {
        canvas.style.transform = '';
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const parentRect = parent.getBoundingClientRect();
      const cullTop = parentRect.top - 260;
      const cullBottom = parentRect.bottom + 260;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.scale(canvas.width / w, canvas.height / clampedH);

      for (const panel of panels) {
        const markup = panel.scriptMarkupElements;
        if (!markup || markup.length === 0) continue;
        const anchor = anchorMap.get(panel.id);
        if (!anchor || !anchor.isConnected) continue;
        const aRect = anchor.getBoundingClientRect();
        if (aRect.width <= 0 || aRect.height <= 0) continue;
        if (viewportScrollMode && (aRect.bottom < cullTop || aRect.top > cullBottom)) continue;
        // Exact logical position inside parent's padding box (subtract clientLeft/clientTop border!)
        // In viewportScrollMode, parent is unscaled and inner content is scaled by safeZoom,
        // so canvas coordinates are 1:1 screen pixels and we apply ctx.scale(safeZoom, safeZoom).
        const relX = viewportScrollMode
          ? aRect.left - parentRect.left - parent.clientLeft
          : (aRect.left - parentRect.left) / safeZoom - parent.clientLeft + parent.scrollLeft;
        const relY = viewportScrollMode
          ? aRect.top - parentRect.top - parent.clientTop
          : (aRect.top - parentRect.top) / safeZoom - parent.clientTop + parent.scrollTop;
        ctx.save();
        ctx.translate(relX, relY);
        if (viewportScrollMode && safeZoom !== 1) {
          ctx.scale(safeZoom, safeZoom);
        }
        drawVectorElements(ctx, markup);
        ctx.restore();
      }

      ctx.restore();
    };

    renderNow();
    const onScroll = () => {
      if (scrollRaf !== null) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        renderNow();
      });
    };
    if (viewportScrollMode) {
      parent.addEventListener('scroll', onScroll, { passive: true });
    }
    return () => {
      if (viewportScrollMode) {
        parent.removeEventListener('scroll', onScroll);
      }
      if (scrollRaf !== null) cancelAnimationFrame(scrollRaf);
    };
  }, [panels, anchorMap, zoomScale, layoutKey, hasAnyMarkup, viewportScrollMode]);

  if (!hasAnyMarkup) return null;

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        pointerEvents: 'none',
        zIndex: 12,
      }}
    />
  );
};
