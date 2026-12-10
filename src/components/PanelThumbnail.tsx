import React, { useEffect, useRef } from 'react';
import { DEFAULT_CANVAS_BG, getFrameBounds, VectorElement } from '../types';
import { drawVectorElements } from '../drawing/vectorRenderer';

interface PanelThumbnailProps {
  elements: VectorElement[];
  backgroundElements?: VectorElement[];
  aspectRatio: number;
  width?: number;
  canvasBgColor?: string;
  className?: string;
}

export const PanelThumbnail: React.FC<PanelThumbnailProps> = ({
  elements,
  backgroundElements,
  aspectRatio,
  width = 320,
  canvasBgColor = DEFAULT_CANVAS_BG,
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
      drawVectorElements(ctx, backgroundElements);
    }
    drawVectorElements(ctx, elements);
    ctx.restore();
  }, [elements, backgroundElements, aspectRatio, width, height, canvasBgColor]);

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
