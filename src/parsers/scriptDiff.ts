import { v4 as uuidv4 } from 'uuid';
import { ParsedScriptLine, ScrapItem, StoryboardPanel } from '../types';

export interface ScriptRevisionResult {
  panels: StoryboardPanel[];
  newScrapItems: ScrapItem[];
  stats: {
    matched: number;
    added: number;
    movedToScrap: number;
    removedEmpty: number;
  };
}

/**
 * Reconcile a revised screenplay against existing storyboard panels using LCS
 * (Longest Common Subsequence) on normalizedKey.
 *
 * - Matched lines keep their existing drawing elements, duration, and notes!
 * - Newly inserted lines get fresh blank panels placed in the exact right order.
 * - Removed/unmatched panels that contain drawings are moved to the Scrap Bin.
 */
export function mergeRevisedScript(
  existingPanels: StoryboardPanel[],
  revisedLines: ParsedScriptLine[],
  options?: { markRevisions?: boolean }
): ScriptRevisionResult {
  const markRevisions = Boolean(options?.markRevisions);
  const m = existingPanels.length;
  const n = revisedLines.length;

  const matchedExisting = new Set<number>();
  const matchedRevised = new Map<number, number>(); // revisedIdx -> existingIdx

  // Compute LCS table on normalizedKey when table size is reasonable (<= 200k cells);
  // for huge 60+ page scripts, skip the quadratic DP matrix and use O(m + n) exact map matching below!
  if (m * n <= 200_000) {
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (existingPanels[i].normalizedKey === revisedLines[j].normalizedKey) {
          dp[i][j] = 1 + dp[i + 1][j + 1];
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    // Backtrack to find matched (existingIdx -> revisedIdx) pairs
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (existingPanels[i].normalizedKey === revisedLines[j].normalizedKey) {
        matchedExisting.add(i);
        matchedRevised.set(j, i);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        i++;
      } else {
        j++;
      }
    }
  }

  // Pass 2: Exact normalizedKey matching for MOVED / REORDERED lines!
  // If the user cuts & pastes text to a new position in Script Mode (or reorders scenes in a revision),
  // their associated drawings travel with the text instead of going to the Scrap Bin.
  const unmatchedExistingAfterLcs = existingPanels
    .map((_, idx) => idx)
    .filter((idx) => !matchedExisting.has(idx));
  const unmatchedRevisedAfterLcs = revisedLines
    .map((_, idx) => idx)
    .filter((idx) => !matchedRevised.has(idx));

  // Index unmatched existing panels by normalizedKey (prefer panels that actually have drawings first)
  const existingByKey = new Map<string, number[]>();
  for (const eIdx of unmatchedExistingAfterLcs) {
    const key = existingPanels[eIdx].normalizedKey;
    const arr = existingByKey.get(key) || [];
    arr.push(eIdx);
    existingByKey.set(key, arr);
  }
  existingByKey.forEach((arr) => {
    arr.sort((a, b) => existingPanels[b].elements.length - existingPanels[a].elements.length);
  });

  for (const rIdx of unmatchedRevisedAfterLcs) {
    const key = revisedLines[rIdx].normalizedKey;
    const candidates = existingByKey.get(key);
    if (candidates && candidates.length > 0) {
      const eIdx = candidates.shift()!;
      matchedExisting.add(eIdx);
      matchedRevised.set(rIdx, eIdx);
    }
  }

  // Pass 3: Fuzzy match remaining unmatched lines with high word similarity
  // ONLY check existing panels that actually have drawings/notes/alts worth preserving
  // (avoids O(M*N) hangs when comparing two 1,500+ line feature/TV scripts!)
  const unmatchedExistingWithWork = existingPanels
    .map((p, idx) => ({ p, idx }))
    .filter(
      ({ p, idx }) =>
        !matchedExisting.has(idx) &&
        (p.elements.length > 0 ||
          (p.backgroundElements?.length || 0) > 0 ||
          (p.sketchElements?.length || 0) > 0 ||
          (p.scriptMarkupElements?.length || 0) > 0 ||
          (p.altPanels?.length || 0) > 0 ||
          Boolean(p.notes))
    )
    .map(({ idx }) => idx);
  const unmatchedRevised = revisedLines
    .map((_, idx) => idx)
    .filter((idx) => !matchedRevised.has(idx));

  if (unmatchedExistingWithWork.length > 0 && unmatchedRevised.length > 0) {
    for (const rIdx of unmatchedRevised) {
      const rLine = revisedLines[rIdx];
      let bestEIdx = -1;
      let bestScore = 0.65; // minimum Jaccard word similarity threshold
      for (const eIdx of unmatchedExistingWithWork) {
        if (matchedExisting.has(eIdx)) continue;
        const ePanel = existingPanels[eIdx];
        if (ePanel.scriptType !== rLine.scriptType) continue;
        if ((ePanel.character || '') !== (rLine.character || '')) continue;
        const score = wordSimilarity(ePanel.text, rLine.text);
        if (score > bestScore) {
          bestScore = score;
          bestEIdx = eIdx;
        }
      }
      if (bestEIdx !== -1) {
        matchedExisting.add(bestEIdx);
        matchedRevised.set(rIdx, bestEIdx);
      }
    }
  }

  // Build new panels array in revised script order
  let matched = 0;
  let added = 0;
  const newPanels: StoryboardPanel[] = revisedLines.map((line, rIdx) => {
    const eIdx = matchedRevised.get(rIdx);
    if (eIdx !== undefined) {
      matched++;
      const prev = existingPanels[eIdx];
      const textChanged =
        prev.normalizedKey !== line.normalizedKey ||
        prev.text.trim() !== line.text.trim() ||
        (prev.character || '') !== (line.character || '');
      return {
        ...prev,
        scriptType: line.scriptType,
        character: line.character,
        isFirstDialogueLine: line.isFirstDialogueLine,
        text: line.text,
        normalizedKey: line.normalizedKey,
        paragraphId: line.paragraphId,
        sequenceCode: line.sequenceCode ?? prev.sequenceCode,
        revisionStatus: markRevisions ? (textChanged ? 'updated' : undefined) : prev.revisionStatus,
      };
    }
    added++;
    return {
      id: uuidv4(),
      scriptType: line.scriptType,
      character: line.character,
      isFirstDialogueLine: line.isFirstDialogueLine,
      text: line.text,
      normalizedKey: line.normalizedKey,
      paragraphId: line.paragraphId,
      sequenceCode: line.sequenceCode,
      elements: [],
      durationSeconds: 2.0,
      revisionStatus: markRevisions ? 'new' : undefined,
    };
  });

  // Any unmatched existing panel with drawings goes to the Scrap Bin!
  const newScrapItems: ScrapItem[] = [];
  let removedEmpty = 0;
  const now = new Date().toISOString();

  for (let eIdx = 0; eIdx < existingPanels.length; eIdx++) {
    if (matchedExisting.has(eIdx)) continue;
    const panel = existingPanels[eIdx];
    if (panel.elements.length > 0) {
      newScrapItems.push({
        id: uuidv4(),
        originalText: panel.text,
        originalCharacter: panel.character,
        originalType: panel.scriptType,
        elements: panel.elements,
        movedAt: now,
      });
    } else {
      removedEmpty++;
    }
  }

  return {
    panels: newPanels,
    newScrapItems,
    stats: {
      matched,
      added,
      movedToScrap: newScrapItems.length,
      removedEmpty,
    },
  };
}

function wordSimilarity(a: string, b: string): number {
  const wordsA = new Set(a.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean));
  const wordsB = new Set(b.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean));
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  let intersection = 0;
  wordsA.forEach((w) => {
    if (wordsB.has(w)) intersection++;
  });
  const union = wordsA.size + wordsB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Serialize storyboard panels back into clean, editable Fountain screenplay text
 * for Script Mode editing.
 */
export function panelsToFountain(panels: StoryboardPanel[]): string {
  const out: string[] = [];
  let activeCharacter: string | null = null;
  let lastSequenceCode: string | undefined = undefined;

  for (let i = 0; i < panels.length; i++) {
    const p = panels[i];
    // Multiple panels sharing the same `lineGroupId` belong to one single script line
    if (p.lineGroupId && i > 0 && panels[i - 1]?.lineGroupId === p.lineGroupId) {
      continue;
    }
    const text = (p.text || '').trim();
    if (!text) continue;

    // Emit SEQ #### marker whenever a Sequence begins or changes so text exports always carry sequences!
    if (p.sequenceCode && p.sequenceCode !== lastSequenceCode) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      out.push(`SEQ ${p.sequenceCode}`);
      out.push('');
      lastSequenceCode = p.sequenceCode;
      activeCharacter = null;
    } else if (!p.sequenceCode) {
      lastSequenceCode = undefined;
    }

    if (p.scriptType === 'slugline') {
      if (out.length > 0) out.push('');
      out.push(text.toUpperCase());
      out.push('');
      activeCharacter = null;
    } else if (p.scriptType === 'dialogue') {
      const charName = (p.character || 'CHARACTER').toUpperCase();
      if (activeCharacter !== charName || p.isFirstDialogueLine) {
        if (out.length > 0 && out[out.length - 1] !== '') out.push('');
        out.push(charName);
        activeCharacter = charName;
      }
      out.push(text);
    } else if (p.scriptType === 'transition') {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      out.push(`> ${text.toUpperCase()}`);
      out.push('');
      activeCharacter = null;
    } else {
      // Action line
      if (activeCharacter !== null) {
        out.push('');
        activeCharacter = null;
      }
      out.push(text);
    }
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

