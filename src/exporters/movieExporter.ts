import {
  DEFAULT_CANVAS_BG,
  getAspectRatioPreset,
  getCharacterColor,
  getFrameBounds,
  ScriptSketchProject,
  StoryboardPanel,
} from '../types';
import { drawVectorElements } from '../drawing/vectorRenderer';

export type MovieResolution = 'full' | 'half';
export type MovieScopeMode = 'all' | 'sequences' | 'scenes';

export interface MovieExportOptions {
  resolution: MovieResolution;
  scopeMode: MovieScopeMode;
  selectedSequenceCodes: string[];
  selectedSceneIds: string[];
  includeDialogueCaptions: boolean;
  includeSketchLayer: boolean;
}

export const DEFAULT_MOVIE_EXPORT_OPTIONS: MovieExportOptions = {
  resolution: 'full',
  scopeMode: 'all',
  selectedSequenceCodes: [],
  selectedSceneIds: [],
  includeDialogueCaptions: false,
  includeSketchLayer: false,
};

export interface MovieSequenceItem {
  code: string;
  label: string;
  panelCount: number;
  durationSeconds: number;
}

export interface MovieSceneItem {
  id: string;
  label: string;
  sequenceCode?: string;
  startIndex: number;
  endIndex: number;
  panelCount: number;
  durationSeconds: number;
}

export interface MovieExportProgress {
  currentPanel: number;
  totalPanels: number;
  elapsedSeconds: number;
  totalSeconds: number;
}

export function getMovieDimensions(project: ScriptSketchProject, resolution: MovieResolution): {
  width: number;
  height: number;
} {
  const preset = getAspectRatioPreset(project.aspectRatioId);
  const scale = resolution === 'half' ? 0.5 : 1;
  // Video codecs (H.264 / VP9) require even pixel dimensions
  const width = Math.max(2, Math.round((preset.exportWidth * scale) / 2) * 2);
  const height = Math.max(2, Math.round((preset.exportHeight * scale) / 2) * 2);
  return { width, height };
}

/**
 * Collect ordered sequences and scenes with panel counts and timed runtimes
 * so the user can choose exactly which sequences or scenes to include in the movie.
 */
export function collectMovieSegments(project: ScriptSketchProject): {
  sequences: MovieSequenceItem[];
  scenes: MovieSceneItem[];
} {
  const panels = project.panels;
  const seqNameByCode = new Map<string, string>();
  for (const s of project.sequences || []) {
    if (s.name) seqNameByCode.set(s.code, s.name);
  }

  const seqMap = new Map<string, MovieSequenceItem>();
  const scenes: MovieSceneItem[] = [];

  let activeSeq: string | undefined;
  let activeScene: MovieSceneItem | null = null;

  panels.forEach((p, idx) => {
    if (p.sequenceCode) activeSeq = p.sequenceCode;
    const dur = Math.max(0.1, Number(p.durationSeconds) || 2.0);

    if (activeSeq) {
      let item = seqMap.get(activeSeq);
      if (!item) {
        const customName = seqNameByCode.get(activeSeq);
        item = {
          code: activeSeq,
          label: customName ? `SEQ ${activeSeq} — ${customName}` : `SEQ ${activeSeq}`,
          panelCount: 0,
          durationSeconds: 0,
        };
        seqMap.set(activeSeq, item);
      }
      item.panelCount += 1;
      item.durationSeconds += dur;
    }

    if (p.scriptType === 'slugline' || !activeScene) {
      const label =
        p.scriptType === 'slugline'
          ? p.text.trim() || `Scene ${scenes.length + 1}`
          : 'Opening (Pre-Slugline)';
      activeScene = {
        id: p.scriptType === 'slugline' ? p.id : '__opening__',
        label,
        sequenceCode: activeSeq,
        startIndex: idx,
        endIndex: idx,
        panelCount: 1,
        durationSeconds: dur,
      };
      scenes.push(activeScene);
    } else {
      activeScene.endIndex = idx;
      activeScene.panelCount += 1;
      activeScene.durationSeconds += dur;
    }
  });

  return {
    sequences: Array.from(seqMap.values()),
    scenes,
  };
}

/**
 * Resolve the ordered list of panels to render into the movie according to scope selection.
 */
export function resolveMoviePanels(
  project: ScriptSketchProject,
  options: MovieExportOptions
): StoryboardPanel[] {
  if (options.scopeMode === 'all') {
    return project.panels;
  }

  if (options.scopeMode === 'sequences') {
    const allowed = new Set(options.selectedSequenceCodes);
    if (allowed.size === 0) return [];
    const result: StoryboardPanel[] = [];
    let activeSeq: string | undefined;
    for (const p of project.panels) {
      if (p.sequenceCode) activeSeq = p.sequenceCode;
      if (activeSeq && allowed.has(activeSeq)) {
        result.push(p);
      }
    }
    return result;
  }

  // scopeMode === 'scenes'
  const allowedScenes = new Set(options.selectedSceneIds);
  if (allowedScenes.size === 0) return [];
  const { scenes } = collectMovieSegments(project);
  const result: StoryboardPanel[] = [];
  for (const sc of scenes) {
    if (!allowedScenes.has(sc.id)) continue;
    for (let i = sc.startIndex; i <= sc.endIndex; i++) {
      if (project.panels[i]) result.push(project.panels[i]);
    }
  }
  return result;
}

function drawPanelFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  project: ScriptSketchProject,
  panel: StoryboardPanel,
  options: MovieExportOptions
) {
  const preset = getAspectRatioPreset(project.aspectRatioId);
  const frame = getFrameBounds(preset.ratio);
  const scaleX = width / frame.width;
  const scaleY = height / frame.height;

  // 1. Per-panel background color (or project default)
  const bg = panel.bgColor || project.canvasBgColor || DEFAULT_CANVAS_BG;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // 2. Transform into logical storyboard coordinate space
  ctx.translate(width / 2, height / 2);
  ctx.scale(scaleX, scaleY);

  // Background Layer
  if (panel.backgroundElements && panel.backgroundElements.length > 0) {
    drawVectorElements(ctx, panel.backgroundElements);
  }

  // Character (Primary) Layer
  if (panel.elements && panel.elements.length > 0) {
    drawVectorElements(ctx, panel.elements);
  }

  // Optional Sketch Layer
  if (options.includeSketchLayer && panel.sketchElements && panel.sketchElements.length > 0) {
    ctx.save();
    ctx.globalAlpha = project.sketchLayerOpacity ?? 0.35;
    drawVectorElements(ctx, panel.sketchElements);
    ctx.restore();
  }
  ctx.restore();

  // 3. Optional bottom dialogue/action caption overlay
  if (options.includeDialogueCaptions && panel.text.trim()) {
    const padX = Math.round(width * 0.05);
    const barH = Math.round(height * 0.11);
    const fontSize = Math.max(12, Math.round(height * 0.028));
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.68)';
    ctx.fillRect(0, height - barH, width, barH);
    ctx.font = `700 ${fontSize}px "Courier New", Courier, monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    const prefix = panel.character ? `${panel.character}: ` : '';
    const fullText = `${prefix}${panel.text.trim()}`;
    const maxW = width - padX * 2;
    let display = fullText;
    while (display.length > 8 && ctx.measureText(display).width > maxW) {
      display = `${display.slice(0, -4)}...`;
    }

    if (panel.character) {
      const charCol = getCharacterColor(panel.character, project.characterColors) || '#fde047';
      ctx.fillStyle = charCol;
    } else {
      ctx.fillStyle = '#f5f5f5';
    }
    ctx.fillText(display, width / 2, height - barH / 2);
    ctx.restore();
  }
}

function pickSupportedMovieMime(): { mimeType: string; ext: 'mp4' | 'webm' } {
  const candidates: { mimeType: string; ext: 'mp4' | 'webm' }[] = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

/**
 * Exports a real-time timed storyboard movie (MP4 or WebM) at Full or Half resolution,
 * honoring every panel's exact `durationSeconds` and selected scenes/sequences.
 */
export async function exportMovie(
  project: ScriptSketchProject,
  options: MovieExportOptions,
  onProgress?: (progress: MovieExportProgress) => void,
  signal?: AbortSignal
): Promise<{ fileName: string; panelCount: number; durationSeconds: number; cancelled?: boolean }> {
  const panels = resolveMoviePanels(project, options);
  if (panels.length === 0) {
    throw new Error('No panels selected for movie export.');
  }

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Movie recording (MediaRecorder) is not supported in this browser.');
  }

  const { width, height } = getMovieDimensions(project, options.resolution);
  const fps = Math.max(12, Math.min(30, project.fps || 24));
  const { mimeType, ext } = pickSupportedMovieMime();

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create 2D canvas context for movie export.');

  const totalSeconds = panels.reduce((acc, p) => acc + Math.max(0.1, Number(p.durationSeconds) || 2.0), 0);

  // Draw initial frame before starting MediaRecorder so frame 0 is never blank
  drawPanelFrameToCanvas(ctx, width, height, project, panels[0], options);

  const stream = canvas.captureStream(fps);
  const videoBitsPerSecond = options.resolution === 'full' ? 8_000_000 : 3_500_000;
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('MediaRecorder encountered an encoding error.'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
  });

  recorder.start(250);

  const startMs = performance.now();
  let cumulativeSec = 0;

  try {
    for (let i = 0; i < panels.length; i++) {
      if (signal?.aborted) break;

      const panel = panels[i];
      const durSec = Math.max(0.1, Number(panel.durationSeconds) || 2.0);
      drawPanelFrameToCanvas(ctx, width, height, project, panel, options);

      const targetEndMs = startMs + (cumulativeSec + durSec) * 1000;

      // Hold panel cleanly until its exact timed end, gently re-pumping canvas so MediaRecorder stays steady
      while (!signal?.aborted) {
        const now = performance.now();
        const elapsedSec = Math.min(totalSeconds, (now - startMs) / 1000);
        onProgress?.({
          currentPanel: i + 1,
          totalPanels: panels.length,
          elapsedSeconds: elapsedSec,
          totalSeconds,
        });
        const remaining = targetEndMs - now;
        if (remaining <= 8) break;
        await new Promise((r) => setTimeout(r, Math.min(100, remaining)));
        // Subtle pixel-identical repaint keeps captureStream pushing frames on static holds
        drawPanelFrameToCanvas(ctx, width, height, project, panel, options);
      }

      cumulativeSec += durSec;
    }
  } finally {
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    stream.getTracks().forEach((t) => t.stop());
  }

  const blob = await stopPromise;
  if (signal?.aborted) {
    return { fileName: '', panelCount: 0, durationSeconds: 0, cancelled: true };
  }

  const safeName = (project.name || 'ScriptSketch').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const resTag = options.resolution === 'half' ? 'half' : 'full';
  const fileName = `${safeName}_${resTag}.${ext}`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);

  return {
    fileName,
    panelCount: panels.length,
    durationSeconds: totalSeconds,
  };
}
