import { jsPDF } from 'jspdf';
import {
  DEFAULT_PDF_OPTIONS,
  getAspectRatioPreset,
  PdfExportOptions,
  ScriptSketchProject,
  StoryboardPanel,
} from '../types';
import { drawVectorElements, renderPanelToCanvas } from '../drawing/vectorRenderer';
import { getFrameBounds } from '../types';

/**
 * Format duration as Miyazaki/anime ekonte timecode (e.g. "2+12" for 2s 12f at 24fps)
 */
function formatEkonteTime(seconds: number, fps: number): string {
  const totalFrames = Math.max(1, Math.round(seconds * fps));
  const secs = Math.floor(totalFrames / fps);
  const remFrames = totalFrames % fps;
  return `${secs}+${String(remFrames).padStart(2, '0')}`;
}

/**
 * Export the project to a PDF in the style of Hayao Miyazaki / Studio Ghibli Storyboards:
 * - Left column: Cut #, Script text (Slugline / Action / Character + Dialogue), Timing
 * - Right column: Storyboard drawing with optional Black Bars at the top and bottom of each image
 * Supports custom page size, portrait/landscape orientation, margins, and panels per page.
 */
export async function exportMiyazakiPdf(
  project: ScriptSketchProject,
  options: PdfExportOptions = DEFAULT_PDF_OPTIONS
): Promise<{ filePath?: string; downloaded?: boolean } | null> {
  const preset = getAspectRatioPreset(project.aspectRatioId);
  const opts: PdfExportOptions = { ...DEFAULT_PDF_OPTIONS, ...options };

  const doc = new jsPDF({
    orientation: opts.orientation,
    unit: 'mm',
    format: opts.pageFormat,
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = Math.max(6, Math.min(28, opts.marginMm));
  const headerH = marginX + 6;
  const footerH = marginX - 2;
  const usableW = pageW - marginX * 2;
  const usableH = pageH - headerH - footerH - 8;

  const panelsPerPage = Math.max(1, Math.min(10, Math.round(opts.panelsPerPage)));
  const rowGap = panelsPerPage >= 6 ? 3.2 : 4.6;
  const rowH = (usableH - rowGap * (panelsPerPage - 1)) / panelsPerPage;

  // Column proportions: Left = Text, Right = Drawing
  const leftColRatio = opts.orientation === 'landscape' ? 0.38 : 0.44;
  const leftColW = usableW * leftColRatio;
  const rightColW = usableW - leftColW;

  const totalPages = Math.max(1, Math.ceil(project.panels.length / panelsPerPage));
  const bodyFontSize = rowH < 34 ? 7 : rowH < 44 ? 8 : 8.5;
  const maxTextLines = Math.max(2, Math.floor((rowH - 13) / (bodyFontSize * 0.48)));

  // Precompute shot number and whether each panel is the first panel of its shot
  const shotMeta: { shotNumber: number; isFirstInShot: boolean }[] = [];
  let runningShot = 0;
  for (let i = 0; i < project.panels.length; i++) {
    const currShot = project.panels[i].shotId;
    const prevShot = i > 0 ? project.panels[i - 1].shotId : undefined;
    const isFirstInShot = i === 0 || !currShot || currShot !== prevShot;
    if (isFirstInShot) runningShot++;
    shotMeta.push({ shotNumber: runningShot, isFirstInShot });
  }

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    if (pageIdx > 0) doc.addPage();

    // Header bar (Miyazaki ekonte sheet header)
    doc.setDrawColor(40, 40, 45);
    doc.setLineWidth(0.4);
    doc.line(marginX, headerH, pageW - marginX, headerH);

    doc.setFont('courier', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(25, 25, 30);
    doc.text(project.name.toUpperCase(), marginX, headerH - 3);

    doc.setFont('courier', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(80, 80, 90);
    const metaText = `${preset.shortLabel}  |  ${project.fps} FPS  |  PAGE ${pageIdx + 1} / ${totalPages}`;
    doc.text(metaText, pageW - marginX, headerH - 3, { align: 'right' });

    // Column subheaders
    const colHeaderY = headerH + 4;
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(95, 95, 105);
    doc.text('CUT / SCRIPT / TIME', marginX + 2, colHeaderY);
    doc.text('PICTURE', marginX + leftColW + 2, colHeaderY);

    const startY = headerH + 6;
    const slice = project.panels.slice(
      pageIdx * panelsPerPage,
      (pageIdx + 1) * panelsPerPage
    );

    slice.forEach((panel: StoryboardPanel, slotIdx: number) => {
      const globalIdx = pageIdx * panelsPerPage + slotIdx;
      const panelNum = globalIdx + 1;
      const meta = shotMeta[globalIdx];
      const y = startY + slotIdx * (rowH + rowGap);

      // Outer row border
      doc.setDrawColor(50, 50, 56);
      doc.setLineWidth(0.3);
      doc.rect(marginX, y, usableW, rowH);

      // Vertical divider between Left (Text) and Right (Drawing)
      doc.line(marginX + leftColW, y, marginX + leftColW, y + rowH);

      // --- LEFT COLUMN: Shot #, Cut/Panel #, Script Text (all Courier), Timing ---
      const textPadX = marginX + 3;
      const textMaxW = leftColW - 6;

      doc.setFont('courier', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(25, 25, 25);
      const headerLabel = meta?.isFirstInShot
        ? `SHOT ${String(meta.shotNumber).padStart(3, '0')}  #${String(panelNum).padStart(3, '0')}`
        : `#${String(panelNum).padStart(3, '0')}`;
      doc.text(headerLabel, textPadX, y + 4.8);

      doc.setFont('courier', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 100, 110);
      doc.text(
        formatEkonteTime(panel.durationSeconds, project.fps),
        marginX + leftColW - 3,
        y + 4.8,
        { align: 'right' }
      );

      // Divider under cut number
      doc.setDrawColor(200, 200, 206);
      doc.setLineWidth(0.15);
      doc.line(marginX, y + 6.8, marginX + leftColW, y + 6.8);

      let cursorY = y + 11.2;

      if (panel.scriptType === 'slugline') {
        doc.setFont('courier', 'bold');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(20, 20, 24);
        const lines = doc.splitTextToSize(panel.text, textMaxW);
        doc.text(lines.slice(0, maxTextLines), textPadX, cursorY);
      } else if (panel.scriptType === 'dialogue') {
        const charColorHex =
          (panel.character && project.characterColors[panel.character]) || '#333333';
        const rgb = hexToRgb(charColorHex);
        doc.setFont('courier', 'bold');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(rgb.r, rgb.g, rgb.b);
        const charLabel = panel.isFirstDialogueLine
          ? panel.character || 'CHARACTER'
          : `${panel.character || 'CHARACTER'} (cont.)`;
        doc.text(charLabel, textPadX, cursorY);
        cursorY += 4.2;

        doc.setFont('courier', 'normal');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(25, 25, 30);
        const lines = doc.splitTextToSize(panel.text, textMaxW);
        doc.text(lines.slice(0, Math.max(1, maxTextLines - 1)), textPadX, cursorY);
      } else {
        doc.setFont('courier', panel.scriptType === 'transition' ? 'bold' : 'normal');
        doc.setFontSize(bodyFontSize);
        doc.setTextColor(25, 25, 30);
        const lines = doc.splitTextToSize(panel.text, textMaxW);
        doc.text(lines.slice(0, maxTextLines), textPadX, cursorY);
      }

      // --- RIGHT COLUMN: Drawing with optional Black Bars at Top and Bottom ---
      const drawAreaX = marginX + leftColW + 2;
      const drawAreaY = y + 1.5;
      const drawAreaW = rightColW - 4;
      const drawAreaH = rowH - 3;

      const minBarH = opts.showBlackBars ? Math.min(4.2, drawAreaH * 0.12) : 0;
      const availImgH = Math.max(4, drawAreaH - minBarH * 2);
      let imgW = drawAreaW;
      let imgH = imgW / preset.ratio;
      if (imgH > availImgH) {
        imgH = availImgH;
        imgW = imgH * preset.ratio;
      }

      const imgX = drawAreaX + (drawAreaW - imgW) / 2;
      const imgY = drawAreaY + (drawAreaH - imgH) / 2;

      if (opts.showBlackBars) {
        doc.setFillColor(12, 12, 14);
        doc.rect(imgX, drawAreaY, imgW, drawAreaH, 'F');
      }

      const renderW = 960;
      const renderH = Math.round(renderW / preset.ratio);
      const combinedElements =
        panel.backgroundElements && panel.backgroundElements.length > 0
          ? [...panel.backgroundElements, ...panel.elements]
          : panel.elements;
      const canvas = renderPanelToCanvas(
        combinedElements,
        preset.ratio,
        renderW,
        renderH
      );
      if (opts.includeSketchLayer && panel.sketchElements && panel.sketchElements.length > 0) {
        const sCtx = canvas.getContext('2d');
        if (sCtx) {
          const bounds = getFrameBounds(preset.ratio);
          sCtx.save();
          sCtx.globalAlpha = project.sketchLayerOpacity ?? 0.35;
          const sx = renderW / bounds.width;
          const sy = renderH / bounds.height;
          sCtx.translate(-bounds.left * sx, -bounds.top * sy);
          sCtx.scale(sx, sy);
          drawVectorElements(sCtx, panel.sketchElements);
          sCtx.restore();
        }
      }
      const dataUrl = canvas.toDataURL('image/png');
      doc.addImage(dataUrl, 'PNG', imgX, imgY, imgW, imgH);

      // Draw a squiggly zig-zag line with "CUT" centered on it between panels NOT in the same shot!
      const nextPanelOnPage = slice[slotIdx + 1];
      if (nextPanelOnPage) {
        const sameShot = Boolean(panel.shotId && panel.shotId === nextPanelOnPage.shotId);
        if (!sameShot) {
          const midY = y + rowH + rowGap / 2;
          const amp = Math.min(1.15, rowGap * 0.28);
          const stepX = 3.2;
          doc.setDrawColor(45, 45, 45);
          doc.setLineWidth(0.32);

          let cx = marginX;
          let dir = 1;
          while (cx < pageW - marginX) {
            const nx = Math.min(pageW - marginX, cx + stepX);
            const midX = (cx + nx) / 2;
            doc.line(cx, midY, midX, midY + amp * dir);
            doc.line(midX, midY + amp * dir, nx, midY);
            cx = nx;
            dir *= -1;
          }

          // Clean white knockout behind "CUT" centered on the squiggly line
          const centerX = pageW / 2;
          const badgeW = 10;
          const badgeH = Math.min(rowGap - 0.4, 3.6);
          doc.setFillColor(255, 255, 255);
          doc.rect(centerX - badgeW / 2, midY - badgeH / 2, badgeW, badgeH, 'F');
          doc.setFont('courier', 'bold');
          doc.setFontSize(6.8);
          doc.setTextColor(35, 35, 35);
          doc.text('CUT', centerX, midY + 0.9, { align: 'center' });
        }
      }
    });

    // Footer
    doc.setFont('courier', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(130, 130, 140);
    doc.text('ScriptSketch Storyboard', marginX, pageH - Math.max(4, footerH * 0.4));
  }

  const safeName = project.name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'Storyboard';
  const defaultFileName = `${safeName}_Storyboard.pdf`;

  if (window.scriptSketchAPI?.isElectron) {
    const dataUri = doc.output('datauristring');
    const base64Data = dataUri.split(',')[1];
    const saved = await window.scriptSketchAPI.savePdf({
      base64Data,
      defaultName: defaultFileName,
    });
    return saved ? { filePath: saved.filePath } : null;
  }

  doc.save(defaultFileName);
  return { downloaded: true };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 40, g: 40, b: 45 };
  return {
    r: Math.round(((num >> 16) & 255) * 0.78),
    g: Math.round(((num >> 8) & 255) * 0.78),
    b: Math.round((num & 255) * 0.78),
  };
}
