import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCheck,
  GripVertical,
  Layers,
  Link2Off,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { StoryboardPanel } from '../types';
import {
  CompareSceneDiff,
  panelHasArtwork,
  PanelPlacement,
  ReconciliationOverrides,
  ScriptComparePlan,
} from '../parsers/scriptCompare';
import { PanelThumbnail } from './PanelThumbnail';

interface ScriptCompareModalProps {
  fileName: string;
  plan: ScriptComparePlan;
  aspectRatio: number;
  onCancel: () => void;
  onApply: (overrides: ReconciliationOverrides) => void;
}

type SceneFilter = 'all' | 'changed' | 'at-risk' | 'unapproved';

export const ScriptCompareModal: React.FC<ScriptCompareModalProps> = ({
  fileName,
  plan,
  aspectRatio,
  onCancel,
  onApply,
}) => {
  const [filter, setFilter] = useState<SceneFilter>('all');
  const [selectedSceneKey, setSelectedSceneKey] = useState<string>(() => {
    const firstAttention = plan.scenes.find(
      (s) => s.atRiskDrawnCount > 0 || s.status === 'updated' || s.status === 'cut' || s.status === 'new'
    );
    return firstAttention?.key || plan.scenes[0]?.key || '';
  });

  const [unlinkedLineIds, setUnlinkedLineIds] = useState<Set<string>>(() => new Set());
  const [panelPlacements, setPanelPlacements] = useState<Map<string, PanelPlacement>>(() => new Map());
  const [approvedSceneKeys, setApprovedSceneKeys] = useState<Set<string>>(() => new Set());

  const [draggingPanelId, setDraggingPanelId] = useState<string | null>(null);
  const [dropHoverLineId, setDropHoverLineId] = useState<string | null>(null);
  const [trayScope, setTrayScope] = useState<'scene' | 'all'>('scene');
  const [selectedOrphanPanelId, setSelectedOrphanPanelId] = useState<string | null>(null);

  // Index all old drawn panels and their source scene/text
  const allOldPanelsMap = useMemo(() => {
    const map = new Map<
      string,
      { panel: StoryboardPanel; sceneKey: string; sceneLabel: string; fromLineId?: string }
    >();
    for (const sc of plan.scenes) {
      for (const rl of sc.revisedLines) {
        if (rl.matchedUnit) {
          for (const p of rl.matchedUnit.panels) {
            map.set(p.id, {
              panel: p,
              sceneKey: sc.key,
              sceneLabel: sc.slugline,
              fromLineId: rl.lineId,
            });
          }
        }
      }
      for (const cu of sc.cutUnits) {
        for (const p of cu.unit.panels) {
          map.set(p.id, {
            panel: p,
            sceneKey: sc.key,
            sceneLabel: sc.slugline,
          });
        }
      }
    }
    return map;
  }, [plan]);

  // All revised line metadata for quick lookup
  const revisedLineById = useMemo(() => {
    const map = new Map<string, { sceneKey: string; sceneNumber: number; slugline: string; text: string }>();
    for (const sc of plan.scenes) {
      for (const rl of sc.revisedLines) {
        map.set(rl.lineId, {
          sceneKey: sc.key,
          sceneNumber: sc.newSceneNumber || 1,
          slugline: sc.slugline,
          text: rl.line.text,
        });
      }
    }
    return map;
  }, [plan]);

  // Compute orphaned/cut drawn panels (including any from unlinked fuzzy lines)
  const orphanedDrawnPanels = useMemo(() => {
    const list: { panel: StoryboardPanel; sceneKey: string; sceneLabel: string; reason: string }[] = [];
    for (const sc of plan.scenes) {
      for (const cu of sc.cutUnits) {
        for (const p of cu.unit.panels) {
          if (panelHasArtwork(p)) {
            list.push({
              panel: p,
              sceneKey: sc.key,
              sceneLabel: sc.slugline,
              reason: sc.status === 'cut' ? 'Cut scene' : 'Cut line',
            });
          }
        }
      }
      for (const rl of sc.revisedLines) {
        if (unlinkedLineIds.has(rl.lineId) && rl.matchedUnit) {
          for (const p of rl.matchedUnit.panels) {
            if (panelHasArtwork(p)) {
              list.push({
                panel: p,
                sceneKey: sc.key,
                sceneLabel: sc.slugline,
                reason: 'Unlinked match',
              });
            }
          }
        }
      }
    }
    return list;
  }, [plan, unlinkedLineIds]);

  // Live unresolved at-risk count per scene
  const unresolvedAtRiskByScene = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of orphanedDrawnPanels) {
      const placement = panelPlacements.get(item.panel.id);
      if (!placement) {
        map.set(item.sceneKey, (map.get(item.sceneKey) || 0) + 1);
      }
    }
    return map;
  }, [orphanedDrawnPanels, panelPlacements]);

  const totalUnresolvedAtRisk = useMemo(() => {
    let total = 0;
    unresolvedAtRiskByScene.forEach((v) => (total += v));
    return total;
  }, [unresolvedAtRiskByScene]);

  const totalReattached = useMemo(() => {
    let n = 0;
    panelPlacements.forEach((p) => {
      if (p.mode === 'attach') n++;
    });
    return n;
  }, [panelPlacements]);

  const totalScrap = useMemo(() => {
    let n = 0;
    for (const item of orphanedDrawnPanels) {
      const pl = panelPlacements.get(item.panel.id);
      if (!pl || pl.mode === 'scrap') n++;
    }
    panelPlacements.forEach((pl, panelId) => {
      if (pl.mode === 'scrap' && !orphanedDrawnPanels.some((o) => o.panel.id === panelId)) {
        n++;
      }
    });
    return n;
  }, [orphanedDrawnPanels, panelPlacements]);

  // Attachments grouped by targetLineId
  const attachmentsByLineId = useMemo(() => {
    const map = new Map<
      string,
      { panel: StoryboardPanel; strategy: 'replace' | 'append' | 'alt' }[]
    >();
    panelPlacements.forEach((pl, panelId) => {
      if (pl.mode !== 'attach') return;
      const entry = allOldPanelsMap.get(panelId);
      if (!entry) return;
      const arr = map.get(pl.targetLineId) || [];
      arr.push({ panel: entry.panel, strategy: pl.strategy });
      map.set(pl.targetLineId, arr);
    });
    return map;
  }, [panelPlacements, allOldPanelsMap]);

  const filteredScenes = useMemo(() => {
    return plan.scenes.filter((sc) => {
      if (filter === 'changed') return sc.status !== 'unchanged';
      if (filter === 'at-risk') return (unresolvedAtRiskByScene.get(sc.key) || 0) > 0;
      if (filter === 'unapproved') return !approvedSceneKeys.has(sc.key);
      return true;
    });
  }, [plan.scenes, filter, unresolvedAtRiskByScene, approvedSceneKeys]);

  const selectedScene: CompareSceneDiff | undefined = useMemo(
    () => plan.scenes.find((s) => s.key === selectedSceneKey) || filteredScenes[0] || plan.scenes[0],
    [plan.scenes, selectedSceneKey, filteredScenes]
  );

  const visibleTrayPanels = useMemo(() => {
    if (trayScope === 'all') return orphanedDrawnPanels;
    if (!selectedScene) return [];
    return orphanedDrawnPanels.filter((o) => o.sceneKey === selectedScene.key);
  }, [orphanedDrawnPanels, trayScope, selectedScene]);

  const setPlacement = (panelId: string, placement: PanelPlacement | null) => {
    setPanelPlacements((prev) => {
      const next = new Map(prev);
      if (placement === null) next.delete(panelId);
      else next.set(panelId, placement);
      return next;
    });
  };

  const handleAttachPanelToLine = (
    panelId: string,
    targetLineId: string,
    preferredStrategy?: 'replace' | 'append' | 'alt'
  ) => {
    // Check if target line already has a drawn panel
    const scene = plan.scenes.find((s) => s.revisedLines.some((l) => l.lineId === targetLineId));
    const rl = scene?.revisedLines.find((l) => l.lineId === targetLineId);
    const hasExistingDraw =
      Boolean(
        rl &&
          !unlinkedLineIds.has(rl.lineId) &&
          rl.matchedUnit &&
          rl.matchedUnit.panels.some(
            (p) => panelHasArtwork(p) && !panelPlacements.has(p.id)
          )
      ) || (attachmentsByLineId.get(targetLineId)?.length || 0) > 0;

    const strategy = preferredStrategy || (hasExistingDraw ? 'append' : 'replace');
    setPlacement(panelId, { mode: 'attach', targetLineId, strategy });
    if (selectedOrphanPanelId === panelId) setSelectedOrphanPanelId(null);
  };

  const handleApproveAllCleanAndMoved = () => {
    setApprovedSceneKeys((prev) => {
      const next = new Set(prev);
      for (const sc of plan.scenes) {
        if (sc.status === 'unchanged' || sc.status === 'moved') {
          next.add(sc.key);
        }
      }
      return next;
    });
  };

  const toggleApproveScene = (sceneKey: string) => {
    setApprovedSceneKeys((prev) => {
      const next = new Set(prev);
      if (next.has(sceneKey)) {
        next.delete(sceneKey);
      } else {
        next.add(sceneKey);
        // Auto-advance to the next unapproved changed scene for rapid chunk review
        const curIdx = plan.scenes.findIndex((s) => s.key === sceneKey);
        const nextUnapproved = plan.scenes.find(
          (s, i) => i > curIdx && !next.has(s.key) && s.status !== 'unchanged'
        );
        if (nextUnapproved) setSelectedSceneKey(nextUnapproved.key);
      }
      return next;
    });
  };

  const handleScrapAllCutInScene = (sceneKey: string) => {
    setPanelPlacements((prev) => {
      const next = new Map(prev);
      for (const item of orphanedDrawnPanels) {
        if (item.sceneKey === sceneKey && !next.has(item.panel.id)) {
          next.set(item.panel.id, { mode: 'scrap' });
        }
      }
      return next;
    });
  };

  const handleMoveCutSceneBoardsToTargetScene = (fromSceneKey: string, targetSceneKey: string) => {
    const targetScene = plan.scenes.find((s) => s.key === targetSceneKey);
    if (!targetScene || targetScene.revisedLines.length === 0) return;
    const toMove = orphanedDrawnPanels.filter(
      (item) => item.sceneKey === fromSceneKey && !panelPlacements.has(item.panel.id)
    );
    if (toMove.length === 0) return;

    // Prefer non-slugline lines in target scene
    const candidateLines = targetScene.revisedLines.filter((l) => l.line.scriptType !== 'slugline');
    const lines = candidateLines.length > 0 ? candidateLines : targetScene.revisedLines;

    setPanelPlacements((prev) => {
      const next = new Map(prev);
      toMove.forEach((item, idx) => {
        const targetLine = lines[Math.min(idx, lines.length - 1)];
        const alreadyUsed = idx >= lines.length;
        next.set(item.panel.id, {
          mode: 'attach',
          targetLineId: targetLine.lineId,
          strategy: alreadyUsed ? 'append' : 'replace',
        });
      });
      return next;
    });
    setSelectedSceneKey(targetSceneKey);
  };

  const statusBadgeStyle = (status: CompareSceneDiff['status']): React.CSSProperties => {
    if (status === 'new') {
      return {
        background: 'rgba(56, 189, 248, 0.18)',
        color: '#7dd3fc',
        border: '1px solid rgba(56, 189, 248, 0.4)',
      };
    }
    if (status === 'moved') {
      return {
        background: 'rgba(192, 132, 252, 0.16)',
        color: '#d8b4fe',
        border: '1px solid rgba(192, 132, 252, 0.35)',
      };
    }
    if (status === 'updated') {
      return {
        background: 'rgba(250, 204, 21, 0.14)',
        color: '#fde047',
        border: '1px solid rgba(250, 204, 21, 0.35)',
      };
    }
    if (status === 'cut') {
      return {
        background: 'rgba(248, 113, 113, 0.16)',
        color: '#fca5a5',
        border: '1px solid rgba(248, 113, 113, 0.35)',
      };
    }
    return {
      background: 'rgba(255, 255, 255, 0.08)',
      color: '#a3a3a3',
      border: '1px solid rgba(255, 255, 255, 0.14)',
    };
  };

  const nonCutScenes = useMemo(
    () => plan.scenes.filter((s) => s.status !== 'cut'),
    [plan.scenes]
  );

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 950,
        background: 'rgba(0, 0, 0, 0.78)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 18,
      }}
    >
      <div
        style={{
          width: 'min(1260px, 96vw)',
          height: 'min(860px, 92vh)',
          background: '#1c1c1c',
          border: '1px solid rgba(255,255,255,0.14)',
          borderRadius: 12,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          color: '#e5e5e5',
        }}
      >
        {/* Top Header */}
        <div
          style={{
            padding: '12px 16px',
            background: '#222222',
            borderBottom: '1px solid rgba(255,255,255,0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Layers size={15} color="#a3a3a3" />
              <span style={{ fontWeight: 700, fontSize: 14 }}>Script Compare &amp; Merge</span>
              <span
                className="font-script"
                style={{ fontSize: 11.5, color: '#9a9a9a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {fileName}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11 }}>
              <span style={{ color: '#a3a3a3' }}>{plan.summary.unchangedScenes} unchanged</span>
              <span style={{ color: '#d8b4fe' }}>{plan.summary.movedScenes} moved</span>
              <span style={{ color: '#fde047' }}>{plan.summary.updatedScenes} updated</span>
              <span style={{ color: '#7dd3fc' }}>{plan.summary.newScenes} new scenes</span>
              <span style={{ color: '#fca5a5' }}>{plan.summary.cutScenes} cut scenes</span>
              <span style={{ color: '#525252' }}>|</span>
              <span style={{ color: '#86efac' }}>
                {plan.summary.preservedDrawings + totalReattached} boards kept
              </span>
              <span
                style={{
                  color: totalUnresolvedAtRisk > 0 ? '#fca5a5' : '#86efac',
                  fontWeight: 700,
                }}
              >
                {totalUnresolvedAtRisk} cut board{totalUnresolvedAtRisk === 1 ? '' : 's'} unassigned
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="ss-btn"
              onClick={handleApproveAllCleanAndMoved}
              style={{ fontSize: 11.5, padding: '5px 10px' }}
              title="Approve every scene that is identical or cleanly relocated without line changes"
            >
              <CheckCheck size={13} />
              Approve Clean &amp; Moved ({plan.summary.unchangedScenes + plan.summary.movedScenes})
            </button>
            <button
              type="button"
              className="ss-btn"
              onClick={onCancel}
              style={{ padding: '5px 7px' }}
              title="Cancel import"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Main Split Body */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
          {/* LEFT: Scene Outline Diff List */}
          <div
            style={{
              width: 310,
              flexShrink: 0,
              borderRight: '1px solid rgba(255,255,255,0.1)',
              background: '#181818',
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
            }}
          >
            {/* Filter Tabs */}
            <div
              style={{
                display: 'flex',
                gap: 4,
                padding: '8px 8px 6px',
                borderBottom: '1px solid rgba(255,255,255,0.08)',
                flexWrap: 'wrap',
              }}
            >
              {(
                [
                  { id: 'all', label: `All (${plan.scenes.length})` },
                  {
                    id: 'changed',
                    label: `Changed (${plan.scenes.filter((s) => s.status !== 'unchanged').length})`,
                  },
                  {
                    id: 'at-risk',
                    label: `At Risk (${Array.from(unresolvedAtRiskByScene.values()).filter((v) => v > 0).length})`,
                  },
                  {
                    id: 'unapproved',
                    label: `To Review (${plan.scenes.length - approvedSceneKeys.size})`,
                  },
                ] as { id: SceneFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`ss-btn ${filter === tab.id ? 'ss-btn-active' : ''}`}
                  style={{ fontSize: 10.5, padding: '2px 7px' }}
                  onClick={() => setFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Scene List */}
            <div style={{ flex: 1, overflowY: 'auto', padding: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {filteredScenes.length === 0 ? (
                <div style={{ color: '#7a7a7a', fontSize: 12, textAlign: 'center', padding: 24 }}>
                  No scenes in this filter.
                </div>
              ) : (
                filteredScenes.map((sc) => {
                  const isSel = selectedScene?.key === sc.key;
                  const isApproved = approvedSceneKeys.has(sc.key);
                  const atRisk = unresolvedAtRiskByScene.get(sc.key) || 0;
                  return (
                    <button
                      key={sc.key}
                      type="button"
                      onClick={() => setSelectedSceneKey(sc.key)}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '7px 8px',
                        borderRadius: 6,
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 3,
                        background: isSel
                          ? '#2f2f2f'
                          : sc.status === 'new' || sc.status === 'updated'
                          ? 'rgba(56, 189, 248, 0.18)'
                          : '#202020',
                        border: isSel
                          ? '1px solid rgba(255,255,255,0.4)'
                          : sc.status === 'new' || sc.status === 'updated'
                          ? '1px solid rgba(56, 189, 248, 0.45)'
                          : '1px solid rgba(255,255,255,0.06)',
                        boxShadow:
                          sc.status === 'new' || sc.status === 'updated'
                            ? 'inset 4px 0 0 #38bdf8'
                            : 'none',
                        opacity: isApproved && !isSel ? 0.58 : 1,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <span
                            style={{
                              ...statusBadgeStyle(sc.status),
                              fontSize: 9,
                              fontWeight: 800,
                              padding: '1px 5px',
                              borderRadius: 4,
                              textTransform: 'uppercase',
                            }}
                          >
                            {sc.status === 'unchanged' ? 'OK' : sc.status}
                          </span>
                          {sc.sequenceCode && (
                            <span className="font-script" style={{ fontSize: 9.5, color: '#9a9a9a' }}>
                              SEQ {sc.sequenceCode}
                            </span>
                          )}
                          <span className="font-script" style={{ fontSize: 9.5, color: '#8a8a8a' }}>
                            {sc.newSceneNumber ? `SC ${sc.newSceneNumber}` : `OLD SC ${sc.oldSceneNumber}`}
                          </span>
                        </div>
                        {isApproved && <Check size={12} color="#86efac" />}
                      </div>

                      <div
                        className="font-script"
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: '#e5e5e5',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {sc.slugline}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10, color: '#8c8c8c' }}>
                        {sc.movedFromSceneNumber !== undefined && (
                          <span style={{ color: '#d8b4fe' }}>
                            SC {sc.movedFromSceneNumber} → SC {sc.newSceneNumber}
                          </span>
                        )}
                        {sc.preservedDrawnCount > 0 && (
                          <span style={{ color: '#86efac' }}>{sc.preservedDrawnCount} kept</span>
                        )}
                        {atRisk > 0 && (
                          <span style={{ color: '#fca5a5', fontWeight: 700 }}>{atRisk} at risk</span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* RIGHT: Selected Scene Diff + Interactive Panel Reconciliation */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {selectedScene ? (
              <>
                {/* Selected Scene Header + Chunk Actions */}
                <div
                  style={{
                    padding: '10px 14px',
                    background: selectedScene.status === 'new' ? 'rgba(56, 189, 248, 0.08)' : '#212121',
                    borderBottom: '1px solid rgba(255,255,255,0.09)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span
                        style={{
                          ...statusBadgeStyle(selectedScene.status),
                          fontSize: 10,
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: 4,
                          textTransform: 'uppercase',
                        }}
                      >
                        {selectedScene.status}
                      </span>
                      <span className="font-script" style={{ fontWeight: 700, fontSize: 13 }}>
                        {selectedScene.slugline}
                      </span>
                      {selectedScene.movedFromSceneNumber !== undefined && (
                        <span style={{ fontSize: 11, color: '#d8b4fe' }}>
                          (Relocated from SC {selectedScene.movedFromSceneNumber} → SC {selectedScene.newSceneNumber} · Map &amp; boards preserved)
                        </span>
                      )}
                    </div>
                    {selectedScene.oldSlugline && (
                      <div className="font-script" style={{ fontSize: 10.5, color: '#8a8a8a', marginTop: 2 }}>
                        Was: <span style={{ textDecoration: 'line-through' }}>{selectedScene.oldSlugline}</span>
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {(unresolvedAtRiskByScene.get(selectedScene.key) || 0) > 0 && (
                      <>
                        <select
                          className="ss-select"
                          defaultValue=""
                          onChange={(e) => {
                            if (e.target.value) {
                              handleMoveCutSceneBoardsToTargetScene(selectedScene.key, e.target.value);
                              e.target.value = '';
                            }
                          }}
                          style={{ fontSize: 11, padding: '3px 6px', maxWidth: 180 }}
                          title="Move all unassigned cut boards in this scene to a target scene in the new script"
                        >
                          <option value="" disabled>
                            Move cut boards to scene…
                          </option>
                          {nonCutScenes.map((ns) => (
                            <option key={ns.key} value={ns.key}>
                              SC {ns.newSceneNumber}: {ns.slugline.slice(0, 30)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="ss-btn"
                          style={{ fontSize: 11, padding: '4px 8px', color: '#fca5a5' }}
                          onClick={() => handleScrapAllCutInScene(selectedScene.key)}
                        >
                          <Trash2 size={12} /> Scrap Cut Boards
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className={`ss-btn ${approvedSceneKeys.has(selectedScene.key) ? 'ss-btn-active' : ''}`}
                      style={{
                        fontSize: 11.5,
                        padding: '4px 10px',
                        color: approvedSceneKeys.has(selectedScene.key) ? '#86efac' : '#e5e5e5',
                      }}
                      onClick={() => toggleApproveScene(selectedScene.key)}
                    >
                      <Check size={13} />
                      {approvedSceneKeys.has(selectedScene.key) ? 'Approved' : 'Approve Scene'}
                    </button>
                  </div>
                </div>

                {/* Cut / Orphaned Drawn Panels Tray (draggable onto any revised line!) */}
                {orphanedDrawnPanels.length > 0 && (
                  <div
                    style={{
                      padding: '8px 14px',
                      background: '#191919',
                      borderBottom: '1px solid rgba(255,255,255,0.1)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                        <span style={{ fontWeight: 700, color: '#fca5a5' }}>
                          Cut / Unlinked Drawn Panels
                        </span>
                        <span style={{ color: '#8a8a8a' }}>
                          Drag any board onto a script line below (or click a board, then click a line)
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <button
                          type="button"
                          className={`ss-btn ${trayScope === 'scene' ? 'ss-btn-active' : ''}`}
                          style={{ fontSize: 10, padding: '2px 7px' }}
                          onClick={() => setTrayScope('scene')}
                        >
                          This Scene ({orphanedDrawnPanels.filter((o) => o.sceneKey === selectedScene.key).length})
                        </button>
                        <button
                          type="button"
                          className={`ss-btn ${trayScope === 'all' ? 'ss-btn-active' : ''}`}
                          style={{ fontSize: 10, padding: '2px 7px' }}
                          onClick={() => setTrayScope('all')}
                        >
                          All Cut Boards ({orphanedDrawnPanels.length})
                        </button>
                      </div>
                    </div>

                    {visibleTrayPanels.length === 0 ? (
                      <div style={{ fontSize: 11, color: '#737373' }}>
                        No cut boards in this scene. Switch to “All Cut Boards” to drag boards from other cut scenes here.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                        {visibleTrayPanels.map(({ panel, reason }) => {
                          const pl = panelPlacements.get(panel.id);
                          const isSelectedOrphan = selectedOrphanPanelId === panel.id;
                          const targetMeta =
                            pl?.mode === 'attach' ? revisedLineById.get(pl.targetLineId) : undefined;
                          return (
                            <div
                              key={panel.id}
                              draggable
                              onDragStart={(e) => {
                                setDraggingPanelId(panel.id);
                                e.dataTransfer.setData('text/plain', panel.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={() => {
                                setDraggingPanelId(null);
                                setDropHoverLineId(null);
                              }}
                              onClick={() =>
                                setSelectedOrphanPanelId((cur) => (cur === panel.id ? null : panel.id))
                              }
                              style={{
                                width: 138,
                                flexShrink: 0,
                                background: isSelectedOrphan ? '#2e2e2e' : '#222222',
                                border: isSelectedOrphan
                                  ? '1.5px solid #38bdf8'
                                  : pl?.mode === 'attach'
                                  ? '1px solid rgba(134, 239, 172, 0.45)'
                                  : pl?.mode === 'scrap'
                                  ? '1px solid rgba(255,255,255,0.1)'
                                  : '1px solid rgba(248, 113, 113, 0.45)',
                                borderRadius: 6,
                                padding: 5,
                                cursor: 'grab',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                                opacity: pl?.mode === 'scrap' ? 0.55 : 1,
                              }}
                            >
                              <div style={{ position: 'relative', borderRadius: 4, overflow: 'hidden', background: '#111111' }}>
                                <PanelThumbnail
                                  elements={panel.elements}
                                  backgroundElements={panel.backgroundElements}
                                  canvasBgColor={panel.bgColor}
                                  aspectRatio={aspectRatio}
                                  width={126}
                                />
                                <span
                                  style={{
                                    position: 'absolute',
                                    top: 3,
                                    left: 3,
                                    background: 'rgba(0,0,0,0.72)',
                                    color: '#d4d4d4',
                                    fontSize: 8.5,
                                    padding: '1px 4px',
                                    borderRadius: 3,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 2,
                                  }}
                                >
                                  <GripVertical size={9} /> {reason}
                                </span>
                              </div>
                              <div
                                className="font-script"
                                style={{
                                  fontSize: 9.5,
                                  color: '#bdbdbd',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={panel.text}
                              >
                                {panel.character ? `${panel.character}: ` : ''}
                                {panel.text}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                                {pl?.mode === 'attach' ? (
                                  <span style={{ fontSize: 9, color: '#86efac', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    → SC {targetMeta?.sceneNumber} ({pl.strategy})
                                  </span>
                                ) : pl?.mode === 'scrap' ? (
                                  <span style={{ fontSize: 9, color: '#9a9a9a' }}>→ Scrap Bin</span>
                                ) : (
                                  <span style={{ fontSize: 9, color: '#fca5a5' }}>Unassigned</span>
                                )}
                                {pl ? (
                                  <button
                                    type="button"
                                    className="ss-btn"
                                    style={{ fontSize: 9, padding: '1px 4px' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPlacement(panel.id, null);
                                    }}
                                    title="Reset placement"
                                  >
                                    <RotateCcw size={9} />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="ss-btn"
                                    style={{ fontSize: 9, padding: '1px 5px', color: '#a3a3a3' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPlacement(panel.id, { mode: 'scrap' });
                                    }}
                                    title="Send to Scrap Bin"
                                  >
                                    Scrap
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Revised Scene Lines (Drop Targets!) */}
                <div style={{ flex: 1, overflowY: 'auto', padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {selectedScene.status === 'cut' ? (
                    <div style={{ padding: 16, background: '#222222', borderRadius: 8, fontSize: 12, color: '#bdbdbd' }}>
                      <div style={{ fontWeight: 700, color: '#fca5a5', marginBottom: 6 }}>
                        This scene was removed in the revised script.
                      </div>
                      <div>
                        Any drawn boards from this scene are shown in the tray above. You can move them to another scene using{' '}
                        <strong>“Move cut boards to scene…”</strong>, drag them after switching to a target scene (with{' '}
                        <strong>All Cut Boards</strong> selected), or leave them to go safely into the Scrap Bin.
                      </div>
                    </div>
                  ) : (
                    selectedScene.revisedLines.map((rl) => {
                      const isUnlinked = unlinkedLineIds.has(rl.lineId);
                      const effectiveMatched = isUnlinked ? undefined : rl.matchedUnit;
                      const survivingMatchedPanels = effectiveMatched
                        ? effectiveMatched.panels.filter((p) => !panelPlacements.has(p.id))
                        : [];
                      const attachedPanels = attachmentsByLineId.get(rl.lineId) || [];
                      const isDropHover = dropHoverLineId === rl.lineId;
                      const isBlueLine =
                        selectedScene.status === 'new' || rl.status === 'new' || rl.status === 'updated' || isUnlinked;

                      return (
                        <div
                          key={rl.lineId}
                          onDragOver={(e) => {
                            if (!draggingPanelId) return;
                            e.preventDefault();
                            setDropHoverLineId(rl.lineId);
                          }}
                          onDragLeave={() => {
                            setDropHoverLineId((cur) => (cur === rl.lineId ? null : cur));
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const pid = draggingPanelId || e.dataTransfer.getData('text/plain');
                            setDraggingPanelId(null);
                            setDropHoverLineId(null);
                            if (pid) {
                              handleAttachPanelToLine(pid, rl.lineId);
                            }
                          }}
                          onClick={() => {
                            if (selectedOrphanPanelId) {
                              handleAttachPanelToLine(selectedOrphanPanelId, rl.lineId);
                            }
                          }}
                          style={{
                            padding: '7px 10px',
                            borderRadius: 6,
                            background: isDropHover
                              ? 'rgba(56, 189, 248, 0.30)'
                              : isBlueLine
                              ? 'rgba(56, 189, 248, 0.18)'
                              : '#222222',
                            border: isDropHover
                              ? '1.5px dashed #38bdf8'
                              : selectedOrphanPanelId
                              ? '1px dashed rgba(56, 189, 248, 0.45)'
                              : isBlueLine
                              ? '1px solid rgba(56, 189, 248, 0.45)'
                              : '1px solid rgba(255,255,255,0.06)',
                            boxShadow: isBlueLine ? 'inset 3px 0 0 #38bdf8' : 'none',
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 12,
                            cursor: selectedOrphanPanelId ? 'pointer' : 'default',
                          }}
                        >
                          {/* Script text column */}
                          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  fontSize: 9,
                                  fontWeight: 700,
                                  textTransform: 'uppercase',
                                  color:
                                    rl.status === 'new' || isUnlinked
                                      ? '#7dd3fc'
                                      : rl.status === 'updated'
                                      ? '#fde047'
                                      : '#7a7a7a',
                                }}
                              >
                                {isUnlinked ? 'NEW (UNLINKED)' : rl.status}
                              </span>
                              {rl.line.character && (
                                <span className="font-script" style={{ fontSize: 10.5, fontWeight: 700, color: '#d4d4d4' }}>
                                  {rl.line.character}
                                </span>
                              )}
                              {rl.isFuzzyMatch && !isUnlinked && rl.similarity !== undefined && (
                                <span style={{ fontSize: 9.5, color: '#fde047' }}>
                                  ~{Math.round(rl.similarity * 100)}% match
                                </span>
                              )}
                              {rl.isFuzzyMatch && rl.matchedUnit && (
                                <button
                                  type="button"
                                  className="ss-btn"
                                  style={{ fontSize: 9.5, padding: '1px 5px' }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setUnlinkedLineIds((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(rl.lineId)) next.delete(rl.lineId);
                                      else next.add(rl.lineId);
                                      return next;
                                    });
                                  }}
                                >
                                  <Link2Off size={10} /> {isUnlinked ? 'Relink' : 'Unlink'}
                                </button>
                              )}
                            </div>

                            {effectiveMatched && rl.status === 'updated' && (
                              <div
                                className="font-script"
                                style={{
                                  fontSize: 10.5,
                                  color: '#8a8a8a',
                                  textDecoration: 'line-through',
                                }}
                              >
                                {effectiveMatched.primaryPanel.text}
                              </div>
                            )}

                            <div
                              className="font-script"
                              style={{
                                fontSize: 12,
                                fontWeight: rl.line.scriptType === 'slugline' ? 700 : 400,
                                color: rl.line.scriptType === 'slugline' ? '#fde047' : '#efefef',
                              }}
                            >
                              {rl.line.text}
                            </div>
                          </div>

                          {/* Drawn panel thumbnails attached to this line */}
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: 320 }}>
                            {survivingMatchedPanels.filter(panelHasArtwork).map((p) => (
                              <div
                                key={p.id}
                                draggable
                                onDragStart={(e) => {
                                  setDraggingPanelId(p.id);
                                  e.dataTransfer.setData('text/plain', p.id);
                                }}
                                onDragEnd={() => {
                                  setDraggingPanelId(null);
                                  setDropHoverLineId(null);
                                }}
                                title="Drag to move this board to a different line"
                                style={{
                                  borderRadius: 4,
                                  overflow: 'hidden',
                                  border: '1px solid rgba(134, 239, 172, 0.45)',
                                  background: '#111111',
                                  cursor: 'grab',
                                }}
                              >
                                <PanelThumbnail
                                  elements={p.elements}
                                  backgroundElements={p.backgroundElements}
                                  canvasBgColor={p.bgColor}
                                  aspectRatio={aspectRatio}
                                  width={78}
                                />
                              </div>
                            ))}

                            {attachedPanels.map(({ panel, strategy }) => (
                              <div
                                key={panel.id}
                                style={{
                                  borderRadius: 4,
                                  overflow: 'hidden',
                                  border: '1.5px solid #38bdf8',
                                  background: '#141414',
                                  display: 'flex',
                                  flexDirection: 'column',
                                }}
                              >
                                <PanelThumbnail
                                  elements={panel.elements}
                                  backgroundElements={panel.backgroundElements}
                                  canvasBgColor={panel.bgColor}
                                  aspectRatio={aspectRatio}
                                  width={78}
                                />
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    padding: '1px 3px',
                                    background: '#1c1c1c',
                                    fontSize: 8.5,
                                  }}
                                >
                                  <button
                                    type="button"
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      color: '#7dd3fc',
                                      cursor: 'pointer',
                                      padding: 0,
                                      fontSize: 8.5,
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const nextStrat =
                                        strategy === 'replace'
                                          ? 'append'
                                          : strategy === 'append'
                                          ? 'alt'
                                          : 'replace';
                                      setPlacement(panel.id, {
                                        mode: 'attach',
                                        targetLineId: rl.lineId,
                                        strategy: nextStrat,
                                      });
                                    }}
                                    title="Click to cycle: Replace / Append Beat / Stack as Alt Drawing"
                                  >
                                    {strategy === 'alt' ? 'Alt' : strategy === 'append' ? '+Beat' : 'Main'}
                                  </button>
                                  <button
                                    type="button"
                                    style={{
                                      background: 'none',
                                      border: 'none',
                                      color: '#fca5a5',
                                      cursor: 'pointer',
                                      padding: 0,
                                      fontSize: 9,
                                    }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPlacement(panel.id, null);
                                    }}
                                    title="Detach board"
                                  >
                                    ×
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>

        {/* Footer Commit Bar */}
        <div
          style={{
            padding: '10px 16px',
            background: '#222222',
            borderTop: '1px solid rgba(255,255,255,0.1)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ fontSize: 11.5, color: '#a3a3a3', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span>
              <strong style={{ color: '#e5e5e5' }}>{approvedSceneKeys.size}</strong> / {plan.scenes.length} scenes approved
            </span>
            <span>·</span>
            <span style={{ color: '#86efac' }}>
              {plan.summary.preservedDrawings + totalReattached} boards preserved
            </span>
            <span>·</span>
            <span style={{ color: totalScrap > 0 ? '#fca5a5' : '#a3a3a3' }}>
              {totalScrap} to Scrap Bin
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className="ss-btn" onClick={onCancel} style={{ padding: '6px 12px', fontSize: 12 }}>
              Cancel
            </button>
            <button
              type="button"
              className="ss-btn ss-btn-active"
              onClick={() => onApply({ unlinkedLineIds, panelPlacements })}
              style={{ padding: '6px 14px', fontSize: 12, fontWeight: 700 }}
            >
              Apply Revised Script <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
