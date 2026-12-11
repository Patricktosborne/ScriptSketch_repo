import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Circle, Mic, MicOff, Pause, Play, X } from 'lucide-react';
import { DEFAULT_CANVAS_BG, getCharacterColor, getFrameBounds, StoryboardPanel } from '../types';
import { drawVectorElements } from '../drawing/vectorRenderer';

interface PitchModeViewProps {
  panels: StoryboardPanel[];
  currentIndex: number;
  minIndex: number;
  maxIndex: number;
  aspectRatio: number;
  canvasBgColor?: string;
  characterColors: Record<string, string>;
  onSelectPanel: (index: number) => void;
  onRecordPanelDuration: (panelIndex: number, durationSeconds: number) => void;
  onClose: () => void;
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'is', 'it', 'and', 'or', 'but', 'for', 'with',
  'as', 'by', 'be', 'are', 'was', 'were', 'this', 'that', 'from',
]);

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ') // ignore parentheticals like (quietly) when matching spoken dialogue
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function getPanelMatchText(panel: StoryboardPanel): string {
  const txt = (panel.text || '').trim();
  if (!txt) return '';
  if (!panel.highlightRange) return txt;
  const words = txt.split(/\s+/);
  const s = Math.max(0, panel.highlightRange.startWord);
  const e = Math.min(words.length - 1, panel.highlightRange.endWord);
  if (s > e) return txt;
  return words.slice(s, e + 1).join(' ');
}

function getKeyWords(text: string): string[] {
  const all = tokenizeWords(text);
  const filtered = all.filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return filtered.length > 0 ? filtered : all;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [alt: number]: { transcript: string };
    };
  };
}

/**
 * Full-screen theatrical Pitch Mode with Live-Scrolling Screenplay Teleprompter
 * and Microphone Read-Along voice advancement.
 */
export const PitchModeView: React.FC<PitchModeViewProps> = ({
  panels,
  currentIndex,
  minIndex,
  maxIndex,
  aspectRatio,
  canvasBgColor = DEFAULT_CANVAS_BG,
  characterColors,
  onSelectPanel,
  onRecordPanelDuration,
  onClose,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const teleprompterRef = useRef<HTMLDivElement>(null);
  const groupRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());
  const scrollAnimRef = useRef<number | null>(null);

  const [stageSize, setStageSize] = useState({
    width: window.innerWidth,
    height: window.innerHeight - 190,
  });
  const [isPlaying, setIsPlaying] = useState(false);
  const [showStartBlackFrame, setShowStartBlackFrame] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [isRecordingPace, setIsRecordingPace] = useState(false);
  const [micStatus, setMicStatus] = useState<string | null>(null);
  const [heardSnippet, setHeardSnippet] = useState<string>('');
  const [showControls, setShowControls] = useState(true);
  const [sceneOverlay, setSceneOverlay] = useState<{
    text: string;
    phase: 'start' | 'in' | 'out' | 'hidden';
  }>({ text: '', phase: 'hidden' });
  const hideCtrlTimerRef = useRef<number | null>(null);
  const lastShownSceneSlugIdxRef = useRef<number | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const offlineSpeechUnsubRef = useRef<(() => void) | null>(null);
  const isListeningRef = useRef(false);
  const isRecordingPaceRef = useRef(false);
  isRecordingPaceRef.current = isRecordingPace;
  const panelEnteredAtRef = useRef<number>(performance.now());
  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;
  const lastAdvanceTimeRef = useRef<number>(0);

  // Advance to a target panel; if Record Pace is enabled, save elapsed hold time (to 0.1s) on the panel we're leaving!
  const goToPanelInPitch = useCallback(
    (nextIndex: number) => {
      const fromIdx = currentIndexRef.current;
      const now = performance.now();
      if (isRecordingPaceRef.current && nextIndex !== fromIdx) {
        const elapsedSec = Math.max(0.1, (now - panelEnteredAtRef.current) / 1000);
        const rounded = Math.round(elapsedSec * 10) / 10;
        onRecordPanelDuration(fromIdx, rounded);
      }
      panelEnteredAtRef.current = now;
      onSelectPanel(nextIndex);
    },
    [onRecordPanelDuration, onSelectPanel]
  );

  const panel = panels[currentIndex];

  // Observe available drawing stage size above the teleprompter
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setStageSize({ width: Math.floor(width), height: Math.floor(height) });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Render crisp full-resolution vector panel strictly clipped to cinema frame on pure black
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !panel) return;

    const dpr = window.devicePixelRatio || 1;
    const maxW = Math.max(100, stageSize.width - 32);
    const maxH = Math.max(100, stageSize.height - 20);

    let drawW = maxW;
    let drawH = drawW / aspectRatio;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = drawH * aspectRatio;
    }

    canvas.style.width = `${Math.floor(drawW)}px`;
    canvas.style.height = `${Math.floor(drawH)}px`;
    canvas.width = Math.floor(drawW * dpr);
    canvas.height = Math.floor(drawH * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = panel.bgColor || canvasBgColor;
    ctx.fillRect(0, 0, drawW, drawH);

    ctx.beginPath();
    ctx.rect(0, 0, drawW, drawH);
    ctx.clip();

    const frame = getFrameBounds(aspectRatio);
    const scaleX = drawW / frame.width;
    const scaleY = drawH / frame.height;
    ctx.translate(drawW / 2, drawH / 2);
    ctx.scale(scaleX, scaleY);
    if (panel.backgroundElements && panel.backgroundElements.length > 0) {
      drawVectorElements(ctx, panel.backgroundElements);
    }
    drawVectorElements(ctx, panel.elements);
    ctx.restore();
  }, [panel, aspectRatio, stageSize, canvasBgColor]);

  // Build Final Draft-style flowing paragraph blocks for the teleprompter:
  // 1) Panels sharing `lineGroupId` collapse into one single sentence (no duplicated lines).
  // 2) Consecutive sentences sharing `paragraphId` (or same dialogue speech) flow inline with NO artificial returns!
  const teleprompterBlocks = React.useMemo(() => {
    // First collapse same-lineGroupId panels into logical sentences
    const sentences: {
      key: string;
      primaryPanel: StoryboardPanel;
      panelIndices: number[];
    }[] = [];
    for (let i = minIndex; i <= maxIndex; i++) {
      const p = panels[i];
      if (!p) continue;
      const prev = sentences.length > 0 ? sentences[sentences.length - 1] : null;
      const sameLineGroup =
        Boolean(p.lineGroupId) &&
        prev !== null &&
        prev.primaryPanel.lineGroupId === p.lineGroupId;
      if (sameLineGroup) {
        prev!.panelIndices.push(i);
      } else {
        sentences.push({
          key: p.lineGroupId || p.id,
          primaryPanel: p,
          panelIndices: [i],
        });
      }
    }

    // Group sentences into continuous FDX paragraphs by `paragraphId`
    const blocks: {
      key: string;
      scriptType: StoryboardPanel['scriptType'];
      character?: string;
      sentences: typeof sentences;
    }[] = [];
    for (const s of sentences) {
      const p = s.primaryPanel;
      const prev = blocks.length > 0 ? blocks[blocks.length - 1] : null;
      const sameParaById =
        Boolean(p.paragraphId) &&
        prev !== null &&
        prev.sentences[0].primaryPanel.paragraphId === p.paragraphId &&
        prev.scriptType === p.scriptType &&
        (prev.character || '') === (p.character || '');
      const sameDialogueFallback =
        !p.paragraphId &&
        prev !== null &&
        p.scriptType === 'dialogue' &&
        prev.scriptType === 'dialogue' &&
        (prev.character || '') === (p.character || '') &&
        !p.isFirstDialogueLine;

      if (sameParaById || sameDialogueFallback) {
        prev!.sentences.push(s);
      } else {
        blocks.push({
          key: p.paragraphId ? `${p.paragraphId}-${s.panelIndices[0]}` : s.key,
          scriptType: p.scriptType,
          character: p.character,
          sentences: [s],
        });
      }
    }
    return blocks;
  }, [panels, minIndex, maxIndex]);

  const activeBlockIndex = React.useMemo(() => {
    return teleprompterBlocks.findIndex((b) =>
      b.sentences.some((s) => s.panelIndices.includes(currentIndex))
    );
  }, [teleprompterBlocks, currentIndex]);

  const activeGroupKey = activeBlockIndex >= 0 ? teleprompterBlocks[activeBlockIndex].key : null;

  // Smoothly scroll the bottom screenplay teleprompter so the active line glides into the bright top-focus slot
  useEffect(() => {
    const container = teleprompterRef.current;
    const activeEl = activeGroupKey ? groupRefsMap.current.get(activeGroupKey) : null;
    if (!container || !activeEl) return;

    if (scrollAnimRef.current !== null) {
      cancelAnimationFrame(scrollAnimRef.current);
      scrollAnimRef.current = null;
    }

    const cRect = container.getBoundingClientRect();
    const elRect = activeEl.getBoundingClientRect();
    const absTop = elRect.top - cRect.top + container.scrollTop;
    const targetTop = Math.max(0, absTop - 22);
    const startTop = container.scrollTop;
    const delta = targetTop - startTop;
    if (Math.abs(delta) < 1) return;

    const duration = 420;
    const startTime = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      container.scrollTop = startTop + delta * ease;
      if (t < 1) {
        scrollAnimRef.current = requestAnimationFrame(step);
      } else {
        scrollAnimRef.current = null;
      }
    };
    scrollAnimRef.current = requestAnimationFrame(step);

    return () => {
      if (scrollAnimRef.current !== null) cancelAnimationFrame(scrollAnimRef.current);
    };
  }, [activeGroupKey]);

  // Voice Read-Along matcher: checks spoken words against the current panel's ending and the next 4 panels
  const matchSpokenTranscript = useCallback(
    (transcript: string) => {
      const now = performance.now();
      if (now - lastAdvanceTimeRef.current < 550) return;

      const spoken = tokenizeWords(transcript);
      if (spoken.length === 0) return;

      // Focus on the most recently spoken words
      const recentWords = spoken.slice(-10);
      const recentSet = new Set(recentWords);
      const currIdx = currentIndexRef.current;

      // 1. Check lookahead panels (next 1..4 panels) for a strong phrase match
      const maxLookahead = Math.min(maxIndex, currIdx + 4);
      for (let targetIdx = currIdx + 1; targetIdx <= maxLookahead; targetIdx++) {
        const candidate = panels[targetIdx];
        if (!candidate) continue;
        const matchText = getPanelMatchText(candidate);
        if (!matchText) continue;
        const keys = getKeyWords(matchText);
        if (keys.length === 0) continue;

        // Check how many leading/key words of this upcoming panel were just spoken
        const leadingKeys = keys.slice(0, Math.min(5, keys.length));
        let hits = 0;
        for (const kw of leadingKeys) {
          if (recentSet.has(kw)) hits++;
        }

        const neededHits = leadingKeys.length === 1 ? 1 : 2;
        if (hits >= neededHits) {
          lastAdvanceTimeRef.current = now;
          goToPanelInPitch(targetIdx);
          return;
        }
      }

      // 2. Check if the reader just finished the last distinctive words of the current panel
      if (currIdx < maxIndex) {
        const currPanel = panels[currIdx];
        const currText = currPanel ? getPanelMatchText(currPanel) : '';
        if (currText) {
          const currKeys = getKeyWords(currText);
          if (currKeys.length >= 2) {
            const tailKeys = currKeys.slice(-2);
            const lastSpoken = spoken.slice(-4);
            const lastSpokenSet = new Set(lastSpoken);
            if (tailKeys.every((w) => lastSpokenSet.has(w))) {
              lastAdvanceTimeRef.current = now;
              goToPanelInPitch(currIdx + 1);
            }
          }
        }
      }
    },
    [panels, maxIndex, goToPanelInPitch]
  );

  // Start / stop Offline Windows Speech (Electron) or Web Speech API (browser fallback)
  const stopListening = useCallback(() => {
    isListeningRef.current = false;
    setIsListening(false);
    setHeardSnippet('');
    if (offlineSpeechUnsubRef.current) {
      offlineSpeechUnsubRef.current();
      offlineSpeechUnsubRef.current = null;
    }
    if (window.scriptSketchAPI?.stopOfflineSpeech) {
      void window.scriptSketchAPI.stopOfflineSpeech();
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
  }, []);

  const startListening = useCallback(async () => {
    setIsPlaying(false);
    setMicStatus(null);

    // 1. Prefer 100% OFFLINE Windows Speech Recognition when running in Electron!
    if (window.scriptSketchAPI?.startOfflineSpeech && window.scriptSketchAPI?.onSpeechEvent) {
      isListeningRef.current = true;
      setIsListening(true);
      setMicStatus('Starting offline Windows mic...');

      // Send active script lines & short phrase chunks so the offline engine recognizes your script accurately!
      const phrases: string[] = [];
      for (let i = minIndex; i <= maxIndex; i++) {
        const txt = panels[i]?.text?.trim();
        if (!txt) continue;
        phrases.push(txt);
        const words = tokenizeWords(txt);
        if (words.length >= 3) {
          phrases.push(words.slice(0, 4).join(' '));
          phrases.push(words.slice(-4).join(' '));
        }
      }

      if (offlineSpeechUnsubRef.current) offlineSpeechUnsubRef.current();
      offlineSpeechUnsubRef.current = window.scriptSketchAPI.onSpeechEvent((ev) => {
        if (!isListeningRef.current) return;
        if (ev.type === 'ready') {
          setMicStatus(null);
        } else if ((ev.type === 'interim' || ev.type === 'final') && ev.text) {
          setMicStatus(null);
          setHeardSnippet(ev.text.slice(-64));
          matchSpokenTranscript(ev.text);
        } else if (ev.type === 'error' && ev.message) {
          setMicStatus(ev.message);
        }
      });

      const res = await window.scriptSketchAPI.startOfflineSpeech(phrases);
      if (!res.ok) {
        setMicStatus(res.error || 'Could not start offline speech engine.');
        stopListening();
      }
      return;
    }

    // 2. Browser fallback (Chrome / Safari / iOS)
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setMicStatus('Speech recognition is unavailable in this browser.');
      return;
    }

    isListeningRef.current = true;
    setIsListening(true);

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      let latestChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        latestChunk += ' ' + event.results[i][0].transcript;
      }
      const trimmed = latestChunk.trim();
      if (trimmed) {
        setHeardSnippet(trimmed.slice(-64));
        matchSpokenTranscript(trimmed);
      }
    };

    rec.onerror = (ev: { error: string }) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        setMicStatus('Microphone permission denied.');
        stopListening();
      } else if (ev.error === 'network') {
        setMicStatus('Browser speech service unavailable.');
      }
    };

    rec.onend = () => {
      if (isListeningRef.current) {
        try {
          rec.start();
        } catch {
          // ignore
        }
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setMicStatus('Could not start microphone.');
      stopListening();
    }
  }, [matchSpokenTranscript, stopListening, panels, minIndex, maxIndex]);

  // Clean up mic on unmount
  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  // Timed playback in Pitch Mode
  useEffect(() => {
    if (!isPlaying || !panel) return;
    const ms = Math.max(150, (panel.durationSeconds || 2.0) * 1000);
    const t = window.setTimeout(() => {
      if (currentIndex < maxIndex) {
        onSelectPanel(currentIndex + 1);
      } else {
        setIsPlaying(false);
      }
    }, ms);
    return () => window.clearTimeout(t);
  }, [isPlaying, panel, currentIndex, maxIndex, onSelectPanel]);

  // Detect entering a new scene in Pitch Mode and trigger the Slugline overlay:
  // fades in over 0.5s, then fades out over 2.0s at the top-left of the panel.
  useEffect(() => {
    let sceneSlugIdx = -1;
    for (let i = currentIndex; i >= 0; i--) {
      if (panels[i]?.scriptType === 'slugline') {
        sceneSlugIdx = i;
        break;
      }
    }
    if (sceneSlugIdx === -1) return;
    if (lastShownSceneSlugIdxRef.current === sceneSlugIdx) return;
    lastShownSceneSlugIdxRef.current = sceneSlugIdx;

    const slugText = panels[sceneSlugIdx].text;
    setSceneOverlay({ text: slugText, phase: 'start' });

    let fadeOutTimer: number | null = null;
    let hideTimer: number | null = null;
    const raf = requestAnimationFrame(() => {
      setSceneOverlay({ text: slugText, phase: 'in' });
      fadeOutTimer = window.setTimeout(() => {
        setSceneOverlay({ text: slugText, phase: 'out' });
        hideTimer = window.setTimeout(() => {
          setSceneOverlay({ text: '', phase: 'hidden' });
        }, 2050);
      }, 520);
    });

    return () => {
      cancelAnimationFrame(raf);
      if (fadeOutTimer !== null) window.clearTimeout(fadeOutTimer);
      if (hideTimer !== null) window.clearTimeout(hideTimer);
    };
  }, [currentIndex, panels]);

  // Keyboard navigation inside Pitch Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopListening();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (showStartBlackFrame) {
          setShowStartBlackFrame(false);
          panelEnteredAtRef.current = performance.now();
          return;
        }
        setIsPlaying(false);
        if (currentIndex < maxIndex) goToPanelInPitch(currentIndex + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setIsPlaying(false);
        if (currentIndex > minIndex) {
          goToPanelInPitch(currentIndex - 1);
        } else if (!showStartBlackFrame) {
          setShowStartBlackFrame(true);
        }
      } else if (e.code === 'Space' || e.key.toLowerCase() === 'p') {
        e.preventDefault();
        e.stopPropagation();
        if (isListeningRef.current) stopListening();
        setIsRecordingPace(false);
        if (showStartBlackFrame) {
          setShowStartBlackFrame(false);
          panelEnteredAtRef.current = performance.now();
          setIsPlaying(true);
          return;
        }
        setIsPlaying((v) => {
          if (!v && currentIndex >= maxIndex) {
            goToPanelInPitch(minIndex);
          }
          return !v;
        });
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        e.stopPropagation();
        if (isListeningRef.current) stopListening();
        else startListening();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        e.stopPropagation();
        setIsPlaying(false);
        panelEnteredAtRef.current = performance.now();
        setIsRecordingPace((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    currentIndex,
    minIndex,
    maxIndex,
    showStartBlackFrame,
    goToPanelInPitch,
    onClose,
    startListening,
    stopListening,
  ]);

  const revealControlsTemporarily = () => {
    setShowControls(true);
    if (hideCtrlTimerRef.current) window.clearTimeout(hideCtrlTimerRef.current);
    hideCtrlTimerRef.current = window.setTimeout(() => setShowControls(false), 2200);
  };

  useEffect(() => {
    hideCtrlTimerRef.current = window.setTimeout(() => setShowControls(false), 2600);
    return () => {
      if (hideCtrlTimerRef.current) window.clearTimeout(hideCtrlTimerRef.current);
    };
  }, []);

  if (!panel) return null;

  // Resolve opening Sequence / Scene title for the starting black slate frame
  const startSeqCode = panel.sequenceCode;
  let startSceneSlug = '';
  for (let i = currentIndex; i >= 0; i--) {
    if (panels[i]?.scriptType === 'slugline') {
      startSceneSlug = panels[i].text;
      break;
    }
  }
  if (!startSceneSlug) {
    startSceneSlug = panels[minIndex]?.text || 'PITCH';
  }

  // Render text with bold emphasis on the current panel's associated word range (or whole sentence if active)
  const renderSentenceWords = (
    fullText: string,
    isActiveSentence: boolean,
    highlightRange?: { startWord: number; endWord: number },
    baseBold = false
  ) => {
    if (!isActiveSentence) {
      return fullText;
    }
    if (!highlightRange) {
      return <span style={{ fontWeight: 700, opacity: 1 }}>{fullText}</span>;
    }
    const words = fullText.split(/\s+/);
    return words.map((word, wIdx) => {
      const inRange = wIdx >= highlightRange.startWord && wIdx <= highlightRange.endWord;
      return (
        <span
          key={wIdx}
          style={{
            fontWeight: inRange ? 700 : baseBold ? 600 : 400,
            opacity: inRange ? 1 : 0.45,
            transition: 'opacity 180ms ease',
            marginRight: 6,
            display: 'inline-block',
          }}
        >
          {word}
        </span>
      );
    });
  };

  return (
    <div
      onMouseMove={revealControlsTemporarily}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: '#000000',
        display: 'flex',
        flexDirection: 'column',
        userSelect: 'none',
      }}
    >
      {/* OPENING BLACK SEQUENCE TITLE CARD FRAME — click/tap or press Right/Down/Space to begin */}
      {showStartBlackFrame && (
        <div
          onClick={() => {
            setShowStartBlackFrame(false);
            panelEnteredAtRef.current = performance.now();
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 92,
            background: '#000000',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '40px 32px',
            textAlign: 'center',
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          <div
            className="font-script"
            style={{
              fontSize: 'clamp(40px, 7vw, 84px)',
              fontWeight: 700,
              color: '#f5f5f5',
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              lineHeight: 1.15,
              maxWidth: '88vw',
            }}
          >
            {startSeqCode ? `SEQ ${startSeqCode}` : startSceneSlug}
          </div>
          {startSeqCode && startSceneSlug && (
            <div
              className="font-script"
              style={{
                marginTop: 18,
                fontSize: 'clamp(15px, 2.2vw, 24px)',
                color: '#8c8c8c',
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                maxWidth: '78vw',
              }}
            >
              {startSceneSlug}
            </div>
          )}
          <div
            className="font-script"
            style={{
              position: 'fixed',
              bottom: 32,
              fontSize: 12,
              color: '#555555',
              letterSpacing: '0.05em',
            }}
          >
            Tap or press Right / Down / Space to begin
          </div>
        </div>
      )}

      {/* Subtle auto-hiding top-right Pitch controls (always visible when mic listening) */}
      <div
        style={{
          position: 'fixed',
          top: 14,
          right: 16,
          zIndex: 95,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          opacity: showControls || isListening || isRecordingPace ? 1 : 0,
          transition: 'opacity 260ms ease',
          pointerEvents: showControls || isListening || isRecordingPace ? 'auto' : 'none',
        }}
      >
        <span className="font-script" style={{ fontSize: 12, color: '#888888' }}>
          #{currentIndex + 1} / {maxIndex + 1} · {panel.durationSeconds.toFixed(1)}s
        </span>
        <button
          className={`ss-panel-bar ss-btn ${isRecordingPace ? 'ss-btn-danger' : ''}`}
          onClick={() => {
            setIsPlaying(false);
            panelEnteredAtRef.current = performance.now();
            setIsRecordingPace((v) => !v);
          }}
          title="Record Pace — save how long each panel is held as you pitch (R)"
        >
          <Circle
            size={12}
            color="#ef4444"
            fill={isRecordingPace ? '#ef4444' : 'transparent'}
          />
          {isRecordingPace ? 'Recording Pace' : 'Record Pace'}
        </button>
        <button
          className={`ss-panel-bar ss-btn ${isListening ? 'ss-btn-danger' : ''}`}
          onClick={() => (isListening ? stopListening() : startListening())}
          title="Read Along — advance panels automatically as you read aloud (M)"
        >
          {isListening ? <Mic size={14} /> : <MicOff size={14} />}
          {isListening ? 'Listening...' : 'Read Along'}
        </button>
        <button
          className="ss-panel-bar ss-btn"
          onClick={() => {
            if (isListening) stopListening();
            setIsPlaying((v) => !v);
          }}
          title="Play / Pause Timed Pitch (P)"
        >
          {isPlaying ? <Pause size={14} /> : <Play size={14} />}
          {isPlaying ? 'Pause' : 'Play'}
        </button>
        <button
          className="ss-panel-bar ss-btn"
          onClick={() => {
            stopListening();
            onClose();
          }}
          title="Exit Pitch Mode (Esc)"
        >
          <X size={15} /> Exit Pitch
        </button>
      </div>

      {/* Optional live mic feedback / status */}
      {(micStatus || (isListening && heardSnippet)) && (
        <div
          className="font-script"
          style={{
            position: 'fixed',
            top: 16,
            left: 18,
            zIndex: 95,
            fontSize: 11,
            color: micStatus ? '#f87171' : '#737373',
            maxWidth: 360,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            pointerEvents: 'none',
          }}
        >
          {micStatus || `Heard: "${heardSnippet}"`}
        </div>
      )}

      {/* Main pure-black stage holding the single crisp drawing */}
      <div
        ref={stageRef}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const clickedLeft = e.clientX < rect.left + rect.width * 0.3;
          setIsPlaying(false);
          if (clickedLeft) {
            if (currentIndex > minIndex) goToPanelInPitch(currentIndex - 1);
          } else {
            if (currentIndex < maxIndex) goToPanelInPitch(currentIndex + 1);
          }
        }}
        style={{
          flex: 1,
          minHeight: 0,
          background: '#000000',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          cursor: 'pointer',
        }}
      >
        <div style={{ position: 'relative', display: 'inline-block' }}>
          <canvas
            ref={canvasRef}
            style={{
              display: 'block',
              background: panel.bgColor || canvasBgColor,
              outline: isRecordingPace ? '3px solid #ef4444' : 'none',
            }}
          />

          {/* Scene-start Slugline overlay at top-left of the panel (2x size, 0.5s fade-in -> 2.0s fade-out) */}
          {sceneOverlay.phase !== 'hidden' && sceneOverlay.text && (
            <div
              className="font-script"
              style={{
                position: 'absolute',
                top: 18,
                left: 22,
                right: 22,
                pointerEvents: 'none',
                fontSize: 30,
                lineHeight: 1.2,
                fontWeight: 700,
                color: '#ffffff',
                textTransform: 'uppercase',
                letterSpacing: '0.03em',
                textShadow: '0 2px 12px rgba(0, 0, 0, 0.85), 0 1px 3px rgba(0, 0, 0, 0.95)',
                opacity: sceneOverlay.phase === 'in' ? 1 : 0,
                transition:
                  sceneOverlay.phase === 'in'
                    ? 'opacity 500ms ease-out'
                    : sceneOverlay.phase === 'out'
                    ? 'opacity 2000ms ease-in'
                    : 'none',
              }}
            >
              {sceneOverlay.text}
            </div>
          )}
        </div>

        {showControls && currentIndex > minIndex && (
          <button
            className="ss-panel-bar ss-btn"
            onClick={(e) => {
              e.stopPropagation();
              setIsPlaying(false);
              goToPanelInPitch(currentIndex - 1);
            }}
            style={{
              position: 'absolute',
              left: 18,
              top: '50%',
              transform: 'translateY(-50%)',
              borderRadius: '50%',
              width: 40,
              height: 40,
            }}
            title="Previous Panel (Left Arrow)"
          >
            <ChevronLeft size={22} />
          </button>
        )}
        {showControls && currentIndex < maxIndex && (
          <button
            className="ss-panel-bar ss-btn"
            onClick={(e) => {
              e.stopPropagation();
              setIsPlaying(false);
              goToPanelInPitch(currentIndex + 1);
            }}
            style={{
              position: 'absolute',
              right: 18,
              top: '50%',
              transform: 'translateY(-50%)',
              borderRadius: '50%',
              width: 40,
              height: 40,
            }}
            title="Next Panel (Right Arrow / Space)"
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>

      {/* Live-Scrolling Screenplay Teleprompter at Bottom of Screen */}
      <div
        ref={teleprompterRef}
        className="font-script"
        style={{
          height: 195,
          flexShrink: 0,
          background: '#000000',
          overflowY: 'auto',
          scrollbarWidth: 'none',
          padding: '18px 24px 120px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          // Soft top & bottom fade so upcoming screenplay lines dissolve smoothly
          WebkitMaskImage:
            'linear-gradient(to bottom, transparent 0%, #000 12%, #000 46%, rgba(0,0,0,0.42) 76%, transparent 100%)',
          maskImage:
            'linear-gradient(to bottom, transparent 0%, #000 12%, #000 46%, rgba(0,0,0,0.42) 76%, transparent 100%)',
        }}
      >
        <div style={{ width: 'min(60ch, 100%)' }}>
          {teleprompterBlocks.map((block, bIdx) => {
            const p = block.sentences[0].primaryPanel;
            const delta = activeBlockIndex >= 0 ? bIdx - activeBlockIndex : 0;
            const isCurrentBlock = delta === 0;
            const blockOpacity = isCurrentBlock
              ? 1
              : delta === 1
              ? 0.58
              : delta === 2
              ? 0.34
              : delta === 3
              ? 0.2
              : delta < 0
              ? 0.16
              : 0.12;

            const charColor = getCharacterColor(block.character, characterColors);
            const prevBlock = bIdx > 0 ? teleprompterBlocks[bIdx - 1] : null;
            const showCharHeader =
              block.scriptType === 'dialogue' &&
              block.character &&
              (p.isFirstDialogueLine ||
                !prevBlock ||
                prevBlock.scriptType !== 'dialogue' ||
                prevBlock.character !== block.character);

            const renderFlowingBlockSentences = (isDialogue = false, baseBold = false) =>
              block.sentences.map((sent, sIdx) => {
                const isActiveSentence = sent.panelIndices.includes(currentIndex);
                const activePanelHere = isActiveSentence ? panel : sent.primaryPanel;
                let textBody = sent.primaryPanel.text;
                let parenthetical: string | null = null;
                let parenWordOffset = 0;

                if (isDialogue) {
                  const m = textBody.match(/^(\([^)]+\))\s*(.*)$/);
                  if (m) {
                    parenthetical = m[1];
                    textBody = m[2];
                    parenWordOffset = m[1].trim().split(/\s+/).length;
                  }
                }

                const adjustedRange =
                  isActiveSentence && activePanelHere.highlightRange
                    ? {
                        startWord: Math.max(0, activePanelHere.highlightRange.startWord - parenWordOffset),
                        endWord: Math.max(0, activePanelHere.highlightRange.endWord - parenWordOffset),
                      }
                    : undefined;

                // Inside the active paragraph, dim non-active sentences slightly so the active sentence pops!
                const sentOpacity = !isCurrentBlock ? 1 : isActiveSentence ? 1 : 0.48;

                return (
                  <React.Fragment key={sent.key}>
                    {parenthetical && (
                      <span
                        style={{
                          display: 'block',
                          marginLeft: '17%',
                          width: '60%',
                          fontSize: 13.5,
                          lineHeight: 1.35,
                          color: '#a3a3a3',
                        }}
                      >
                        {parenthetical}
                      </span>
                    )}
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsPlaying(false);
                        goToPanelInPitch(sent.panelIndices[0]);
                      }}
                      style={{
                        opacity: sentOpacity,
                        transition: 'opacity 200ms ease',
                        cursor: 'pointer',
                      }}
                    >
                      {renderSentenceWords(textBody, isActiveSentence, adjustedRange, baseBold)}
                    </span>
                    {sIdx < block.sentences.length - 1 ? ' ' : ''}
                  </React.Fragment>
                );
              });

            return (
              <div
                key={block.key}
                ref={(node) => {
                  if (node) groupRefsMap.current.set(block.key, node);
                  else groupRefsMap.current.delete(block.key);
                }}
                style={{
                  opacity: blockOpacity,
                  transition: 'opacity 320ms ease',
                  paddingTop:
                    bIdx === 0 ? 4 : block.scriptType === 'slugline' ? 20 : 12,
                  paddingBottom: 2,
                }}
              >
                {block.scriptType === 'slugline' && (
                  <div
                    style={{
                      fontSize: 14.5,
                      lineHeight: 1.35,
                      fontWeight: 700,
                      color: isCurrentBlock ? '#fde047' : '#d4d4d4',
                      textTransform: 'uppercase',
                      textDecoration: 'underline',
                      textUnderlineOffset: '3px',
                      letterSpacing: '0.02em',
                    }}
                  >
                    {renderFlowingBlockSentences(false, true)}
                  </div>
                )}

                {block.scriptType === 'transition' && (
                  <div
                    style={{
                      fontSize: 14.5,
                      lineHeight: 1.35,
                      fontWeight: 700,
                      color: '#ffffff',
                      textAlign: 'right',
                      textTransform: 'uppercase',
                    }}
                  >
                    {renderFlowingBlockSentences(false, true)}
                  </div>
                )}

                {block.scriptType === 'action' && (
                  <div
                    style={{
                      fontSize: 15,
                      lineHeight: 1.42,
                      color: '#ffffff',
                    }}
                  >
                    {renderFlowingBlockSentences(false, false)}
                  </div>
                )}

                {block.scriptType === 'dialogue' && (
                  <div>
                    {showCharHeader && (
                      <div
                        style={{
                          marginLeft: '36.7%',
                          fontSize: 14.5,
                          lineHeight: 1.3,
                          fontWeight: 700,
                          color: charColor || '#ffffff',
                          textTransform: 'uppercase',
                        }}
                      >
                        {block.character}
                      </div>
                    )}
                    <div
                      style={{
                        marginLeft: '16.7%',
                        width: '58.3%',
                        fontSize: 15,
                        lineHeight: 1.4,
                        color: '#ffffff',
                      }}
                    >
                      {renderFlowingBlockSentences(true, false)}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
