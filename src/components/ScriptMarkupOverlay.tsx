import React, { useEffect, useRef } from 'react';
import { StoryboardPanel, VectorElement } from '../types';
import { drawVectorElements, hitTestVectorElement } from '../drawing/vectorRenderer';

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
    if (!el) continue;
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
  /** Container element that holds the rendered script lines (canvas overlays it unclipped) */
  containerEl: HTMLElement | null;
  /** Panels whose `scriptMarkupElements` should be rendered */
  panels: StoryboardPanel[];
  /** Map of panelId -> sentence anchor HTMLElement inside containerEl */
  anchorMap: Map<string, HTMLElement>;
  /** Revision counter / layout trigger so markup repositions immediately after reflow */
  layoutKey: string | number;
}

/**
 * Unclipped transparent canvas overlay that renders freehand script markups directly
 * on top of screenplay text, anchored to each sentence's top-left so scribbles move
 * automatically whenever the script is edited or revised!
 */
export const ScriptMarkupOverlay: React.FC<ScriptMarkupOverlayProps> = ({
  containerEl,
  panels,
  anchorMap,
  layoutKey,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const hasAnyMarkup = panels.some(
    (p) => p.scriptMarkupElements && p.scriptMarkupElements.length > 0
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !containerEl) return;

    const w = Math.max(1, containerEl.clientWidth);
    const h = Math.max(1, containerEl.scrollHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    // Guard against huge canvas allocations on very long raw scripts
    const maxDim = 14000;
    const clampedH = Math.min(h, maxDim);
    const targetW = Math.max(1, Math.round(w * dpr));
    const targetH = Math.max(1, Math.round(clampedH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(canvas.width / w, canvas.height / clampedH);

    const getRelPos = (el: HTMLElement): { x: number; y: number } => {
      let x = 0;
      let y = 0;
      let cur: HTMLElement | null = el;
      while (cur && cur !== containerEl) {
        x += cur.offsetLeft;
        y += cur.offsetTop;
        cur = cur.offsetParent as HTMLElement | null;
      }
      return { x, y };
    };

    for (const panel of panels) {
      const markup = panel.scriptMarkupElements;
      if (!markup || markup.length === 0) continue;
      const anchor = anchorMap.get(panel.id);
      if (!anchor) continue;
      const pos = getRelPos(anchor);
      ctx.save();
      ctx.translate(pos.x, pos.y);
      drawVectorElements(ctx, markup);
      ctx.restore();
    }

    ctx.restore();
  }, [containerEl, panels, anchorMap, layoutKey, hasAnyMarkup]);

  if (!hasAnyMarkup) return null;

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: containerEl ? Math.min(containerEl.scrollHeight, 14000) : '100%',
        pointerEvents: 'none',
        zIndex: 12,
      }}
    />
  );
};
