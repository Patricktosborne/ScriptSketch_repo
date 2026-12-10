import { describe, expect, it } from 'vitest';
import {
  optimizeProjectVectors,
  simplifyPolygonPoints,
  simplifyStrokePoints,
  traceMaskOuterContour,
} from './vectorRenderer';
import { DEFAULT_PALETTE, ScriptSketchProject, VectorPoint } from '../types';

describe('Vector simplification and file-size optimization', () => {
  it('drastically reduces dense 240Hz stroke points while preserving shape and pressure peaks', () => {
    // Simulate a 250-point curved stroke with a pressure swell in the middle
    const dense: VectorPoint[] = [];
    for (let i = 0; i < 250; i++) {
      const t = i / 249;
      dense.push({
        x: t * 800 + 0.000123456789,
        y: Math.sin(t * Math.PI) * 120 + 0.000987654321,
        pressure: 0.2 + Math.sin(t * Math.PI) * 0.75,
      });
    }

    const simplified = simplifyStrokePoints(dense);

    // Huge point count reduction (from 250 down to < 35 points!)
    expect(simplified.length).toBeLessThan(40);
    expect(simplified.length).toBeGreaterThan(5);

    // Anchored start and end points preserved
    expect(simplified[0].x).toBeCloseTo(0, 0);
    expect(simplified[simplified.length - 1].x).toBeCloseTo(800, 0);

    // Peak pressure in the middle preserved
    const maxP = Math.max(...simplified.map((p) => p.pressure));
    expect(maxP).toBeGreaterThan(0.9);
  });

  it('simplifies dense lasso polygons and shrinks serialized project JSON by >80%', () => {
    const rawCircle: { x: number; y: number }[] = [];
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2;
      rawCircle.push({ x: Math.cos(a) * 200, y: Math.sin(a) * 200 });
    }
    const simpPoly = simplifyPolygonPoints(rawCircle);
    expect(simpPoly.length).toBeLessThan(45);
    expect(simpPoly.length).toBeGreaterThan(10);

    const rawStrokePts: VectorPoint[] = Array.from({ length: 300 }, (_, i) => ({
      x: i * 2.134891234,
      y: Math.sin(i * 0.02) * 80.1298374,
      pressure: 0.5,
    }));

    const proj: ScriptSketchProject = {
      schemaVersion: 1,
      name: 'Size Test',
      fps: 24,
      aspectRatioId: 'scope_239',
      palette: DEFAULT_PALETTE,
      characterColors: {},
      panels: [
        {
          id: 'p1',
          scriptType: 'action',
          text: 'Test panel',
          normalizedKey: 'action:test panel',
          elements: [
            {
              id: 's1',
              kind: 'stroke',
              brushType: 'pen',
              color: '#111111',
              size: 6,
              pressureEnabled: true,
              points: rawStrokePts,
            },
            {
              id: 'f1',
              kind: 'fill',
              color: '#7d7d7d',
              points: rawCircle,
            },
          ],
          durationSeconds: 2.0,
        },
      ],
      scrapBin: [],
      scratchPadElements: [],
    };

    const oldSize = JSON.stringify(proj, null, 2).length;
    const optimized = optimizeProjectVectors(proj);
    const newSize = JSON.stringify(optimized).length;

    expect(newSize).toBeLessThan(oldSize * 0.2); // > 80% smaller!
  });

  it('traces the outer contour of a flood-filled Paint Bucket region cleanly', () => {
    const w = 20;
    const h = 20;
    const mask = new Uint8Array(w * h);
    // Fill an 8x6 rectangle from (5,6) to (12,11)
    for (let y = 6; y <= 11; y++) {
      for (let x = 5; x <= 12; x++) {
        mask[y * w + x] = 1;
      }
    }
    const contour = traceMaskOuterContour(mask, w, h);
    expect(contour.length).toBeGreaterThanOrEqual(20);
    const xs = contour.map((p) => p.x);
    const ys = contour.map((p) => p.y);
    expect(Math.min(...xs)).toBe(5);
    expect(Math.max(...xs)).toBe(12);
    expect(Math.min(...ys)).toBe(6);
    expect(Math.max(...ys)).toBe(11);
  });
});
