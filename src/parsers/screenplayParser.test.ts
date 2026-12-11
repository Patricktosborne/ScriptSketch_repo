import { describe, expect, it } from 'vitest';
import { assignCharacterColors, parseFDX, parseFountain } from './screenplayParser';
import { mergeRevisedScript, panelsToFountain } from './scriptDiff';
import { buildFcp7Xml, buildOtioJson } from '../exporters/editTimelineExporter';
import { DEFAULT_PALETTE, ScriptSketchProject, StoryboardPanel } from '../types';

describe('Fountain screenplay parser', () => {
  it('separates sluglines, every action line, and dialogue lines properly while ignoring *, line numbers, and emails', () => {
    const fountain = `Title: SKY HARBOR
Contact: writer@studio.com

INT. HANGAR - DAY *

1. Rain hammers the corrugated roof.
A small brass lantern swings in the draft. *
editor@production.org

MARA
We leave at sunrise.
Don't forget the compass.

OTTO
(quietly)
I never leave without it.
`;
    const res = parseFountain(fountain);
    expect(res.title).toBe('SKY HARBOR');

    // Expected panels:
    // 0: slugline INT. HANGAR - DAY
    // 1: action Rain hammers the corrugated roof.
    // 2: action A small brass lantern swings in the draft.
    // 3: dialogue MARA (first line) We leave at sunrise.
    // 4: dialogue MARA (second line) Don't forget the compass.
    // 5: dialogue OTTO (first line) (quietly) I never leave without it.
    expect(res.lines).toHaveLength(6);
    expect(res.lines[0]).toMatchObject({ scriptType: 'slugline', text: 'INT. HANGAR - DAY' });
    expect(res.lines[1]).toMatchObject({ scriptType: 'action', text: 'Rain hammers the corrugated roof.' });
    expect(res.lines[2]).toMatchObject({ scriptType: 'action', text: 'A small brass lantern swings in the draft.' });
    expect(res.lines[3]).toMatchObject({
      scriptType: 'dialogue',
      character: 'MARA',
      isFirstDialogueLine: true,
      text: 'We leave at sunrise.',
    });
    expect(res.lines[4]).toMatchObject({
      scriptType: 'dialogue',
      character: 'MARA',
      isFirstDialogueLine: false,
      text: "Don't forget the compass.",
    });
    expect(res.lines[5]).toMatchObject({
      scriptType: 'dialogue',
      character: 'OTTO',
      isFirstDialogueLine: true,
      text: '(quietly) I never leave without it.',
    });

    const colors = assignCharacterColors(res.lines);
    expect(colors.MARA).toBeTruthy();
    expect(colors.OTTO).toBeTruthy();
    expect(colors.MARA).not.toBe(colors.OTTO);
  });
});

describe('Final Draft FDX parser', () => {
  it('parses Scene Heading, Action, Character, and Dialogue paragraphs', () => {
    const fdx = `<?xml version="1.0" encoding="UTF-8"?>
<FinalDraft DocumentType="Script" Version="4">
  <Content>
    <Paragraph Type="Scene Heading"><Text>EXT. GARDEN - NIGHT *</Text></Paragraph>
    <Paragraph Type="Action"><Text>2. Fireflies drift over the pond. The gate creaks open.</Text></Paragraph>
    <Paragraph Type="Character"><Text>HANA</Text></Paragraph>
    <Paragraph Type="Dialogue"><Text>Who is there? Show yourself!</Text></Paragraph>
  </Content>
</FinalDraft>`;

    const res = parseFDX(fdx);
    expect(res.lines).toHaveLength(5);
    expect(res.lines[0].scriptType).toBe('slugline');
    expect(res.lines[0].text).toBe('EXT. GARDEN - NIGHT');
    expect(res.lines[1]).toMatchObject({ scriptType: 'action', text: 'Fireflies drift over the pond.' });
    expect(res.lines[2]).toMatchObject({ scriptType: 'action', text: 'The gate creaks open.' });
    expect(res.lines[3]).toMatchObject({
      scriptType: 'dialogue',
      character: 'HANA',
      isFirstDialogueLine: true,
      text: 'Who is there?',
    });
    expect(res.lines[4]).toMatchObject({
      scriptType: 'dialogue',
      character: 'HANA',
      isFirstDialogueLine: false,
      text: 'Show yourself!',
    });
  });
});

describe('Revised script diff & Scrap Bin', () => {
  it('keeps drawings on matched lines, inserts new lines, and moves removed drawings to Scrap Bin', () => {
    const v1 = parseFountain(`INT. ROOM - DAY

Alice opens the window.
She waves at the bird.
`);
    const existingPanels: StoryboardPanel[] = v1.lines.map((line, idx) => ({
      id: `p-${idx}`,
      ...line,
      elements:
        idx === 2
          ? [
              {
                id: 's-1',
                kind: 'stroke',
                color: '#111114',
                size: 6,
                pressureEnabled: true,
                points: [{ x: 0, y: 0, pressure: 0.5 }],
              },
            ]
          : [],
      durationSeconds: 3.5,
    }));

    // Revised script: keeps slugline & first action, inserts a new line, removes "She waves at the bird."
    const v2 = parseFountain(`INT. ROOM - DAY

Alice opens the window.
A cool breeze fills the room.
`);

    const merged = mergeRevisedScript(existingPanels, v2.lines);
    expect(merged.panels).toHaveLength(3);
    expect(merged.panels[0].id).toBe('p-0');
    expect(merged.panels[1].id).toBe('p-1');
    expect(merged.panels[1].durationSeconds).toBe(3.5);
    expect(merged.panels[2].text).toBe('A cool breeze fills the room.');
    expect(merged.panels[2].elements).toHaveLength(0);

    // The removed line had a drawing, so it must land in the Scrap Bin!
    expect(merged.newScrapItems).toHaveLength(1);
    expect(merged.newScrapItems[0].originalText).toBe('She waves at the bird.');
    expect(merged.newScrapItems[0].elements).toHaveLength(1);
  });

  it('carries associated drawings along when text is moved/reordered without sending them to Scrap Bin', () => {
    const v1 = parseFountain(`INT. LOFT - DAY

Line A happens first.

EXT. ROOF - DAY

Line B happens second.
`);
    const existingPanels: StoryboardPanel[] = v1.lines.map((line, idx) => ({
      id: `p-${idx}`,
      ...line,
      elements: [
        {
          id: `stroke-${idx}`,
          kind: 'stroke',
          color: '#111111',
          size: 6,
          pressureEnabled: true,
          points: [{ x: idx * 10, y: 0, pressure: 0.5 }],
        },
      ],
      durationSeconds: 2.0,
    }));

    // Reorder: move EXT. ROOF + Line B BEFORE INT. LOFT + Line A
    const reordered = parseFountain(`EXT. ROOF - DAY

Line B happens second.

INT. LOFT - DAY

Line A happens first.
`);

    const merged = mergeRevisedScript(existingPanels, reordered.lines);
    expect(merged.newScrapItems).toHaveLength(0);
    expect(merged.panels).toHaveLength(4);
    expect(merged.panels[0].text).toBe('EXT. ROOF - DAY');
    expect(merged.panels[0].elements[0].id).toBe('stroke-2');
    expect(merged.panels[1].text).toBe('Line B happens second.');
    expect(merged.panels[1].elements[0].id).toBe('stroke-3');
    expect(merged.panels[2].text).toBe('INT. LOFT - DAY');
    expect(merged.panels[2].elements[0].id).toBe('stroke-0');
    expect(merged.panels[3].text).toBe('Line A happens first.');
    expect(merged.panels[3].elements[0].id).toBe('stroke-1');
  });
});

describe('Sequence marker detection (SEQ ####)', () => {
  it('detects standalone SEQ markers and pads to 4-digit sequence codes', () => {
    const script = `SEQ 10

INT. HANGAR - DAY

Rain hammers the roof.

SEQ 0020

EXT. RUNWAY - NIGHT

Engines roar to life.
`;
    const res = parseFountain(script);
    expect(res.lines).toHaveLength(4);
    expect(res.lines[0]).toMatchObject({ scriptType: 'slugline', sequenceCode: '0010' });
    expect(res.lines[1]).toMatchObject({ scriptType: 'action', sequenceCode: '0010' });
    expect(res.lines[2]).toMatchObject({ scriptType: 'slugline', sequenceCode: '0020' });
    expect(res.lines[3]).toMatchObject({ scriptType: 'action', sequenceCode: '0020' });

    // Round-trip via panelsToFountain preserves SEQ #### markers in the text representation
    const tempPanels: StoryboardPanel[] = res.lines.map((l, idx) => ({
      id: `seq-p-${idx}`,
      ...l,
      elements: [],
      durationSeconds: 2.0,
    }));
    const fountainText = panelsToFountain(tempPanels);
    expect(fountainText).toContain('SEQ 0010');
    expect(fountainText).toContain('SEQ 0020');
  });
});

describe('Edit Timeline Exporter (.otio & .xml)', () => {
  it('generates valid OpenTimelineIO JSON and FCP7 xmeml XML with timing and sequence markers', () => {
    const mockProject: ScriptSketchProject = {
      schemaVersion: 1,
      name: 'Test Film',
      fps: 24,
      aspectRatioId: 'scope_239',
      palette: DEFAULT_PALETTE,
      characterColors: {},
      panels: [
        {
          id: 'p1',
          scriptType: 'slugline',
          text: 'INT. LAB - DAY',
          normalizedKey: 'slugline||int lab day',
          sequenceCode: '0010',
          elements: [],
          durationSeconds: 2.0,
        },
        {
          id: 'p2',
          scriptType: 'dialogue',
          character: 'ARIA',
          text: 'Ready to roll.',
          normalizedKey: 'dialogue|aria|ready to roll',
          sequenceCode: '0010',
          elements: [],
          durationSeconds: 1.5,
        },
      ],
      scrapBin: [],
      scratchPadElements: [],
    };
    const names = ['0001_SEQ0010.png', '0002_SEQ0010.png'];

    const otio = JSON.parse(buildOtioJson(mockProject, names));
    expect(otio.OTIO_SCHEMA).toBe('Timeline.1');
    expect(otio.tracks.children[0].children).toHaveLength(2);
    expect(otio.tracks.children[0].children[0].source_range.duration.value).toBe(48);
    expect(otio.tracks.children[0].children[1].source_range.duration.value).toBe(36);

    const xml = buildFcp7Xml(mockProject, names, 1920, 1080);
    expect(xml).toContain('<xmeml version="5">');
    expect(xml).toContain('<duration>84</duration>');
    expect(xml).toContain('SEQ 0010');
    expect(xml).toContain('frames/0001_SEQ0010.png');
  });

  it('cleans production PDF screenplay noise (watermarks, headers, reprint tags, asterisks) while keeping SB SEQ numbers intact', () => {
    const prodExcerpt = `
Magic-The-Gathering-scriptdistro@net
MAGIC: THE GATHERING Ep. 205 D5 polish 11-24-26 2.

SB SEQ 0100
1 EXT. RAVNICA - CITY SQUARE - DAY 1

Drop down into a Ravnican square.

1 TEZZERET (V.O.) 1
There's a move you taught me.

SB SEQ 0200
12 EXT. "BATTLEFIELD MONTAGE"/INT. KALDHEIM - THRONE ROOM - DA12Y

reprint 204, 291 CHANDRA reprint 204, 291
No, no, no, no...!! *

SB SEQ 1300 (cont.)
155a OLDER GARRUK 155a *
The beginning. You mean... *
(MORE)
`;
    const res = parseFountain(prodExcerpt);
    const texts = res.lines.map((l) => l.text);

    // No watermark, header, reprint tag, (MORE), or stray asterisk should survive
    expect(texts.join(' ')).not.toContain('scriptdistro');
    expect(texts.join(' ')).not.toContain('polish');
    expect(texts.join(' ')).not.toContain('reprint');
    expect(texts.join(' ')).not.toContain('(MORE)');
    expect(texts.join(' ')).not.toContain('*');

    // Sluglines & overlapping scene numbers fixed
    expect(res.lines[0]).toMatchObject({
      scriptType: 'slugline',
      text: 'EXT. RAVNICA - CITY SQUARE - DAY',
      sequenceCode: '0100',
    });
    expect(res.lines.find((l) => l.text.includes('KALDHEIM'))).toMatchObject({
      scriptType: 'slugline',
      text: 'EXT. "BATTLEFIELD MONTAGE"/INT. KALDHEIM - THRONE ROOM - DAY',
      sequenceCode: '0200',
    });

    // Characters & dialogue cleanly parsed with SB SEQ intact
    expect(res.lines.find((l) => l.character === 'TEZZERET')).toMatchObject({
      scriptType: 'dialogue',
      sequenceCode: '0100',
    });
    expect(res.lines.find((l) => l.character === 'CHANDRA')).toMatchObject({
      scriptType: 'dialogue',
      text: 'No, no, no, no...!!',
      sequenceCode: '0200',
    });
    expect(res.lines.find((l) => l.character === 'OLDER GARRUK')).toMatchObject({
      scriptType: 'dialogue',
      sequenceCode: '1300',
    });
  });
});
