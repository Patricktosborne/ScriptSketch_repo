import {
  CHARACTER_COLOR_SWATCHES,
  ParsedScriptLine,
  ScriptLineType,
} from '../types';

const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+(?:\.[A-Z]{2,})?\b/gi;
const SEQUENCE_MARKER_REGEX =
  /^(?:#+\s*)?(?:SB\s*)?(?:SEQ|SEQUENCE)\.?\s*#?\s*(\d{1,4})\b(?:\s*\(cont\.?\))?(?:\s*[-:–—]\s*(.*))?$/i;

/**
 * Format any sequence number as a 4-digit zero-padded code (e.g. 10 -> "0010", 100 -> "0100").
 */
export function formatSequenceCode(numOrStr: number | string): string {
  const digits = String(numOrStr).replace(/\D/g, '');
  const n = parseInt(digits || '0', 10);
  return String(Math.max(0, n)).padStart(4, '0');
}

/**
 * Detect a Sequence marker line like "SEQ 0010", "SEQ 100 - OPENING", "SEQUENCE 0200".
 */
export function parseSequenceMarker(raw: string): { code: string; name?: string } | null {
  const trimmed = raw.trim();
  const m = trimmed.match(SEQUENCE_MARKER_REGEX);
  if (!m) return null;
  return {
    code: formatSequenceCode(m[1]),
    name: m[2]?.trim() || undefined,
  };
}

/**
 * Clean a raw screenplay line according to ScriptSketch rules:
 * - Ignore asterisk change marks (*) at start or end of lines
 * - Ignore line numbers / scene numbers
 * - Ignore email addresses
 */
export function cleanScriptText(raw: string): string {
  let s = raw.replace(/\r/g, '');
  // Remove email addresses & studio watermark handles (e.g. Magic-The-Gathering-scriptdistro@net)
  s = s.replace(EMAIL_REGEX, '');
  // Remove "reprint 204, 291" production margin markers
  s = s.replace(/^\s*reprint\s+\d+[\d,\s-]*\s+/i, '');
  s = s.replace(/\s+reprint\s+\d+[\d,\s-]*\s*$/i, '');
  // Remove Fountain/production asterisk change marks (leading/trailing * or isolated * runs)
  s = s.replace(/^\s*\*+\s*/g, '');
  s = s.replace(/\s*\*+\s*$/g, '');
  // Remove Fountain scene numbers like #12# or #12A#
  s = s.replace(/#[0-9A-Za-z.\-]+#/g, '');
  // Fix overlapping right-margin scene numbers on sluglines (e.g. DA12Y -> DAY, NIGH16T -> NIGHT)
  s = s.replace(/\bDA\d{1,3}[A-Z]?Y\b/g, 'DAY');
  s = s.replace(/\bNIGH\d{1,3}[A-Z]?T\b/g, 'NIGHT');
  s = s.replace(/\b(LATER|CONTINUOUS|DAY|NIGHT|TWILIGHT)\d{1,3}[A-Z]?\b/g, '$1');
  // Remove leading line/scene numbers like "12.", "12)", "004 ", "155a "
  s = s.replace(/^\s*\d+[A-Za-z]?[.)]?\s+(?=\S)/, '');
  // Remove trailing line/scene numbers like "   12", " 155a", or " 12 *"
  s = s.replace(/\s+\d+[A-Za-z]?\s*\*?\s*$/, '');
  return s.trim();
}

export function isIgnoredOnlyLine(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  // Pure email / watermark line
  if (EMAIL_REGEX.test(trimmed)) {
    EMAIL_REGEX.lastIndex = 0;
    const withoutEmails = trimmed.replace(EMAIL_REGEX, '').replace(/[:,\-\s]/g, '');
    if (!withoutEmails) return true;
  }
  EMAIL_REGEX.lastIndex = 0;
  // Page-break continuation markers
  if (/^\((?:MORE|CONTINUED)\)$/i.test(trimmed) || /^CONTINUED:?$/i.test(trimmed)) return true;
  // Running production header with trailing page number (e.g. "MAGIC: THE GATHERING Ep. 205 D5 polish 11-24-26 2.")
  if (/\b\d{1,2}-\d{1,2}-\d{2,4}\s+\d+\.$/.test(trimmed)) return true;
  // Pure line number or page number (e.g. "12.", "42", "Page 3")
  if (/^(?:page\s+)?\d+[A-Za-z]?\.?$/i.test(trimmed)) return true;
  // Pure asterisk revision marks or horizontal rules
  if (/^[\*\-=_\s]+$/.test(trimmed)) return true;
  // Fountain boneyard / notes / section headers / synopsis
  if (/^(=|#|\/\*|\*\/|\[\[.*\]\])$/.test(trimmed)) return true;
  return false;
}

export function makeNormalizedKey(
  scriptType: ScriptLineType,
  text: string,
  character?: string
): string {
  const normText = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const normChar = character
    ? character.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    : '';
  return `${scriptType}|${normChar}|${normText}`;
}

/**
 * Split a block of action or dialogue into individual sentences/lines for panels
 * while tagging ALL of them with the SAME `paragraphId` so Script Mode renders
 * the original paragraph as one continuous Final Draft block with no artificial returns.
 */
function splitIntoLinesWithPara(
  text: string,
  paragraphId: string
): { text: string; paragraphId: string }[] {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => cleanScriptText(l))
    .filter((l) => l.length > 0 && !isIgnoredOnlyLine(l));

  const result: { text: string; paragraphId: string }[] = [];
  for (const line of rawLines) {
    const sentences = line
      .split(/(?<=[.!?]["”']?)\s+(?=[A-Z0-9"“(])/)
      .map((s) => cleanScriptText(s))
      .filter((s) => s.length > 0 && !isIgnoredOnlyLine(s));
    if (sentences.length > 0) {
      for (const s of sentences) {
        result.push({ text: s, paragraphId });
      }
    } else if (line) {
      result.push({ text: line, paragraphId });
    }
  }
  return result;
}

function isSlugline(line: string): boolean {
  if (line.startsWith('.') && line.length > 1 && !line.startsWith('..')) {
    return true;
  }
  return /^(INT\.|EXT\.|EST\.|INT\.\/EXT\.|INT\/EXT\.|I\/E\.?|INT\s|EXT\s)/i.test(line);
}

function isTransition(line: string): boolean {
  if (line.startsWith('>') && !line.endsWith('<')) return true;
  return /^[A-Z0-9\s]+TO:$/.test(line) || /^(FADE IN:|FADE OUT\.?|CUT TO BLACK\.?)$/.test(line);
}

function isCharacterCue(line: string, prevWasBlank: boolean, nextLine: string | undefined): boolean {
  if (!prevWasBlank) return false;
  if (!nextLine || !nextLine.trim()) return false;
  if (line.startsWith('@')) return true;
  if (isSlugline(line) || isTransition(line)) return false;
  // Must be predominantly uppercase letters, optionally with (V.O.), (O.S.), (CONT'D)
  const stripped = line.replace(/\([^)]*\)/g, '').replace(/\^$/, '').trim();
  if (!stripped || stripped.length > 48) return false;
  if (!/[A-Z]/.test(stripped)) return false;
  return stripped === stripped.toUpperCase() && !/[.!?]$/.test(stripped);
}

function normalizeCharacterName(raw: string): string {
  return cleanScriptText(raw)
    .replace(/^@/, '')
    .replace(/\^$/, '')
    .replace(/\s*\((?:CONT'?D|V\.O\.|O\.S\.|O\.C\.|PRE-LAP)\)\s*/gi, '')
    .trim()
    .toUpperCase();
}

/**
 * Parse a .fountain screenplay into panels:
 * - Sluglines get their own panel
 * - Every Action line gets its own panel
 * - Dialogue: Character name + first line gets its own panel, each additional line gets its own panel
 */
export function parseFountain(content: string): {
  title?: string;
  lines: ParsedScriptLine[];
} {
  // Strip boneyard /* ... */ and [[notes]]
  const cleanedDoc = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\[\[[\s\S]*?\]\]/g, '');

  const rawLines = cleanedDoc.split(/\r?\n/);
  let startIdx = 0;
  let title: string | undefined;

  // Detect and skip Fountain Title Page metadata (Key: Value pairs at top before first blank line)
  let i = 0;
  let hasTitlePage = false;
  while (i < rawLines.length && rawLines[i].trim() !== '') {
    const m = rawLines[i].match(/^([A-Za-z][A-Za-z0-9\s]{0,24}):\s*(.*)$/);
    if (m) {
      hasTitlePage = true;
      if (m[1].toLowerCase() === 'title' && m[2].trim()) {
        title = m[2].trim().replace(/^\*+|\*+$/g, '');
      }
      i++;
      // Continuation lines indented with spaces/tabs
      while (i < rawLines.length && /^\s+\S/.test(rawLines[i])) {
        if (!title && m[1].toLowerCase() === 'title') {
          title = rawLines[i].trim().replace(/^\*+|\*+$/g, '');
        }
        i++;
      }
    } else if (hasTitlePage && /^\s+/.test(rawLines[i])) {
      i++;
    } else {
      break;
    }
  }
  if (hasTitlePage) {
    startIdx = i;
  }

  const parsed: ParsedScriptLine[] = [];
  let inDialogue = false;
  let currentCharacter = '';
  let dialogueLineCount = 0;
  let pendingParenthetical = '';
  let blockCounter = 0;
  let currentActionParaId: string | null = null;
  let currentDialogueParaId: string | null = null;
  let currentSequenceCode: string | undefined;

  for (let idx = startIdx; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    const trimmed = raw.trim();

    if (!trimmed) {
      inDialogue = false;
      currentCharacter = '';
      dialogueLineCount = 0;
      pendingParenthetical = '';
      currentActionParaId = null;
      currentDialogueParaId = null;
      continue;
    }

    // Detect SEQ #### markers (e.g. "SEQ 0010" or "SEQUENCE 100 - PROLOGUE")
    const seqMarker = parseSequenceMarker(trimmed);
    if (seqMarker) {
      currentSequenceCode = seqMarker.code;
      inDialogue = false;
      currentCharacter = '';
      currentActionParaId = null;
      currentDialogueParaId = null;
      continue;
    }

    if (isIgnoredOnlyLine(trimmed)) {
      continue;
    }

    // Skip section headings (#) and synopses (=)
    if (trimmed.startsWith('#') || (trimmed.startsWith('=') && !trimmed.startsWith('==='))) {
      continue;
    }
    if (/^={3,}$/.test(trimmed)) continue;

    const cleaned = cleanScriptText(trimmed);
    if (!cleaned) continue;

    const prevRaw = idx > startIdx ? rawLines[idx - 1].trim() : '';
    const prevWasBlank =
      idx === startIdx ||
      prevRaw === '' ||
      Boolean(parseSequenceMarker(prevRaw)) ||
      isIgnoredOnlyLine(prevRaw);
    const nextLine = idx + 1 < rawLines.length ? rawLines[idx + 1] : undefined;

    if (inDialogue) {
      // Parenthetical inside dialogue
      if (/^\(.*\)$/.test(cleaned)) {
        pendingParenthetical = cleaned;
        continue;
      }
      if (!currentDialogueParaId) {
        blockCounter++;
        currentDialogueParaId = `f-dlg-${blockCounter}`;
      }
      const subLines = splitIntoLinesWithPara(cleaned, currentDialogueParaId);
      for (const dl of subLines) {
        const textWithParen = pendingParenthetical ? `${pendingParenthetical} ${dl.text}` : dl.text;
        pendingParenthetical = '';
        dialogueLineCount++;
        parsed.push({
          scriptType: 'dialogue',
          character: currentCharacter,
          isFirstDialogueLine: dialogueLineCount === 1,
          text: textWithParen,
          normalizedKey: makeNormalizedKey('dialogue', textWithParen, currentCharacter),
          paragraphId: dl.paragraphId,
          sequenceCode: currentSequenceCode,
        });
      }
      continue;
    }

    // Slugline
    if (isSlugline(cleaned)) {
      currentActionParaId = null;
      blockCounter++;
      const slugText = cleaned.startsWith('.') ? cleaned.slice(1).trim() : cleaned;
      parsed.push({
        scriptType: 'slugline',
        text: slugText.toUpperCase(),
        normalizedKey: makeNormalizedKey('slugline', slugText),
        paragraphId: `f-slug-${blockCounter}`,
        sequenceCode: currentSequenceCode,
      });
      continue;
    }

    // Transition
    if (isTransition(cleaned)) {
      currentActionParaId = null;
      blockCounter++;
      const transText = cleaned.startsWith('>') ? cleaned.slice(1).trim() : cleaned;
      parsed.push({
        scriptType: 'transition',
        text: transText.toUpperCase(),
        normalizedKey: makeNormalizedKey('transition', transText),
        paragraphId: `f-trans-${blockCounter}`,
        sequenceCode: currentSequenceCode,
      });
      continue;
    }

    // Character cue starts dialogue block
    if (isCharacterCue(cleaned, prevWasBlank, nextLine)) {
      currentActionParaId = null;
      inDialogue = true;
      currentCharacter = normalizeCharacterName(cleaned);
      dialogueLineCount = 0;
      pendingParenthetical = '';
      blockCounter++;
      currentDialogueParaId = `f-dlg-${blockCounter}`;
      continue;
    }

    // Action line(s) — consecutive non-blank lines stay in the same paragraph block
    const actionText = cleaned.startsWith('!') ? cleaned.slice(1).trim() : cleaned;
    if (!currentActionParaId) {
      blockCounter++;
      currentActionParaId = `f-act-${blockCounter}`;
    }
    const actionLines = splitIntoLinesWithPara(actionText, currentActionParaId);
    for (const al of actionLines) {
      parsed.push({
        scriptType: 'action',
        text: al.text,
        normalizedKey: makeNormalizedKey('action', al.text),
        paragraphId: al.paragraphId,
        sequenceCode: currentSequenceCode,
      });
    }
  }

  return { title, lines: parsed };
}

/**
 * Parse a Final Draft (.fdx) XML screenplay into panels.
 * Works in browser/Electron via DOMParser, with a lightweight XML regex fallback for Node tests.
 */
export function parseFDX(xmlContent: string): {
  title?: string;
  lines: ParsedScriptLine[];
} {
  const paragraphs: { type: string; text: string }[] = [];
  let title: string | undefined;

  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlContent, 'application/xml');

    // Try extracting title from TitlePage
    const titlePageParas = doc.querySelectorAll('TitlePage Content Paragraph');
    if (titlePageParas.length > 0) {
      const firstNonEmpty = Array.from(titlePageParas)
        .map((p) => p.textContent?.trim() || '')
        .find((t) => t.length > 0 && !isIgnoredOnlyLine(t));
      if (firstNonEmpty) title = cleanScriptText(firstNonEmpty);
    }

    // Content paragraphs (excluding TitlePage)
    const contentEl = doc.querySelector('FinalDraft > Content') || doc.querySelector('Content');
    if (contentEl) {
      const paraNodes = contentEl.querySelectorAll(':scope > Paragraph');
      paraNodes.forEach((p) => {
        const type = p.getAttribute('Type') || 'Action';
        const textNodes = p.querySelectorAll('Text');
        let combined = '';
        if (textNodes.length > 0) {
          textNodes.forEach((t) => {
            combined += t.textContent || '';
          });
        } else {
          combined = p.textContent || '';
        }
        paragraphs.push({ type, text: combined });
      });
    }
  } else {
    // Regex fallback for non-DOM environments (e.g. Vitest node environment)
    const contentMatch = xmlContent.match(/<Content>([\s\S]*?)<\/Content>/i);
    const body = contentMatch ? contentMatch[1] : xmlContent;
    const paraRegex = /<Paragraph\b[^>]*Type="([^"]*)"[^>]*>([\s\S]*?)<\/Paragraph>/gi;
    let m: RegExpExecArray | null;
    while ((m = paraRegex.exec(body)) !== null) {
      const type = m[1];
      const inner = m[2];
      let text = '';
      const textRegex = /<Text\b[^>]*>([\s\S]*?)<\/Text>/gi;
      let tm: RegExpExecArray | null;
      while ((tm = textRegex.exec(inner)) !== null) {
        text += decodeXmlEntities(tm[1]);
      }
      paragraphs.push({ type, text });
    }
  }

  const parsed: ParsedScriptLine[] = [];
  let currentCharacter = '';
  let dialogueLineCount = 0;
  let pendingParenthetical = '';

  let fdxParaCounter = 0;
  let currentSequenceCode: string | undefined;
  for (const para of paragraphs) {
    fdxParaCounter++;
    const pType = para.type.toLowerCase();
    const rawText = para.text.trim();
    if (!rawText || isIgnoredOnlyLine(rawText)) continue;

    // Detect SEQ #### marker inside FDX paragraphs
    const seqMarker = parseSequenceMarker(rawText);
    if (seqMarker) {
      currentSequenceCode = seqMarker.code;
      continue;
    }

    if (pType === 'scene heading') {
      currentCharacter = '';
      dialogueLineCount = 0;
      pendingParenthetical = '';
      const cleaned = cleanScriptText(rawText);
      if (cleaned) {
        parsed.push({
          scriptType: 'slugline',
          text: cleaned.toUpperCase(),
          normalizedKey: makeNormalizedKey('slugline', cleaned),
          paragraphId: `fdx-p-${fdxParaCounter}`,
          sequenceCode: currentSequenceCode,
        });
      }
    } else if (pType === 'character') {
      currentCharacter = normalizeCharacterName(rawText);
      dialogueLineCount = 0;
      pendingParenthetical = '';
    } else if (pType === 'parenthetical') {
      const cleaned = cleanScriptText(rawText);
      if (cleaned) pendingParenthetical = cleaned;
    } else if (pType === 'dialogue') {
      const subLines = splitIntoLinesWithPara(rawText, `fdx-dlg-${fdxParaCounter}`);
      for (const dl of subLines) {
        const textWithParen = pendingParenthetical ? `${pendingParenthetical} ${dl.text}` : dl.text;
        pendingParenthetical = '';
        dialogueLineCount++;
        parsed.push({
          scriptType: 'dialogue',
          character: currentCharacter || 'UNKNOWN',
          isFirstDialogueLine: dialogueLineCount === 1,
          text: textWithParen,
          normalizedKey: makeNormalizedKey('dialogue', textWithParen, currentCharacter || 'UNKNOWN'),
          paragraphId: dl.paragraphId,
          sequenceCode: currentSequenceCode,
        });
      }
    } else if (pType === 'transition') {
      currentCharacter = '';
      dialogueLineCount = 0;
      const cleaned = cleanScriptText(rawText);
      if (cleaned) {
        parsed.push({
          scriptType: 'transition',
          text: cleaned.toUpperCase(),
          normalizedKey: makeNormalizedKey('transition', cleaned),
          paragraphId: `fdx-p-${fdxParaCounter}`,
          sequenceCode: currentSequenceCode,
        });
      }
    } else {
      // Action / Shot / General
      currentCharacter = '';
      dialogueLineCount = 0;
      pendingParenthetical = '';
      const subLines = splitIntoLinesWithPara(rawText, `fdx-act-${fdxParaCounter}`);
      for (const al of subLines) {
        parsed.push({
          scriptType: 'action',
          text: al.text,
          normalizedKey: makeNormalizedKey('action', al.text),
          paragraphId: al.paragraphId,
          sequenceCode: currentSequenceCode,
        });
      }
    }
  }

  return { title, lines: parsed };
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Auto-detect format (.fdx vs .fountain) and parse.
 */
export function parseScreenplay(
  content: string,
  fileName?: string
): { title?: string; lines: ParsedScriptLine[] } {
  const lower = (fileName || '').toLowerCase();
  const trimmed = content.trimStart();
  if (lower.endsWith('.fdx') || trimmed.startsWith('<?xml') || trimmed.startsWith('<FinalDraft')) {
    return parseFDX(content);
  }
  return parseFountain(content);
}

/**
 * Assign deterministic distinct colors to each character in the script,
 * preserving any existing character color assignments.
 */
export function assignCharacterColors(
  lines: ParsedScriptLine[],
  existing: Record<string, string> = {}
): Record<string, string> {
  const map: Record<string, string> = { ...existing };
  let colorIndex = Object.keys(map).length;
  for (const line of lines) {
    if (line.character && !map[line.character]) {
      map[line.character] = CHARACTER_COLOR_SWATCHES[colorIndex % CHARACTER_COLOR_SWATCHES.length];
      colorIndex++;
    }
  }
  return map;
}
