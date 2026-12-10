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

function makeTwoPanelProject(
  p1Els: VectorStroke[],
  p2Els: VectorStroke[]
): ScriptSketchProject {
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
        elements: p1Els,
        backgroundElements: [],
        sketchElements: [],
        durationSeconds: 2.0,
      },
      {
        id: 'p2',
        scriptType: 'action',
        text: 'A character opens the door.',
        normalizedKey: 'action:a character opens the door',
        elements: p2Els,
        backgroundElements: [],
        sketchElements: [],
        durationSeconds: 2.0,
      },
    ],
    scrapBin: [],
    scratchPadElements: [],
  };
}

describe('Google Drive 3-way merge with A/B Alt Panel stacks', () => {
  it('stacks conflicting panel artwork as an Alt (B) behind the active panel (A) without merging strokes, while updating non-conflicting panels cleanly', () => {
    const base = makeTwoPanelProject([stroke('orig-1')], [stroke('orig-2')]);

    // Artist A (local) changes Panel 1 only
    const local = makeTwoPanelProject([stroke('local-1', '#d94646')], [stroke('orig-2')]);

    // Artist B (remote) changes BOTH Panel 1 (conflict!) AND Panel 2 (no conflict!)
    const remote = makeTwoPanelProject(
      [stroke('remote-1', '#4485d8')],
      [stroke('remote-2', '#46a868')]
    );

    const { merged, remoteChangesDetected, altConflictsCreated } = mergeProjects3Way(
      base,
      local,
      remote,
      'Sarah'
    );

    expect(remoteChangesDetected).toBe(true);
    expect(altConflictsCreated).toBe(1);

    // Panel 1: ONLY local-1 is on top (no mushed strokes!), and remote-1 is stacked behind as an Alt!
    expect(merged.panels[0].elements.map((e) => e.id)).toEqual(['local-1']);
    expect(merged.panels[0].altPanels?.length).toBe(1);
    expect(merged.panels[0].altPanels?.[0].elements.map((e) => e.id)).toEqual(['remote-1']);
    expect(merged.panels[0].altPanels?.[0].label).toBe('Alt (Sarah)');

    // Panel 2: only remote changed it -> cleanly updated, no alt conflict!
    expect(merged.panels[1].elements.map((e) => e.id)).toEqual(['remote-2']);
    expect(merged.panels[1].altPanels).toBeUndefined();
  });
});
