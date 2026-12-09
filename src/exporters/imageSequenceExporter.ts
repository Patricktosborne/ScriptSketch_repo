import { getAspectRatioPreset, getFrameBounds, ScriptSketchProject } from '../types';
import { drawVectorElements } from '../drawing/vectorRenderer';

export type BarSlotField =
  | 'none'
  | 'sequence'
  | 'scene'
  | 'shot-panel'
  | 'project'
  | 'duration'
  | 'timecode';

export interface ImageSequenceExportOptions {
  resolution: '720p' | '1080p' | '2k';
  topLeft: BarSlotField;
  topCenter: BarSlotField;
  topRight: BarSlotField;
  showDialogueInBottomBar: boolean;
  showDurationInBottomRight: boolean;
  includeSketchLayer: boolean;
  barHeightPercent: number;
}

export const DEFAULT_IMAGE_SEQ_OPTIONS: ImageSequenceExportOptions = {
  resolution: '1080p',
  topLeft: 'sequence',
  topCenter: 'scene',
  topRight: 'shot-panel',
  showDialogueInBottomBar: true,
  showDurationInBottomRight: true,
  includeSketchLayer: false,
  barHeightPercent: 12,
};

const RESOLUTION_MAP: Record<ImageSequenceExportOptions['resolution'], { w: number; h: number }> = {
  '720p': { w: 1280, h: 720 },
  '1080p': { w: 1920, h: 1080 },
  '2k': { w: 2048, h: 1152 },
};

function formatTimecode(seconds: number, fps: number): string {
  const totalFrames = Math.max(0, Math.round(seconds * fps));
  const ff = totalFrames % fps;
  const totalSec = Math.floor(totalFrames / fps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

function getPanelMetadata(project: ScriptSketchProject, panelIndex: number) {
  const panels = project.panels;
  const panel = panels[panelIndex];
  let sceneNum = 0;
  let sceneSlug = '';
  let shotNum = 0;
  let lastShotId: string | undefined = undefined;
  let startTimeSec = 0;

  for (let i = 0; i <= panelIndex && i < panels.length; i++) {
    const p = panels[i];
    if (p.scriptType === 'slugline' || i === 0) {
      sceneNum++;
      sceneSlug = p.scriptType === 'slugline' ? p.text : sceneSlug || `SCENE ${sceneNum}`;
    }
    if (i === 0 || !p.shotId || p.shotId !== lastShotId) {
      shotNum++;
      lastShotId = p.shotId;
    }
    if (i < panelIndex) {
      startTimeSec += p.durationSeconds || 2.0;
    }
  }

  return {
    sequenceCode: panel?.sequenceCode,
    sceneNum,
    sceneSlug,
    shotNum,
    startTimeSec,
    durationSec: panel?.durationSeconds || 2.0,
  };
}

function resolveFieldText(
  field: BarSlotField,
  project: ScriptSketchProject,
  panelIndex: number,
  meta: ReturnType<typeof getPanelMetadata>
): string {
  const fps = project.fps || 24;
  switch (field) {
    case 'none':
      return '';
    case 'sequence':
      return meta.sequenceCode ? `SEQ ${meta.sequenceCode}` : 'SEQ ----';
    case 'scene':
      return `SC ${String(meta.sceneNum).padStart(2, '0')} · ${meta.sceneSlug}`;
    case 'shot-panel':
      return `SH ${String(meta.shotNum).padStart(3, '0')} · P${String(panelIndex + 1).padStart(3, '0')}`;
    case 'project':
      return project.name;
    case 'duration': {
      const frames = Math.round(meta.durationSec * fps);
      return `${meta.durationSec.toFixed(1)}s (${frames}f)`;
    }
    case 'timecode':
      return formatTimecode(meta.startTimeSec, fps);
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines - 1) {
        // Pack remaining words into last line with ellipsis if needed
        const rest = [current, ...words.slice(i + 1)].join(' ');
        let trimmed = rest;
        while (trimmed.length > 3 && ctx.measureText(`${trimmed}...`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1);
        }
        lines.push(trimmed === rest ? trimmed : `${trimmed}...`);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Renders a single storyboard panel into a canvas with customizable top & bottom black bars
 * and burned-in Sequence, Scene, Shot/Panel, Dialogue, and Timecode overlays.
 */
export function renderImageSequenceFrame(
  canvas: HTMLCanvasElement,
  project: ScriptSketchProject,
  panelIndex: number,
  options: ImageSequenceExportOptions,
  scaleOverride?: { w: number; h: number }
): void {
  const dim = scaleOverride || RESOLUTION_MAP[options.resolution];
  if (canvas.width !== dim.w) canvas.width = dim.w;
  if (canvas.height !== dim.h) canvas.height = dim.h;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const panel = project.panels[panelIndex];
  if (!panel) return;

  const aspectPreset = getAspectRatioPreset(project.aspectRatioId);
  const frameBounds = getFrameBounds(aspectPreset.ratio);
  const meta = getPanelMetadata(project, panelIndex);

  // Full opaque black background (creates natural letterbox + top/bottom bars)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, dim.w, dim.h);

  const barH = Math.round((dim.h * Math.max(6, Math.min(24, options.barHeightPercent))) / 100);
  const availH = Math.max(40, dim.h - barH * 2);
  const availW = dim.w;

  // Fit storyboard frame cleanly between the top and bottom black bars
  let drawW = availW;
  let drawH = drawW / aspectPreset.ratio;
  if (drawH > availH) {
    drawH = availH;
    drawW = drawH * aspectPreset.ratio;
  }
  const drawX = Math.round((dim.w - drawW) / 2);
  const drawY = Math.round(barH + (availH - drawH) / 2);

  // Render panel artwork inside the fitted frame
  ctx.save();
  ctx.beginPath();
  ctx.rect(drawX, drawY, drawW, drawH);
  ctx.clip();

  ctx.fillStyle = '#777777'; // 18% neutral grey canvas
  ctx.fillRect(drawX, drawY, drawW, drawH);

  const scale = drawW / frameBounds.width;
  ctx.translate(drawX - frameBounds.left * scale, drawY - frameBounds.top * scale);
  ctx.scale(scale, scale);
  if (panel.backgroundElements && panel.backgroundElements.length > 0) {
    drawVectorElements(ctx, panel.backgroundElements);
  }
  drawVectorElements(ctx, panel.elements);
  if (options.includeSketchLayer && panel.sketchElements && panel.sketchElements.length > 0) {
    ctx.save();
    ctx.globalAlpha = project.sketchLayerOpacity ?? 0.35;
    drawVectorElements(ctx, panel.sketchElements);
    ctx.restore();
  }
  ctx.restore();

  // Top & Bottom Black Bar Overlays
  const padX = Math.round(dim.w * 0.025);
  const topFontSize = Math.max(11, Math.round(barH * 0.34));
  ctx.font = `700 ${topFontSize}px "Courier New", Courier, monospace`;
  ctx.fillStyle = '#e5e5e5';
  ctx.textBaseline = 'middle';

  const topY = Math.round(barH * 0.52);

  const tl = resolveFieldText(options.topLeft, project, panelIndex, meta);
  if (tl) {
    ctx.textAlign = 'left';
    ctx.fillText(tl, padX, topY, Math.round(dim.w * 0.34));
  }

  const tc = resolveFieldText(options.topCenter, project, panelIndex, meta);
  if (tc) {
    ctx.textAlign = 'center';
    ctx.fillText(tc, Math.round(dim.w / 2), topY, Math.round(dim.w * 0.4));
  }

  const tr = resolveFieldText(options.topRight, project, panelIndex, meta);
  if (tr) {
    ctx.textAlign = 'right';
    ctx.fillText(tr, dim.w - padX, topY, Math.round(dim.w * 0.3));
  }

  // Bottom Black Bar: Dialogue / Action + optional Duration
  const bottomTop = dim.h - barH;
  if (options.showDialogueInBottomBar && panel.text.trim()) {
    const botFontSize = Math.max(11, Math.round(barH * 0.31));
    ctx.font = `600 ${botFontSize}px "Courier New", Courier, monospace`;
    const prefix =
      panel.scriptType === 'dialogue' && panel.character ? `${panel.character}: ` : '';
    const fullText = `${prefix}${panel.text.trim()}`;
    const maxW = Math.round(dim.w * (options.showDurationInBottomRight ? 0.78 : 0.92));
    const lines = wrapTextLines(ctx, fullText, maxW, 2);
    const lineH = Math.round(botFontSize * 1.32);
    const totalTextH = lines.length * lineH;
    const startY = bottomTop + (barH - totalTextH) / 2 + lineH * 0.5;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((line, lIdx) => {
      if (lIdx === 0 && prefix && line.startsWith(prefix)) {
        const charColor = panel.character ? project.characterColors[panel.character] : '#ffffff';
        const totalW = ctx.measureText(line).width;
        const prefixW = ctx.measureText(prefix).width;
        const leftX = dim.w / 2 - totalW / 2;
        ctx.textAlign = 'left';
        ctx.fillStyle = charColor || '#ffffff';
        ctx.fillText(prefix, leftX, startY + lIdx * lineH);
        ctx.fillStyle = '#f2f2f2';
        ctx.fillText(line.slice(prefix.length), leftX + prefixW, startY + lIdx * lineH);
      } else {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#f2f2f2';
        ctx.fillText(line, Math.round(dim.w / 2), startY + lIdx * lineH);
      }
    });
  }

  if (options.showDurationInBottomRight) {
    const durFontSize = Math.max(10, Math.round(barH * 0.28));
    ctx.font = `600 ${durFontSize}px "Courier New", Courier, monospace`;
    ctx.fillStyle = '#b5b5b5';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const fps = project.fps || 24;
    const frames = Math.round(meta.durationSec * fps);
    ctx.fillText(`${meta.durationSec.toFixed(1)}s · ${frames}f`, dim.w - padX, bottomTop + barH * 0.52);
  }
}

export async function exportImageSequence(
  project: ScriptSketchProject,
  options: ImageSequenceExportOptions
): Promise<{ exportDir?: string; count?: number; downloaded?: boolean } | null> {
  const canvas = document.createElement('canvas');
  const files: { name: string; dataUrl: string }[] = [];

  for (let i = 0; i < project.panels.length; i++) {
    renderImageSequenceFrame(canvas, project, i, options);
    const seqPart = project.panels[i]?.sequenceCode
      ? `_SEQ${project.panels[i].sequenceCode}`
      : '';
    const fileName = `${String(i + 1).padStart(4, '0')}${seqPart}.png`;
    files.push({
      name: fileName,
      dataUrl: canvas.toDataURL('image/png'),
    });
  }

  if (window.scriptSketchAPI?.isElectron && window.scriptSketchAPI.exportImageSequence) {
    const res = await window.scriptSketchAPI.exportImageSequence({ files });
    if (!res) return null;
    return { exportDir: res.exportDir, count: files.length };
  }

  // Browser fallback: download first frame or trigger sequential downloads
  if (files.length > 0) {
    const a = document.createElement('a');
    a.href = files[0].dataUrl;
    a.download = files[0].name;
    a.click();
    return { downloaded: true, count: 1 };
  }
  return null;
}
