import { describe, expect, it } from 'vitest';
import { mergeProjects3Way } from './googleDriveSync';
import { DEFAULT_PALETTE, ScriptSketchProject, VectorStroke } from '../types';

function stroke(id: string, color = '#111111'): VectorStroke {
  return {
    id,
    kind: 'stroke',
    brushType: 'pen',
    color,
    size: 5,
    pressureEnabled: true,
    points: [
      { x: 10, y: 10, pressure: 0.5 },
      { x: 90, y: 40, pressure: 0.6 },
    ],
  };
}

function makeProject(panel1Els: VectorStroke[], bgEls: VectorStroke[] = []): ScriptSketchProject {
  return {
    schemaVersion: 1,
    name: 'Shared Drive Board',
    fps: 24,
    aspectRatioId: 'scope_239',
    palette: DEFAULT_PALETTE,
    characterColors: {},
    panels: [
      {
        id: 'p1',
        scriptType: 'action',
        text: 'INT. STUDIO - DAY',
        normalizedKey: 'action:int studio day',
        elements: panel1Els,
        backgroundElements: bgEls,
        sketchElements: [],
        durationSeconds: 2.0,
      },
    ],
    scrapBin: [],
    scratchPadElements: [],
  };
}

describe('Google Drive 3-way conflict-free merge', () => {
  it('merges concurrent edits to the same shared Drive file without overwriting each other', () => {
    const base = makeProject([stroke('old-1')]);

    // Artist A (local) erases 'old-1' and adds 'local-char'
    const local = makeProject([stroke('local-char', '#d94646')]);

    // Artist B (remote on Google Drive) kept 'old-1', added 'remote-char' and 'remote-bg'
    const remote = makeProject(
      [stroke('old-1'), stroke('remote-char', '#4485d8')],
      [stroke('remote-bg', '#7d7d7d')]
    );

    const { merged, remoteChangesDetected } = mergeProjects3Way(base, local, remote);

    expect(remoteChangesDetected).toBe(true);
    expect(merged.panels[0].elements.map((e) => e.id).sort()).toEqual([
      'local-char',
      'remote-char',
    ]);
    expect(merged.panels[0].backgroundElements?.map((e) => e.id)).toEqual(['remote-bg']);
  });
});
