import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { syncProjectIntoYDoc, yDocToProject } from './collabSession';
import { DEFAULT_PALETTE, ScriptSketchProject, VectorStroke } from '../types';

function makeStroke(id: string, color = '#111111'): VectorStroke {
  return {
    id,
    kind: 'stroke',
    brushType: 'pen',
    color,
    size: 6,
    pressureEnabled: true,
    points: [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 50, pressure: 0.7 },
    ],
  };
}

function makeBaseProject(): ScriptSketchProject {
  return {
    schemaVersion: 1,
    name: 'Collab Test Board',
    fps: 24,
    aspectRatioId: 'scope_239',
    palette: DEFAULT_PALETTE,
    characterColors: {},
    panels: [
      {
        id: 'panel-1',
        scriptType: 'action',
        text: 'A windmill spins in the twilight.',
        normalizedKey: 'action:a windmill spins in the twilight',
        elements: [makeStroke('stroke-old', '#111111')],
        backgroundElements: [],
        sketchElements: [],
        durationSeconds: 2.0,
      },
    ],
    scrapBin: [],
    scratchPadElements: [],
  };
}

describe('Yjs CRDT offline merge for Simultaneous Work', () => {
  it('merges concurrent offline strokes, layer edits, and erasures without overwriting each other', () => {
    const base = makeBaseProject();

    // Artist A initializes room and Artist B joins & gets initial copy
    const docA = new Y.Doc();
    syncProjectIntoYDoc(docA, base);

    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    // --- BOTH GO OFFLINE ---
    // Artist A erases 'stroke-old' and draws 'stroke-A' on Panel 1 Character layer
    const projA = yDocToProject(docA, base)!;
    projA.panels[0].elements = [makeStroke('stroke-A', '#d94646')];
    syncProjectIntoYDoc(docA, projA);

    // Artist B (offline!) still had 'stroke-old', draws 'stroke-B' on Character layer + 'bg-B' on Background layer
    const projB = yDocToProject(docB, base)!;
    projB.panels[0].elements = [...projB.panels[0].elements, makeStroke('stroke-B', '#4485d8')];
    projB.panels[0].backgroundElements = [makeStroke('bg-B', '#7d7d7d')];
    syncProjectIntoYDoc(docB, projB);

    // --- BOTH REJOIN & EXCHANGE MISSING DELTAS ---
    const diffForB = Y.encodeStateAsUpdate(docA, Y.encodeStateVector(docB));
    const diffForA = Y.encodeStateAsUpdate(docB, Y.encodeStateVector(docA));
    Y.applyUpdate(docB, diffForB);
    Y.applyUpdate(docA, diffForA);

    const mergedA = yDocToProject(docA, base)!;
    const mergedB = yDocToProject(docB, base)!;

    const idsA = mergedA.panels[0].elements.map((e) => e.id).sort();
    const idsB = mergedB.panels[0].elements.map((e) => e.id).sort();

    // Both strokes survive, 'stroke-old' stays erased, and background stroke merges cleanly!
    expect(idsA).toEqual(['stroke-A', 'stroke-B']);
    expect(idsB).toEqual(['stroke-A', 'stroke-B']);
    expect(mergedA.panels[0].backgroundElements?.map((e) => e.id)).toEqual(['bg-B']);
    expect(mergedB.panels[0].backgroundElements?.map((e) => e.id)).toEqual(['bg-B']);
  });
});
