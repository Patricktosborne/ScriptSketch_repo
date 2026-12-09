import { getAspectRatioPreset, ScriptSketchProject } from '../types';
import {
  DEFAULT_IMAGE_SEQ_OPTIONS,
  renderImageSequenceFrame,
} from './imageSequenceExporter';

export type EditExportFormat = 'otio' | 'xml' | 'both';

export interface EditTimelineExportOptions {
  format: EditExportFormat;
  resolution: '720p' | '1080p';
  burnInTextBars: boolean;
  includeSketchLayer: boolean;
}

export const DEFAULT_EDIT_EXPORT_OPTIONS: EditTimelineExportOptions = {
  format: 'both',
  resolution: '1080p',
  burnInTextBars: true,
  includeSketchLayer: false,
};

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generate a standard OpenTimelineIO (.otio) JSON timeline for DaVinci Resolve,
 * Premiere Pro, Nuke Studio, Avid, RV, and any OTIO-compatible NLE.
 */
export function buildOtioJson(
  project: ScriptSketchProject,
  frameFileNames: string[]
): string {
  const fps = project.fps || 24;
  const videoClips: unknown[] = [];
  let runningShot = 0;
  let lastShotId: string | undefined = undefined;
  let lastSeqCode: string | undefined = undefined;

  project.panels.forEach((panel, idx) => {
    const durFrames = Math.max(1, Math.round((panel.durationSeconds || 2.0) * fps));
    const isNewShot = idx === 0 || !panel.shotId || panel.shotId !== lastShotId;
    if (isNewShot) {
      runningShot++;
      lastShotId = panel.shotId;
    }

    const fileName = frameFileNames[idx] || `${String(idx + 1).padStart(4, '0')}.png`;
    const markers: unknown[] = [];

    if (panel.sequenceCode && panel.sequenceCode !== lastSeqCode) {
      markers.push({
        OTIO_SCHEMA: 'Marker.2',
        name: `SEQ ${panel.sequenceCode}`,
        color: 'YELLOW',
        marked_range: {
          OTIO_SCHEMA: 'TimeRange.1',
          start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: fps },
          duration: { OTIO_SCHEMA: 'RationalTime.1', value: 1, rate: fps },
        },
        metadata: { sequenceCode: panel.sequenceCode },
      });
      lastSeqCode = panel.sequenceCode;
    }

    if (panel.scriptType === 'slugline') {
      markers.push({
        OTIO_SCHEMA: 'Marker.2',
        name: panel.text || `SCENE`,
        color: 'CYAN',
        marked_range: {
          OTIO_SCHEMA: 'TimeRange.1',
          start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: fps },
          duration: { OTIO_SCHEMA: 'RationalTime.1', value: 1, rate: fps },
        },
        metadata: { scriptType: 'slugline' },
      });
    }

    const clipName = [
      panel.sequenceCode ? `SEQ${panel.sequenceCode}` : null,
      `SH${String(runningShot).padStart(3, '0')}`,
      `P${String(idx + 1).padStart(3, '0')}`,
    ]
      .filter(Boolean)
      .join('_');

    videoClips.push({
      OTIO_SCHEMA: 'Clip.2',
      name: clipName,
      source_range: {
        OTIO_SCHEMA: 'TimeRange.1',
        start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: fps },
        duration: { OTIO_SCHEMA: 'RationalTime.1', value: durFrames, rate: fps },
      },
      media_reference: {
        OTIO_SCHEMA: 'ExternalReference.1',
        target_url: `frames/${fileName}`,
        available_range: {
          OTIO_SCHEMA: 'TimeRange.1',
          start_time: { OTIO_SCHEMA: 'RationalTime.1', value: 0, rate: fps },
          duration: { OTIO_SCHEMA: 'RationalTime.1', value: durFrames, rate: fps },
        },
      },
      markers,
      metadata: {
        scriptsketch: {
          panelIndex: idx + 1,
          shotNumber: runningShot,
          sequenceCode: panel.sequenceCode || null,
          scriptType: panel.scriptType,
          character: panel.character || null,
          text: panel.text || '',
          durationSeconds: panel.durationSeconds || 2.0,
        },
      },
    });
  });

  const otio = {
    OTIO_SCHEMA: 'Timeline.1',
    name: project.name || 'ScriptSketch Edit',
    global_start_time: {
      OTIO_SCHEMA: 'RationalTime.1',
      value: 0,
      rate: fps,
    },
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      name: 'tracks',
      children: [
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'V1 Storyboard',
          kind: 'Video',
          children: videoClips,
        },
      ],
    },
    metadata: {
      scriptsketch: {
        fps,
        aspectRatioId: project.aspectRatioId,
        panelCount: project.panels.length,
      },
    },
  };

  return JSON.stringify(otio, null, 2);
}

/**
 * Generate a universal Final Cut Pro 7 XML (xmeml v5) timeline compatible with
 * Premiere Pro, DaVinci Resolve, Final Cut Pro, Avid, and Blender.
 */
export function buildFcp7Xml(
  project: ScriptSketchProject,
  frameFileNames: string[],
  width: number,
  height: number
): string {
  const fps = project.fps || 24;
  let cursor = 0;
  let runningShot = 0;
  let lastShotId: string | undefined = undefined;
  let lastSeqCode: string | undefined = undefined;

  const clipItemsXml: string[] = [];
  const seqMarkersXml: string[] = [];

  project.panels.forEach((panel, idx) => {
    const durFrames = Math.max(1, Math.round((panel.durationSeconds || 2.0) * fps));
    const startFrame = cursor;
    const endFrame = cursor + durFrames;
    cursor = endFrame;

    const isNewShot = idx === 0 || !panel.shotId || panel.shotId !== lastShotId;
    if (isNewShot) {
      runningShot++;
      lastShotId = panel.shotId;
    }

    const fileName = frameFileNames[idx] || `${String(idx + 1).padStart(4, '0')}.png`;
    const clipName = [
      panel.sequenceCode ? `SEQ${panel.sequenceCode}` : null,
      `SH${String(runningShot).padStart(3, '0')}`,
      `P${String(idx + 1).padStart(3, '0')}`,
    ]
      .filter(Boolean)
      .join('_');

    if (panel.sequenceCode && panel.sequenceCode !== lastSeqCode) {
      seqMarkersXml.push(
        `      <marker>
        <name>${escapeXml(`SEQ ${panel.sequenceCode}`)}</name>
        <comment>Sequence ${escapeXml(panel.sequenceCode)}</comment>
        <in>${startFrame}</in>
        <out>-1</out>
      </marker>`
      );
      lastSeqCode = panel.sequenceCode;
    }

    if (panel.scriptType === 'slugline' && panel.text) {
      seqMarkersXml.push(
        `      <marker>
        <name>${escapeXml(panel.text)}</name>
        <comment>Scene Heading</comment>
        <in>${startFrame}</in>
        <out>-1</out>
      </marker>`
      );
    }

    const dialogueNote =
      panel.scriptType === 'dialogue' && panel.character
        ? `${panel.character}: ${panel.text}`
        : panel.text || '';

    clipItemsXml.push(
      `          <clipitem id="clipitem-${idx + 1}">
            <name>${escapeXml(clipName)}</name>
            <duration>${durFrames}</duration>
            <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
            <start>${startFrame}</start>
            <end>${endFrame}</end>
            <in>0</in>
            <out>${durFrames}</out>
            <file id="file-${idx + 1}">
              <name>${escapeXml(fileName)}</name>
              <pathurl>frames/${escapeXml(fileName)}</pathurl>
              <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
              <duration>${durFrames}</duration>
              <media>
                <video>
                  <samplecharacteristics>
                    <width>${width}</width>
                    <height>${height}</height>
                  </samplecharacteristics>
                </video>
              </media>
            </file>
            <comments>
              <mastercomment1>${escapeXml(dialogueNote)}</mastercomment1>
            </comments>
          </clipitem>`
    );
  });

  const safeTitle = escapeXml(project.name || 'ScriptSketch Edit');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="5">
  <sequence id="sequence-1">
    <name>${safeTitle}</name>
    <duration>${cursor}</duration>
    <rate>
      <timebase>${fps}</timebase>
      <ntsc>FALSE</ntsc>
    </rate>
    <timecode>
      <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
      <string>01:00:00:00</string>
      <frame>0</frame>
      <displayformat>NDF</displayformat>
    </timecode>
    <media>
      <video>
        <format>
          <samplecharacteristics>
            <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>
            <width>${width}</width>
            <height>${height}</height>
            <pixelaspectratio>square</pixelaspectratio>
          </samplecharacteristics>
        </format>
        <track>
${clipItemsXml.join('\n')}
        </track>
      </video>
    </media>
${seqMarkersXml.join('\n')}
  </sequence>
</xmeml>
`;
}

export async function exportEditTimeline(
  project: ScriptSketchProject,
  options: EditTimelineExportOptions
): Promise<{ exportDir?: string; downloaded?: boolean } | null> {
  const width = options.resolution === '720p' ? 1280 : 1920;
  const aspectPreset = getAspectRatioPreset(project.aspectRatioId);
  const height = options.burnInTextBars
    ? options.resolution === '720p'
      ? 720
      : 1080
    : Math.max(128, Math.round(width / aspectPreset.ratio));

  const canvas = document.createElement('canvas');
  const frames: { name: string; dataUrl: string }[] = [];
  const frameNames: string[] = [];

  for (let i = 0; i < project.panels.length; i++) {
    const seqPart = project.panels[i]?.sequenceCode
      ? `_SEQ${project.panels[i].sequenceCode}`
      : '';
    const fileName = `${String(i + 1).padStart(4, '0')}${seqPart}.png`;
    frameNames.push(fileName);

    renderImageSequenceFrame(
      canvas,
      project,
      i,
      {
        ...DEFAULT_IMAGE_SEQ_OPTIONS,
        resolution: options.resolution,
        topLeft: options.burnInTextBars ? 'sequence' : 'none',
        topCenter: options.burnInTextBars ? 'scene' : 'none',
        topRight: options.burnInTextBars ? 'shot-panel' : 'none',
        showDialogueInBottomBar: options.burnInTextBars,
        showDurationInBottomRight: options.burnInTextBars,
        includeSketchLayer: options.includeSketchLayer,
        barHeightPercent: options.burnInTextBars ? 12 : 0,
      },
      { w: width, h: height }
    );
    frames.push({ name: fileName, dataUrl: canvas.toDataURL('image/png') });
  }

  const safeSlug = (project.name || 'ScriptSketch_Edit').replace(/[^a-zA-Z0-9_-]/g, '_');
  const otioContent =
    options.format === 'otio' || options.format === 'both'
      ? buildOtioJson(project, frameNames)
      : undefined;
  const xmlContent =
    options.format === 'xml' || options.format === 'both'
      ? buildFcp7Xml(project, frameNames, width, height)
      : undefined;

  if (window.scriptSketchAPI?.isElectron && window.scriptSketchAPI.exportEditTimeline) {
    const res = await window.scriptSketchAPI.exportEditTimeline({
      defaultFolderName: `${safeSlug}_Edit_Export`,
      otioFileName: `${safeSlug}.otio`,
      otioContent,
      xmlFileName: `${safeSlug}.xml`,
      xmlContent,
      frames,
    });
    if (!res) return null;
    return { exportDir: res.exportDir };
  }

  // Browser fallback: download timeline file(s)
  const triggerDownload = (content: string, name: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  if (otioContent) triggerDownload(otioContent, `${safeSlug}.otio`, 'application/json');
  if (xmlContent) triggerDownload(xmlContent, `${safeSlug}.xml`, 'application/xml');
  return { downloaded: true };
}
