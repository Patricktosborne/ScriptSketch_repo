import { describe, it, expect } from 'vitest';
import { selectElementsInLasso, hitTestVectorElement } from './vectorRenderer';
import { VectorElement } from '../types';

describe('selectElementsInLasso & hitTestVectorElement', () => {
  it('selects a straight stroke whose segment crosses the lasso even when all vertices are outside', () => {
    const els: VectorElement[] = [
      {
        id: 'long-line',
        kind: 'stroke',
        color: '#000',
        size: 4,
        pressureEnabled: true,
        points: [
          { x: -100, y: 50, pressure: 0.5 },
          { x: 300, y: 50, pressure: 0.5 },
        ],
      },
      {
        id: 'far-line',
        kind: 'stroke',
        color: '#000',
        size: 4,
        pressureEnabled: true,
        points: [
          { x: -100, y: 200, pressure: 0.5 },
          { x: 300, y: 200, pressure: 0.5 },
        ],
      },
    ];

    const lasso = [
      { x: 40, y: 20 },
      { x: 120, y: 20 },
      { x: 120, y: 80 },
      { x: 40, y: 80 },
    ];

    const selected = selectElementsInLasso(els, lasso);
    expect(selected.has('long-line')).toBe(true);
    expect(selected.has('far-line')).toBe(false);
  });

  it('selects a stroke intersected by a quick 2-point straight swipe', () => {
    const els: VectorElement[] = [
      {
        id: 'vert-line',
        kind: 'stroke',
        color: '#000',
        size: 4,
        pressureEnabled: true,
        points: [
          { x: 50, y: 0, pressure: 0.5 },
          { x: 50, y: 100, pressure: 0.5 },
        ],
      },
    ];

    const swipe = [
      { x: 20, y: 50 },
      { x: 80, y: 50 },
    ];

    const selected = selectElementsInLasso(els, swipe);
    expect(selected.has('vert-line')).toBe(true);
  });

  it('selects a fill polygon when the lasso lies completely inside it', () => {
    const els: VectorElement[] = [
      {
        id: 'big-fill',
        kind: 'fill',
        color: '#888',
        opacity: 0.5,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 0 },
          { x: 200, y: 200 },
          { x: 0, y: 200 },
        ],
      },
    ];

    const innerLasso = [
      { x: 80, y: 80 },
      { x: 100, y: 80 },
      { x: 100, y: 100 },
      { x: 80, y: 100 },
    ];

    const selected = selectElementsInLasso(els, innerLasso);
    expect(selected.has('big-fill')).toBe(true);
  });

  it('hits a stroke cleanly on single tap within tolerance', () => {
    const els: VectorElement[] = [
      {
        id: 'tap-line',
        kind: 'stroke',
        color: '#000',
        size: 3,
        pressureEnabled: true,
        points: [
          { x: 10, y: 10, pressure: 0.5 },
          { x: 110, y: 10, pressure: 0.5 },
        ],
      },
    ];

    expect(hitTestVectorElement(els, 60, 20, 16)).toBe('tap-line');
    expect(hitTestVectorElement(els, 60, 45, 16)).toBeNull();
  });
});
