import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  DEFAULT_CANVAS_BG,
  getAspectRatioPreset,
  getFrameBounds,
  ScriptSketchProject,
  StoryboardPanel,
} from '../types';
import { drawVectorElements } from '../drawing/vectorRenderer';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export type ScriptAlignedThumbSize = 'small' | 'medium' | 'large';

export interface ScriptAlignedPdfOptions {
  thumbSize: ScriptAlignedThumbSize;
  drawnPanelsOnly: boolean;
  includeSketchLayer: boolean;
  showPanelLabels: boolean;
  /** Optional raw bytes of the originally imported screenplay PDF to render verbatim on the left 8.5x11 half */
  originalPdfBytes?: Uint8Array | null;
  originalPdfName?: string;
}

export const DEFAULT_SCRIPT_ALIGNED_PDF_OPTIONS: ScriptAlignedPdfOptions = {
  thumbSize: 'medium',
  drawnPanelsOnly: false,
  includeSketchLayer: false,
  showPanelLabels: true,
  originalPdfBytes: null,
};

interface AnchoredPanel {
  panel: StoryboardPanel;
  panelIndex: number;
  pageIdx: number; // 0-based
  yIn: number; // inches from top of 11" page
}

interface TypesetLine {
  text: string;
  xIn: number;
  yIn: number;
  bold?: boolean;
  color?: string;
}

const PAGE_W = 17; // inches
const PAGE_H = 11; // inches
const SCRIPT_W = 8.5; // left half = US Letter width
const RIGHT_START_X = 8.7; // left-justified start of thumbnail area
const RIGHT_END_X = 16.65; // right margin
const RIGHT_USABLE_W = RIGHT_END_X - RIGHT_START_X; // 7.95 in
const TOP_MARGIN_IN = 0.75;
const BOTTOM_MARGIN_IN = 0.65;

function panelHasArtwork(p: StoryboardPanel, includeSketch: boolean): boolean {
  if (p.elements.length > 0) return true;
  if ((p.backgroundElements?.length || 0) > 0) return true;
  if (includeSketch && (p.sketchElements?.length || 0) > 0) return true;
  return false;
}

function renderPanelDataUrl(
  project: ScriptSketchProject,
  panel: StoryboardPanel,
  pixelW: number,
  pixelH: number,
  includeSketch: boolean
): string {
  const preset = getAspectRatioPreset(project.aspectRatioId);
  const frame = getFrameBounds(preset.ratio);
  const canvas = document.createElement('canvas');
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext('2d')!;

  const bg = panel.bgColor || project.canvasBgColor || DEFAULT_CANVAS_BG;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, pixelW, pixelH);

  ctx.save();
  ctx.translate(pixelW / 2, pixelH / 2);
  ctx.scale(pixelW / frame.width, pixelH / frame.height);

  if (panel.backgroundElements && panel.backgroundElements.length > 0) {
    drawVectorElements(ctx, panel.backgroundElements);
  }
  if (panel.elements && panel.elements.length > 0) {
    drawVectorElements(ctx, panel.elements);
  }
  if (includeSketch && panel.sketchElements && panel.sketchElements.length > 0) {
    ctx.save();
    ctx.globalAlpha = project.sketchLayerOpacity ?? 0.35;
    drawVectorElements(ctx, panel.sketchElements);
    ctx.restore();
  }
  ctx.restore();

  return canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Word-wrap text into lines of at most `maxChars` Courier characters.
 */
function wrapCourierText(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ` ${w}`;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Typesets the project's script onto standard 8.5" x 11" Courier 12pt pages
 * and returns both the page text lines and the exact (pageIdx, yIn) anchor of every panel.
 */
function layoutFormattedScreenplayPages(
  project: ScriptSketchProject
): { pages: TypesetLine[][]; anchors: AnchoredPanel[] } {
  const pages: TypesetLine[][] = [[]];
  const anchors: AnchoredPanel[] = [];

  const lineH = 12 / 72; // 12pt = 0.1667 in (standard 6 lines/inch)
  const topY = 1.0;
  const maxY = 10.1;

  let pageIdx = 0;
  let curY = topY;
  let lastCharacter = '';
  let lastParagraphId: string | undefined;

  const ensureSpace = (neededIn: number) => {
    if (curY + neededIn > maxY && pages[pageIdx].length > 0) {
      pages.push([]);
      pageIdx += 1;
      curY = topY;
      lastCharacter = '';
    }
  };

  const pushLine = (text: string, xIn: number, bold = false, color = '#111111') => {
    ensureSpace(lineH);
    pages[pageIdx].push({ text, xIn, yIn: curY, bold, color });
    curY += lineH;
  };

  for (let i = 0; i < project.panels.length; i++) {
    const p = project.panels[i];
    const cleanText = (p.text || '').trim();

    if (p.sequenceCode && (i === 0 || project.panels[i - 1]?.sequenceCode !== p.sequenceCode)) {
      if (curY > topY) curY += lineH * 0.6;
      ensureSpace(lineH * 2);
      pushLine(`SEQ ${p.sequenceCode}`, 0.55, true, '#555555');
    }

    if (p.scriptType === 'slugline') {
      if (curY > topY) curY += lineH;
      ensureSpace(lineH * 3);
      const anchorY = curY;
      const wrapped = wrapCourierText(cleanText.toUpperCase(), 60);
      for (const line of wrapped) {
        pushLine(line, 1.5, true, '#111111');
      }
      curY += lineH * 0.4;
      anchors.push({ panel: p, panelIndex: i, pageIdx, yIn: anchorY });
      lastCharacter = '';
      lastParagraphId = undefined;
      continue;
    }

    if (p.scriptType === 'transition') {
      if (curY > topY) curY += lineH * 0.6;
      ensureSpace(lineH * 2);
      const anchorY = curY;
      pushLine(cleanText.toUpperCase(), 5.8, false, '#111111');
      curY += lineH * 0.6;
      anchors.push({ panel: p, panelIndex: i, pageIdx, yIn: anchorY });
      lastCharacter = '';
      lastParagraphId = undefined;
      continue;
    }

    if (p.scriptType === 'dialogue') {
      const charName = (p.character || '').trim().toUpperCase();
      const isNewSpeaker = Boolean(charName) && (charName !== lastCharacter || p.isFirstDialogueLine);
      if (isNewSpeaker) {
        if (curY > topY) curY += lineH * 0.7;
        ensureSpace(lineH * 3);
        pushLine(charName, 3.6, true, '#111111');
        lastCharacter = charName;
      } else {
        ensureSpace(lineH * 1.5);
      }

      const anchorY = curY;
      const isParen = /^\([^)]+\)$/.test(cleanText);
      const wrapped = wrapCourierText(cleanText, isParen ? 26 : 35);
      for (const line of wrapped) {
        pushLine(line, isParen ? 3.1 : 2.5, false, '#111111');
      }
      anchors.push({ panel: p, panelIndex: i, pageIdx, yIn: anchorY });
      lastParagraphId = p.paragraphId;
      continue;
    }

    // Action or Blank
    lastCharacter = '';
    const samePara = Boolean(p.paragraphId && p.paragraphId === lastParagraphId);
    if (!samePara && curY > topY) {
      curY += lineH * 0.75;
    }
    ensureSpace(lineH * 2);
    const anchorY = curY;
    if (cleanText) {
      const wrapped = wrapCourierText(cleanText, 60);
      for (const line of wrapped) {
        pushLine(line, 1.5, false, '#111111');
      }
    }
    anchors.push({ panel: p, panelIndex: i, pageIdx, yIn: anchorY });
    lastParagraphId = p.paragraphId;
  }

  return { pages, anchors };
}

function tokenizeWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Renders original PDF pages to JPEG images and locates each panel's (pageIdx, yIn)
 * by matching panel text monotonically against the PDF's extracted text rows.
 */
async function layoutOriginalPdfPages(
  project: ScriptSketchProject,
  pdfBytes: Uint8Array,
  onProgress?: (msg: string) => void
): Promise<{ pageImages: string[]; anchors: AnchoredPanel[] }> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;

  const pageImages: string[] = [];
  const pdfRows: { pageIdx: number; yIn: number; normText: string; words: Set<string> }[] = [];

  try {
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      onProgress?.(`Rendering original PDF page ${pageNum} / ${pageCount}...`);
      const page = await pdf.getPage(pageNum);
      const vp1 = page.getViewport({ scale: 1 });
      const scale = 1.85; // ~133 DPI crisp Courier text on 8.5"x11"
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      pageImages.push(canvas.toDataURL('image/jpeg', 0.86));

      // Collect non-rotated text rows with their vertical position in inches from top
      const tc = await page.getTextContent();
      const pageH = vp1.height || 792;
      const items: { str: string; y: number; x: number }[] = [];
      for (const it of tc.items as Array<{ str?: string; transform?: number[] }>) {
        if (!it.str || !it.str.trim() || !it.transform || it.transform.length < 6) continue;
        const [, b, c, , tx, ty] = it.transform;
        if (Math.abs(b) > 0.15 || Math.abs(c) > 0.15) continue;
        if (ty > pageH - 52 || ty < 30) continue;
        items.push({ str: it.str.trim(), x: tx, y: ty });
      }
      items.sort((a, b) => b.y - a.y || a.x - b.x);

      const grouped: { y: number; parts: string[] }[] = [];
      for (const it of items) {
        const last = grouped[grouped.length - 1];
        if (last && Math.abs(last.y - it.y) <= 4.5) {
          last.parts.push(it.str);
        } else {
          grouped.push({ y: it.y, parts: [it.str] });
        }
      }

      for (const g of grouped) {
        const text = g.parts.join(' ').trim();
        const words = tokenizeWords(text);
        if (words.length === 0) continue;
        const yIn = Math.max(0.5, Math.min(10.3, ((pageH - g.y) / pageH) * PAGE_H));
        pdfRows.push({
          pageIdx: pageNum - 1,
          yIn,
          normText: words.join(' '),
          words: new Set(words),
        });
      }

      page.cleanup();
      if (pageNum % 4 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignore
    }
  }

  // Monotonically align each panel to its matching row in pdfRows
  const anchors: AnchoredPanel[] = [];
  let cursor = 0;
  let lastPageIdx = pageCount > 1 ? 1 : 0; // skip cover page if multi-page
  let lastYIn = 1.0;

  for (let i = 0; i < project.panels.length; i++) {
    const p = project.panels[i];
    const pWords = tokenizeWords(p.text || '');
    if (pWords.length === 0) {
      anchors.push({ panel: p, panelIndex: i, pageIdx: lastPageIdx, yIn: lastYIn });
      continue;
    }

    const searchWindow = Math.min(pdfRows.length, cursor + 85);
    let bestIdx = -1;
    let bestScore = 0;

    for (let r = cursor; r < searchWindow; r++) {
      const row = pdfRows[r];
      let overlap = 0;
      for (const w of pWords.slice(0, 6)) {
        if (row.words.has(w)) overlap++;
      }
      const denom = Math.min(6, pWords.length);
      const score = overlap / Math.max(1, denom);
      if (score > bestScore && score >= 0.45) {
        bestScore = score;
        bestIdx = r;
        if (score >= 0.85) break;
      }
    }

    if (bestIdx >= 0) {
      cursor = bestIdx;
      lastPageIdx = pdfRows[bestIdx].pageIdx;
      lastYIn = pdfRows[bestIdx].yIn;
    } else {
      lastYIn = Math.min(10.0, lastYIn + 0.18);
    }

    anchors.push({ panel: p, panelIndex: i, pageIdx: lastPageIdx, yIn: lastYIn });
  }

  return { pageImages, anchors };
}

/**
 * Exports a 17" wide × 11" tall (Landscape Ledger) PDF with:
 * - Left 8.5" × 11": Original Script (verbatim PDF pages if attached, or authentic Courier 12pt screenplay)
 * - Right 8.5" × 11": Left-justified storyboard thumbnails aligned to their script lines,
 *   automatically flowing into left-justified columns as needed to fit cleanly!
 */
export async function exportScriptAlignedPdf(
  project: ScriptSketchProject,
  options: ScriptAlignedPdfOptions = DEFAULT_SCRIPT_ALIGNED_PDF_OPTIONS,
  onProgress?: (msg: string) => void
): Promise<{ filePath?: string; downloaded?: boolean; pageCount: number; thumbCount: number }> {
  const preset = getAspectRatioPreset(project.aspectRatioId);
  const ratio = preset.ratio;

  // Determine target column count & thumbnail dimensions on the 7.95" right half
  const colGap = 0.14;
  const rowGap = 0.18;
  const labelH = options.showPanelLabels ? 0.14 : 0;
  const maxCols =
    options.thumbSize === 'small' ? 4 : options.thumbSize === 'large' ? 2 : 3;
  const thumbW = (RIGHT_USABLE_W - colGap * (maxCols - 1)) / maxCols;
  const thumbH = Math.min(1.85, thumbW / ratio);
  const slotH = thumbH + labelH;

  // 1. Build left-side pages + panel (pageIdx, yIn) anchors
  let originalPageImages: string[] | null = null;
  let typesetPages: TypesetLine[][] | null = null;
  let allAnchors: AnchoredPanel[] = [];

  if (options.originalPdfBytes && options.originalPdfBytes.byteLength > 0) {
    const res = await layoutOriginalPdfPages(project, options.originalPdfBytes, onProgress);
    originalPageImages = res.pageImages;
    allAnchors = res.anchors;
  } else {
    onProgress?.('Formatting Courier screenplay pages...');
    const res = layoutFormattedScreenplayPages(project);
    typesetPages = res.pages;
    allAnchors = res.anchors;
  }

  // Filter panels if "Drawn panels only" is checked
  const filteredAnchors = options.drawnPanelsOnly
    ? allAnchors.filter((a) => panelHasArtwork(a.panel, options.includeSketchLayer))
    : allAnchors;

  const totalPages = originalPageImages
    ? originalPageImages.length
    : Math.max(1, typesetPages?.length || 1);

  // Group anchored thumbnails by page
  const thumbsByPage = new Map<number, AnchoredPanel[]>();
  for (const a of filteredAnchors) {
    const pIdx = Math.max(0, Math.min(totalPages - 1, a.pageIdx));
    const list = thumbsByPage.get(pIdx) || [];
    list.push(a);
    thumbsByPage.set(pIdx, list);
  }

  // 2. Compose 17" × 11" Landscape Ledger PDF
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'in',
    format: [PAGE_W, PAGE_H],
    compress: true,
  });

  const thumbPixelW = Math.max(320, Math.round(thumbW * 160));
  const thumbPixelH = Math.max(180, Math.round(thumbH * 160));
  let renderedThumbs = 0;

  for (let pIdx = 0; pIdx < totalPages; pIdx++) {
    if (pIdx > 0) doc.addPage([PAGE_W, PAGE_H], 'landscape');

    // Pure white 17x11 sheet
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, PAGE_W, PAGE_H, 'F');

    // Left 8.5" x 11": Original Script
    if (originalPageImages && originalPageImages[pIdx]) {
      doc.addImage(originalPageImages[pIdx], 'JPEG', 0, 0, SCRIPT_W, PAGE_H, undefined, 'FAST');
    } else if (typesetPages && typesetPages[pIdx]) {
      // Running top header & page number on Courier screenplay
      doc.setFont('courier', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(120, 120, 120);
      doc.text(`${project.name || 'ScriptSketch'}`, 1.5, 0.55);
      doc.text(`${pIdx + 1}.`, 7.45, 0.55, { align: 'right' });

      doc.setFontSize(11.5);
      for (const ln of typesetPages[pIdx]) {
        doc.setFont('courier', ln.bold ? 'bold' : 'normal');
        if (ln.color === '#555555') doc.setTextColor(85, 85, 85);
        else doc.setTextColor(20, 20, 20);
        doc.text(ln.text, ln.xIn, ln.yIn);
      }
    }

    // Subtle hairline divider between 8.5" script half and 8.5" thumbnail half
    doc.setDrawColor(224, 224, 224);
    doc.setLineWidth(0.01);
    doc.line(SCRIPT_W, 0.4, SCRIPT_W, PAGE_H - 0.4);

    // Right 8.5" x 11": Left-justified thumbnails aligned with script lines, flowing into columns as needed
    const pageThumbs = (thumbsByPage.get(pIdx) || []).sort(
      (a, b) => a.yIn - b.yIn || a.panelIndex - b.panelIndex
    );

    let activeRowY = -999;
    let activeCol = 0;

    for (const item of pageThumbs) {
      const desiredY = Math.max(
        TOP_MARGIN_IN,
        Math.min(PAGE_H - BOTTOM_MARGIN_IN - slotH, item.yIn - labelH)
      );

      if (activeRowY < 0) {
        // First thumbnail on this page -> left-justified col 0 at desired script Y
        activeRowY = desiredY;
        activeCol = 0;
      } else if (desiredY >= activeRowY + slotH + rowGap * 0.6) {
        // Enough vertical room below previous row -> start a new left-justified row at script Y!
        activeRowY = desiredY;
        activeCol = 0;
      } else if (activeCol + 1 < maxCols) {
        // Same vertical band -> place in next column to the right (left-justified row)
        activeCol += 1;
      } else {
        // Row is full across all columns -> wrap to next row down, left-justified at col 0
        const nextRowY = activeRowY + slotH + rowGap;
        if (nextRowY + slotH <= PAGE_H - BOTTOM_MARGIN_IN + 0.15) {
          activeRowY = nextRowY;
          activeCol = 0;
        } else {
          // Page right-side is completely full; continue cleanly at bottom-most row
          activeRowY = Math.max(TOP_MARGIN_IN, PAGE_H - BOTTOM_MARGIN_IN - slotH);
          activeCol = 0;
        }
      }

      const x = RIGHT_START_X + activeCol * (thumbW + colGap);
      const y = activeRowY;

      // Subtle alignment tick connecting script half to the start of each thumbnail row
      if (activeCol === 0) {
        doc.setDrawColor(195, 195, 195);
        doc.setLineWidth(0.008);
        const tickY = Math.min(PAGE_H - BOTTOM_MARGIN_IN, Math.max(TOP_MARGIN_IN, item.yIn));
        doc.line(SCRIPT_W + 0.03, tickY, x - 0.04, y + labelH + thumbH * 0.5);
      }

      // Panel # / Shot label
      if (options.showPanelLabels) {
        doc.setFont('courier', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(75, 75, 75);
        const durStr = `${(item.panel.durationSeconds || 2).toFixed(1)}s`;
        doc.text(`#${item.panelIndex + 1} · ${durStr}`, x, y + 0.105);
      }

      // Render thumbnail artwork
      const imgData = renderPanelDataUrl(
        project,
        item.panel,
        thumbPixelW,
        thumbPixelH,
        options.includeSketchLayer
      );
      doc.addImage(imgData, 'JPEG', x, y + labelH, thumbW, thumbH, undefined, 'FAST');

      // Crisp 0.75pt neutral frame border
      doc.setDrawColor(90, 90, 90);
      doc.setLineWidth(0.01);
      doc.rect(x, y + labelH, thumbW, thumbH);

      renderedThumbs += 1;
    }

    if (pIdx % 3 === 0) {
      onProgress?.(`Composing 11×17 page ${pIdx + 1} / ${totalPages}...`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const safeName = (project.name || 'ScriptSketch').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const defaultName = `${safeName}_11x17_Script_Thumbs.pdf`;

  if (window.scriptSketchAPI?.isElectron && window.scriptSketchAPI.savePdf) {
    const dataUri = doc.output('datauristring');
    const base64Data = dataUri.split(',')[1] || '';
    const saved = await window.scriptSketchAPI.savePdf({ base64Data, defaultName });
    return {
      filePath: saved?.filePath,
      pageCount: totalPages,
      thumbCount: renderedThumbs,
    };
  }

  doc.save(defaultName);
  return {
    downloaded: true,
    pageCount: totalPages,
    thumbCount: renderedThumbs,
  };
}
