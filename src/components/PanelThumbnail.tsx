import React, { useEffect, useRef } from 'react';
import { DEFAULT_CANVAS_BG, getFrameBounds, VectorElement } from '../types';
import { drawVectorElements } from '../drawing/vectorRenderer';

interface PanelThumbnailProps {
  elements: VectorElement[];
  backgroundElements?: VectorElement[];
  sketchElements?: VectorElement[];
  sketchLayerEnabled?: boolean;
  sketchLayerOpacity?: number;
  aspectRatio: number;
  width?: number;
  canvasBgColor?: string;
  /** Extra stroke width boost (world px) when rendering tiny dense grid thumbnails */
  strokeBoost?: number;
  className?: string;
}

export const PanelThumbnail: React.FC<PanelThumbnailProps> = ({
  elements,
  backgroundElements,
  sketchElements,
  sketchLayerEnabled = false,
  sketchLayerOpacity = 0.35,
  aspectRatio,
  width = 320,
  canvasBgColor = DEFAULT_CANVAS_BG,
  strokeBoost = 0,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const height = Math.max(60, Math.round(width / aspectRatio));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = canvasBgColor;
    ctx.fillRect(0, 0, width, height);

    const frame = getFrameBounds(aspectRatio);
    const scaleX = width / frame.width;
    const scaleY = height / frame.height;

    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.scale(scaleX, scaleY);
    if (backgroundElements && backgroundElements.length > 0) {
      drawVectorElements(ctx, backgroundElements, { strokeBoost });
    }
    drawVectorElements(ctx, elements, { strokeBoost });
    if (sketchLayerEnabled && sketchElements && sketchElements.length > 0) {
      drawVectorElements(ctx, sketchElements, { alpha: sketchLayerOpacity, strokeBoost });
    }
    ctx.restore();
  }, [
    elements,
    backgroundElements,
    sketchElements,
    sketchLayerEnabled,
    sketchLayerOpacity,
    aspectRatio,
    width,
    height,
    canvasBgColor,
    strokeBoost,
  ]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        display: 'block',
        width: '100%',
        height: 'auto',
        aspectRatio: `${aspectRatio}`,
      }}
      className={className}
    />
  );
};
