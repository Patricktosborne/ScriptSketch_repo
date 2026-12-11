import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { formatSequenceCode } from './screenplayParser';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

interface PositionedItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SequenceCallout {
  code: string;
  y: number;
  used: boolean;
}

interface VisualRow {
  y: number;
  minX: number;
  text: string;
  seqCode?: string;
}

const INLINE_SEQ_REGEX = /(?:^|\s)(?:SB\s*)?(?:SEQ|SEQUENCE)\.?\s*#?\s*(\d{1,4})(?:\s*\(cont\.?\))?/i;
const PURE_SEQ_REGEX = /^(?:SB\s*)?(?:SEQ|SEQUENCE)\.?\s*#?\s*(\d{1,4})(?:\s*\(cont\.?\))?$/i;
const REPRINT_TOKEN_REGEX = /^reprint\b[\d,\s-]*$/i;
const LINE_OR_SCENE_NUM_REGEX = /^\d+[A-Za-z]?\.?$/;
const WATERMARK_EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+/i;

function isMarginNoise(str: string): boolean {
  const t = str.trim();
  if (!t) return true;
  if (t === '*' || /^\*+$/.test(t)) return true;
  if (LINE_OR_SCENE_NUM_REGEX.test(t)) return true;
  if (REPRINT_TOKEN_REGEX.test(t)) return true;
  if (/^\(cont\.?\)$/i.test(t)) return true;
  return false;
}

function isSluglineText(line: string): boolean {
  return /^(INT\.|EXT\.|EST\.|INT\.\/EXT\.|INT\/EXT\.|I\/E\.?|INT\s|EXT\s)/i.test(line.trim());
}

function isTransitionText(line: string): boolean {
  const t = line.trim();
  return (
    /^[A-Z0-9\s]+TO:$/.test(t) ||
    /^(FADE IN:|FADE OUT\.?|CUT TO BLACK\.?|BACK TO:|INTERCUT WITH:|MATCH CUT TO:|SMASH CUT TO:)$/i.test(t)
  );
}

function looksLikeCharacterCue(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 48) return false;
  if (isSluglineText(t) || isTransitionText(t)) return false;
  if (/^(OVER BLACK|CHYRON:|MONTAGE|A SERIES OF SHOTS|FLASH CUTS|END OF EPISODE|THE END)/i.test(t)) {
    return false;
  }
  const stripped = t.replace(/\([^)]*\)/g, '').replace(/\^$/, '').trim();
  if (!stripped || !/[A-Z]/.test(stripped)) return false;
  if (/[.!?]$/.test(stripped)) return false;
  return stripped === stripped.toUpperCase();
}

function fixCollidingRightSceneNumber(text: string): string {
  // Handle rare Final Draft PDF overlaps where right scene number prints on top of DAY / NIGHT / LATER
  // e.g. "DA12Y" -> "DAY", "NIGH16T" -> "NIGHT", "MOMENTS LATER22" -> "MOMENTS LATER"
  let s = text.replace(/\bDA\d{1,3}[A-Z]?Y\b/g, 'DAY');
  s = s.replace(/\bNIGH\d{1,3}[A-Z]?T\b/g, 'NIGHT');
  s = s.replace(/\b(LATER|CONTINUOUS|DAY|NIGHT|TWILIGHT|DAWN|DUSK|MORNING|EVENING)\d{1,3}[A-Z]?\b/g, '$1');
  return s;
}

function stripAnnotationMarkup(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract a clean, Fountain-formatted screenplay string from a PDF binary buffer
 * using PDF.js layout coordinates + PDF annotations:
 * - Removes rotated diagonal watermarks (e.g. scriptdistro@net)
 * - Removes running page headers & page numbers
 * - Removes left/right scene numbers, dialogue line numbers, "reprint ..." tags, and "*" revision marks
 * - Skips cover/title page automatically
 * - Preserves left-margin & annotation Sequence markers (e.g. "SB SEQ 0100", "SB SEQ 1300 (cont.)")
 * - Preserves Final Draft paragraph wrapping, dialogue blocks, parentheticals, and transitions
 */
export async function extractScreenplayFromPdfBytes(
  data: Uint8Array | ArrayBuffer,
  onProgress?: (pageNum: number, pageCount: number) => void
): Promise<{ text: string; title?: string; pageCount: number; sequenceCount: number }> {
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
  });

  // Guard against silent worker initialization hangs in restricted browser environments
  const pdf = await Promise.race([
    loadingTask.promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('PDF parser timed out loading document')), 20000)
    ),
  ]);
  const pageCount = pdf.numPages;

  let detectedTitle: string | undefined;
  const outputBlocks: string[] = [];
  const seenSequences = new Set<string>();

  try {
  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    if (pageNum === 1 || pageNum % 8 === 0 || pageNum === pageCount) {
      onProgress?.(pageNum, pageCount);
      // Yield briefly to keep UI responsive on large 60+ page scripts
      await new Promise((r) => setTimeout(r, 0));
    }
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const pageW = viewport.width || 612;
    const pageH = viewport.height || 792;

    const textContent = await page.getTextContent();
    const rawItems: PositionedItem[] = [];
    const seqCallouts: SequenceCallout[] = [];

    // 1. Collect non-rotated text items inside the page body (skip watermarks & running headers/footers)
    for (const item of textContent.items as Array<{
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
    }>) {
      if (!item.str || !item.str.trim() || !item.transform || item.transform.length < 6) continue;
      const [, b, c, d, tx, ty] = item.transform;

      // Filter out rotated diagonal watermarks (non-zero skew/rotation components)
      if (Math.abs(b) > 0.15 || Math.abs(c) > 0.15) continue;

      // Filter out running top headers (e.g. "MAGIC: THE GATHERING  Ep. 205 ... 2.") & bottom footers
      if (ty > pageH - 58 || ty < 32) continue;

      const str = item.str.replace(/\uFFFD/g, '-');
      // Filter out stray non-rotated watermark emails
      if (WATERMARK_EMAIL_REGEX.test(str)) continue;

      rawItems.push({
        str,
        x: tx,
        y: ty,
        w: item.width || 0,
        h: Math.abs(d) || item.height || 12,
      });
    }

    // 2. Collect PDF Annotations (Acrobat / Preview / Bluebeam FreeText & Stamp callouts like "SB SEQ 0100")
    try {
      const annotations = (await page.getAnnotations()) as Array<{
        subtype?: string;
        contents?: string;
        contentsObj?: { str?: string };
        richText?: { str?: string };
        rect?: number[];
      }>;
      for (const ann of annotations) {
        const rawAnnText =
          ann.contentsObj?.str || ann.contents || ann.richText?.str || '';
        const cleaned = stripAnnotationMarkup(rawAnnText);
        if (!cleaned) continue;
        const m = cleaned.match(INLINE_SEQ_REGEX);
        if (m && ann.rect && ann.rect.length >= 4) {
          const code = formatSequenceCode(m[1]);
          const midY = (ann.rect[1] + ann.rect[3]) * 0.5;
          seqCallouts.push({ code, y: midY, used: false });
        }
      }
    } catch {
      // Ignore annotation extraction errors on restricted PDFs
    }

    if (rawItems.length === 0) {
      page.cleanup();
      continue;
    }

    // 3. Group text items into visual rows by Y coordinate (top-to-bottom)
    rawItems.sort((a, b) => b.y - a.y || a.x - b.x);
    const groupedRows: { y: number; items: PositionedItem[] }[] = [];
    for (const item of rawItems) {
      const last = groupedRows[groupedRows.length - 1];
      if (last && Math.abs(last.y - item.y) <= 4.5) {
        last.items.push(item);
      } else {
        groupedRows.push({ y: item.y, items: [item] });
      }
    }

    // 4. Separate left-margin sequence markers, strip margin line/scene numbers & revision asterisks
    const leftMarginCutoff = pageW * 0.16; // ~98pt on 612pt US Letter
    const rightMarginCutoff = pageW * 0.805; // ~492pt on 612pt US Letter
    const rightNoiseCutoff = pageW * 0.66; // catch right-side "reprint 204, 291" / line numbers

    const visualRows: VisualRow[] = [];

    for (const row of groupedRows) {
      row.items.sort((a, b) => a.x - b.x);
      const leftItems: PositionedItem[] = [];
      const bodyItems: PositionedItem[] = [];

      for (const it of row.items) {
        const trimmed = it.str.trim();
        if (!trimmed) continue;

        if (it.x < leftMarginCutoff) {
          leftItems.push(it);
          continue;
        }
        if (it.x >= rightMarginCutoff) {
          // Right margin: scene numbers, dialogue numbers, revision asterisks
          continue;
        }
        if (it.x >= rightNoiseCutoff && isMarginNoise(trimmed)) {
          continue;
        }
        bodyItems.push(it);
      }

      // Check left margin for SB SEQ #### / SEQ ####
      let rowSeqCode: string | undefined;
      if (leftItems.length > 0) {
        const leftText = leftItems.map((i) => i.str.trim()).join(' ').trim();
        const m = leftText.match(INLINE_SEQ_REGEX);
        if (m) {
          rowSeqCode = formatSequenceCode(m[1]);
        }
      }

      // Join body items preserving natural word spacing
      if (bodyItems.length === 0) {
        if (rowSeqCode) {
          seqCallouts.push({ code: rowSeqCode, y: row.y, used: false });
        }
        continue;
      }

      let lineText = '';
      let prevEnd = -1;
      for (const it of bodyItems) {
        const piece = it.str;
        if (prevEnd >= 0) {
          const gap = it.x - prevEnd;
          if (gap > Math.max(2, it.h * 0.22) && !lineText.endsWith(' ') && !piece.startsWith(' ')) {
            lineText += ' ';
          }
        }
        lineText += piece;
        prevEnd = it.x + it.w;
      }

      lineText = fixCollidingRightSceneNumber(lineText)
        .replace(/\s*\*+\s*$/g, '')
        .replace(/^\s*reprint\s+\d+[\d,\s-]*\s+/i, '')
        .replace(/\s+reprint\s+\d+[\d,\s-]*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!lineText) continue;

      // Also check if a sequence marker landed inside bodyItems (e.g. slightly indented SB SEQ)
      const pureSeq = lineText.match(PURE_SEQ_REGEX);
      if (pureSeq) {
        seqCallouts.push({ code: formatSequenceCode(pureSeq[1]), y: row.y, used: false });
        continue;
      }
      const inlineStartSeq = lineText.match(/^(?:SB\s*)?(?:SEQ|SEQUENCE)\.?\s*#?\s*(\d{1,4})(?:\s*\(cont\.?\))?\s+(.+)$/i);
      if (inlineStartSeq) {
        rowSeqCode = formatSequenceCode(inlineStartSeq[1]);
        lineText = inlineStartSeq[2].trim();
      }

      // Drop page-break continuation markers
      if (/^\(MORE\)$/i.test(lineText) || /^\(CONTINUED\)$/i.test(lineText) || /^CONTINUED:?$/i.test(lineText)) {
        continue;
      }

      visualRows.push({
        y: row.y,
        minX: bodyItems[0].x,
        text: lineText,
        seqCode: rowSeqCode,
      });
    }

    // 5. Skip Page 1 if it is a Title / Cover Page (no sluglines, FADE IN, OVER BLACK, or SEQ markers)
    if (pageNum === 1 && seqCallouts.length === 0) {
      const hasScriptStart = visualRows.some(
        (r) =>
          r.seqCode ||
          isSluglineText(r.text) ||
          /^(FADE IN:|OVER BLACK)/i.test(r.text)
      );
      if (!hasScriptStart) {
        // Try to grab a quoted episode title like "Loop" or first meaningful title line
        const quoted = visualRows.find((r) => /^["“].+["”]$/.test(r.text));
        if (quoted) {
          detectedTitle = quoted.text.replace(/^["“]|["”]$/g, '').trim();
        }
        page.cleanup();
        continue;
      }
    }

    // 6. Attach PDF annotation / standalone sequence callouts to the matching visual row by Y coordinate
    for (const callout of seqCallouts) {
      if (callout.used || visualRows.length === 0) continue;
      let bestIdx = -1;
      let bestDy = Infinity;
      for (let i = 0; i < visualRows.length; i++) {
        const dy = Math.abs(visualRows[i].y - callout.y);
        if (dy < bestDy) {
          bestDy = dy;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0 && bestDy <= 24) {
        if (!visualRows[bestIdx].seqCode) {
          visualRows[bestIdx].seqCode = callout.code;
        }
        callout.used = true;
      } else {
        // Attach to the first row just below the callout Y
        const belowIdx = visualRows.findIndex((r) => r.y <= callout.y + 4);
        if (belowIdx >= 0 && !visualRows[belowIdx].seqCode) {
          visualRows[belowIdx].seqCode = callout.code;
          callout.used = true;
        }
      }
    }

    // 7. Convert positioned rows into clean Fountain screenplay paragraphs
    const charMinX = pageW * 0.31; // ~190pt
    const charMaxX = pageW * 0.62; // ~380pt
    const dialogueMinX = pageW * 0.21; // ~128pt
    const transitionMinX = pageW * 0.58; // ~355pt

    let inDialogue = false;
    let currentPara = '';
    let prevRowY: number | null = null;

    const flushPara = () => {
      if (currentPara.trim()) {
        outputBlocks.push(currentPara.trim());
        currentPara = '';
      }
    };

    for (const row of visualRows) {
      const dy = prevRowY !== null ? prevRowY - row.y : 999;
      prevRowY = row.y;

      if (row.seqCode) {
        flushPara();
        inDialogue = false;
        seenSequences.add(row.seqCode);
        outputBlocks.push(`SEQ ${row.seqCode}`);
      }

      const text = row.text;

      // Slugline
      if (isSluglineText(text)) {
        flushPara();
        inDialogue = false;
        outputBlocks.push(text);
        continue;
      }

      // Transition
      if (isTransitionText(text) || (row.minX >= transitionMinX && /:$/.test(text))) {
        flushPara();
        inDialogue = false;
        outputBlocks.push(text);
        continue;
      }

      // Character Cue (centered/indented uppercase name)
      if (row.minX >= charMinX && row.minX <= charMaxX && looksLikeCharacterCue(text)) {
        flushPara();
        inDialogue = true;
        currentPara = text;
        continue;
      }

      // Parenthetical inside dialogue
      if (inDialogue && /^\([^)]+\)$/.test(text)) {
        currentPara += `\n${text}`;
        continue;
      }

      // Dialogue line (indented block under character cue)
      if (inDialogue && row.minX >= dialogueMinX && dy <= 22) {
        currentPara += `\n${text}`;
        continue;
      }

      // Otherwise: Action line
      if (inDialogue) {
        flushPara();
        inDialogue = false;
      }

      // Vertical gap > 17pt in 12pt Courier means a new paragraph
      if (currentPara && dy > 17) {
        flushPara();
      }

      if (!currentPara) {
        currentPara = text;
      } else if (currentPara.endsWith('-') && !currentPara.endsWith('--')) {
        // Rejoin hyphenated word wrap cleanly
        currentPara = `${currentPara}${text}`;
      } else {
        currentPara = `${currentPara} ${text}`;
      }
    }

    flushPara();
    page.cleanup();
  }
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignore cleanup errors
    }
  }

  return {
    text: outputBlocks.join('\n\n'),
    title: detectedTitle,
    pageCount,
    sequenceCount: seenSequences.size,
  };
}
