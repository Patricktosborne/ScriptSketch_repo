import { v4 as uuidv4 } from 'uuid';
import {
  AltPanelVersion,
  ParsedScriptLine,
  SceneStageData,
  ScrapItem,
  StoryboardPanel,
} from '../types';

export interface ExistingLineUnit {
  unitId: string;
  primaryPanel: StoryboardPanel;
  panels: StoryboardPanel[];
  hasArtwork: boolean;
}

export interface ExistingSceneBlock {
  sceneNumber: number;
  sceneId: string;
  slugline: string;
  normalizedSlug: string;
  sequenceCode?: string;
  lines: ExistingLineUnit[];
  drawnPanelCount: number;
}

export interface RevisedSceneBlock {
  sceneNumber: number;
  slugline: string;
  normalizedSlug: string;
  sequenceCode?: string;
  lines: (ParsedScriptLine & { lineId: string })[];
}

export type CompareLineStatus = 'unchanged' | 'updated' | 'new';

export interface CompareRevisedLine {
  lineId: string;
  line: ParsedScriptLine;
  status: CompareLineStatus;
  /** Matched old line unit (when status is 'unchanged' or 'updated') */
  matchedUnit?: ExistingLineUnit;
  /** Whether the match was fuzzy (word similarity / speaker tweak) rather than exact */
  isFuzzyMatch?: boolean;
  /** Similarity score 0..1 for fuzzy matches */
  similarity?: number;
}

export interface CompareCutUnit {
  unit: ExistingLineUnit;
  fromSceneNumber: number;
  fromSlugline: string;
}

export type CompareSceneStatus = 'unchanged' | 'moved' | 'updated' | 'new' | 'cut';

export interface CompareSceneDiff {
  key: string;
  status: CompareSceneStatus;
  newSceneNumber?: number;
  oldSceneNumber?: number;
  oldSceneId?: string;
  slugline: string;
  oldSlugline?: string;
  sequenceCode?: string;
  movedFromSceneNumber?: number;
  /** Revised lines in this scene (empty when status === 'cut') */
  revisedLines: CompareRevisedLine[];
  /** Unmatched old line units in this scene (cut lines or all lines of a cut scene) */
  cutUnits: CompareCutUnit[];
  /** Number of drawn panels in cutUnits that need attention */
  atRiskDrawnCount: number;
  /** Number of drawn panels preserved in matched lines */
  preservedDrawnCount: number;
  /** Number of fuzzy-matched lines that have artwork */
  fuzzyDrawnCount: number;
}

export interface ScriptComparePlan {
  scenes: CompareSceneDiff[];
  summary: {
    unchangedScenes: number;
    movedScenes: number;
    updatedScenes: number;
    newScenes: number;
    cutScenes: number;
    preservedDrawings: number;
    atRiskDrawings: number;
    fuzzyMatchedDrawings: number;
    newLines: number;
  };
}

export type PanelPlacement =
  | { mode: 'scrap' }
  | { mode: 'attach'; targetLineId: string; strategy: 'replace' | 'append' | 'alt' };

export interface ReconciliationOverrides {
  /** Revised lineIds whose fuzzy match the user explicitly unlinked */
  unlinkedLineIds: Set<string>;
  /** Custom placements keyed by old StoryboardPanel.id */
  panelPlacements: Map<string, PanelPlacement>;
}

export interface AppliedScriptCompareResult {
  panels: StoryboardPanel[];
  newScrapItems: ScrapItem[];
  nextSceneStages: Record<string, SceneStageData>;
  stats: {
    preservedDrawings: number;
    reattachedDrawings: number;
    movedToScrap: number;
    newLines: number;
    updatedLines: number;
    movedScenes: number;
    newScenes: number;
  };
}

export function panelHasArtwork(p: StoryboardPanel): boolean {
  return (
    p.elements.length > 0 ||
    (p.backgroundElements?.length || 0) > 0 ||
    (p.sketchElements?.length || 0) > 0 ||
    (p.scriptMarkupElements?.length || 0) > 0 ||
    (p.altPanels?.length || 0) > 0 ||
    Boolean(p.notes && p.notes.trim())
  );
}

function normalizeSlugline(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[-–—]/g, ' ')
    .replace(/[^A-Z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCharacterBase(char?: string): string {
  if (!char) return '';
  return char
    .toUpperCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^A-Z0-9/\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function charactersCompatible(a?: string, b?: string): boolean {
  const ca = normalizeCharacterBase(a);
  const cb = normalizeCharacterBase(b);
  if (ca === cb) return true;
  if (!ca || !cb) return false;
  // Handle production tag shifts like "VIKS" <-> "VIKS/JACE" or "VOICE" <-> "VOICE (CHANDRA O.S.)"
  if (ca.includes(cb) || cb.includes(ca)) return true;
  const partsA = ca.split(/[\s/]+/).filter(Boolean);
  const partsB = cb.split(/[\s/]+/).filter(Boolean);
  return partsA.some((p) => p.length >= 3 && partsB.includes(p));
}

function tokenizeWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function textWordSimilarity(a: string, b: string): number {
  const wa = tokenizeWords(a);
  const wb = tokenizeWords(b);
  if (wa.length === 0 || wb.length === 0) return 0;
  const setA = new Set(wa);
  const setB = new Set(wb);
  let inter = 0;
  setA.forEach((w) => {
    if (setB.has(w)) inter++;
  });
  const union = setA.size + setB.size - inter;
  const jaccard = union === 0 ? 0 : inter / union;
  // Containment bonus when a line was shortened or expanded (e.g. "Pay or scram, you little rat." -> "Hey! Pay or scram, you little street rat.")
  const minSize = Math.min(setA.size, setB.size);
  const containment = minSize >= 3 ? inter / minSize : 0;
  return Math.max(jaccard, containment * 0.85);
}

function groupExistingScenes(existingPanels: StoryboardPanel[]): ExistingSceneBlock[] {
  if (existingPanels.length === 0) return [];
  const rawScenes: StoryboardPanel[][] = [];
  let cur: StoryboardPanel[] = [];
  for (let i = 0; i < existingPanels.length; i++) {
    const p = existingPanels[i];
    if (p.scriptType === 'slugline' && cur.length > 0) {
      rawScenes.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length > 0) rawScenes.push(cur);

  return rawScenes.map((scenePanels, idx) => {
    // Collapse consecutive panels sharing the same lineGroupId into one ExistingLineUnit
    const lines: ExistingLineUnit[] = [];
    for (let i = 0; i < scenePanels.length; i++) {
      const p = scenePanels[i];
      const prevUnit = lines[lines.length - 1];
      if (p.lineGroupId && prevUnit && prevUnit.primaryPanel.lineGroupId === p.lineGroupId) {
        prevUnit.panels.push(p);
        if (panelHasArtwork(p)) prevUnit.hasArtwork = true;
      } else {
        lines.push({
          unitId: `old-u-${idx}-${i}-${p.id}`,
          primaryPanel: p,
          panels: [p],
          hasArtwork: panelHasArtwork(p),
        });
      }
    }
    const first = scenePanels[0];
    const seqCode = scenePanels.find((p) => Boolean(p.sequenceCode))?.sequenceCode;
    const drawnPanelCount = scenePanels.filter(panelHasArtwork).length;
    return {
      sceneNumber: idx + 1,
      sceneId: first.id,
      slugline: first.scriptType === 'slugline' ? first.text : `SCENE ${idx + 1}`,
      normalizedSlug: normalizeSlugline(first.scriptType === 'slugline' ? first.text : ''),
      sequenceCode: seqCode,
      lines,
      drawnPanelCount,
    };
  });
}

function groupRevisedScenes(revisedLines: ParsedScriptLine[]): RevisedSceneBlock[] {
  if (revisedLines.length === 0) return [];
  const rawScenes: (ParsedScriptLine & { lineId: string })[][] = [];
  let cur: (ParsedScriptLine & { lineId: string })[] = [];
  for (let i = 0; i < revisedLines.length; i++) {
    const line = { ...revisedLines[i], lineId: `rev-l-${i}` };
    if (line.scriptType === 'slugline' && cur.length > 0) {
      rawScenes.push(cur);
      cur = [];
    }
    cur.push(line);
  }
  if (cur.length > 0) rawScenes.push(cur);

  return rawScenes.map((lines, idx) => {
    const first = lines[0];
    const seqCode = lines.find((l) => Boolean(l.sequenceCode))?.sequenceCode;
    return {
      sceneNumber: idx + 1,
      slugline: first.scriptType === 'slugline' ? first.text : `SCENE ${idx + 1}`,
      normalizedSlug: normalizeSlugline(first.scriptType === 'slugline' ? first.text : ''),
      sequenceCode: seqCode,
      lines,
    };
  });
}

function scoreScenePair(
  oldS: ExistingSceneBlock,
  newS: RevisedSceneBlock,
  oldTotal: number,
  newTotal: number
): number {
  let score = 0;

  // 1. Slugline similarity
  const slugSim =
    oldS.normalizedSlug && newS.normalizedSlug
      ? oldS.normalizedSlug === newS.normalizedSlug
        ? 1.0
        : textWordSimilarity(oldS.normalizedSlug, newS.normalizedSlug)
      : 0;
  score += slugSim * 0.42;

  // 2. Sequence code alignment (SB SEQ ####)
  if (oldS.sequenceCode && newS.sequenceCode) {
    if (oldS.sequenceCode === newS.sequenceCode) score += 0.22;
  }

  // 3. Line content overlap (normalizedKey Dice + word overlap on body lines)
  const oldKeys = new Set(oldS.lines.map((u) => u.primaryPanel.normalizedKey));
  const newKeys = new Set(newS.lines.map((l) => l.normalizedKey));
  let exactOverlap = 0;
  oldKeys.forEach((k) => {
    if (newKeys.has(k)) exactOverlap++;
  });
  const keyDice =
    oldKeys.size + newKeys.size > 0 ? (2 * exactOverlap) / (oldKeys.size + newKeys.size) : 0;

  // Also compute scene-level bag-of-words similarity (catches heavily rewritten scenes in same location)
  const oldBody = oldS.lines
    .slice(1, 25)
    .map((u) => u.primaryPanel.text)
    .join(' ');
  const newBody = newS.lines
    .slice(1, 25)
    .map((l) => l.text)
    .join(' ');
  const bodySim = oldBody && newBody ? textWordSimilarity(oldBody, newBody) : 0;

  score += Math.max(keyDice, bodySim * 0.78) * 0.56;

  // 4. Tiny relative-order tie-breaker (resolves repeated sluglines like "INT. CRYSTAL PALACE - SAME")
  const relOld = oldTotal > 1 ? (oldS.sceneNumber - 1) / (oldTotal - 1) : 0;
  const relNew = newTotal > 1 ? (newS.sceneNumber - 1) / (newTotal - 1) : 0;
  const orderBonus = (1 - Math.abs(relOld - relNew)) * 0.04;
  score += orderBonus;

  return score;
}

function alignLinesWithinScene(
  oldLines: ExistingLineUnit[],
  newLines: (ParsedScriptLine & { lineId: string })[]
): {
  revisedLines: CompareRevisedLine[];
  unmatchedOldUnits: ExistingLineUnit[];
} {
  const m = oldLines.length;
  const n = newLines.length;
  const matchedOld = new Set<number>();
  const matchedNew = new Map<number, { oldIdx: number; isFuzzy: boolean; similarity: number }>();

  // Pass 1: Per-scene exact LCS on normalizedKey
  if (m > 0 && n > 0 && m * n <= 120_000) {
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (oldLines[i].primaryPanel.normalizedKey === newLines[j].normalizedKey) {
          dp[i][j] = 1 + dp[i + 1][j + 1];
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldLines[i].primaryPanel.normalizedKey === newLines[j].normalizedKey) {
        matchedOld.add(i);
        matchedNew.set(j, { oldIdx: i, isFuzzy: false, similarity: 1 });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        i++;
      } else {
        j++;
      }
    }
  }

  // Pass 2: Reordered exact matches within the same scene (prefer units with artwork)
  const exactPool = new Map<string, number[]>();
  for (let i = 0; i < m; i++) {
    if (matchedOld.has(i)) continue;
    const key = oldLines[i].primaryPanel.normalizedKey;
    const arr = exactPool.get(key) || [];
    arr.push(i);
    exactPool.set(key, arr);
  }
  exactPool.forEach((arr) => {
    arr.sort((a, b) => Number(oldLines[b].hasArtwork) - Number(oldLines[a].hasArtwork));
  });
  for (let j = 0; j < n; j++) {
    if (matchedNew.has(j)) continue;
    const candidates = exactPool.get(newLines[j].normalizedKey);
    if (candidates && candidates.length > 0) {
      const oi = candidates.shift()!;
      matchedOld.add(oi);
      matchedNew.set(j, { oldIdx: oi, isFuzzy: false, similarity: 1 });
    }
  }

  // Pass 3: Slugline anchor (if index 0 of both is a slugline and wasn't exact-matched)
  if (
    m > 0 &&
    n > 0 &&
    !matchedOld.has(0) &&
    !matchedNew.has(0) &&
    oldLines[0].primaryPanel.scriptType === 'slugline' &&
    newLines[0].scriptType === 'slugline'
  ) {
    matchedOld.add(0);
    matchedNew.set(0, {
      oldIdx: 0,
      isFuzzy: true,
      similarity: textWordSimilarity(oldLines[0].primaryPanel.text, newLines[0].text),
    });
  }

  // Pass 4: Fuzzy match remaining lines in the same scene (greedy highest score)
  const fuzzyCandidates: { oi: number; nj: number; score: number }[] = [];
  for (let oi = 0; oi < m; oi++) {
    if (matchedOld.has(oi)) continue;
    const oPanel = oldLines[oi].primaryPanel;
    const minThresh = oldLines[oi].hasArtwork ? 0.44 : 0.54;
    for (let nj = 0; nj < n; nj++) {
      if (matchedNew.has(nj)) continue;
      const nLine = newLines[nj];
      if (oPanel.scriptType !== nLine.scriptType) continue;
      if (
        oPanel.scriptType === 'dialogue' &&
        !charactersCompatible(oPanel.character, nLine.character)
      ) {
        continue;
      }
      const sim = textWordSimilarity(oPanel.text, nLine.text);
      if (sim >= minThresh) {
        // Tiny proximity bonus so similar lines prefer matching nearby positions
        const prox = 1 - Math.abs(oi / Math.max(1, m) - nj / Math.max(1, n));
        fuzzyCandidates.push({ oi, nj, score: sim + prox * 0.04 });
      }
    }
  }
  fuzzyCandidates.sort((a, b) => b.score - a.score);
  for (const cand of fuzzyCandidates) {
    if (matchedOld.has(cand.oi) || matchedNew.has(cand.nj)) continue;
    matchedOld.add(cand.oi);
    matchedNew.set(cand.nj, {
      oldIdx: cand.oi,
      isFuzzy: true,
      similarity: Math.min(1, cand.score),
    });
  }

  const revisedResult: CompareRevisedLine[] = newLines.map((line, nj) => {
    const hit = matchedNew.get(nj);
    if (!hit) {
      return {
        lineId: line.lineId,
        line,
        status: 'new',
      };
    }
    const unit = oldLines[hit.oldIdx];
    const textChanged =
      hit.isFuzzy ||
      unit.primaryPanel.text.trim() !== line.text.trim() ||
      (unit.primaryPanel.character || '') !== (line.character || '');
    return {
      lineId: line.lineId,
      line,
      status: textChanged ? 'updated' : 'unchanged',
      matchedUnit: unit,
      isFuzzyMatch: hit.isFuzzy,
      similarity: hit.similarity,
    };
  });

  const unmatchedOldUnits: ExistingLineUnit[] = [];
  for (let oi = 0; oi < m; oi++) {
    if (!matchedOld.has(oi)) {
      unmatchedOldUnits.push(oldLines[oi]);
    }
  }

  return { revisedLines: revisedResult, unmatchedOldUnits };
}

/**
 * Compute a scene-aware comparison plan between existing storyboard panels
 * and a newly imported revised screenplay.
 */
export function buildScriptComparePlan(
  existingPanels: StoryboardPanel[],
  revisedLines: ParsedScriptLine[]
): ScriptComparePlan {
  const oldScenes = groupExistingScenes(existingPanels);
  const newScenes = groupRevisedScenes(revisedLines);

  // Stage 1: Score and match scenes greedily
  const pairScores: { oi: number; ni: number; score: number }[] = [];
  for (let oi = 0; oi < oldScenes.length; oi++) {
    for (let ni = 0; ni < newScenes.length; ni++) {
      const score = scoreScenePair(oldScenes[oi], newScenes[ni], oldScenes.length, newScenes.length);
      if (score >= 0.34) {
        pairScores.push({ oi, ni, score });
      }
    }
  }
  pairScores.sort((a, b) => b.score - a.score);

  const matchedOldScene = new Map<number, number>(); // oldIdx -> newIdx
  const matchedNewScene = new Map<number, number>(); // newIdx -> oldIdx
  for (const p of pairScores) {
    if (matchedOldScene.has(p.oi) || matchedNewScene.has(p.ni)) continue;
    matchedOldScene.set(p.oi, p.ni);
    matchedNewScene.set(p.ni, p.oi);
  }

  // Detect which matched scenes actually moved out of relative order (via LIS on matched oldScene indices)
  const matchedOrderPairs: { ni: number; oi: number }[] = [];
  for (let ni = 0; ni < newScenes.length; ni++) {
    const oi = matchedNewScene.get(ni);
    if (oi !== undefined) matchedOrderPairs.push({ ni, oi });
  }
  const inOrderNewIndices = new Set<number>();
  if (matchedOrderPairs.length > 0) {
    // Longest Increasing Subsequence on oi
    const k = matchedOrderPairs.length;
    const lisLen = new Array<number>(k).fill(1);
    const parent = new Array<number>(k).fill(-1);
    let bestEnd = 0;
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < i; j++) {
        if (matchedOrderPairs[j].oi < matchedOrderPairs[i].oi && lisLen[j] + 1 > lisLen[i]) {
          lisLen[i] = lisLen[j] + 1;
          parent[i] = j;
        }
      }
      if (lisLen[i] > lisLen[bestEnd]) bestEnd = i;
    }
    let cur = bestEnd;
    while (cur !== -1) {
      inOrderNewIndices.add(matchedOrderPairs[cur].ni);
      cur = parent[cur];
    }
  }

  // Stage 2: Align lines inside each matched scene
  const scenesOut: CompareSceneDiff[] = [];

  for (let ni = 0; ni < newScenes.length; ni++) {
    const ns = newScenes[ni];
    const oi = matchedNewScene.get(ni);
    if (oi === undefined) {
      scenesOut.push({
        key: `new-sc-${ns.sceneNumber}`,
        status: 'new',
        newSceneNumber: ns.sceneNumber,
        slugline: ns.slugline,
        sequenceCode: ns.sequenceCode,
        revisedLines: ns.lines.map((line) => ({
          lineId: line.lineId,
          line,
          status: 'new',
        })),
        cutUnits: [],
        atRiskDrawnCount: 0,
        preservedDrawnCount: 0,
        fuzzyDrawnCount: 0,
      });
      continue;
    }

    const os = oldScenes[oi];
    const isMoved = !inOrderNewIndices.has(ni);
    const { revisedLines: alignedLines, unmatchedOldUnits } = alignLinesWithinScene(
      os.lines,
      ns.lines
    );

    const cutUnits: CompareCutUnit[] = unmatchedOldUnits.map((unit) => ({
      unit,
      fromSceneNumber: os.sceneNumber,
      fromSlugline: os.slugline,
    }));

    const hasLineChanges =
      alignedLines.some((l) => l.status !== 'unchanged') || cutUnits.length > 0;
    const status: CompareSceneStatus = hasLineChanges
      ? 'updated'
      : isMoved
      ? 'moved'
      : 'unchanged';

    const preservedDrawnCount = alignedLines.reduce(
      (sum, l) => sum + (l.matchedUnit ? l.matchedUnit.panels.filter(panelHasArtwork).length : 0),
      0
    );
    const atRiskDrawnCount = cutUnits.reduce(
      (sum, cu) => sum + cu.unit.panels.filter(panelHasArtwork).length,
      0
    );
    const fuzzyDrawnCount = alignedLines.reduce(
      (sum, l) =>
        sum +
        (l.isFuzzyMatch && l.matchedUnit ? l.matchedUnit.panels.filter(panelHasArtwork).length : 0),
      0
    );

    scenesOut.push({
      key: `sc-${ns.sceneNumber}-old-${os.sceneNumber}`,
      status,
      newSceneNumber: ns.sceneNumber,
      oldSceneNumber: os.sceneNumber,
      oldSceneId: os.sceneId,
      slugline: ns.slugline,
      oldSlugline: os.slugline !== ns.slugline ? os.slugline : undefined,
      sequenceCode: ns.sequenceCode ?? os.sequenceCode,
      movedFromSceneNumber: isMoved ? os.sceneNumber : undefined,
      revisedLines: alignedLines,
      cutUnits,
      atRiskDrawnCount,
      preservedDrawnCount,
      fuzzyDrawnCount,
    });
  }

  // Append Cut Scenes (placed near where they originally lived, or at end with clear oldSceneNumber)
  for (let oi = 0; oi < oldScenes.length; oi++) {
    if (matchedOldScene.has(oi)) continue;
    const os = oldScenes[oi];
    const cutUnits: CompareCutUnit[] = os.lines.map((unit) => ({
      unit,
      fromSceneNumber: os.sceneNumber,
      fromSlugline: os.slugline,
    }));
    const atRiskDrawnCount = cutUnits.reduce(
      (sum, cu) => sum + cu.unit.panels.filter(panelHasArtwork).length,
      0
    );
    scenesOut.push({
      key: `cut-sc-${os.sceneNumber}`,
      status: 'cut',
      oldSceneNumber: os.sceneNumber,
      oldSceneId: os.sceneId,
      slugline: os.slugline,
      sequenceCode: os.sequenceCode,
      revisedLines: [],
      cutUnits,
      atRiskDrawnCount,
      preservedDrawnCount: 0,
      fuzzyDrawnCount: 0,
    });
  }

  // Cross-scene exact rescue for drawn panels whose line moved from a cut/updated scene into another scene's new line
  const openNewLinesByKey = new Map<string, { scene: CompareSceneDiff; revLine: CompareRevisedLine }[]>();
  for (const sc of scenesOut) {
    for (const rl of sc.revisedLines) {
      if (rl.status !== 'new') continue;
      const arr = openNewLinesByKey.get(rl.line.normalizedKey) || [];
      arr.push({ scene: sc, revLine: rl });
      openNewLinesByKey.set(rl.line.normalizedKey, arr);
    }
  }
  for (const sc of scenesOut) {
    if (sc.cutUnits.length === 0) continue;
    const remainingCuts: CompareCutUnit[] = [];
    for (const cu of sc.cutUnits) {
      if (cu.unit.hasArtwork) {
        const hits = openNewLinesByKey.get(cu.unit.primaryPanel.normalizedKey);
        if (hits && hits.length > 0) {
          const target = hits.shift()!;
          target.revLine.matchedUnit = cu.unit;
          target.revLine.status = 'unchanged';
          target.revLine.isFuzzyMatch = false;
          target.revLine.similarity = 1;
          const movedDrawn = cu.unit.panels.filter(panelHasArtwork).length;
          target.scene.preservedDrawnCount += movedDrawn;
          sc.atRiskDrawnCount = Math.max(0, sc.atRiskDrawnCount - movedDrawn);
          continue;
        }
      }
      remainingCuts.push(cu);
    }
    sc.cutUnits = remainingCuts;
  }

  // Summary counts
  const summary = {
    unchangedScenes: 0,
    movedScenes: 0,
    updatedScenes: 0,
    newScenes: 0,
    cutScenes: 0,
    preservedDrawings: 0,
    atRiskDrawings: 0,
    fuzzyMatchedDrawings: 0,
    newLines: 0,
  };
  for (const sc of scenesOut) {
    if (sc.status === 'unchanged') summary.unchangedScenes++;
    else if (sc.status === 'moved') summary.movedScenes++;
    else if (sc.status === 'updated') summary.updatedScenes++;
    else if (sc.status === 'new') summary.newScenes++;
    else if (sc.status === 'cut') summary.cutScenes++;

    summary.preservedDrawings += sc.preservedDrawnCount;
    summary.atRiskDrawings += sc.atRiskDrawnCount;
    summary.fuzzyMatchedDrawings += sc.fuzzyDrawnCount;
    summary.newLines += sc.revisedLines.filter((l) => l.status === 'new').length;
  }

  return { scenes: scenesOut, summary };
}

/**
 * Commit a ScriptComparePlan + user reconciliation overrides into the final
 * StoryboardPanel[], ScrapItem[], and migrated SceneStageData map.
 */
export function applyScriptComparePlan(
  plan: ScriptComparePlan,
  overrides: ReconciliationOverrides,
  existingSceneStages: Record<string, SceneStageData> = {}
): AppliedScriptCompareResult {
  const placedPanelIds = new Set<string>();
  const attachedByLineId = new Map<
    string,
    { panel: StoryboardPanel; strategy: 'replace' | 'append' | 'alt' }[]
  >();

  // Index all old panels from the plan so we can resolve custom placements cleanly
  const oldPanelById = new Map<string, StoryboardPanel>();
  for (const sc of plan.scenes) {
    for (const rl of sc.revisedLines) {
      if (rl.matchedUnit) {
        for (const p of rl.matchedUnit.panels) oldPanelById.set(p.id, p);
      }
    }
    for (const cu of sc.cutUnits) {
      for (const p of cu.unit.panels) oldPanelById.set(p.id, p);
    }
  }

  // Register explicit user placements
  overrides.panelPlacements.forEach((placement, panelId) => {
    const oldPanel = oldPanelById.get(panelId);
    if (!oldPanel) return;
    if (placement.mode === 'attach') {
      const list = attachedByLineId.get(placement.targetLineId) || [];
      list.push({ panel: oldPanel, strategy: placement.strategy });
      attachedByLineId.set(placement.targetLineId, list);
      placedPanelIds.add(panelId);
    } else if (placement.mode === 'scrap') {
      placedPanelIds.add(panelId);
    }
  });

  const finalPanels: StoryboardPanel[] = [];
  const nextSceneStages: Record<string, SceneStageData> = {};
  const consumedOldPanelIds = new Set<string>();

  let preservedDrawings = 0;
  let reattachedDrawings = 0;
  let newLinesCount = 0;
  let updatedLinesCount = 0;
  let movedScenesCount = 0;
  let newScenesCount = 0;

  for (const sc of plan.scenes) {
    if (sc.status === 'cut') continue;
    if (sc.status === 'moved' || sc.movedFromSceneNumber !== undefined) movedScenesCount++;
    if (sc.status === 'new') newScenesCount++;

    const sceneStartIdx = finalPanels.length;

    for (const rl of sc.revisedLines) {
      const isUnlinked = overrides.unlinkedLineIds.has(rl.lineId);
      const effectiveMatchedUnit = isUnlinked ? undefined : rl.matchedUnit;
      const customAttachments = attachedByLineId.get(rl.lineId) || [];

      const lineStatus: 'new' | 'updated' | undefined =
        sc.status === 'new' || !effectiveMatchedUnit
          ? 'new'
          : rl.status === 'updated'
          ? 'updated'
          : undefined;

      if (lineStatus === 'new') newLinesCount++;
      else if (lineStatus === 'updated') updatedLinesCount++;

      // Base panels for this revised line
      let linePanels: StoryboardPanel[] = [];
      if (effectiveMatchedUnit) {
        const surviving = effectiveMatchedUnit.panels.filter((p) => !placedPanelIds.has(p.id));
        if (surviving.length > 0) {
          linePanels = surviving.map((prev) => {
            consumedOldPanelIds.add(prev.id);
            if (panelHasArtwork(prev)) preservedDrawings++;
            return {
              ...prev,
              scriptType: rl.line.scriptType,
              character: rl.line.character,
              isFirstDialogueLine: rl.line.isFirstDialogueLine,
              text: rl.line.text,
              normalizedKey: rl.line.normalizedKey,
              paragraphId: rl.line.paragraphId,
              sequenceCode: rl.line.sequenceCode ?? prev.sequenceCode,
              revisionStatus: lineStatus,
            };
          });
        }
      }

      // Apply any custom panel attachments dragged/assigned to this revised line
      for (const att of customAttachments) {
        consumedOldPanelIds.add(att.panel.id);
        if (panelHasArtwork(att.panel)) reattachedDrawings++;

        if (att.strategy === 'alt' && linePanels.length > 0) {
          const target = linePanels[0];
          const existingAlts = target.altPanels ? [...target.altPanels] : [];
          const letter = String.fromCharCode(65 + existingAlts.length);
          const newAlt: AltPanelVersion = {
            id: uuidv4(),
            label: `Alternate ${letter}`,
            createdAt: new Date().toISOString(),
            elements: att.panel.elements,
            backgroundElements: att.panel.backgroundElements,
            sketchElements: att.panel.sketchElements,
            bgColor: att.panel.bgColor,
            perspectiveGuide: att.panel.perspectiveGuide,
            durationSeconds: att.panel.durationSeconds,
          };
          linePanels[0] = {
            ...target,
            activeVersionLabel: target.activeVersionLabel || 'Original',
            altPanels: [...existingAlts, newAlt],
          };
        } else if (att.strategy === 'replace' && (linePanels.length === 0 || !panelHasArtwork(linePanels[0]))) {
          linePanels = [
            {
              ...att.panel,
              scriptType: rl.line.scriptType,
              character: rl.line.character,
              isFirstDialogueLine: rl.line.isFirstDialogueLine,
              text: rl.line.text,
              normalizedKey: rl.line.normalizedKey,
              paragraphId: rl.line.paragraphId,
              sequenceCode: rl.line.sequenceCode ?? att.panel.sequenceCode,
              revisionStatus: lineStatus,
            },
          ];
        } else {
          // 'append' or 'replace' onto an already-drawn line -> share a lineGroupId so both stay on this line
          const groupId =
            linePanels[0]?.lineGroupId || att.panel.lineGroupId || uuidv4();
          if (linePanels.length > 0 && !linePanels[0].lineGroupId) {
            linePanels[0] = { ...linePanels[0], lineGroupId: groupId };
          }
          linePanels.push({
            ...att.panel,
            lineGroupId: linePanels.length > 0 ? groupId : undefined,
            scriptType: rl.line.scriptType,
            character: rl.line.character,
            isFirstDialogueLine: rl.line.isFirstDialogueLine,
            text: rl.line.text,
            normalizedKey: rl.line.normalizedKey,
            paragraphId: rl.line.paragraphId,
            sequenceCode: rl.line.sequenceCode ?? att.panel.sequenceCode,
            revisionStatus: lineStatus,
          });
        }
      }

      // If still no panel (fresh new line with no attachment), create a clean blank panel
      if (linePanels.length === 0) {
        linePanels = [
          {
            id: uuidv4(),
            scriptType: rl.line.scriptType,
            character: rl.line.character,
            isFirstDialogueLine: rl.line.isFirstDialogueLine,
            text: rl.line.text,
            normalizedKey: rl.line.normalizedKey,
            paragraphId: rl.line.paragraphId,
            sequenceCode: rl.line.sequenceCode,
            elements: [],
            durationSeconds: 2.0,
            revisionStatus: lineStatus,
          },
        ];
      }

      finalPanels.push(...linePanels);
    }

    // Carry over this scene's Top-Down Map (if one existed on the matched old scene)
    const newSceneFirstPanel = finalPanels[sceneStartIdx];
    if (sc.oldSceneId && newSceneFirstPanel && existingSceneStages[sc.oldSceneId]) {
      const oldStage = existingSceneStages[sc.oldSceneId];
      nextSceneStages[newSceneFirstPanel.id] = {
        ...oldStage,
        sceneId: newSceneFirstPanel.id,
      };
    }
  }

  // Any remaining unconsumed old panel with artwork goes safely to the Scrap Bin
  const now = new Date().toISOString();
  const newScrapItems: ScrapItem[] = [];
  oldPanelById.forEach((panel, panelId) => {
    if (consumedOldPanelIds.has(panelId)) return;
    if (panelHasArtwork(panel)) {
      newScrapItems.push({
        id: uuidv4(),
        originalText: panel.text,
        originalCharacter: panel.character,
        originalType: panel.scriptType,
        elements: panel.elements,
        movedAt: now,
      });
    }
  });

  return {
    panels: finalPanels,
    newScrapItems,
    nextSceneStages,
    stats: {
      preservedDrawings,
      reattachedDrawings,
      movedToScrap: newScrapItems.length,
      newLines: newLinesCount,
      updatedLines: updatedLinesCount,
      movedScenes: movedScenesCount,
      newScenes: newScenesCount,
    },
  };
}
