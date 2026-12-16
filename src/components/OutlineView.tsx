import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  GripVertical,
  Layers,
  Pencil,
  Search,
  Square,
  Unlink,
  X,
} from 'lucide-react';
import { StoryboardPanel } from '../types';
import { formatSequenceCode } from '../parsers/screenplayParser';
import { WorkingSectionRange } from './ScriptModeView';
import { OutlineStoryGraph } from './OutlineStoryGraph';

interface OutlineViewProps {
  panels: StoryboardPanel[];
  currentIndex: number;
  workingSection: WorkingSectionRange | null;
  characterColors?: Record<string, string>;
  onSetWorkingSection: (range: WorkingSectionRange | null) => void;
  onJumpToPanel: (index: number) => void;
  onAssignSequence: (sceneStartIndices: number[], sequenceCode: string | undefined) => void;
  onRenameSequence: (
    oldCode: string,
    newCode: string,
    cascadeFuture: boolean,
    step: number
  ) => void;
  onMoveSequenceMarker: (sequenceCode: string, targetSceneStartIndex: number) => void;
  onClose: () => void;
}

interface SceneEntry {
  sceneNumber: number;
  panelIndex: number;
  endPanelIndex: number;
  slugline: string;
  sequenceCode?: string;
  totalPanelsInScene: number;
  scriptLinesInScene: number;
  drawnPanelsInScene: number;
  containsCurrent: boolean;
  isNewScene: boolean;
  hasSceneUpdates: boolean;
}

interface OutlineGroup {
  type: 'sequence' | 'single';
  sequenceCode?: string;
  scenes: SceneEntry[];
  totalPanels: number;
  drawnPanels: number;
}

const SEQUENCE_BUBBLE_ACCENTS = [
  { border: 'rgba(250, 204, 21, 0.55)', bg: 'rgba(250, 204, 21, 0.06)', badge: '#fde047', bar: '#facc15' },
  { border: 'rgba(56, 189, 248, 0.55)', bg: 'rgba(56, 189, 248, 0.06)', badge: '#7dd3fc', bar: '#38bdf8' },
  { border: 'rgba(74, 222, 128, 0.55)', bg: 'rgba(74, 222, 128, 0.06)', badge: '#86efac', bar: '#4ade80' },
  { border: 'rgba(244, 114, 182, 0.55)', bg: 'rgba(244, 114, 182, 0.06)', badge: '#f9a8d4', bar: '#f472b6' },
  { border: 'rgba(192, 132, 252, 0.55)', bg: 'rgba(192, 132, 252, 0.06)', badge: '#d8b4fe', bar: '#c084fc' },
  { border: 'rgba(251, 146, 60, 0.55)', bg: 'rgba(251, 146, 60, 0.06)', badge: '#fdba74', bar: '#fb923c' },
  { border: 'rgba(45, 212, 191, 0.55)', bg: 'rgba(45, 212, 191, 0.06)', badge: '#5eead4', bar: '#2dd4bf' },
  { border: 'rgba(251, 113, 133, 0.55)', bg: 'rgba(251, 113, 133, 0.06)', badge: '#fda4af', bar: '#fb7185' },
];

const SCENE_BAR_PALETTE = [
  '#38bdf8',
  '#facc15',
  '#4ade80',
  '#f472b6',
  '#c084fc',
  '#fb923c',
  '#2dd4bf',
  '#fb7185',
];

function getSceneTierHeight(panelCount: number): number {
  if (panelCount <= 5) return 30;
  if (panelCount <= 10) return 40;
  if (panelCount <= 30) return 80;
  return 160;
}

export const OutlineView: React.FC<OutlineViewProps> = ({
  panels,
  currentIndex,
  workingSection,
  characterColors = {},
  onSetWorkingSection,
  onJumpToPanel,
  onAssignSequence,
  onRenameSequence,
  onMoveSequenceMarker,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [outlineSubView, setOutlineSubView] = useState<'list' | 'graph'>('list');
  const [selectedSceneStarts, setSelectedSceneStarts] = useState<Set<number>>(new Set());
  const [lastSelectedIdx, setLastSelectedIdx] = useState<number | null>(null);
  const workAreaAnchorRef = useRef<{ startIndex: number; endIndex: number } | null>(null);
  const preClickWorkAreaRef = useRef<{ range: WorkingSectionRange; time: number } | null>(null);
  const [seqInput, setSeqInput] = useState<string>('');
  const [isRailHovered, setIsRailHovered] = useState(false);

  // Sequence Rename inline state
  const [renamingSeqCode, setRenamingSeqCode] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameCascade, setRenameCascade] = useState(true);
  const [renameStep, setRenameStep] = useState<number>(10);

  // Drag-and-drop sequence marker onto any scene card
  const [draggingSeqCode, setDraggingSeqCode] = useState<string | null>(null);
  const [dropTargetSceneStart, setDropTargetSceneStart] = useState<number | null>(null);

  const railRef = useRef<HTMLDivElement>(null);
  const draggingHandleRef = useRef<'start' | 'end' | 'band' | null>(null);
  const bandDragOffsetRef = useRef<{
    grabScene: number;
    startScene: number;
    endScene: number;
  } | null>(null);
  const sceneCardRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const hasFramedInitialWorkAreaRef = useRef(false);

  // Extract Sluglines (INT., EXT., etc.)
  const scenes = useMemo<SceneEntry[]>(() => {
    const slugIndices: number[] = [];
    panels.forEach((p, idx) => {
      if (p.scriptType === 'slugline' || idx === 0) {
        if (slugIndices.length === 0 || slugIndices[slugIndices.length - 1] !== idx) {
          slugIndices.push(idx);
        }
      }
    });

    return slugIndices.map((startIdx, sIdx) => {
      const endIdx =
        sIdx + 1 < slugIndices.length ? slugIndices[sIdx + 1] - 1 : panels.length - 1;
      let drawn = 0;
      const seenLineGroups = new Set<string>();
      let scriptLines = 0;
      let seqCode = panels[startIdx]?.sequenceCode;

      for (let i = startIdx; i <= endIdx; i++) {
        const p = panels[i];
        if (p.elements.length > 0) drawn++;
        if (!seqCode && p.sequenceCode) seqCode = p.sequenceCode;
        if (p.text.trim()) {
          if (p.lineGroupId) {
            if (!seenLineGroups.has(p.lineGroupId)) {
              seenLineGroups.add(p.lineGroupId);
              scriptLines++;
            }
          } else {
            scriptLines++;
          }
        }
      }
      return {
        sceneNumber: sIdx + 1,
        panelIndex: startIdx,
        endPanelIndex: endIdx,
        slugline: panels[startIdx]?.text || `SCENE ${sIdx + 1}`,
        sequenceCode: seqCode,
        totalPanelsInScene: endIdx - startIdx + 1,
        scriptLinesInScene: Math.max(1, scriptLines),
        drawnPanelsInScene: drawn,
        containsCurrent: currentIndex >= startIdx && currentIndex <= endIdx,
        isNewScene:
          panels[startIdx]?.revisionStatus === 'new' ||
          (endIdx >= startIdx &&
            panels.slice(startIdx, endIdx + 1).every((p) => p.revisionStatus === 'new')),
        hasSceneUpdates:
          endIdx >= startIdx &&
          panels
            .slice(startIdx, endIdx + 1)
            .some((p) => p.revisionStatus === 'new' || p.revisionStatus === 'updated'),
      };
    });
  }, [panels, currentIndex]);

  const totalScenes = Math.max(1, scenes.length);

  // Active Working Section scene indices (identical to Script Mode!)
  const { activeStartScene, activeEndScene, activeStart, activeEnd } = useMemo(() => {
    if (scenes.length === 0) {
      return { activeStartScene: 0, activeEndScene: 0, activeStart: 0, activeEnd: 0 };
    }
    if (!workingSection) {
      return {
        activeStartScene: 0,
        activeEndScene: scenes.length - 1,
        activeStart: scenes[0].panelIndex,
        activeEnd: scenes[scenes.length - 1].endPanelIndex,
      };
    }
    let sScene = 0;
    let eScene = scenes.length - 1;
    for (let i = 0; i < scenes.length; i++) {
      if (workingSection.startIndex >= scenes[i].panelIndex && workingSection.startIndex <= scenes[i].endPanelIndex) {
        sScene = i;
      }
      if (workingSection.endIndex >= scenes[i].panelIndex && workingSection.endIndex <= scenes[i].endPanelIndex) {
        eScene = i;
      }
    }
    if (eScene < sScene) eScene = sScene;
    return {
      activeStartScene: sScene,
      activeEndScene: eScene,
      activeStart: scenes[sScene].panelIndex,
      activeEnd: scenes[eScene].endPanelIndex,
    };
  }, [scenes, workingSection]);

  // Always begin framed to the front of the active Working Area, and auto-scroll whenever it changes!
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const targetEl = sceneCardRefs.current.get(activeStart);
      if (targetEl) {
        targetEl.scrollIntoView({
          behavior: hasFramedInitialWorkAreaRef.current ? 'smooth' : 'auto',
          block: 'start',
        });
        hasFramedInitialWorkAreaRef.current = true;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeStart]);

  const commitSceneRange = (startScene: number, endScene: number) => {
    if (scenes.length === 0) return;
    const s = Math.max(0, Math.min(startScene, scenes.length - 1));
    const e = Math.max(s, Math.min(endScene, scenes.length - 1));
    onSetWorkingSection({
      startIndex: scenes[s].panelIndex,
      endIndex: scenes[e].endPanelIndex,
    });
  };

  // Map Y position proportionally by panel count (matching the colored stripes 1-to-1!)
  const clientYToSceneIndex = (clientY: number): number => {
    const rail = railRef.current;
    if (!rail || scenes.length <= 1) return 0;
    const rect = rail.getBoundingClientRect();
    const frac = Math.max(0, Math.min(0.9999, (clientY - rect.top) / Math.max(1, rect.height)));
    const panelIdx = Math.floor(frac * Math.max(1, panels.length));
    for (let i = 0; i < scenes.length; i++) {
      if (panelIdx >= scenes[i].panelIndex && panelIdx <= scenes[i].endPanelIndex) {
        return i;
      }
    }
    return scenes.length - 1;
  };

  const railPointerDownYRef = useRef<number | null>(null);
  const railDraggedRef = useRef(false);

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
        scrollToScenePanelIndex(scenes[activeStartScene].panelIndex);
      } else if (mode === 'end') {
        scrollToScenePanelIndex(scenes[activeEndScene].panelIndex);
      } else if (mode === 'band') {
        const sIdx = clientYToSceneIndex(e.clientY);
        scrollToScenePanelIndex(scenes[sIdx].panelIndex);
      }
    }
  };

  // Exact panel-proportional Working Section highlight bounds (matches the colored Scene & SEQ stripes 1-to-1!)
  const totalPanelCount = Math.max(1, panels.length);
  const topPct = (activeStart / totalPanelCount) * 100;
  const bottomPct = ((activeEnd + 1) / totalPanelCount) * 100;

  const nextSuggestedSeq = useMemo(() => {
    let maxNum = 0;
    for (const sc of scenes) {
      if (sc.sequenceCode) {
        const n = parseInt(sc.sequenceCode.replace(/\D/g, ''), 10);
        if (!Number.isNaN(n) && n > maxNum) maxNum = n;
      }
    }
    const nextVal = maxNum === 0 ? 10 : Math.floor(maxNum / 10) * 10 + 10;
    return formatSequenceCode(nextVal);
  }, [scenes]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return scenes;
    return scenes.filter(
      (s) =>
        s.slugline.toLowerCase().includes(q) ||
        (s.sequenceCode && `seq ${s.sequenceCode}`.toLowerCase().includes(q))
    );
  }, [scenes, query]);

  const outlineGroups = useMemo<OutlineGroup[]>(() => {
    const groups: OutlineGroup[] = [];
    for (const sc of filtered) {
      const prev = groups.length > 0 ? groups[groups.length - 1] : null;
      if (
        sc.sequenceCode &&
        prev &&
        prev.type === 'sequence' &&
        prev.sequenceCode === sc.sequenceCode
      ) {
        prev.scenes.push(sc);
        prev.totalPanels += sc.totalPanelsInScene;
        prev.drawnPanels += sc.drawnPanelsInScene;
      } else if (sc.sequenceCode) {
        groups.push({
          type: 'sequence',
          sequenceCode: sc.sequenceCode,
          scenes: [sc],
          totalPanels: sc.totalPanelsInScene,
          drawnPanels: sc.drawnPanelsInScene,
        });
      } else {
        groups.push({
          type: 'single',
          scenes: [sc],
          totalPanels: sc.totalPanelsInScene,
          drawnPanels: sc.drawnPanelsInScene,
        });
      }
    }
    return groups;
  }, [filtered]);

  const seqAccentMap = useMemo(() => {
    const map = new Map<string, (typeof SEQUENCE_BUBBLE_ACCENTS)[number]>();
    let idx = 0;
    for (const sc of scenes) {
      if (sc.sequenceCode && !map.has(sc.sequenceCode)) {
        map.set(sc.sequenceCode, SEQUENCE_BUBBLE_ACCENTS[idx % SEQUENCE_BUBBLE_ACCENTS.length]);
        idx++;
      }
    }
    return map;
  }, [scenes]);

  const scrollToScenePanelIndex = useCallback((panelIndex: number) => {
    const el = sceneCardRefs.current.get(panelIndex);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const toggleSceneSelect = (scene: SceneEntry, listIndex: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.shiftKey && lastSelectedIdx !== null) {
      const lo = Math.min(lastSelectedIdx, listIndex);
      const hi = Math.max(lastSelectedIdx, listIndex);
      const next = new Set(selectedSceneStarts);
      for (let i = lo; i <= hi; i++) {
        next.add(filtered[i].panelIndex);
      }
      setSelectedSceneStarts(next);
    } else {
      const next = new Set(selectedSceneStarts);
      if (next.has(scene.panelIndex)) next.delete(scene.panelIndex);
      else next.add(scene.panelIndex);
      setSelectedSceneStarts(next);
      setLastSelectedIdx(listIndex);
    }
  };

  const handleApplySequence = () => {
    if (selectedSceneStarts.size === 0) return;
    const raw = seqInput.trim() || nextSuggestedSeq;
    const code = formatSequenceCode(raw);
    onAssignSequence(Array.from(selectedSceneStarts), code);
    setSelectedSceneStarts(new Set());
    setLastSelectedIdx(null);
    setSeqInput('');
  };

  const renderSceneCard = (scene: SceneEntry) => {
    const listIndex = filtered.indexOf(scene);
    const isSelected = selectedSceneStarts.has(scene.panelIndex);
    const isDropTarget = dropTargetSceneStart === scene.panelIndex && draggingSeqCode !== null;
    const inWorkingSection =
      !workingSection || (scene.endPanelIndex >= activeStart && scene.panelIndex <= activeEnd);
    const pct =
      scene.totalPanelsInScene > 0
        ? Math.round((scene.drawnPanelsInScene / scene.totalPanelsInScene) * 100)
        : 0;
    const tierHeight = getSceneTierHeight(scene.totalPanelsInScene);
    const isCompact = tierHeight <= 40;

    return (
      <div
        key={scene.panelIndex}
        ref={(node) => {
          if (node) sceneCardRefs.current.set(scene.panelIndex, node);
          else sceneCardRefs.current.delete(scene.panelIndex);
        }}
        onDragOver={(e) => {
          if (!draggingSeqCode) return;
          e.preventDefault();
          setDropTargetSceneStart(scene.panelIndex);
        }}
        onDragLeave={() => {
          setDropTargetSceneStart((prev) => (prev === scene.panelIndex ? null : prev));
        }}
        onDrop={(e) => {
          e.preventDefault();
          const code = draggingSeqCode || e.dataTransfer.getData('text/plain');
          if (code) {
            onMoveSequenceMarker(code, scene.panelIndex);
          }
          setDraggingSeqCode(null);
          setDropTargetSceneStart(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.ctrlKey || e.metaKey) {
            toggleSceneSelect(scene, listIndex, e);
            return;
          }
          if (e.shiftKey) {
            // Shift-click extends the current Working Area to include everything between the anchor/current work area and this scene!
            const anchor =
              workAreaAnchorRef.current ||
              (workingSection
                ? { startIndex: workingSection.startIndex, endIndex: workingSection.endIndex }
                : null);
            const nextStart = anchor ? Math.min(anchor.startIndex, scene.panelIndex) : scene.panelIndex;
            const nextEnd = anchor ? Math.max(anchor.endIndex, scene.endPanelIndex) : scene.endPanelIndex;
            onSetWorkingSection({ startIndex: nextStart, endIndex: nextEnd });
            toggleSceneSelect(scene, listIndex, e);
            return;
          }
          // Preserve multi-scene working area briefly so double-clicking inside it enters Draw Mode at the work area's first panel
          if (
            workingSection &&
            scene.panelIndex >= workingSection.startIndex &&
            scene.endPanelIndex <= workingSection.endIndex
          ) {
            preClickWorkAreaRef.current = { range: workingSection, time: performance.now() };
          } else {
            preClickWorkAreaRef.current = null;
          }
          workAreaAnchorRef.current = { startIndex: scene.panelIndex, endIndex: scene.endPanelIndex };
          setSelectedSceneStarts(new Set([scene.panelIndex]));
          setLastSelectedIdx(listIndex);
          onSetWorkingSection({ startIndex: scene.panelIndex, endIndex: scene.endPanelIndex });
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          const preserved =
            preClickWorkAreaRef.current && performance.now() - preClickWorkAreaRef.current.time < 450
              ? preClickWorkAreaRef.current.range
              : null;
          preClickWorkAreaRef.current = null;
          const targetRange = preserved || workingSection || {
            startIndex: scene.panelIndex,
            endIndex: scene.endPanelIndex,
          };
          onSetWorkingSection(targetRange);
          onJumpToPanel(targetRange.startIndex);
          onClose();
        }}
        style={{
          position: 'relative',
          width: '100%',
          height: tierHeight,
          minHeight: tierHeight,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: isCompact ? 'center' : 'space-between',
          gap: isCompact ? 2 : 8,
          padding: isCompact ? '0 12px' : '10px 14px',
          borderRadius: 8,
          cursor: 'pointer',
          opacity: inWorkingSection ? 1 : 0.5,
          background: isDropTarget
            ? 'rgba(250, 204, 21, 0.16)'
            : isSelected
            ? 'rgba(56, 189, 248, 0.28)'
            : scene.isNewScene
            ? scene.containsCurrent
              ? 'rgba(56, 189, 248, 0.30)'
              : 'rgba(56, 189, 248, 0.22)'
            : scene.hasSceneUpdates
            ? scene.containsCurrent
              ? 'rgba(56, 189, 248, 0.22)'
              : 'rgba(56, 189, 248, 0.15)'
            : scene.containsCurrent
            ? '#2b2b2b'
            : '#1d1d1d',
          border: isDropTarget
            ? '2px dashed #fde047'
            : isSelected
            ? '1.5px solid #38bdf8'
            : scene.containsCurrent
            ? scene.isNewScene || scene.hasSceneUpdates
              ? '1.5px solid rgba(56, 189, 248, 0.78)'
              : '1.5px solid rgba(255, 255, 255, 0.42)'
            : scene.isNewScene || scene.hasSceneUpdates
            ? '1px solid rgba(56, 189, 248, 0.45)'
            : '1px solid rgba(255,255,255,0.08)',
          boxShadow:
            scene.isNewScene || scene.hasSceneUpdates
              ? 'inset 4px 0 0 #38bdf8'
              : 'none',
          textAlign: 'left',
          overflow: 'hidden',
          transition: 'background 120ms ease, border-color 120ms ease, opacity 140ms ease',
        }}
        onMouseEnter={(e) => {
          if (!scene.containsCurrent && !isSelected && !isDropTarget) {
            e.currentTarget.style.background = scene.isNewScene
              ? 'rgba(56, 189, 248, 0.28)'
              : scene.hasSceneUpdates
              ? 'rgba(56, 189, 248, 0.21)'
              : '#252525';
          }
        }}
        onMouseLeave={(e) => {
          if (!scene.containsCurrent && !isSelected && !isDropTarget) {
            e.currentTarget.style.background = scene.isNewScene
              ? 'rgba(56, 189, 248, 0.22)'
              : scene.hasSceneUpdates
              ? 'rgba(56, 189, 248, 0.15)'
              : '#1d1d1d';
          }
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            position: 'relative',
            zIndex: 1,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <button
              type="button"
              onClick={(e) => toggleSceneSelect(scene, listIndex, e)}
              style={{
                background: 'transparent',
                border: 'none',
                padding: 1,
                cursor: 'pointer',
                color: isSelected ? '#38bdf8' : '#7a7a7a',
                display: 'flex',
                alignItems: 'center',
                flexShrink: 0,
              }}
              title="Select scene to group into a Sequence (Shift+Click for range)"
            >
              {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
            </button>

            <span
              className="font-script"
              style={{
                fontSize: 10.5,
                color: '#8c8c8c',
                minWidth: 40,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              SC {String(scene.sceneNumber).padStart(2, '0')}
            </span>

            <span
              className="font-script"
              style={{
                fontSize: isCompact ? 12 : 13,
                fontWeight: 700,
                color: scene.containsCurrent ? '#fde047' : '#efefef',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {scene.slugline}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexShrink: 0,
              fontSize: 10.5,
            }}
          >
            <span className="font-script" style={{ color: '#9a9a9a' }}>
              {scene.totalPanelsInScene}p
            </span>
            <span
              className="font-script"
              style={{
                padding: '1px 6px',
                borderRadius: 99,
                background:
                  pct === 100 ? 'rgba(74, 222, 128, 0.16)' : 'rgba(255, 255, 255, 0.08)',
                color: pct === 100 ? '#4ade80' : '#d4d4d4',
              }}
            >
              {scene.drawnPanelsInScene}/{scene.totalPanelsInScene}
            </span>
          </div>
        </div>

        {!isCompact && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div
              style={{
                flex: 1,
                height: 4,
                borderRadius: 99,
                background: 'rgba(255,255,255,0.08)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  background: pct === 100 ? '#4ade80' : '#a3a3a3',
                  borderRadius: 99,
                }}
              />
            </div>
            <span className="font-script" style={{ fontSize: 10, color: '#808080' }}>
              #{scene.panelIndex + 1}–#{scene.endPanelIndex + 1}
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 'var(--ss-topbar-h)',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 44,
        background: '#141414',
        display: 'flex',
        overflow: 'hidden',
      }}
    >
      {/* LEFT VERTICAL OUTLINE TOOL BAR (mode-specific tools live here!) */}
      <div
        className="ss-panel-bar"
        style={{
          width: 210,
          flexShrink: 0,
          margin: '12px 0 12px 12px',
          borderRadius: 10,
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          overflowY: 'auto',
        }}
      >
        <div style={{ fontSize: 12, fontWeight: 700, color: '#e5e5e5' }}>Outline Tools</div>

        {/* Sub-view Switcher: Outline List vs Episode Story Graph */}
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            type="button"
            className={`ss-btn ${outlineSubView === 'list' ? 'ss-btn-active' : ''}`}
            style={{ flex: 1, justifyContent: 'center', fontSize: 11, padding: '4px 6px' }}
            onClick={() => setOutlineSubView('list')}
          >
            Scenes
          </button>
          <button
            type="button"
            className={`ss-btn ${outlineSubView === 'graph' ? 'ss-btn-active' : ''}`}
            style={{ flex: 1, justifyContent: 'center', fontSize: 11, padding: '4px 6px' }}
            onClick={() => setOutlineSubView('graph')}
            title="Horizontal episode graph showing characters and recurring locations over time"
          >
            Story Graph
          </button>
        </div>

        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search
            size={12}
            color="#7a7a7a"
            style={{ position: 'absolute', left: 8, pointerEvents: 'none' }}
          />
          <input
            className="ss-input"
            placeholder="Filter scenes / SEQ..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ paddingLeft: 26, width: '100%', fontSize: 11.5 }}
          />
        </div>

        <div className="font-script" style={{ fontSize: 10.5, color: '#999999' }}>
          {scenes.length} scene{scenes.length === 1 ? '' : 's'} · {seqAccentMap.size} seq
        </div>

        {scenes.length > 1 && (
          <button
            className="ss-btn"
            style={{ justifyContent: 'center', fontSize: 11.5 }}
            onClick={() => onSetWorkingSection(null)}
            title="Show all scenes as active working section"
          >
            All Scenes Active
          </button>
        )}

        {/* Sequence Grouping Controls */}
        <div
          style={{
            borderTop: '1px solid rgba(255,255,255,0.08)',
            paddingTop: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: '#cccccc' }}>
            <Layers size={13} />
            <span>
              {selectedSceneStarts.size > 0
                ? `${selectedSceneStarts.size} scene${selectedSceneStarts.size === 1 ? '' : 's'} selected`
                : 'Select scenes for SEQ'}
            </span>
          </div>
          <input
            className="ss-input font-script"
            value={seqInput}
            onChange={(e) => setSeqInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleApplySequence();
            }}
            placeholder={nextSuggestedSeq}
            maxLength={8}
            style={{ width: '100%', padding: '4px 6px', fontSize: 12, textAlign: 'center' }}
            title="4-digit Sequence number (e.g. 0010, 0020)"
          />
          <button
            className="ss-btn ss-btn-active"
            style={{ justifyContent: 'center', fontSize: 11.5 }}
            disabled={selectedSceneStarts.size === 0}
            onClick={handleApplySequence}
          >
            Assign SEQ
          </button>
          {selectedSceneStarts.size > 0 && (
            <div style={{ display: 'flex', gap: 5 }}>
              <button
                className="ss-btn"
                style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                onClick={() => {
                  onAssignSequence(Array.from(selectedSceneStarts), undefined);
                  setSelectedSceneStarts(new Set());
                  setLastSelectedIdx(null);
                }}
              >
                <Unlink size={11} /> Clear
              </button>
              <button
                className="ss-btn"
                style={{ padding: '4px 7px' }}
                onClick={() => {
                  setSelectedSceneStarts(new Set());
                  setLastSelectedIdx(null);
                }}
                title="Clear selection"
              >
                <X size={11} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* CENTER: Outline Scene & Sequence Bubble List OR Horizontal Episode Story Graph */}
      {outlineSubView === 'graph' ? (
        <OutlineStoryGraph
          panels={panels}
          scenes={scenes}
          currentIndex={currentIndex}
          workingSection={workingSection}
          characterColors={characterColors}
          onSetWorkingSection={onSetWorkingSection}
          onJumpToPanel={onJumpToPanel}
          onClose={onClose}
        />
      ) : (
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px 20px 36px',
        }}
      >
        <div
          style={{
            maxWidth: 880,
            width: '100%',
            margin: '0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {outlineGroups.length === 0 ? (
            <div style={{ color: '#808080', textAlign: 'center', marginTop: 48, fontSize: 13 }}>
              {scenes.length === 0
                ? 'No sluglines (INT. / EXT.) found in this script.'
                : 'No matching scenes or sequences.'}
            </div>
          ) : (
            outlineGroups.map((group, gIdx) => {
              if (group.type === 'sequence' && group.sequenceCode) {
                const seqCode = group.sequenceCode;
                const accent = seqAccentMap.get(seqCode) || SEQUENCE_BUBBLE_ACCENTS[0];
                const firstSceneIdxInAll = scenes.findIndex(
                  (s) => s.panelIndex === group.scenes[0].panelIndex
                );
                const canMoveUp = firstSceneIdxInAll > 0;
                const canMoveDown = firstSceneIdxInAll >= 0 && firstSceneIdxInAll < scenes.length - 1;
                const isRenaming = renamingSeqCode === seqCode;
                const seqHasChanges = group.scenes.some((s) => s.isNewScene || s.hasSceneUpdates);

                return (
                  <div
                    key={`seq-bubble-${seqCode}-${gIdx}`}
                    onClick={(e) => {
                      // Clicking the sequence bubble selects the entire sequence as the current Working Area
                      // Shift-click adds everything between the anchor/current work area and this sequence
                      const firstP = group.scenes[0].panelIndex;
                      const lastP = group.scenes[group.scenes.length - 1].endPanelIndex;
                      if (e.shiftKey) {
                        const anchor =
                          workAreaAnchorRef.current ||
                          (workingSection
                            ? { startIndex: workingSection.startIndex, endIndex: workingSection.endIndex }
                            : null);
                        const nextStart = anchor ? Math.min(anchor.startIndex, firstP) : firstP;
                        const nextEnd = anchor ? Math.max(anchor.endIndex, lastP) : lastP;
                        onSetWorkingSection({ startIndex: nextStart, endIndex: nextEnd });
                        return;
                      }
                      if (
                        workingSection &&
                        firstP >= workingSection.startIndex &&
                        lastP <= workingSection.endIndex
                      ) {
                        preClickWorkAreaRef.current = { range: workingSection, time: performance.now() };
                      } else {
                        preClickWorkAreaRef.current = null;
                      }
                      workAreaAnchorRef.current = { startIndex: firstP, endIndex: lastP };
                      setSelectedSceneStarts(new Set(group.scenes.map((s) => s.panelIndex)));
                      onSetWorkingSection({ startIndex: firstP, endIndex: lastP });
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      const firstP = group.scenes[0].panelIndex;
                      const lastP = group.scenes[group.scenes.length - 1].endPanelIndex;
                      const preserved =
                        preClickWorkAreaRef.current &&
                        performance.now() - preClickWorkAreaRef.current.time < 450
                          ? preClickWorkAreaRef.current.range
                          : null;
                      preClickWorkAreaRef.current = null;
                      const targetRange = preserved || workingSection || {
                        startIndex: firstP,
                        endIndex: lastP,
                      };
                      onSetWorkingSection(targetRange);
                      onJumpToPanel(targetRange.startIndex);
                      onClose();
                    }}
                    style={{
                      position: 'relative',
                      borderRadius: 20,
                      border: seqHasChanges
                        ? '2px solid rgba(56, 189, 248, 0.65)'
                        : `2px solid ${accent.border}`,
                      borderLeft: seqHasChanges ? '6px solid #38bdf8' : `2px solid ${accent.border}`,
                      background: seqHasChanges ? 'rgba(56, 189, 248, 0.16)' : accent.bg,
                      padding: '10px 12px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      boxShadow: '0 6px 20px rgba(0, 0, 0, 0.28)',
                      cursor: 'pointer',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0 6px 2px',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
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
                            setDropTargetSceneStart(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            const firstP = group.scenes[0].panelIndex;
                            const lastP = group.scenes[group.scenes.length - 1].endPanelIndex;
                            if (e.shiftKey) {
                              const anchor =
                                workAreaAnchorRef.current ||
                                (workingSection
                                  ? { startIndex: workingSection.startIndex, endIndex: workingSection.endIndex }
                                  : null);
                              onSetWorkingSection({
                                startIndex: anchor ? Math.min(anchor.startIndex, firstP) : firstP,
                                endIndex: anchor ? Math.max(anchor.endIndex, lastP) : lastP,
                              });
                              return;
                            }
                            if (
                              workingSection &&
                              firstP >= workingSection.startIndex &&
                              lastP <= workingSection.endIndex
                            ) {
                              preClickWorkAreaRef.current = { range: workingSection, time: performance.now() };
                            } else {
                              preClickWorkAreaRef.current = null;
                            }
                            workAreaAnchorRef.current = { startIndex: firstP, endIndex: lastP };
                            setSelectedSceneStarts(new Set(group.scenes.map((s) => s.panelIndex)));
                            onSetWorkingSection({ startIndex: firstP, endIndex: lastP });
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            const firstP = group.scenes[0].panelIndex;
                            const lastP = group.scenes[group.scenes.length - 1].endPanelIndex;
                            const preserved =
                              preClickWorkAreaRef.current &&
                              performance.now() - preClickWorkAreaRef.current.time < 450
                                ? preClickWorkAreaRef.current.range
                                : null;
                            preClickWorkAreaRef.current = null;
                            const targetRange = preserved || workingSection || {
                              startIndex: firstP,
                              endIndex: lastP,
                            };
                            onSetWorkingSection(targetRange);
                            onJumpToPanel(targetRange.startIndex);
                            onClose();
                          }}
                          className="font-script"
                          style={{
                            fontSize: 11.5,
                            fontWeight: 800,
                            color: '#141414',
                            background: accent.badge,
                            padding: '1px 9px 1px 6px',
                            borderRadius: 99,
                            letterSpacing: '0.05em',
                            cursor: 'grab',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                          title="Drag onto any scene to move • Double-click to set as Working Section"
                        >
                          <GripVertical size={11} />
                          SEQ {seqCode}
                        </span>
                        <span className="font-script" style={{ fontSize: 10.5, color: '#bdbdbd' }}>
                          {group.scenes.length} scene{group.scenes.length === 1 ? '' : 's'} ·{' '}
                          {group.drawnPanels}/{group.totalPanels} panels
                        </span>
                      </div>

                      <div
                        style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <button
                          className="ss-btn"
                          style={{ padding: '2px 5px', fontSize: 10.5 }}
                          disabled={!canMoveUp}
                          onClick={() => {
                            if (canMoveUp) {
                              onMoveSequenceMarker(seqCode, scenes[firstSceneIdxInAll - 1].panelIndex);
                            }
                          }}
                          title="Move Sequence start up one scene"
                        >
                          <ArrowUp size={11} />
                        </button>
                        <button
                          className="ss-btn"
                          style={{ padding: '2px 5px', fontSize: 10.5 }}
                          disabled={!canMoveDown}
                          onClick={() => {
                            if (canMoveDown) {
                              onMoveSequenceMarker(seqCode, scenes[firstSceneIdxInAll + 1].panelIndex);
                            }
                          }}
                          title="Move Sequence start down one scene"
                        >
                          <ArrowDown size={11} />
                        </button>
                        <button
                          className={`ss-btn ${isRenaming ? 'ss-btn-active' : ''}`}
                          style={{ padding: '2px 7px', fontSize: 10.5 }}
                          onClick={() => {
                            if (isRenaming) {
                              setRenamingSeqCode(null);
                            } else {
                              setRenamingSeqCode(seqCode);
                              setRenameDraft(seqCode);
                            }
                          }}
                        >
                          <Pencil size={10.5} /> Rename
                        </button>
                        <button
                          className="ss-btn"
                          style={{ padding: '2px 7px', fontSize: 10.5 }}
                          onClick={() =>
                            onAssignSequence(
                              group.scenes.map((s) => s.panelIndex),
                              undefined
                            )
                          }
                        >
                          <Unlink size={11} /> Ungroup
                        </button>
                      </div>
                    </div>

                    {isRenaming && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          flexWrap: 'wrap',
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: '#222222',
                          border: '1px solid rgba(255,255,255,0.12)',
                          fontSize: 11.5,
                        }}
                      >
                        <span className="font-script" style={{ color: '#bdbdbd' }}>
                          New SEQ:
                        </span>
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
                          style={{ width: 66, padding: '2px 6px', fontSize: 11.5, textAlign: 'center' }}
                        />
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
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
                            style={{ fontSize: 11, padding: '2px 5px' }}
                          >
                            <option value={10}>+10</option>
                            <option value={100}>+100</option>
                            <option value={1}>+1</option>
                          </select>
                        )}
                        <button
                          className="ss-btn ss-btn-active"
                          style={{ padding: '2px 8px', fontSize: 11 }}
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
                          <Check size={12} /> Apply
                        </button>
                      </div>
                    )}

                    {group.scenes.map((scene) => renderSceneCard(scene))}
                  </div>
                );
              }

              return (
                <React.Fragment key={`single-${group.scenes[0].panelIndex}`}>
                  {renderSceneCard(group.scenes[0])}
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
      )}

      {/* RIGHT-SIDE RAIL — IDENTICAL IN LOOK AND OPERATION TO SCRIPT MODE!
          Dual-stripe colored bar (Left = Sequences, Right = Scenes), draggable Working Section handles,
          hover reveals clickable/double-clickable Sequences on LEFT and Scenes on RIGHT */}
      <div
        onMouseEnter={() => setIsRailHovered(true)}
        onMouseLeave={() => setIsRailHovered(false)}
        style={{
          width: 84,
          flexShrink: 0,
          height: '100%',
          padding: '16px 8px 20px 4px',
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
            if (scenes.length === 0) return;
            const sIdx = clientYToSceneIndex(e.clientY);
            scrollToScenePanelIndex(scenes[sIdx].panelIndex);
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
          title="Click to jump • Double-click Sequence/Scene to set Working Section • Drag handles"
        >
          {(() => {
            const totalP = Math.max(1, panels.length);
            const seqColors = ['#facc15', '#38bdf8', '#4ade80', '#f472b6', '#c084fc', '#fb923c', '#2dd4bf', '#fb7185'];
            const seqColorMap = new Map<string, string>();
            const seqRuns: { code?: string; startIdx: number; count: number; color: string }[] = [];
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
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: 11,
                    overflow: 'hidden',
                    display: 'flex',
                  }}
                >
                  {/* Left half: Sequence colors */}
                  <div style={{ width: '50%', height: '100%', display: 'flex', flexDirection: 'column' }}>
                    {seqRuns.map((r, ri) => (
                      <div
                        key={`o-rail-seq-${ri}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToScenePanelIndex(r.startIdx);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onSetWorkingSection({
                            startIndex: r.startIdx,
                            endIndex: r.startIdx + r.count - 1,
                          });
                          scrollToScenePanelIndex(r.startIdx);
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
                            ? `SEQ ${r.code} — Click to jump • Double-click to set Working Section`
                            : 'Unassigned'
                        }
                      />
                    ))}
                  </div>
                  {/* Right half: Scene colors */}
                  <div style={{ width: '50%', height: '100%', display: 'flex', flexDirection: 'column' }}>
                    {scenes.map((sc, sIdx) => (
                      <div
                        key={`o-rail-sc-${sc.panelIndex}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToScenePanelIndex(sc.panelIndex);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          commitSceneRange(sIdx, sIdx);
                          scrollToScenePanelIndex(sc.panelIndex);
                        }}
                        style={{
                          width: '100%',
                          height: `${(sc.totalPanelsInScene / totalP) * 100}%`,
                          background: SCENE_BAR_PALETTE[sIdx % SCENE_BAR_PALETTE.length],
                          opacity: 0.72,
                          borderBottom: '1px solid rgba(0,0,0,0.45)',
                          cursor: 'pointer',
                        }}
                        title={`SC ${String(sIdx + 1).padStart(2, '0')}: ${sc.slugline} — Click to jump • Double-click to set Working Section`}
                      />
                    ))}
                  </div>
                </div>

                {/* Hover LEFT labels: Sequence markers */}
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
                        key={`o-rail-seq-lbl-${ri}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToScenePanelIndex(r.startIdx);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onSetWorkingSection({
                            startIndex: r.startIdx,
                            endIndex: r.startIdx + r.count - 1,
                          });
                          scrollToScenePanelIndex(r.startIdx);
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
                      >
                        SEQ {r.code}
                      </button>
                    ))}
                </div>

                {/* Hover RIGHT labels: Scene markers */}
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
                    const topPctScene = (sc.panelIndex / totalP) * 100;
                    const col = SCENE_BAR_PALETTE[sIdx % SCENE_BAR_PALETTE.length];
                    return (
                      <button
                        key={`o-rail-sc-lbl-${sc.panelIndex}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToScenePanelIndex(sc.panelIndex);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          commitSceneRange(sIdx, sIdx);
                          scrollToScenePanelIndex(sc.panelIndex);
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
                        title={`SC ${String(sIdx + 1).padStart(2, '0')}: ${sc.slugline}`}
                      >
                        SC {String(sIdx + 1).padStart(2, '0')}
                      </button>
                    );
                  })}
                </div>
              </>
            );
          })()}

          {/* Lighter active Working Section band */}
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

          {/* Top scene-snapped handle */}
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
          >
            <div style={{ width: 12, height: 2, background: '#333333', borderRadius: 1 }} />
          </div>

          {/* Bottom scene-snapped handle */}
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
          >
            <div style={{ width: 12, height: 2, background: '#333333', borderRadius: 1 }} />
          </div>
        </div>

        <span className="font-script" style={{ fontSize: 9.5, color: '#fde047', fontWeight: 700 }}>
          SC{String(activeEndScene + 1).padStart(2, '0')}
        </span>
      </div>
    </div>
  );
};
