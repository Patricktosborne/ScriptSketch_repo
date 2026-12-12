import { describe, expect, it } from 'vitest';
import { parseScreenplay } from './screenplayParser';
import {
  applyScriptComparePlan,
  buildScriptComparePlan,
  ReconciliationOverrides,
} from './scriptCompare';
import { SceneStageData, StoryboardPanel } from '../types';

function makeDrawnStroke() {
  return [
    {
      kind: 'stroke' as const,
      id: 'st-1',
      tool: 'pen' as const,
      color: '#111111',
      size: 4,
      opacity: 1,
      pressureEnabled: true,
      points: [
        { x: 10, y: 10, pressure: 0.5 },
        { x: 120, y: 80, pressure: 0.5 },
      ],
    },
  ];
}

function makePanelsFromFountain(text: string): StoryboardPanel[] {
  const parsed = parseScreenplay(text, 'draft.fountain');
  return parsed.lines.map((line, idx) => ({
    id: `p-${idx}`,
    scriptType: line.scriptType,
    character: line.character,
    isFirstDialogueLine: line.isFirstDialogueLine,
    text: line.text,
    normalizedKey: line.normalizedKey,
    paragraphId: line.paragraphId,
    sequenceCode: line.sequenceCode,
    elements: [],
    durationSeconds: 2.0,
  }));
}

describe('scriptCompare (scene-aware diff & reconciliation)', () => {
  it('moves rearranged identical scenes with all drawings, multi-panel beats, and scene maps intact', () => {
    const draft5 = `
SEQ 0100

EXT. FLOATING ISLANDS - SUNSET

Rissa jumps from the pier.

SEQ 2600

EXT. IRON-JAW BRIDGE - NIGHT

The three trucks cross the bridge.

SEQ 3500

EXT./INT. CASINO LOADING DOCK - NIGHT

VIKS
You know my truck ain't gonna fit.
`;

    // Draft 11 moves SEQ 3500 BEFORE SEQ 2600, keeping lines identical
    const draft11 = `
SEQ 0100

EXT. FLOATING ISLANDS - SUNSET

Rissa jumps from the pier.

SEQ 3500

EXT./INT. CASINO LOADING DOCK - NIGHT

VIKS
You know my truck ain't gonna fit.

SEQ 2600

EXT. IRON-JAW BRIDGE - NIGHT

The three trucks cross the bridge.
`;

    const existing = makePanelsFromFountain(draft5);
    // Attach a 2-panel multi-panel lineGroupId drawing to the VIKS line in SEQ 3500
    const viksIdx = existing.findIndex((p) => p.text.includes('gonna fit'));
    existing[viksIdx].elements = makeDrawnStroke();
    existing[viksIdx].lineGroupId = 'grp-viks';
    const viksPanel2: StoryboardPanel = {
      ...existing[viksIdx],
      id: 'p-viks-2',
      elements: makeDrawnStroke(),
    };
    existing.splice(viksIdx + 1, 0, viksPanel2);

    // Give SEQ 3500 a Top-Down Map
    const dockScenePanel = existing.find((p) => p.text.includes('CASINO LOADING DOCK'))!;
    const existingStages: Record<string, SceneStageData> = {
      [dockScenePanel.id]: {
        sceneId: dockScenePanel.id,
        characters: [],
        mapStrokes: [],
        keyframes: {},
      },
    };

    const parsed11 = parseScreenplay(draft11, 'draft11.fountain');
    const plan = buildScriptComparePlan(existing, parsed11.lines);

    expect(plan.summary.movedScenes).toBe(1);
    expect(plan.summary.atRiskDrawings).toBe(0);
    expect(plan.summary.preservedDrawings).toBe(2);

    const overrides: ReconciliationOverrides = {
      unlinkedLineIds: new Set(),
      panelPlacements: new Map(),
    };
    const applied = applyScriptComparePlan(plan, overrides, existingStages);

    expect(applied.newScrapItems).toHaveLength(0);
    expect(applied.stats.preservedDrawings).toBe(2);
    expect(applied.stats.movedScenes).toBe(1);
    // Both panels of the multi-panel VIKS beat survived together
    const movedViksPanels = applied.panels.filter((p) => p.text.includes('gonna fit'));
    expect(movedViksPanels).toHaveLength(2);
    expect(movedViksPanels[0].elements.length).toBe(1);
    expect(movedViksPanels[1].elements.length).toBe(1);
    expect(movedViksPanels[0].revisionStatus).toBeUndefined();
    // Top-Down Map traveled with the moved scene!
    const newDockScenePanel = applied.panels.find((p) => p.text.includes('CASINO LOADING DOCK'))!;
    expect(applied.nextSceneStages[newDockScenePanel.id]).toBeDefined();
  });

  it('fuzzy-matches tweaked dialogue and speaker tags while flagging new scenes & allowing manual re-attachment', () => {
    const oldScript = `
EXT. CITY STREETS - FOOD MARKET - DAY

VENDOR
Pay or scram, you little rat.

EXT. OLD CUT SCENE - DAWN

Ajani stares into the fog.
`;

    const newScript = `
EXT. CITY STREETS - NEW CAPENNA - DAY

VENDOR (CONT'D)
Hey! Pay or scram, you little street rat.

INT. HIGH ROLLERS PRIVATE ROOM - NIGHT

Jolene lines up her tiles.
`;

    const existing = makePanelsFromFountain(oldScript);
    const vendorPanel = existing.find((p) => p.text.includes('little rat'))!;
    vendorPanel.elements = makeDrawnStroke();
    const cutActionPanel = existing.find((p) => p.text.includes('stares into the fog'))!;
    cutActionPanel.elements = makeDrawnStroke();

    const parsedNew = parseScreenplay(newScript, 'new.fountain');
    const plan = buildScriptComparePlan(existing, parsedNew.lines);

    expect(plan.summary.newScenes).toBe(1);
    expect(plan.summary.cutScenes).toBe(1);
    expect(plan.summary.preservedDrawings).toBe(1);
    expect(plan.summary.atRiskDrawings).toBe(1);

    // User drags the cut scene's drawn panel onto the new scene's action line!
    const newScene = plan.scenes.find((s) => s.status === 'new')!;
    const targetLine = newScene.revisedLines.find((l) => l.line.text.includes('tiles'))!;

    const overrides: ReconciliationOverrides = {
      unlinkedLineIds: new Set(),
      panelPlacements: new Map([
        [
          cutActionPanel.id,
          { mode: 'attach', targetLineId: targetLine.lineId, strategy: 'replace' },
        ],
      ]),
    };
    const applied = applyScriptComparePlan(plan, overrides, {});

    expect(applied.newScrapItems).toHaveLength(0);
    expect(applied.stats.preservedDrawings).toBe(1);
    expect(applied.stats.reattachedDrawings).toBe(1);

    const updatedVendor = applied.panels.find((p) => p.text.includes('street rat'))!;
    expect(updatedVendor.elements.length).toBe(1);
    expect(updatedVendor.revisionStatus).toBe('updated');

    const newSceneSlug = applied.panels.find((p) => p.text.includes('HIGH ROLLERS'))!;
    expect(newSceneSlug.revisionStatus).toBe('new');

    const rescuedLine = applied.panels.find((p) => p.text.includes('tiles'))!;
    expect(rescuedLine.elements.length).toBe(1);
  });
});
