import { getAspectRatioPreset, ScriptSketchProject } from '../types';
import { renderPanelToCanvas } from '../drawing/vectorRenderer';

export interface BlenderExportPanelEntry {
  index: number;
  panelId: string;
  shotNumber: number;
  shotName: string;
  shotId: string | null;
  isFirstInShot: boolean;
  imageFile: string;
  transparentImageFile: string;
  durationSeconds: number;
  durationFrames: number;
  startFrame: number;
  scriptType: string;
  character: string | null;
  isFirstDialogueLine: boolean;
  characterColor: string | null;
  text: string;
  displayText: string;
}

export interface BlenderExportShotEntry {
  shotNumber: number;
  shotName: string;
  shotId: string | null;
  vseStartFrame: number;
  durationSeconds: number;
  durationFrames: number;
  panelIndices: number[];
  primaryImageFile: string;
  primaryTransparentImageFile: string;
  panels: {
    index: number;
    imageFile: string;
    transparentImageFile: string;
    offsetFrames: number;
    durationFrames: number;
    text: string;
  }[];
}

export interface BlenderExportManifest {
  format: 'scriptsketch-blender-v2';
  blenderTargetVersion: '4.3';
  projectName: string;
  fps: number;
  aspectRatioId: string;
  aspectRatioLabel: string;
  aspectRatio: number;
  resolutionX: number;
  resolutionY: number;
  totalFrames: number;
  panels: BlenderExportPanelEntry[];
  shots: BlenderExportShotEntry[];
}

/**
 * Export timed storyboard panels & baked Shot groupings for the ScriptSketch Blender 4.3 Addon.
 * Outputs:
 * - scriptsketch_export.json (manifest with timing, shots, resolution, fps, and script text)
 * - frames/panel_0001.png ... (opaque 18% grey PNGs for VSE)
 * - frames_transparent/panel_0001_alpha.png ... (transparent PNGs for camera-parented image planes / VisionGP)
 */
export async function exportForBlender(
  project: ScriptSketchProject
): Promise<{ exportDir?: string; manifestPath?: string; downloaded?: boolean } | null> {
  const preset = getAspectRatioPreset(project.aspectRatioId);
  const fps = project.fps || 24;

  const images: { fileName: string; base64: string }[] = [];
  const panelEntries: BlenderExportPanelEntry[] = [];
  const shotEntries: BlenderExportShotEntry[] = [];

  let cursorFrame = 1;
  let runningShotNumber = 0;

  for (let i = 0; i < project.panels.length; i++) {
    const panel = project.panels[i];
    const prevPanel = i > 0 ? project.panels[i - 1] : undefined;
    const isFirstInShot = i === 0 || !panel.shotId || panel.shotId !== prevPanel?.shotId;
    if (isFirstInShot) runningShotNumber++;

    const shotName = `SH${String(runningShotNumber).padStart(3, '0')}`;
    const opaqueFile = `panel_${String(i + 1).padStart(4, '0')}.png`;
    const alphaFile = `transparent/panel_${String(i + 1).padStart(4, '0')}_alpha.png`;
    const durationFrames = Math.max(1, Math.round(panel.durationSeconds * fps));

    // 1. Opaque 18% grey PNG for VSE
    const opaqueCanvas = renderPanelToCanvas(
      panel.elements,
      preset.ratio,
      preset.exportWidth,
      preset.exportHeight
    );
    images.push({
      fileName: opaqueFile,
      base64: opaqueCanvas.toDataURL('image/png').split(',')[1],
    });

    // 2. Transparent-background PNG for camera-attached image planes (VisionGP)
    const alphaCanvas = renderPanelToCanvas(
      panel.elements,
      preset.ratio,
      preset.exportWidth,
      preset.exportHeight,
      'transparent'
    );
    images.push({
      fileName: alphaFile,
      base64: alphaCanvas.toDataURL('image/png').split(',')[1],
    });

    let displayText = panel.text;
    if (panel.scriptType === 'dialogue' && panel.character) {
      displayText = panel.isFirstDialogueLine
        ? `${panel.character}\n${panel.text}`
        : `${panel.character}: ${panel.text}`;
    }

    const imageRelPath = `frames/${opaqueFile}`;
    const alphaRelPath = `frames/${alphaFile}`;

    panelEntries.push({
      index: i + 1,
      panelId: panel.id,
      shotNumber: runningShotNumber,
      shotName,
      shotId: panel.shotId || null,
      isFirstInShot,
      imageFile: imageRelPath,
      transparentImageFile: alphaRelPath,
      durationSeconds: panel.durationSeconds,
      durationFrames,
      startFrame: cursorFrame,
      scriptType: panel.scriptType,
      character: panel.character || null,
      isFirstDialogueLine: Boolean(panel.isFirstDialogueLine),
      characterColor: panel.character ? project.characterColors[panel.character] || null : null,
      text: panel.text,
      displayText,
    });

    if (isFirstInShot) {
      shotEntries.push({
        shotNumber: runningShotNumber,
        shotName,
        shotId: panel.shotId || null,
        vseStartFrame: cursorFrame,
        durationSeconds: panel.durationSeconds,
        durationFrames,
        panelIndices: [i + 1],
        primaryImageFile: imageRelPath,
        primaryTransparentImageFile: alphaRelPath,
        panels: [
          {
            index: i + 1,
            imageFile: imageRelPath,
            transparentImageFile: alphaRelPath,
            offsetFrames: 0,
            durationFrames,
            text: displayText,
          },
        ],
      });
    } else {
      const currShot = shotEntries[shotEntries.length - 1];
      const offsetFrames = currShot.durationFrames;
      currShot.durationSeconds = Math.round((currShot.durationSeconds + panel.durationSeconds) * 100) / 100;
      currShot.durationFrames += durationFrames;
      currShot.panelIndices.push(i + 1);
      currShot.panels.push({
        index: i + 1,
        imageFile: imageRelPath,
        transparentImageFile: alphaRelPath,
        offsetFrames,
        durationFrames,
        text: displayText,
      });
    }

    cursorFrame += durationFrames;
  }

  const manifest: BlenderExportManifest = {
    format: 'scriptsketch-blender-v2',
    blenderTargetVersion: '4.3',
    projectName: project.name,
    fps,
    aspectRatioId: preset.id,
    aspectRatioLabel: preset.label,
    aspectRatio: preset.ratio,
    resolutionX: preset.exportWidth,
    resolutionY: preset.exportHeight,
    totalFrames: Math.max(1, cursorFrame - 1),
    panels: panelEntries,
    shots: shotEntries,
  };

  const manifestJson = JSON.stringify(manifest, null, 2);
  const safeName = project.name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'ScriptSketch';
  const defaultFolderName = `${safeName}_Blender_Export`;

  if (window.scriptSketchAPI?.isElectron) {
    const res = await window.scriptSketchAPI.exportBlender({
      manifestJson,
      images,
      defaultFolderName,
    });
    return res ? { exportDir: res.exportDir, manifestPath: res.manifestPath } : null;
  }

  const blob = new Blob([manifestJson], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'scriptsketch_export.json';
  a.click();
  URL.revokeObjectURL(url);
  return { downloaded: true };
}
