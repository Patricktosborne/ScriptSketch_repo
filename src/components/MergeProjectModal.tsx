import React, { useMemo, useState } from 'react';
import { FolderOpen, GitCompare, GitMerge, Layers, ListPlus, Replace, X } from 'lucide-react';
import { ScriptSketchProject, StoryboardPanel } from '../types';

export type ProjectMergeStrategy =
  | 'replace'
  | 'merge-keep-current'
  | 'merge-prefer-incoming'
  | 'append-end'
  | 'insert-after-current';

export type SequenceMergeAction = 'skip' | 'replace' | 'append' | 'insert-after-current';

export interface SequenceMergeItem {
  key: string;
  label: string;
  sequenceCode?: string;
  incomingPanels: StoryboardPanel[];
  action: SequenceMergeAction;
}

interface MergeProjectModalProps {
  currentProjectName: string;
  currentPanels: StoryboardPanel[];
  incomingProject: ScriptSketchProject;
  incomingFileName: string;
  onConfirm: (strategy: ProjectMergeStrategy) => void;
  onConfirmSequenceMerge: (items: SequenceMergeItem[]) => void;
  onCancel: () => void;
}

interface SequenceChunk {
  key: string;
  label: string;
  sequenceCode?: string;
  panels: StoryboardPanel[];
  drawnCount: number;
  fingerprint: string;
}

function groupPanelsIntoSequenceChunks(panels: StoryboardPanel[]): SequenceChunk[] {
  const chunks: SequenceChunk[] = [];
  let unassignedCounter = 0;

  for (const p of panels) {
    const code = p.sequenceCode;
    const prev = chunks.length > 0 ? chunks[chunks.length - 1] : null;
    if (code && prev && prev.sequenceCode === code) {
      prev.panels.push(p);
      if (p.elements.length > 0) prev.drawnCount++;
    } else if (code) {
      chunks.push({
        key: `SEQ-${code}`,
        label: `SEQ ${code}`,
        sequenceCode: code,
        panels: [p],
        drawnCount: p.elements.length > 0 ? 1 : 0,
        fingerprint: '',
      });
    } else if (prev && !prev.sequenceCode && p.scriptType !== 'slugline') {
      prev.panels.push(p);
      if (p.elements.length > 0) prev.drawnCount++;
    } else {
      unassignedCounter++;
      const slug = p.scriptType === 'slugline' ? p.text : `Section ${unassignedCounter}`;
      chunks.push({
        key: `UNASSIGNED-${unassignedCounter}-${slug.slice(0, 20)}`,
        label: slug,
        sequenceCode: undefined,
        panels: [p],
        drawnCount: p.elements.length > 0 ? 1 : 0,
        fingerprint: '',
      });
    }
  }

  for (const c of chunks) {
    c.fingerprint = c.panels
      .map((p) => `${p.normalizedKey}|${p.elements.length}|${p.durationSeconds}`)
      .join('||');
  }
  return chunks;
}

export const MergeProjectModal: React.FC<MergeProjectModalProps> = ({
  currentProjectName,
  currentPanels,
  incomingProject,
  incomingFileName,
  onConfirm,
  onConfirmSequenceMerge,
  onCancel,
}) => {
  const [tab, setTab] = useState<'quick' | 'compare'>('quick');
  const [strategy, setStrategy] = useState<ProjectMergeStrategy>('replace');

  const currentChunks = useMemo(() => groupPanelsIntoSequenceChunks(currentPanels), [currentPanels]);
  const incomingChunks = useMemo(
    () => groupPanelsIntoSequenceChunks(incomingProject.panels),
    [incomingProject.panels]
  );

  // Compare incoming chunks against current project by sequenceCode or matching label
  const comparedRows = useMemo(() => {
    const currBySeq = new Map<string, SequenceChunk>();
    const currByLabel = new Map<string, SequenceChunk>();
    currentChunks.forEach((c) => {
      if (c.sequenceCode) currBySeq.set(c.sequenceCode, c);
      currByLabel.set(c.label.toUpperCase(), c);
    });

    return incomingChunks.map((inc) => {
      const match = inc.sequenceCode
        ? currBySeq.get(inc.sequenceCode)
        : currByLabel.get(inc.label.toUpperCase());
      let status: 'new' | 'modified' | 'identical' = 'new';
      if (match) {
        status = match.fingerprint === inc.fingerprint ? 'identical' : 'modified';
      }
      return { incoming: inc, currentMatch: match, status };
    });
  }, [currentChunks, incomingChunks]);

  const [seqActions, setSeqActions] = useState<Record<string, SequenceMergeAction>>(() => {
    const init: Record<string, SequenceMergeAction> = {};
    for (const row of comparedRows) {
      if (row.status === 'identical') init[row.incoming.key] = 'skip';
      else if (row.status === 'modified') init[row.incoming.key] = 'replace';
      else init[row.incoming.key] = 'append';
    }
    return init;
  });

  const activeSequenceChanges = comparedRows.filter(
    (r) => (seqActions[r.incoming.key] || 'skip') !== 'skip'
  ).length;

  const incomingDrawn = incomingProject.panels.filter((p) => p.elements.length > 0).length;

  const options: {
    id: ProjectMergeStrategy;
    title: string;
    desc: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'replace',
      title: 'Open & Replace Current Project',
      desc: 'Close the current storyboard and open the selected .sksk file.',
      icon: <Replace size={16} />,
    },
    {
      id: 'merge-keep-current',
      title: 'Merge Matching Lines (Keep Current Drawings)',
      desc: 'Match script lines and fill in blank panels using drawings from the incoming file.',
      icon: <GitMerge size={16} />,
    },
    {
      id: 'merge-prefer-incoming',
      title: 'Merge Matching Lines (Incoming Overwrites)',
      desc: 'Match script lines and replace drawings with the incoming file wherever it has artwork.',
      icon: <GitMerge size={16} />,
    },
    {
      id: 'append-end',
      title: 'Append Incoming Project at End',
      desc: 'Keep all current panels and add the incoming panels onto the end of the storyboard.',
      icon: <ListPlus size={16} />,
    },
    {
      id: 'insert-after-current',
      title: 'Insert Incoming Project After Current Panel',
      desc: 'Splice all incoming panels directly after the panel you are currently viewing.',
      icon: <FolderOpen size={16} />,
    },
  ];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        background: 'rgba(0,0,0,0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={onCancel}
    >
      <div
        className="ss-panel-bar"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: tab === 'compare' ? 'min(760px, 96vw)' : 'min(540px, 96vw)',
          maxHeight: '88vh',
          borderRadius: 12,
          padding: 20,
          boxShadow: '0 20px 60px rgba(0,0,0,0.65)',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <strong style={{ fontSize: 15 }}>Open / Compare / Merge ScriptSketch File</strong>
          <button className="ss-btn" onClick={onCancel}>
            <X size={15} />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          style={{
            display: 'inline-flex',
            background: '#161616',
            borderRadius: 8,
            padding: 3,
            border: '1px solid rgba(255,255,255,0.08)',
            alignSelf: 'flex-start',
          }}
        >
          <button
            className={`ss-btn ${tab === 'quick' ? 'ss-btn-active' : ''}`}
            style={{ padding: '4px 11px', fontSize: 12 }}
            onClick={() => setTab('quick')}
          >
            <GitMerge size={13} /> Whole File
          </button>
          <button
            className={`ss-btn ${tab === 'compare' ? 'ss-btn-active' : ''}`}
            style={{ padding: '4px 11px', fontSize: 12 }}
            onClick={() => setTab('compare')}
          >
            <GitCompare size={13} /> Compare &amp; Merge Sequences ({incomingChunks.length})
          </button>
        </div>

        <div
          className="font-script"
          style={{
            background: '#202020',
            borderRadius: 8,
            padding: '9px 12px',
            fontSize: 11.5,
            color: '#cccccc',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
          }}
        >
          <div>
            Current: <strong>{currentProjectName}</strong> ({currentPanels.length} panels)
          </div>
          <div>
            Incoming: <strong>{incomingFileName}</strong> ({incomingProject.panels.length} panels,{' '}
            {incomingDrawn} drawn)
          </div>
        </div>

        {tab === 'quick' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, overflowY: 'auto' }}>
            {options.map((opt) => {
              const active = strategy === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStrategy(opt.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 11,
                    padding: '10px 12px',
                    borderRadius: 8,
                    textAlign: 'left',
                    background: active ? 'rgba(255,255,255,0.14)' : '#1e1e1e',
                    border: active
                      ? '1px solid rgba(255,255,255,0.42)'
                      : '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <div style={{ marginTop: 2, color: active ? '#ffffff' : '#999999' }}>
                    {opt.icon}
                  </div>
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f0f0f0' }}>
                      {opt.title}
                    </div>
                    <div style={{ fontSize: 11, color: '#999999', marginTop: 2 }}>{opt.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              paddingRight: 4,
            }}
          >
            {comparedRows.map(({ incoming, currentMatch, status }) => {
              const action = seqActions[incoming.key] || 'skip';
              const badgeColor =
                status === 'new'
                  ? '#4ade80'
                  : status === 'modified'
                  ? '#facc15'
                  : '#888888';

              return (
                <div
                  key={incoming.key}
                  style={{
                    background: '#1e1e1e',
                    border: '1px solid rgba(255,255,255,0.09)',
                    borderLeft: `3px solid ${badgeColor}`,
                    borderRadius: 8,
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 200, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Layers size={13} color={badgeColor} />
                      <strong className="font-script" style={{ fontSize: 12.5, color: '#f2f2f2' }}>
                        {incoming.label}
                      </strong>
                      <span
                        className="font-script"
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          color: '#141414',
                          background: badgeColor,
                          padding: '1px 6px',
                          borderRadius: 99,
                        }}
                      >
                        {status.toUpperCase()}
                      </span>
                    </div>
                    <div className="font-script" style={{ fontSize: 10.5, color: '#a3a3a3', marginTop: 4 }}>
                      Incoming: {incoming.panels.length} panels ({incoming.drawnCount} drawn)
                      {currentMatch
                        ? ` · Current: ${currentMatch.panels.length} panels (${currentMatch.drawnCount} drawn)`
                        : ' · Not in current file'}
                    </div>
                  </div>

                  <select
                    className="ss-select"
                    value={action}
                    onChange={(e) =>
                      setSeqActions((prev) => ({
                        ...prev,
                        [incoming.key]: e.target.value as SequenceMergeAction,
                      }))
                    }
                    style={{ fontSize: 11.5, minWidth: 175 }}
                  >
                    <option value="skip">Skip (Do Nothing)</option>
                    {currentMatch && (
                      <option value="replace">Replace Matching Sequence</option>
                    )}
                    <option value="append">Append at End</option>
                    <option value="insert-after-current">Insert After Current Panel</option>
                  </select>
                </div>
              );
            })}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button className="ss-btn" onClick={onCancel}>
            Cancel
          </button>
          {tab === 'quick' ? (
            <button
              className="ss-btn ss-btn-active"
              style={{ fontWeight: 600, padding: '7px 14px' }}
              onClick={() => onConfirm(strategy)}
            >
              Continue
            </button>
          ) : (
            <button
              className="ss-btn ss-btn-active"
              style={{ fontWeight: 600, padding: '7px 14px' }}
              disabled={activeSequenceChanges === 0}
              onClick={() => {
                const plan: SequenceMergeItem[] = comparedRows
                  .map((r) => ({
                    key: r.incoming.key,
                    label: r.incoming.label,
                    sequenceCode: r.incoming.sequenceCode,
                    incomingPanels: r.incoming.panels,
                    action: seqActions[r.incoming.key] || 'skip',
                  }))
                  .filter((item) => item.action !== 'skip');
                onConfirmSequenceMerge(plan);
              }}
            >
              Apply {activeSequenceChanges} Sequence Change{activeSequenceChanges === 1 ? '' : 's'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
