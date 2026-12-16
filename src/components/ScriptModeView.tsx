import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Code2,
  Columns2,
  Eye,
  EyeOff,
  FilePlus,
  FileText,
  GripVertical,
  History,
  Layers,
  Link2,
  StickyNote,
  Pencil,
  Trash2,
  Unlink2,
  X,
} from 'lucide-react';
import {
  getCharacterColor,
  ParsedScriptLine,
  PressureCurve,
  ScriptChangeEntry,
  StoryboardPanel,
  ToolType,
  VectorElement,
} from '../types';
import { formatSequenceCode, parseScreenplay } from '../parsers/screenplayParser';
import { mergeRevisedScript, panelsToFountain } from '../parsers/scriptDiff';
import { PanelThumbnail } from './PanelThumbnail';
import { ScriptMarginSheet } from './ScriptMarginSheet';

export interface WorkingSectionRange {
  startIndex: number;
  endIndex: number;
}

interface SceneSpan {
  sceneIndex: number;
  startIndex: number;
  endIndex: number;
  slugline: string;
}

interface ParagraphBlock {
  key: string;
  scriptType: StoryboardPanel['scriptType'];
  character?: string;
  firstPanelIndex: number;
  lastPanelIndex: number;
  /** Distinct logical script lines (sentences) that flow together inside this single FDX paragraph with no hard return */
  sentences: ScriptLineGroup[];
  /** All panels across all sentences in this paragraph (for left-side stacked thumbnails) */
  allPanels: { panel: StoryboardPanel; index: number }[];
}

interface ScriptModeViewProps {
  panels: StoryboardPanel[];
  currentIndex: number;
  aspectRatio: number;
  characterColors: Record<string, string>;
  workingSection: WorkingSectionRange | null;
  onSetWorkingSection: (range: WorkingSectionRange | null) => void;
  onJumpToPanel: (index: number) => void;
  onUpdatePanelScript: (panelId: string, patch: { text: string; character?: string }) => void;
  onInsertSequenceMarker: (startPanelIndex: number, sequenceCode: string) => void;
  onRenameSequence: (
    oldCode: string,
    newCode: string,
    cascadeFuture: boolean,
    step: number
  ) => void;
  onMoveSequenceMarker: (sequenceCode: string, targetPanelIndex: number) => void;
  onGroupShot: (panelIndices: number[]) => void;
  onUngroupShot: (panelIndices: number[]) => void;
  onAddNote: (text: string, panelId?: string, panelIndexHint?: number, excerpt?: string) => void;
  scriptChanges: ScriptChangeEntry[];
  onClearChanges: () => void;
  onApplyScript: (parsedLines: ParsedScriptLine[], silent?: boolean) => void;
  /** 11x17 Script Margin Thumbnail drawing sheet mode (slides script left, drawable thumbs on right) */
  thumbSheetMode?: boolean;
  onToggleThumbSheetMode?: () => void;
  canvasBgColor?: string;
  paintBucketGapSensitivity?: number;
  activeLayer?: 'background' | 'character' | 'sketch';
  sketchLayerEnabled?: boolean;
  sketchLayerOpacity?: number;
  tool?: ToolType;
  color?: string;
  brushSize?: number;
  brushMinSize?: number;
  brushMaxSize?: number;
  smoothing?: number;
  fillOpacity?: number;
  pressureEnabled?: boolean;
  pressureCurve?: PressureCurve;
  gradientEndColor?: string | null;
  onBatchUpdatePanels?: (updates: { panelId: string; elements: VectorElement[] }[]) => void;
  onSelectPanel?: (index: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onClose: () => void;
}

interface ScriptLineGroup {
  primaryIndex: number;
  primaryPanel: StoryboardPanel;
  associatedPanels: { panel: StoryboardPanel; index: number }[];
}

export function computeSceneSpans(panels: StoryboardPanel[]): SceneSpan[] {
  if (panels.length === 0) return [];
  const starts: number[] = [];
  panels.forEach((p, idx) => {
    if (p.scriptType === 'slugline' || idx === 0) {
      if (starts.length === 0 || starts[starts.length - 1] !== idx) {
        starts.push(idx);
      }
    }
  });

  return starts.map((startIdx, sIdx) => {
    const endIdx = sIdx + 1 < starts.length ? starts[sIdx + 1] - 1 : panels.length - 1;
    return {
      sceneIndex: sIdx,
      startIndex: startIdx,
      endIndex: endIdx,
      slugline: panels[startIdx]?.text || `SCENE ${sIdx + 1}`,
    };
  });
}

export const ScriptModeView: React.FC<ScriptModeViewProps> = ({
  panels,
  currentIndex,
  aspectRatio,
  characterColors,
  workingSection,
  onSetWorkingSection,
  onJumpToPanel,
  onUpdatePanelScript,
  onInsertSequenceMarker,
  onRenameSequence,
  onMoveSequenceMarker,
  onGroupShot,
  onUngroupShot,
  onAddNote,
  scriptChanges,
  onClearChanges,
  onApplyScript,
  thumbSheetMode = false,
  onToggleThumbSheetMode,
  canvasBgColor,
  paintBucketGapSensitivity = 4,
  activeLayer = 'character',
  sketchLayerEnabled = false,
  sketchLayerOpacity = 0.35,
  tool = 'pen',
  color = '#141414',
  brushSize = 4,
  brushMinSize,
  brushMaxSize,
  smoothing = 0.35,
  fillOpacity = 0.85,
  pressureEnabled = true,
  pressureCurve,
  gradientEndColor = null,
  onBatchUpdatePanels,
  onSelectPanel,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  onClose,
}) => {
  const [viewMode, setViewMode] = useState<'formatted' | 'edit'>('formatted');
  const [showThumbs, setShowThumbs] = useState<boolean>(false);
  const [draftText, setDraftText] = useState<string>(() => panelsToFountain(panels));
  const rawBaselineRef = useRef<string>(panelsToFountain(panels));
  const [showChangesPanel, setShowChangesPanel] = useState<boolean>(false);
  const [selectedLineIndices, setSelectedLineIndices] = useState<Set<number>>(new Set());
  const [lastSelectedBlockIdx, setLastSelectedBlockIdx] = useState<number | null>(null);
  const [hoveredRightGutterBlock, setHoveredRightGutterBlock] = useState<number | null>(null);
  const [activeCaretPanelIdx, setActiveCaretPanelIdx] = useState<number | null>(null);
  const [showSeqPopover, setShowSeqPopover] = useState<boolean>(false);
  const [seqMarkerInput, setSeqMarkerInput] = useState<string>('');
  const [renamingSeqCode, setRenamingSeqCode] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [renameCascade, setRenameCascade] = useState<boolean>(true);
  const [renameStep, setRenameStep] = useState<number>(10);
  const [draggingSeqCode, setDraggingSeqCode] = useState<string | null>(null);
  const [dropBlockPanelIdx, setDropBlockPanelIdx] = useState<number | null>(null);
  const [hoveredSeqBannerKey, setHoveredSeqBannerKey] = useState<string | null>(null);
  const [isRailHovered, setIsRailHovered] = useState<boolean>(false);
  const [selectedThumbIndices, setSelectedThumbIndices] = useState<Set<number>>(new Set());
  const lastThumbClickRef = useRef<number | null>(null);

  const shotNumberById = useMemo(() => {
    const map = new Map<string, number>();
    let count = 0;
    for (const p of panels) {
      if (p.shotId && !map.has(p.shotId)) {
        count++;
        map.set(p.shotId, count);
      }
    }
    return map;
  }, [panels]);

  const selectedThumbArray = useMemo(
    () => Array.from(selectedThumbIndices).sort((a, b) => a - b),
    [selectedThumbIndices]
  );
  const canGroupSelectedThumbs = selectedThumbArray.length >= 2;
  const canUngroupSelectedThumbs = selectedThumbArray.some((i) => Boolean(panels[i]?.shotId));

  const handleThumbSelectClick = (panelIdx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastThumbClickRef.current !== null) {
      const lo = Math.min(lastThumbClickRef.current, panelIdx);
      const hi = Math.max(lastThumbClickRef.current, panelIdx);
      const next = new Set(selectedThumbIndices);
      for (let i = lo; i <= hi; i++) next.add(i);
      setSelectedThumbIndices(next);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedThumbIndices);
      if (next.has(panelIdx)) next.delete(panelIdx);
      else next.add(panelIdx);
      setSelectedThumbIndices(next);
      lastThumbClickRef.current = panelIdx;
    } else {
      setSelectedThumbIndices(new Set([panelIdx]));
      lastThumbClickRef.current = panelIdx;
    }
  };
  const [showNotePopover, setShowNotePopover] = useState<boolean>(false);
  const [noteTitleDraft, setNoteTitleDraft] = useState<string>('');
  const [noteBodyDraft, setNoteBodyDraft] = useState<string>('');
  const [noteContext, setNoteContext] = useState<{
    panelId?: string;
    panelIndex?: number;
    excerpt?: string;
  }>({});

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const snippetInputRef = useRef<HTMLInputElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const lineRefsMap = useRef<Map<number, HTMLDivElement>>(new Map());
  const hasFramedInitialWorkAreaRef = useRef(false);
  const draggingHandleRef = useRef<'start' | 'end' | 'band' | null>(null);
  const bandDragOffsetRef = useRef<{ grabScene: number; startScene: number; endScene: number } | null>(null);

  const scenes = useMemo(() => computeSceneSpans(panels), [panels]);
  const totalScenes = Math.max(1, scenes.length);

  // Default to 3 adjacent scenes on open if no working section is set and there are > 3 scenes
  useEffect(() => {
    if (!workingSection && scenes.length > 3) {
      onSetWorkingSection({
        startIndex: scenes[0].startIndex,
        endIndex: scenes[2].endIndex,
      });
    }
  }, [workingSection, scenes, onSetWorkingSection]);

  // Resolve current active scene start/end indices snapped to scene headings
  const { activeStartScene, activeEndScene, activeStart, activeEnd } = useMemo(() => {
    if (scenes.length === 0) {
      return { activeStartScene: 0, activeEndScene: 0, activeStart: 0, activeEnd: 0 };
    }
    if (!workingSection) {
      const defEnd = Math.min(scenes.length - 1, 2);
      return {
        activeStartScene: 0,
        activeEndScene: scenes.length <= 3 ? scenes.length - 1 : defEnd,
        activeStart: scenes[0].startIndex,
        activeEnd: scenes[scenes.length <= 3 ? scenes.length - 1 : defEnd].endIndex,
      };
    }
    let sScene = 0;
    let eScene = scenes.length - 1;
    for (let i = 0; i < scenes.length; i++) {
      if (workingSection.startIndex >= scenes[i].startIndex && workingSection.startIndex <= scenes[i].endIndex) {
        sScene = i;
      }
      if (workingSection.endIndex >= scenes[i].startIndex && workingSection.endIndex <= scenes[i].endIndex) {
        eScene = i;
      }
    }
    if (eScene < sScene) eScene = sScene;
    return {
      activeStartScene: sScene,
      activeEndScene: eScene,
      activeStart: scenes[sScene].startIndex,
      activeEnd: scenes[eScene].endIndex,
    };
  }, [scenes, workingSection]);

  // Always begin framed to the front of the active Working Area, and auto-scroll whenever it changes!
  useEffect(() => {
    if (viewMode !== 'formatted') return;
    const raf = requestAnimationFrame(() => {
      const targetEl = lineRefsMap.current.get(activeStart);
      if (targetEl) {
        targetEl.scrollIntoView({
          behavior: hasFramedInitialWorkAreaRef.current ? 'smooth' : 'auto',
          block: 'start',
        });
        hasFramedInitialWorkAreaRef.current = true;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeStart, viewMode]);

  const commitSceneRange = (startScene: number, endScene: number) => {
    if (scenes.length === 0) return;
    const s = Math.max(0, Math.min(startScene, scenes.length - 1));
    const e = Math.max(s, Math.min(endScene, scenes.length - 1));
    onSetWorkingSection({
      startIndex: scenes[s].startIndex,
      endIndex: scenes[e].endIndex,
    });
  };

  // PageUp / PageDown nudges the scene working selection backward / forward in Screenplay Mode!
  useEffect(() => {
    if (viewMode !== 'formatted' || scenes.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'PageDown') {
        e.preventDefault();
        e.stopPropagation();
        const span = activeEndScene - activeStartScene;
        const nextStart = Math.min(scenes.length - 1 - span, activeStartScene + 1);
        const nextEnd = nextStart + span;
        commitSceneRange(nextStart, nextEnd);
        lineRefsMap.current
          .get(scenes[nextStart].startIndex)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        const span = activeEndScene - activeStartScene;
        const nextStart = Math.max(0, activeStartScene - 1);
        const nextEnd = nextStart + span;
        commitSceneRange(nextStart, nextEnd);
        lineRefsMap.current
          .get(scenes[nextStart].startIndex)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [viewMode, scenes, activeStartScene, activeEndScene]);

  // Group panels by script line: panels sharing the same `lineGroupId` OR blank extra panels
  // added after a line stack vertically together on the left side of that script line!
  const lineGroups = useMemo<ScriptLineGroup[]>(() => {
    const groups: ScriptLineGroup[] = [];
    for (let i = 0; i < panels.length; i++) {
      const p = panels[i];
      const prevGroup = groups.length > 0 ? groups[groups.length - 1] : null;
      const sameLineGroup =
        Boolean(p.lineGroupId) &&
        prevGroup !== null &&
        prevGroup.primaryPanel.lineGroupId === p.lineGroupId;
      const isBlankExtra = p.scriptType === 'action' && !p.text.trim() && prevGroup !== null;
      if (sameLineGroup || isBlankExtra) {
        prevGroup!.associatedPanels.push({ panel: p, index: i });
      } else {
        groups.push({
          primaryIndex: i,
          primaryPanel: p,
          associatedPanels: [{ panel: p, index: i }],
        });
      }
    }
    return groups;
  }, [panels]);

  // Group consecutive sentences that belong to the SAME Final Draft / Fountain paragraph block
  // so Script Mode renders authentic FDX blocks with zero artificial returns!
  const paragraphBlocks = useMemo<ParagraphBlock[]>(() => {
    const blocks: ParagraphBlock[] = [];
    for (const group of lineGroups) {
      const p = group.primaryPanel;
      const prev = blocks.length > 0 ? blocks[blocks.length - 1] : null;
      const sameParaById =
        Boolean(p.paragraphId) &&
        prev !== null &&
        prev.sentences[0].primaryPanel.paragraphId === p.paragraphId &&
        prev.scriptType === p.scriptType &&
        (prev.character || '') === (p.character || '');
      // Fallback for legacy saved files without paragraphId: keep continuation lines of one dialogue speech together
      const sameDialogueSpeechFallback =
        !p.paragraphId &&
        prev !== null &&
        p.scriptType === 'dialogue' &&
        prev.scriptType === 'dialogue' &&
        (prev.character || '') === (p.character || '') &&
        !p.isFirstDialogueLine;

      if (sameParaById || sameDialogueSpeechFallback) {
        prev!.sentences.push(group);
        prev!.lastPanelIndex = group.associatedPanels[group.associatedPanels.length - 1].index;
        prev!.allPanels.push(...group.associatedPanels);
      } else {
        blocks.push({
          key: p.paragraphId ? `${p.paragraphId}-${group.primaryIndex}` : p.id,
          scriptType: p.scriptType,
          character: p.character,
          firstPanelIndex: group.primaryIndex,
          lastPanelIndex: group.associatedPanels[group.associatedPanels.length - 1].index,
          sentences: [group],
          allPanels: [...group.associatedPanels],
        });
      }
    }
    return blocks;
  }, [lineGroups]);
  // Live preview of how edits / moves / pastes will map onto existing drawings
  const livePreview = useMemo(() => {
    const parsed = parseScreenplay(draftText, 'script.fountain');
    const merged = mergeRevisedScript(panels, parsed.lines);
    return { parsedLines: parsed.lines, stats: merged.stats };
  }, [draftText, panels]);

  const insertSnippetText = (rawContent: string, fileName: string) => {
    let snippetFountain = rawContent;
    const lower = fileName.toLowerCase();
    if (
      lower.endsWith('.fdx') ||
      rawContent.trimStart().startsWith('<?xml') ||
      rawContent.trimStart().startsWith('<FinalDraft')
    ) {
      const parsed = parseScreenplay(rawContent, fileName);
      const tempPanels: StoryboardPanel[] = parsed.lines.map((l, idx) => ({
        id: `tmp-${idx}`,
        ...l,
        elements: [],
        durationSeconds: 2.0,
      }));
      snippetFountain = panelsToFountain(tempPanels).trim();
    } else {
      snippetFountain = rawContent.trim();
    }

    setViewMode('edit');
    const ta = textareaRef.current;
    if (!ta) {
      setDraftText((prev) => `${prev}\n\n${snippetFountain}\n`);
      return;
    }

    const start = ta.selectionStart ?? draftText.length;
    const end = ta.selectionEnd ?? draftText.length;
    const before = draftText.slice(0, start);
    const after = draftText.slice(end);
    const padBefore =
      before.length > 0 && !before.endsWith('\n\n')
        ? before.endsWith('\n')
          ? '\n'
          : '\n\n'
        : '';
    const padAfter =
      after.length > 0 && !after.startsWith('\n\n')
        ? after.startsWith('\n')
          ? '\n'
          : '\n\n'
        : '';
    const nextText = `${before}${padBefore}${snippetFountain}${padAfter}${after}`;
    setDraftText(nextText);

    const newCursor = (before + padBefore + snippetFountain).length;
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(newCursor, newCursor);
    });
  };

  const handleImportSnippet = async () => {
    if (window.scriptSketchAPI?.isElectron) {
      const res = await window.scriptSketchAPI.openScript();
      if (res) insertSnippetText(res.content, res.fileName);
    } else {
      snippetInputRef.current?.click();
    }
  };

  const railPointerDownYRef = useRef<number | null>(null);
  const railDraggedRef = useRef(false);

  const clientYToPanelIndex = (clientY: number): number => {
    const rail = railRef.current;
    if (!rail || panels.length <= 1) return 0;
    const rect = rail.getBoundingClientRect();
    const frac = Math.max(0, Math.min(0.9999, (clientY - rect.top) / Math.max(1, rect.height)));
    return Math.floor(frac * panels.length);
  };

  const scrollToNearestLine = (panelIdx: number, block: ScrollLogicalPosition = 'start') => {
    for (let i = Math.min(panelIdx, panels.length - 1); i >= 0; i--) {
      const el = lineRefsMap.current.get(i);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block });
        return;
      }
    }
  };

  // Map Y position on the right-side rail proportionally by panel count (matching the colored stripes 1-to-1!)
  const clientYToSceneIndex = (clientY: number): number => {
    const rail = railRef.current;
    if (!rail || scenes.length <= 1) return 0;
    const panelIdx = clientYToPanelIndex(clientY);
    for (let i = 0; i < scenes.length; i++) {
      if (panelIdx >= scenes[i].startIndex && panelIdx <= scenes[i].endIndex) {
        return i;
      }
    }
    return scenes.length - 1;
  };

  const handleRailPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = draggingHandleRef.current;
    if (!mode) return;
    e.stopPropagation();
    if (!railDraggedRef.current) {
      if (Math.abs(e.clientY - (railPointerDownYRef.current ?? e.clientY)) < 4) return;
      railDraggedRef.current = true;
    }
    const sIdx = clientYToSceneIndex(e.clientY);
    if (mode === 'start') {
      commitSceneRange(Math.min(sIdx, activeEndScene), activeEndScene);
    } else if (mode === 'end') {
      commitSceneRange(activeStartScene, Math.max(sIdx, activeStartScene));
    } else if (mode === 'band' && bandDragOffsetRef.current) {
      const { grabScene, startScene, endScene } = bandDragOffsetRef.current;
      const span = endScene - startScene;
      const delta = sIdx - grabScene;
      const nextStart = Math.max(0, Math.min(totalScenes - 1 - span, startScene + delta));
      commitSceneRange(nextStart, nextStart + span);
    }
  };

  const handleRailPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = draggingHandleRef.current;
    const wasDrag = railDraggedRef.current;
    draggingHandleRef.current = null;
    bandDragOffsetRef.current = null;
    railPointerDownYRef.current = null;
    railDraggedRef.current = false;

    if (mode && !wasDrag && scenes.length > 0) {
      if (mode === 'start') {
        scrollToNearestLine(scenes[activeStartScene].startIndex, 'start');
      } else if (mode === 'end') {
        scrollToNearestLine(scenes[activeEndScene].endIndex, 'end');
      } else if (mode === 'band') {
        scrollToNearestLine(clientYToPanelIndex(e.clientY), 'start');
      }
    }
  };

  const commitRawDraftIfChanged = (silent = false) => {
    if (draftText !== rawBaselineRef.current) {
      onApplyScript(livePreview.parsedLines, silent);
      rawBaselineRef.current = draftText;
      return true;
    }
    return false;
  };

  // Auto-commit pending Raw edits if the user switches to Draw/Grid/Outline/Pitch mode from the top bar
  const latestRawCommitRef = useRef({ viewMode, draftText, parsedLines: livePreview.parsedLines, onApplyScript });
  latestRawCommitRef.current = { viewMode, draftText, parsedLines: livePreview.parsedLines, onApplyScript };
  useEffect(() => {
    return () => {
      const curr = latestRawCommitRef.current;
      if (curr.viewMode === 'edit' && curr.draftText !== rawBaselineRef.current) {
        curr.onApplyScript(curr.parsedLines, true);
        rawBaselineRef.current = curr.draftText;
      }
    };
  }, []);

  // Exact panel-proportional Working Section highlight bounds (matches the colored Scene & SEQ stripes 1-to-1!)
  const totalPanelCount = Math.max(1, panels.length);
  const topPct = (activeStart / totalPanelCount) * 100;
  const bottomPct = ((activeEnd + 1) / totalPanelCount) * 100;

  return (
    <div
      style={{
        position: 'fixed',
        top: 52,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 44,
        background: '#141414',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <input
        ref={snippetInputRef}
        type="file"
        accept=".fountain,.fdx,.pdf,.txt"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          f.text().then((txt) => insertSnippetText(txt, f.name));
          e.target.value = '';
        }}
      />

      {/* Live Diff Strip ONLY when editing raw text */}
      {viewMode === 'edit' && (
        <div
          className="font-script"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 18,
            padding: '6px 16px',
            background: '#181818',
            borderBottom: '1px solid rgba(255,255,255,0.07)',
            fontSize: 11,
            color: '#b5b5b5',
            flexWrap: 'wrap',
          }}
        >
          <span>
            Total Panels: <strong>{livePreview.parsedLines.length}</strong>
          </span>
          <span style={{ color: '#4ade80' }}>
            Matched (drawings preserved): <strong>{livePreview.stats.matched}</strong>
          </span>
          <span style={{ color: '#e5e5e5' }}>
            New Blank Lines: <strong>{livePreview.stats.added}</strong>
          </span>
          <span style={{ color: livePreview.stats.movedToScrap > 0 ? '#facc15' : '#8c8c8c' }}>
            To Scrap Bin: <strong>{livePreview.stats.movedToScrap}</strong>
          </span>
        </div>
      )}

      {/* 11×17 SCRIPT MARGIN THUMBNAIL DRAWING SHEET MODE */}
      {thumbSheetMode && viewMode === 'formatted' && onBatchUpdatePanels && onToggleThumbSheetMode ? (
        <ScriptMarginSheet
          panels={panels}
          paragraphBlocks={paragraphBlocks}
          currentIndex={currentIndex}
          aspectRatio={aspectRatio}
          characterColors={characterColors}
          activeStart={activeStart}
          activeEnd={activeEnd}
          shotNumberById={shotNumberById}
          canvasBgColor={canvasBgColor}
          paintBucketGapSensitivity={paintBucketGapSensitivity}
          activeLayer={activeLayer}
          sketchLayerEnabled={sketchLayerEnabled}
          sketchLayerOpacity={sketchLayerOpacity}
          tool={tool}
          color={color}
          brushSize={brushSize}
          brushMinSize={brushMinSize}
          brushMaxSize={brushMaxSize}
          smoothing={smoothing}
          fillOpacity={fillOpacity}
          pressureEnabled={pressureEnabled}
          pressureCurve={pressureCurve}
          gradientEndColor={gradientEndColor}
          onBatchUpdatePanels={onBatchUpdatePanels}
          onSelectPanel={onSelectPanel || onJumpToPanel}
          onJumpToPanel={onJumpToPanel}
          onUndo={onUndo || (() => {})}
          onRedo={onRedo || (() => {})}
          canUndo={canUndo}
          canRedo={canRedo}
          onExitSheetMode={onToggleThumbSheetMode}
          onClose={onClose}
        />
      ) : (
      /* Main Body: Left Vertical Script Tool Bar + Formatted Screenplay + Dual-Stripe Scene/SEQ Rail */
      <div
        style={{
          flex: 1,
          display: 'flex',
          gap: 14,
          overflow: 'hidden',
          padding: '12px 14px',
        }}
      >
        {/* LEFT VERTICAL SCRIPT MODE TOOL BAR (mode-specific tools live here!) */}
        <div
          className="ss-panel-bar"
          style={{
            width: 196,
            flexShrink: 0,
            borderRadius: 10,
            padding: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            overflowY: 'auto',
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: '#e5e5e5', marginBottom: 2 }}>
            Script Tools
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              background: '#141414',
              borderRadius: 7,
              padding: 2,
              border: '1px solid rgba(255,255,255,0.08)',
              gap: 2,
            }}
          >
            <button
              className={`ss-btn ${viewMode === 'formatted' ? 'ss-btn-active' : ''}`}
              style={{ justifyContent: 'center', padding: '4px 5px', fontSize: 11 }}
              onClick={() => {
                if (viewMode === 'edit') {
                  commitRawDraftIfChanged();
                }
                setViewMode('formatted');
              }}
            >
              <FileText size={11} /> Page
            </button>
            <button
              className={`ss-btn ${viewMode === 'edit' ? 'ss-btn-active' : ''}`}
              style={{ justifyContent: 'center', padding: '4px 5px', fontSize: 11 }}
              onClick={() => {
                const fresh = panelsToFountain(panels);
                rawBaselineRef.current = fresh;
                setDraftText(fresh);
                setViewMode('edit');
              }}
            >
              <Code2 size={11} /> Raw
            </button>
          </div>

          {viewMode === 'formatted' && (
            <>
              {onToggleThumbSheetMode && (
                <button
                  className={`ss-btn ${thumbSheetMode ? 'ss-btn-active' : ''}`}
                  style={{ justifyContent: 'flex-start', fontSize: 11.5 }}
                  onClick={onToggleThumbSheetMode}
                  title="Slide script to the left and draw directly on 11×17 right-margin thumbnails aligned with each line"
                >
                  <Columns2 size={13} />
                  11×17 Margin Thumbs
                </button>
              )}
              <button
                className={`ss-btn ${showThumbs ? 'ss-btn-active' : ''}`}
                style={{ justifyContent: 'flex-start', fontSize: 11.5 }}
                onClick={() => setShowThumbs((v) => !v)}
              >
                {showThumbs ? <Eye size={13} /> : <EyeOff size={13} />}
                {showThumbs ? 'Hide Thumbs' : 'Show Thumbs'}
              </button>
            </>
          )}

          {/* Insert Sequence Marker (+ SEQ) */}
          <button
            className={`ss-btn ${showSeqPopover ? 'ss-btn-active' : ''}`}
            style={{ justifyContent: 'flex-start', fontSize: 11.5 }}
            onClick={() => {
              let maxNum = 0;
              for (const p of panels) {
                if (p.sequenceCode) {
                  const n = parseInt(p.sequenceCode.replace(/\D/g, ''), 10);
                  if (!Number.isNaN(n) && n > maxNum) maxNum = n;
                }
              }
              const suggested = formatSequenceCode(
                maxNum === 0 ? 10 : Math.floor(maxNum / 10) * 10 + 10
              );
              setSeqMarkerInput(suggested);
              setShowSeqPopover((v) => !v);
            }}
          >
            <Layers size={13} /> Insert SEQ Marker
          </button>

          {showSeqPopover && (
            <div
              style={{
                background: '#1c1c1c',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 7,
                padding: 7,
                display: 'flex',
                gap: 5,
                alignItems: 'center',
              }}
            >
              <input
                className="ss-input font-script"
                value={seqMarkerInput}
                onChange={(e) => setSeqMarkerInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const code = formatSequenceCode(seqMarkerInput.trim() || '0010');
                    if (viewMode === 'edit') {
                      insertSnippetText(`SEQ ${code}`, 'seq.fountain');
                    } else {
                      const targetIdx =
                        selectedLineIndices.size > 0
                          ? Math.min(...Array.from(selectedLineIndices))
                          : activeCaretPanelIdx ?? activeStart;
                      onInsertSequenceMarker(targetIdx, code);
                    }
                    setShowSeqPopover(false);
                  } else if (e.key === 'Escape') {
                    setShowSeqPopover(false);
                  }
                }}
                placeholder="0010"
                maxLength={8}
                autoFocus
                style={{ width: 68, padding: '3px 5px', fontSize: 11.5, textAlign: 'center' }}
              />
              <button
                className="ss-btn ss-btn-active"
                style={{ flex: 1, justifyContent: 'center', padding: '3px 6px', fontSize: 11 }}
                onClick={() => {
                  const code = formatSequenceCode(seqMarkerInput.trim() || '0010');
                  if (viewMode === 'edit') {
                    insertSnippetText(`SEQ ${code}`, 'seq.fountain');
                  } else {
                    const targetIdx =
                      selectedLineIndices.size > 0
                        ? Math.min(...Array.from(selectedLineIndices))
                        : activeCaretPanelIdx ?? activeStart;
                    onInsertSequenceMarker(targetIdx, code);
                  }
                  setShowSeqPopover(false);
                }}
              >
                Insert
              </button>
            </div>
          )}

          {/* Add Note to active line or highlighted text */}
          <button
            className={`ss-btn ${showNotePopover ? 'ss-btn-active' : ''}`}
            style={{ justifyContent: 'flex-start', fontSize: 11.5 }}
            onMouseDown={(e) => {
              e.preventDefault();
              const selText = window.getSelection()?.toString().trim() || '';
              const targetIdx =
                selectedLineIndices.size > 0
                  ? Math.min(...Array.from(selectedLineIndices))
                  : activeCaretPanelIdx ?? activeStart;
              const p = panels[targetIdx];
              setNoteContext({
                panelId: p?.id,
                panelIndex: targetIdx,
                excerpt: selText || p?.text?.slice(0, 72) || undefined,
              });
              setShowNotePopover((v) => !v);
            }}
          >
            <StickyNote size={13} /> Add Note
          </button>

          {showNotePopover && (
            <div
              style={{
                background: '#1c1c1c',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 7,
                padding: 7,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 10, color: '#999999' }}>
                Panel #{(noteContext.panelIndex ?? 0) + 1}
              </div>
              <input
                type="text"
                className="ss-input"
                value={noteTitleDraft}
                onChange={(e) => setNoteTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  const combined =
                    noteTitleDraft.trim() && noteBodyDraft.trim()
                      ? `${noteTitleDraft.trim()}\n${noteBodyDraft.trim()}`
                      : noteTitleDraft.trim() || noteBodyDraft.trim();
                  if (e.key === 'Enter' && combined) {
                    e.preventDefault();
                    onAddNote(
                      combined,
                      noteContext.panelId,
                      noteContext.panelIndex,
                      noteContext.excerpt
                    );
                    setNoteTitleDraft('');
                    setNoteBodyDraft('');
                    setShowNotePopover(false);
                  } else if (e.key === 'Escape') {
                    setShowNotePopover(false);
                  }
                }}
                autoFocus
                style={{ fontSize: 11.5, fontWeight: 600, padding: '4px 6px' }}
              />
              <textarea
                className="ss-input"
                value={noteBodyDraft}
                onChange={(e) => setNoteBodyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setShowNotePopover(false);
                }}
                rows={3}
                style={{ fontSize: 11, padding: '4px 6px', resize: 'vertical' }}
              />
              <button
                className="ss-btn ss-btn-active"
                style={{ justifyContent: 'center', fontSize: 11 }}
                disabled={!noteTitleDraft.trim() && !noteBodyDraft.trim()}
                onClick={() => {
                  const combined =
                    noteTitleDraft.trim() && noteBodyDraft.trim()
                      ? `${noteTitleDraft.trim()}\n${noteBodyDraft.trim()}`
                      : noteTitleDraft.trim() || noteBodyDraft.trim();
                  if (!combined) return;
                  onAddNote(
                    combined,
                    noteContext.panelId,
                    noteContext.panelIndex,
                    noteContext.excerpt
                  );
                  setNoteTitleDraft('');
                  setNoteBodyDraft('');
                  setShowNotePopover(false);
                }}
              >
                Save Note
              </button>
            </div>
          )}

          {scenes.length > 1 && (
            <button
              className="ss-btn"
              style={{ justifyContent: 'flex-start', fontSize: 11.5 }}
              onClick={() => commitSceneRange(0, scenes.length - 1)}
            >
              All Scenes
            </button>
          )}

          <button
            className="ss-btn"
            style={{ justifyContent: 'flex-start', fontSize: 11.5 }}
            onClick={handleImportSnippet}
          >
            <FilePlus size={13} /> Import Snippet...
          </button>

          <button
            className={`ss-btn ${showChangesPanel ? 'ss-btn-active' : ''}`}
            style={{ justifyContent: 'flex-start', fontSize: 11.5 }}
            onClick={() => setShowChangesPanel((v) => !v)}
          >
            <History size={13} /> Changes
            {scriptChanges.length > 0 && (
              <span
                style={{
                  marginLeft: 'auto',
                  background: '#facc15',
                  color: '#141414',
                  borderRadius: 99,
                  padding: '0 5px',
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                {scriptChanges.length}
              </span>
            )}
          </button>

          {/* Contextual Thumbnail Shot Grouping Controls */}
          {viewMode === 'formatted' && selectedThumbIndices.size > 0 && (
            <div
              style={{
                borderTop: '1px solid rgba(255,255,255,0.08)',
                paddingTop: 8,
                marginTop: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <span className="font-script" style={{ fontSize: 10.5, color: '#cccccc' }}>
                {selectedThumbIndices.size} thumb{selectedThumbIndices.size === 1 ? '' : 's'} selected
              </span>
              <button
                className="ss-btn ss-btn-active"
                style={{ justifyContent: 'center', fontSize: 11 }}
                disabled={!canGroupSelectedThumbs}
                onClick={() => {
                  onGroupShot(selectedThumbArray);
                  setSelectedThumbIndices(new Set());
                }}
              >
                <Link2 size={11} /> Group Shot
              </button>
              {canUngroupSelectedThumbs && (
                <button
                  className="ss-btn"
                  style={{ justifyContent: 'center', fontSize: 11 }}
                  onClick={() => {
                    onUngroupShot(selectedThumbArray);
                    setSelectedThumbIndices(new Set());
                  }}
                >
                  <Unlink2 size={11} /> Ungroup
                </button>
              )}
              <button
                className="ss-btn"
                style={{ justifyContent: 'center', fontSize: 10.5 }}
                onClick={() => setSelectedThumbIndices(new Set())}
              >
                <X size={11} /> Clear
              </button>
            </div>
          )}

          {/* Contextual Right-Side Line Selection Controls */}
          {viewMode === 'formatted' && selectedLineIndices.size > 0 && (
            <div
              style={{
                borderTop: '1px solid rgba(255,255,255,0.08)',
                paddingTop: 8,
                marginTop: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <span className="font-script" style={{ fontSize: 10.5, color: '#7dd3fc' }}>
                {selectedLineIndices.size} line{selectedLineIndices.size === 1 ? '' : 's'} selected
              </span>
              <button
                className="ss-btn"
                style={{ justifyContent: 'center', fontSize: 11 }}
                onClick={() => {
                  const sorted = Array.from(selectedLineIndices).sort((a, b) => a - b);
                  const text = sorted
                    .map((i) => panels[i]?.text || '')
                    .filter(Boolean)
                    .join('\n');
                  if (text && navigator.clipboard) {
                    navigator.clipboard.writeText(text).catch(() => {});
                  }
                }}
              >
                Copy Lines
              </button>
              <button
                className="ss-btn ss-btn-active"
                style={{ justifyContent: 'center', fontSize: 11 }}
                onClick={() => {
                  const first = Math.min(...Array.from(selectedLineIndices));
                  onJumpToPanel(first);
                  onClose();
                }}
              >
                Open Panel
              </button>
              <button
                className="ss-btn"
                style={{ justifyContent: 'center', fontSize: 10.5 }}
                onClick={() => {
                  setSelectedLineIndices(new Set());
                  setLastSelectedBlockIdx(null);
                }}
              >
                <X size={11} /> Clear
              </button>
            </div>
          )}
        </div>

        <div style={{ flex: 1, display: 'flex', justifyContent: 'center', minWidth: 0, overflow: 'hidden' }}>
        {viewMode === 'formatted' ? (
          <div
            style={{
              flex: '1 1 720px',
              maxWidth: showThumbs ? 920 : 820,
              height: '100%',
              overflowY: 'auto',
              background: '#181818',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: 10,
              padding: '24px 0',
            }}
          >
            {paragraphBlocks.map((block, bIdx) => {
              const idx = block.firstPanelIndex;
              const panel = block.sentences[0].primaryPanel;
              const prevBlock = bIdx > 0 ? paragraphBlocks[bIdx - 1] : null;
              const inWorkingSection =
                block.lastPanelIndex >= activeStart && block.firstPanelIndex <= activeEnd;
              const hasAnyDrawing = block.allPanels.some((ap) => ap.panel.elements.length > 0);
              const charColor = getCharacterColor(block.character, characterColors);

              const showCharHeader =
                block.scriptType === 'dialogue' &&
                block.character &&
                (panel.isFirstDialogueLine ||
                  !prevBlock ||
                  prevBlock.scriptType !== 'dialogue' ||
                  prevBlock.character !== block.character);

              // Check if any sentence in this block is selected (via right-side gutter)
              const isBlockSelected = block.sentences.some((s) =>
                selectedLineIndices.has(s.primaryIndex)
              );

              const handleRightGutterClick = (e: React.MouseEvent) => {
                e.stopPropagation();
                if (e.shiftKey && lastSelectedBlockIdx !== null) {
                  const lo = Math.min(lastSelectedBlockIdx, bIdx);
                  const hi = Math.max(lastSelectedBlockIdx, bIdx);
                  const next = new Set<number>(selectedLineIndices);
                  for (let bi = lo; bi <= hi; bi++) {
                    paragraphBlocks[bi].sentences.forEach((s) => next.add(s.primaryIndex));
                  }
                  setSelectedLineIndices(next);
                } else if (e.ctrlKey || e.metaKey) {
                  const next = new Set<number>(selectedLineIndices);
                  const allSelected = block.sentences.every((s) => next.has(s.primaryIndex));
                  block.sentences.forEach((s) => {
                    if (allSelected) next.delete(s.primaryIndex);
                    else next.add(s.primaryIndex);
                  });
                  setSelectedLineIndices(next);
                  setLastSelectedBlockIdx(bIdx);
                } else {
                  const next = new Set<number>();
                  block.sentences.forEach((s) => next.add(s.primaryIndex));
                  setSelectedLineIndices(next);
                  setLastSelectedBlockIdx(bIdx);
                }
              };

              // Render each sentence inline as directly editable word-processor text (no hard returns!)
              const renderFlowingSentences = (isDialogue = false) =>
                block.sentences.map((sent, sIdx) => {
                  let textToShow = sent.primaryPanel.text;
                  let parenthetical: string | null = null;
                  if (isDialogue) {
                    const m = textToShow.match(/^(\([^)]+\))\s*(.*)$/);
                    if (m) {
                      parenthetical = m[1];
                      textToShow = m[2];
                    }
                  }
                  const commitText = (rawEdited: string) => {
                    const cleaned = rawEdited.replace(/\r?\n/g, ' ').trim();
                    const fullNext = parenthetical
                      ? `${parenthetical} ${cleaned}`.trim()
                      : cleaned;
                    if (fullNext !== sent.primaryPanel.text) {
                      onUpdatePanelScript(sent.primaryPanel.id, { text: fullNext });
                    }
                  };
                  return (
                    <React.Fragment key={`${sent.primaryPanel.id}-${sent.primaryPanel.text}`}>
                      {parenthetical && (
                        <span
                          style={{
                            display: 'block',
                            marginLeft: '17%',
                            width: '60%',
                            fontSize: 13,
                            lineHeight: 1.35,
                            color: '#a3a3a3',
                          }}
                        >
                          {parenthetical}
                        </span>
                      )}
                      <span
                        contentEditable
                        suppressContentEditableWarning
                        spellCheck
                        data-panel-editable="true"
                        onFocus={() => {
                          setActiveCaretPanelIdx(sent.primaryIndex);
                          if (selectedLineIndices.size > 0) {
                            setSelectedLineIndices(new Set());
                          }
                        }}
                        onBlur={(e) => {
                          commitText(e.currentTarget.textContent || '');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            commitText(e.currentTarget.textContent || '');
                            // Move focus to the next editable sentence like a word processor
                            const allEditables = Array.from(
                              document.querySelectorAll<HTMLElement>('[data-panel-editable="true"]')
                            );
                            const myIdx = allEditables.indexOf(e.currentTarget);
                            if (myIdx >= 0 && myIdx + 1 < allEditables.length) {
                              allEditables[myIdx + 1].focus();
                            } else {
                              e.currentTarget.blur();
                            }
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.currentTarget.textContent = textToShow;
                            e.currentTarget.blur();
                          }
                        }}
                        style={{
                          borderRadius: 3,
                          cursor: 'text',
                          outline: 'none',
                          caretColor: '#ffffff',
                          background:
                            !allBlockUpdated &&
                            (sent.primaryPanel.revisionStatus === 'new' ||
                              sent.primaryPanel.revisionStatus === 'updated')
                              ? 'rgba(56, 189, 248, 0.28)'
                              : undefined,
                          padding:
                            !allBlockUpdated &&
                            (sent.primaryPanel.revisionStatus === 'new' ||
                              sent.primaryPanel.revisionStatus === 'updated')
                              ? '0 3px'
                              : undefined,
                        }}
                      >
                        {textToShow}
                      </span>
                      {sIdx < block.sentences.length - 1 ? ' ' : ''}
                    </React.Fragment>
                  );
                });

              // Exact Final Draft vertical block spacing (1 blank line between blocks, 2 before sluglines)
              const blockTopPad =
                bIdx === 0
                  ? 10
                  : block.scriptType === 'slugline'
                  ? 26
                  : 14;

              const showSequenceBanner =
                Boolean(panel.sequenceCode) &&
                (!prevBlock ||
                  prevBlock.sentences[0].primaryPanel.sequenceCode !== panel.sequenceCode);
              const seqCode = panel.sequenceCode;
              const seqBannerHasChanges = Boolean(
                showSequenceBanner &&
                  seqCode &&
                  panels.some(
                    (p) =>
                      p.sequenceCode === seqCode &&
                      (p.revisionStatus === 'new' || p.revisionStatus === 'updated')
                  )
              );
              const isDropTargetBlock = dropBlockPanelIdx === idx && draggingSeqCode !== null;
              const hasRevisionUpdate = block.allPanels.some(
                (ap) => ap.panel.revisionStatus === 'new' || ap.panel.revisionStatus === 'updated'
              );
              const allBlockUpdated =
                block.allPanels.length > 0 &&
                block.allPanels.every(
                  (ap) => ap.panel.revisionStatus === 'new' || ap.panel.revisionStatus === 'updated'
                );

              const currentSceneForBlock = scenes.findIndex(
                (s) => idx >= s.startIndex && idx <= s.endIndex
              );

              return (
                <React.Fragment key={block.key}>
                  {showSequenceBanner && seqCode && (
                    <div
                      onMouseEnter={() => setHoveredSeqBannerKey(block.key)}
                      onMouseLeave={() =>
                        setHoveredSeqBannerKey((prev) => (prev === block.key ? null : prev))
                      }
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        // Double-clicking a Sequence sets that entire Sequence as the active Working Area!
                        const firstIdx = panels.findIndex((p) => p.sequenceCode === seqCode);
                        let lastIdx = firstIdx;
                        for (let i = firstIdx; i < panels.length; i++) {
                          if (panels[i].sequenceCode === seqCode) lastIdx = i;
                        }
                        if (firstIdx >= 0) {
                          onSetWorkingSection({ startIndex: firstIdx, endIndex: lastIdx });
                        }
                      }}
                      className="font-script"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        padding: '10px 44px 4px 18px',
                        background: seqBannerHasChanges
                          ? inWorkingSection
                            ? 'rgba(56, 189, 248, 0.22)'
                            : 'rgba(56, 189, 248, 0.14)'
                          : inWorkingSection
                          ? '#262626'
                          : '#181818',
                        boxShadow: seqBannerHasChanges ? 'inset 4px 0 0 #38bdf8' : 'none',
                      }}
                      title={`SEQ ${seqCode} — Double-click to set as active Working Area • Hover for move/rename tools`}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          draggable
                          onDragStart={(e) => {
                            setDraggingSeqCode(seqCode);
                            e.dataTransfer.setData('text/plain', seqCode);
                            e.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragEnd={() => {
                            setDraggingSeqCode(null);
                            setDropBlockPanelIdx(null);
                          }}
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            letterSpacing: '0.06em',
                            color: '#141414',
                            background: '#d4d4d4',
                            padding: '1px 9px 1px 6px',
                            borderRadius: 99,
                            cursor: 'grab',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                          title="Drag onto any script line to move • Double-click to set as active Working Area"
                        >
                          <GripVertical size={11} />
                          SEQ {seqCode}
                        </span>
                        <div style={{ flex: 1, height: 1, background: 'rgba(255,255,255,0.14)' }} />
                        {/* Sequence move & rename tools ONLY appear on hover (or while renaming) */}
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            opacity:
                              hoveredSeqBannerKey === block.key || renamingSeqCode === seqCode
                                ? 1
                                : 0,
                            pointerEvents:
                              hoveredSeqBannerKey === block.key || renamingSeqCode === seqCode
                                ? 'auto'
                                : 'none',
                            transition: 'opacity 150ms ease',
                          }}
                        >
                          <button
                            className="ss-btn"
                            style={{ padding: '1px 5px', fontSize: 10 }}
                            disabled={currentSceneForBlock <= 0}
                            onClick={() => {
                              if (currentSceneForBlock > 0) {
                                onMoveSequenceMarker(
                                  seqCode,
                                  scenes[currentSceneForBlock - 1].startIndex
                                );
                              }
                            }}
                            title="Move Sequence marker up to previous scene"
                          >
                            <ArrowUp size={11} />
                          </button>
                          <button
                            className="ss-btn"
                            style={{ padding: '1px 5px', fontSize: 10 }}
                            disabled={
                              currentSceneForBlock < 0 || currentSceneForBlock >= scenes.length - 1
                            }
                            onClick={() => {
                              if (
                                currentSceneForBlock >= 0 &&
                                currentSceneForBlock < scenes.length - 1
                              ) {
                                onMoveSequenceMarker(
                                  seqCode,
                                  scenes[currentSceneForBlock + 1].startIndex
                                );
                              }
                            }}
                            title="Move Sequence marker down to next scene"
                          >
                            <ArrowDown size={11} />
                          </button>
                          <button
                            className={`ss-btn ${renamingSeqCode === seqCode ? 'ss-btn-active' : ''}`}
                            style={{ padding: '1px 6px', fontSize: 10 }}
                            onClick={() => {
                              if (renamingSeqCode === seqCode) {
                                setRenamingSeqCode(null);
                              } else {
                                setRenamingSeqCode(seqCode);
                                setRenameDraft(seqCode);
                              }
                            }}
                            title="Rename Sequence (with optional sequential rename of future sequences)"
                          >
                            <Pencil size={10} /> Rename
                          </button>
                        </div>
                      </div>

                      {renamingSeqCode === seqCode && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                            padding: '6px 10px',
                            borderRadius: 8,
                            background: '#1e1e1e',
                            border: '1px solid rgba(255,255,255,0.12)',
                            fontSize: 11,
                          }}
                        >
                          <span style={{ color: '#bdbdbd' }}>New SEQ:</span>
                          <input
                            className="ss-input font-script"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                onRenameSequence(
                                  seqCode,
                                  formatSequenceCode(renameDraft.trim() || seqCode),
                                  renameCascade,
                                  renameStep
                                );
                                setRenamingSeqCode(null);
                              } else if (e.key === 'Escape') {
                                setRenamingSeqCode(null);
                              }
                            }}
                            autoFocus
                            maxLength={8}
                            style={{ width: 64, padding: '2px 6px', fontSize: 11, textAlign: 'center' }}
                          />
                          <label
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              cursor: 'pointer',
                              color: '#d4d4d4',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={renameCascade}
                              onChange={(e) => setRenameCascade(e.target.checked)}
                            />
                            Cascade following sequences
                          </label>
                          {renameCascade && (
                            <select
                              className="ss-select font-script"
                              value={renameStep}
                              onChange={(e) => setRenameStep(Number(e.target.value))}
                              style={{ fontSize: 10.5, padding: '2px 5px' }}
                            >
                              <option value={10}>+10</option>
                              <option value={100}>+100</option>
                              <option value={1}>+1</option>
                            </select>
                          )}
                          <button
                            className="ss-btn ss-btn-active"
                            style={{ padding: '2px 8px', fontSize: 10.5 }}
                            onClick={() => {
                              onRenameSequence(
                                seqCode,
                                formatSequenceCode(renameDraft.trim() || seqCode),
                                renameCascade,
                                renameStep
                              );
                              setRenamingSeqCode(null);
                            }}
                          >
                            <Check size={11} /> Apply
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                <div
                  ref={(node) => {
                    if (node) lineRefsMap.current.set(idx, node);
                    else lineRefsMap.current.delete(idx);
                  }}
                  onDragOver={(e) => {
                    if (!draggingSeqCode) return;
                    e.preventDefault();
                    setDropBlockPanelIdx(idx);
                  }}
                  onDragLeave={() => {
                    setDropBlockPanelIdx((prev) => (prev === idx ? null : prev));
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const code = draggingSeqCode || e.dataTransfer.getData('text/plain');
                    if (code) {
                      onMoveSequenceMarker(code, idx);
                    }
                    setDraggingSeqCode(null);
                    setDropBlockPanelIdx(null);
                  }}
                  className="font-script"
                  style={{
                    display: 'flex',
                    alignItems: 'stretch',
                    gap: showThumbs ? 18 : 12,
                    paddingTop: blockTopPad,
                    paddingBottom: 2,
                    paddingLeft: 18,
                    paddingRight: 0,
                    cursor: 'default',
                    background: isDropTargetBlock
                      ? 'rgba(250, 204, 21, 0.14)'
                      : isBlockSelected
                      ? 'rgba(56, 189, 248, 0.28)'
                      : allBlockUpdated
                      ? inWorkingSection
                        ? 'rgba(56, 189, 248, 0.22)'
                        : 'rgba(56, 189, 248, 0.14)'
                      : hasRevisionUpdate
                      ? inWorkingSection
                        ? 'rgba(56, 189, 248, 0.10)'
                        : 'rgba(56, 189, 248, 0.06)'
                      : inWorkingSection
                      ? '#262626'
                      : '#181818',
                    borderTop: isDropTargetBlock ? '2px dashed #fde047' : 'none',
                    boxShadow: isBlockSelected
                      ? 'inset 3px 0 0 #38bdf8'
                      : hasRevisionUpdate
                      ? 'inset 4px 0 0 #38bdf8'
                      : 'none',
                    opacity: inWorkingSection || isBlockSelected ? 1 : 0.55,
                    transition: 'background 140ms ease, opacity 140ms ease',
                  }}
                >
                  {/* Left gutter: Panel # + Optional Stacked Thumbnails (only loaded for Working Section!) */}
                  <div
                    style={{
                      width: showThumbs ? 116 : 36,
                      flexShrink: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                      alignItems: 'flex-start',
                      paddingTop: 2,
                    }}
                  >
                    {showThumbs && inWorkingSection ? (
                      block.allPanels.map((ap) => {
                        const isCurrentThumb = ap.index === currentIndex;
                        const isThumbSelected = selectedThumbIndices.has(ap.index);
                        const shotNum = ap.panel.shotId
                          ? shotNumberById.get(ap.panel.shotId)
                          : undefined;
                        return (
                          <div
                            key={ap.panel.id}
                            onClick={(e) => handleThumbSelectClick(ap.index, e)}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              onJumpToPanel(ap.index);
                              onClose();
                            }}
                            style={{
                              width: 114,
                              padding: shotNum !== undefined ? 4 : 0,
                              borderRadius: 6,
                              background: shotNum !== undefined ? '#808080' : 'transparent',
                              cursor: 'pointer',
                              transition: 'transform 100ms ease',
                            }}
                            title={`Panel #${ap.index + 1}${shotNum !== undefined ? ` · SH${String(shotNum).padStart(2, '0')}` : ''} — Click to select (Shift+Click range to Group Shot), Double-click to draw`}
                          >
                            <div
                              style={{
                                width: '100%',
                                background: '#0e0e0e',
                                borderRadius: 4,
                                overflow: 'hidden',
                                border: isThumbSelected
                                  ? '2px solid #ffffff'
                                  : isCurrentThumb
                                  ? '2px solid #fde047'
                                  : ap.panel.elements.length > 0
                                  ? '1px solid rgba(255,255,255,0.22)'
                                  : '1px solid rgba(255,255,255,0.08)',
                                boxShadow: isCurrentThumb
                                  ? '0 0 0 2px rgba(253, 224, 71, 0.28)'
                                  : isThumbSelected
                                  ? '0 0 0 2px rgba(255, 255, 255, 0.25)'
                                  : 'none',
                              }}
                            >
                              <PanelThumbnail
                                elements={ap.panel.elements}
                                backgroundElements={ap.panel.backgroundElements}
                                aspectRatio={aspectRatio}
                                width={180}
                              />
                              <div
                                style={{
                                  fontSize: 8.5,
                                  color: isCurrentThumb ? '#fde047' : '#a3a3a3',
                                  fontWeight: isCurrentThumb ? 700 : 400,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  padding: '1px 4px',
                                  background: isCurrentThumb ? '#262626' : '#141414',
                                }}
                              >
                                <span>
                                  {shotNum !== undefined
                                    ? `SH${String(shotNum).padStart(2, '0')}`
                                    : isCurrentThumb
                                    ? '●'
                                    : ''}
                                </span>
                                <span>#{ap.index + 1}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <span
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onJumpToPanel(idx);
                          onClose();
                        }}
                        style={{
                          fontSize: 9.5,
                          color: hasAnyDrawing ? '#cccccc' : '#666666',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          cursor: 'pointer',
                          userSelect: 'none',
                          padding: '1px 3px',
                          borderRadius: 4,
                        }}
                        title={`Panel #${idx + 1} — double-click to open in Drawing Mode`}
                      >
                        <span
                          style={{
                            width: 5,
                            height: 5,
                            borderRadius: '50%',
                            background: hasAnyDrawing ? '#4ade80' : 'transparent',
                            border: hasAnyDrawing ? 'none' : '1px solid #555555',
                          }}
                        />
                        {idx + 1}
                      </span>
                    )}
                  </div>

                  {/* Right column: Authentic Final Draft 6.0" Courier Page Margins */}
                  <div style={{ flex: 1, minWidth: 0, maxWidth: '60ch' }}>
                    {block.scriptType === 'slugline' && (
                      <div
                        style={{
                          fontSize: 13.5,
                          lineHeight: 1.35,
                          fontWeight: 700,
                          color: '#fde047',
                          letterSpacing: '0.02em',
                          textTransform: 'uppercase',
                          textDecoration: 'underline',
                          textUnderlineOffset: '3px',
                        }}
                      >
                        {renderFlowingSentences(false)}
                      </div>
                    )}

                    {block.scriptType === 'transition' && (
                      <div
                        style={{
                          fontSize: 13.5,
                          lineHeight: 1.35,
                          fontWeight: 700,
                          color: '#d4d4d4',
                          textAlign: 'right',
                          textTransform: 'uppercase',
                        }}
                      >
                        {renderFlowingSentences(false)}
                      </div>
                    )}

                    {block.scriptType === 'action' && (
                      <div style={{ fontSize: 13.5, lineHeight: 1.4, color: '#ebebeb' }}>
                        {renderFlowingSentences(false)}
                      </div>
                    )}

                    {block.scriptType === 'dialogue' && (
                      <div>
                        {showCharHeader && (
                          <div
                            contentEditable
                            suppressContentEditableWarning
                            spellCheck={false}
                            onBlur={(e) => {
                              const nextChar = (e.currentTarget.textContent || '')
                                .replace(/\r?\n/g, '')
                                .trim()
                                .toUpperCase();
                              if (nextChar && nextChar !== block.character) {
                                block.sentences.forEach((s) => {
                                  onUpdatePanelScript(s.primaryPanel.id, {
                                    text: s.primaryPanel.text,
                                    character: nextChar,
                                  });
                                });
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                e.currentTarget.blur();
                              }
                            }}
                            style={{
                              marginLeft: '36.7%',
                              fontSize: 13.5,
                              lineHeight: 1.3,
                              fontWeight: 700,
                              color: charColor || '#ebebeb',
                              textTransform: 'uppercase',
                              cursor: 'text',
                              outline: 'none',
                            }}
                          >
                            {block.character}
                          </div>
                        )}
                        <div
                          style={{
                            marginLeft: '16.7%',
                            width: '58.3%',
                            fontSize: 13.5,
                            lineHeight: 1.38,
                            color: '#f0f0f0',
                          }}
                        >
                          {renderFlowingSentences(true)}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* RIGHT-SIDE LINE SELECTION GUTTER — ONLY place to select entire lines! */}
                  <div
                    onClick={handleRightGutterClick}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onJumpToPanel(idx);
                      onClose();
                    }}
                    onMouseEnter={() => setHoveredRightGutterBlock(bIdx)}
                    onMouseLeave={() =>
                      setHoveredRightGutterBlock((prev) => (prev === bIdx ? null : prev))
                    }
                    style={{
                      width: 44,
                      flexShrink: 0,
                      marginLeft: 'auto',
                      cursor: 'pointer',
                      userSelect: 'none',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderLeft: isBlockSelected
                        ? '2px solid #38bdf8'
                        : hoveredRightGutterBlock === bIdx
                        ? '2px solid rgba(255,255,255,0.32)'
                        : '2px solid transparent',
                      background: isBlockSelected
                        ? 'rgba(56, 189, 248, 0.16)'
                        : hoveredRightGutterBlock === bIdx
                        ? 'rgba(255, 255, 255, 0.06)'
                        : 'transparent',
                      transition: 'background 100ms ease, border-color 100ms ease',
                    }}
                    title="Click right margin to select entire line (Shift+Click range, Double-click to open panel)"
                  >
                    <span
                      style={{
                        fontSize: 10,
                        color: isBlockSelected
                          ? '#7dd3fc'
                          : hoveredRightGutterBlock === bIdx
                          ? '#b5b5b5'
                          : 'transparent',
                        fontWeight: 700,
                      }}
                    >
                      {isBlockSelected ? '●' : '‹'}
                    </span>
                  </div>
                </div>
                </React.Fragment>
              );
            })}
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            className="font-script"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyUp={(e) => {
              if (e.key === 'Enter') {
                commitRawDraftIfChanged(true);
              }
            }}
            onBlur={() => {
              commitRawDraftIfChanged(true);
            }}
            spellCheck={false}
            style={{
              flex: '1 1 640px',
              maxWidth: 820,
              height: '100%',
              resize: 'none',
              background: '#1d1d1d',
              color: '#efefef',
              border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: 10,
              padding: '22px 28px',
              fontSize: 14,
              lineHeight: 1.6,
              outline: 'none',
              overflowY: 'auto',
            }}
          />
        )}
        </div>

        {/* RIGHT-SIDE COLORED SEQUENCE/SCENE RAIL + WORKING SECTION HANDLES
            Hovering reveals Sequence markers on LEFT and Scene markers on RIGHT (all clickable!) */}
        <div
          onMouseEnter={() => setIsRailHovered(true)}
          onMouseLeave={() => setIsRailHovered(false)}
          style={{
            width: 84,
            flexShrink: 0,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
            userSelect: 'none',
            position: 'relative',
            zIndex: 30,
          }}
        >
          <span className="font-script" style={{ fontSize: 9.5, color: '#fde047', fontWeight: 700 }}>
            SC{String(activeStartScene + 1).padStart(2, '0')}
          </span>

          <div
            ref={railRef}
            onClick={(e) => {
              if (panels.length === 0) return;
              scrollToNearestLine(clientYToPanelIndex(e.clientY), 'start');
            }}
            onPointerMove={handleRailPointerMove}
            onPointerUp={handleRailPointerUp}
            onPointerCancel={handleRailPointerUp}
            style={{
              position: 'relative',
              flex: 1,
              width: 28,
              background: '#191919',
              border: '1px solid rgba(255,255,255,0.14)',
              borderRadius: 12,
              touchAction: 'none',
            }}
            title="Hover for clickable Sequences (left) & Scenes (right) • Drag handles for Working Section"
          >
            {/* Colored Proportional Bar inside the rail: Left half = Sequences, Right half = Scenes */}
            {(() => {
              const totalP = Math.max(1, panels.length);
              const seqColors = ['#facc15', '#38bdf8', '#4ade80', '#f472b6', '#c084fc', '#fb923c', '#2dd4bf', '#fb7185'];
              const sceneColors = ['#38bdf8', '#facc15', '#4ade80', '#f472b6', '#c084fc', '#fb923c', '#2dd4bf', '#fb7185'];
              const seqColorMap = new Map<string, string>();
              let seqRuns: { code?: string; startIdx: number; count: number; color: string }[] = [];
              for (let i = 0; i < panels.length; i++) {
                const c = panels[i].sequenceCode;
                const prev = seqRuns.length > 0 ? seqRuns[seqRuns.length - 1] : null;
                if (prev && prev.code === c) {
                  prev.count++;
                } else {
                  let col = '#555555';
                  if (c) {
                    if (!seqColorMap.has(c)) {
                      seqColorMap.set(c, seqColors[seqColorMap.size % seqColors.length]);
                    }
                    col = seqColorMap.get(c)!;
                  }
                  seqRuns.push({ code: c, startIdx: i, count: 1, color: col });
                }
              }

              return (
                <>
                  {/* Inner dual-stripe colored bar */}
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: 11,
                      overflow: 'hidden',
                      display: 'flex',
                    }}
                  >
                    {/* Left half: Sequence colors (click to jump, double-click to set as active Working Section!) */}
                    <div style={{ width: '50%', height: '100%', display: 'flex', flexDirection: 'column' }}>
                      {seqRuns.map((r, ri) => (
                        <div
                          key={`rail-seq-${ri}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            lineRefsMap.current
                              .get(r.startIdx)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onSetWorkingSection({
                              startIndex: r.startIdx,
                              endIndex: r.startIdx + r.count - 1,
                            });
                            lineRefsMap.current
                              .get(r.startIdx)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          style={{
                            width: '100%',
                            height: `${(r.count / totalP) * 100}%`,
                            background: r.color,
                            opacity: 0.72,
                            cursor: 'pointer',
                          }}
                          title={
                            r.code
                              ? `SEQ ${r.code} — Click to jump • Double-click to set as Working Section`
                              : 'Unassigned — Double-click to set as Working Section'
                          }
                        />
                      ))}
                    </div>
                    {/* Right half: Scene colors (click to jump, double-click to set as active Working Section!) */}
                    <div style={{ width: '50%', height: '100%', display: 'flex', flexDirection: 'column' }}>
                      {scenes.map((sc, sIdx) => {
                        const count = sc.endIndex - sc.startIndex + 1;
                        return (
                          <div
                            key={`rail-sc-${sc.startIndex}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              lineRefsMap.current
                                .get(sc.startIndex)
                                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              commitSceneRange(sIdx, sIdx);
                              lineRefsMap.current
                                .get(sc.startIndex)
                                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            style={{
                              width: '100%',
                              height: `${(count / totalP) * 100}%`,
                              background: sceneColors[sIdx % sceneColors.length],
                              opacity: 0.72,
                              borderBottom: '1px solid rgba(0,0,0,0.45)',
                              cursor: 'pointer',
                            }}
                            title={`SC ${String(sIdx + 1).padStart(2, '0')}: ${sc.slugline} — Click to jump • Double-click to set as Working Section`}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Hover LEFT labels: Sequence markers (click to jump, double-click to set Working Section!) */}
                  <div
                    style={{
                      position: 'absolute',
                      right: 'calc(100% + 8px)',
                      top: 0,
                      bottom: 0,
                      width: 92,
                      opacity: isRailHovered ? 1 : 0,
                      pointerEvents: isRailHovered ? 'auto' : 'none',
                      transition: 'opacity 180ms ease',
                      zIndex: 40,
                    }}
                  >
                    {seqRuns
                      .filter((r) => Boolean(r.code))
                      .map((r, ri) => (
                        <button
                          key={`rail-seq-lbl-${ri}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            lineRefsMap.current
                              .get(r.startIdx)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onSetWorkingSection({
                              startIndex: r.startIdx,
                              endIndex: r.startIdx + r.count - 1,
                            });
                            lineRefsMap.current
                              .get(r.startIdx)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          className="font-script"
                          style={{
                            position: 'absolute',
                            right: 0,
                            top: `${Math.min(95, (r.startIdx / totalP) * 100)}%`,
                            transform: 'translateY(-35%)',
                            background: '#1d1d1d',
                            border: `1.5px solid ${r.color}`,
                            color: '#f5f5f5',
                            fontSize: 9.5,
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: 5,
                            whiteSpace: 'nowrap',
                            cursor: 'pointer',
                            boxShadow: '0 3px 10px rgba(0,0,0,0.65)',
                          }}
                          title={`SEQ ${r.code} — Click to jump • Double-click to set as active Working Section`}
                        >
                          SEQ {r.code}
                        </button>
                      ))}
                  </div>

                  {/* Hover RIGHT labels: Scene markers (click to jump, double-click to set Working Section!) */}
                  <div
                    style={{
                      position: 'absolute',
                      left: 'calc(100% + 8px)',
                      top: 0,
                      bottom: 0,
                      width: 66,
                      opacity: isRailHovered ? 1 : 0,
                      pointerEvents: isRailHovered ? 'auto' : 'none',
                      transition: 'opacity 180ms ease',
                      zIndex: 40,
                    }}
                  >
                    {scenes.map((sc, sIdx) => {
                      const topPctScene = (sc.startIndex / totalP) * 100;
                      const col = sceneColors[sIdx % sceneColors.length];
                      return (
                        <button
                          key={`rail-sc-lbl-${sc.startIndex}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            lineRefsMap.current
                              .get(sc.startIndex)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            commitSceneRange(sIdx, sIdx);
                            lineRefsMap.current
                              .get(sc.startIndex)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }}
                          className="font-script"
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: `${Math.min(95, topPctScene)}%`,
                            transform: 'translateY(-35%)',
                            background: '#1d1d1d',
                            border: `1.5px solid ${col}`,
                            color: '#f0f0f0',
                            fontSize: 9.5,
                            fontWeight: 700,
                            padding: '1px 5px',
                            borderRadius: 5,
                            whiteSpace: 'nowrap',
                            cursor: 'pointer',
                            boxShadow: '0 3px 10px rgba(0,0,0,0.65)',
                          }}
                          title={`SC ${String(sIdx + 1).padStart(2, '0')}: ${sc.slugline} — Click to jump • Double-click to set as active Working Section`}
                        >
                          SC {String(sIdx + 1).padStart(2, '0')}
                        </button>
                      );
                    })}
                  </div>
                </>
              );
            })()}

            {/* Lighter active Working Section band (draggable as a whole, click jumps to clicked spot!) */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                draggingHandleRef.current = 'band';
                railPointerDownYRef.current = e.clientY;
                railDraggedRef.current = false;
                bandDragOffsetRef.current = {
                  grabScene: clientYToSceneIndex(e.clientY),
                  startScene: activeStartScene,
                  endScene: activeEndScene,
                };
              }}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: 1,
                right: 1,
                top: `${topPct}%`,
                height: `${Math.max(3, bottomPct - topPct)}%`,
                background: 'rgba(255, 255, 255, 0.24)',
                border: '1.5px solid rgba(255,255,255,0.85)',
                borderRadius: 6,
                cursor: 'grab',
                zIndex: 5,
              }}
            />

            {/* Top scene-snapped draggable handle (click jumps to start of Working Section!) */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                draggingHandleRef.current = 'start';
                railPointerDownYRef.current = e.clientY;
                railDraggedRef.current = false;
              }}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: -5,
                right: -5,
                top: `calc(${topPct}% - 7px)`,
                height: 14,
                borderRadius: 7,
                background: '#e5e5e5',
                border: '2px solid #141414',
                boxShadow: '0 2px 6px rgba(0,0,0,0.6)',
                cursor: 'ns-resize',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 6,
              }}
              title={`Start: SC${String(activeStartScene + 1).padStart(2, '0')} (${scenes[activeStartScene]?.slugline || ''})`}
            >
              <div style={{ width: 12, height: 2, background: '#333333', borderRadius: 1 }} />
            </div>

            {/* Bottom scene-snapped draggable handle (click jumps to end of Working Section!) */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                draggingHandleRef.current = 'end';
                railPointerDownYRef.current = e.clientY;
                railDraggedRef.current = false;
              }}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: -5,
                right: -5,
                top: `calc(${bottomPct}% - 7px)`,
                height: 14,
                borderRadius: 7,
                background: '#e5e5e5',
                border: '2px solid #141414',
                boxShadow: '0 2px 6px rgba(0,0,0,0.6)',
                cursor: 'ns-resize',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 6,
              }}
              title={`End: SC${String(activeEndScene + 1).padStart(2, '0')} (${scenes[activeEndScene]?.slugline || ''})`}
            >
              <div style={{ width: 12, height: 2, background: '#333333', borderRadius: 1 }} />
            </div>
          </div>

          <span className="font-script" style={{ fontSize: 9.5, color: '#fde047', fontWeight: 700 }}>
            SC{String(activeEndScene + 1).padStart(2, '0')}
          </span>
        </div>

        {showChangesPanel && (
          <div
            style={{
              width: 320,
              flexShrink: 0,
              height: '100%',
              background: '#1b1b1b',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: 10,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 12px',
                borderBottom: '1px solid rgba(255,255,255,0.08)',
                background: '#222222',
              }}
            >
              <strong style={{ fontSize: 12.5 }}>Script Change Log</strong>
              {scriptChanges.length > 0 && (
                <button
                  className="ss-btn"
                  style={{ fontSize: 11, color: '#f87171', padding: '2px 6px' }}
                  onClick={onClearChanges}
                  title="Clear tracked change log"
                >
                  <Trash2 size={12} /> Clear
                </button>
              )}
            </div>

            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {scriptChanges.length === 0 ? (
                <div style={{ color: '#888888', fontSize: 12, textAlign: 'center', marginTop: 32 }}>
                  No script alterations, rearrangements, additions, or deletions recorded yet.
                </div>
              ) : (
                scriptChanges.map((entry) => {
                  const badgeColor =
                    entry.kind === 'altered'
                      ? '#38bdf8'
                      : entry.kind === 'rearranged'
                      ? '#facc15'
                      : entry.kind === 'added'
                      ? '#4ade80'
                      : '#f87171';
                  return (
                    <div
                      key={entry.id}
                      style={{
                        background: '#242424',
                        borderRadius: 7,
                        padding: '8px 10px',
                        borderLeft: `3px solid ${badgeColor}`,
                        fontSize: 11,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span
                          className="font-script"
                          style={{ fontWeight: 700, color: badgeColor, fontSize: 10 }}
                        >
                          {entry.kind.toUpperCase()}
                        </span>
                        <span className="font-script" style={{ fontSize: 9.5, color: '#888888' }}>
                          {new Date(entry.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div style={{ color: '#e5e5e5' }}>{entry.summary}</div>
                      {entry.beforeText !== undefined && (
                        <div
                          className="font-script"
                          style={{
                            color: '#f87171',
                            fontSize: 10.5,
                            textDecoration: 'line-through',
                            opacity: 0.85,
                          }}
                        >
                          {entry.beforeText || '(Blank)'}
                        </div>
                      )}
                      {entry.afterText !== undefined && (
                        <div className="font-script" style={{ color: '#4ade80', fontSize: 10.5 }}>
                          {entry.afterText || '(Blank)'}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
      )}
    </div>
  );
};
