import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  StickyNote,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { ProjectNote, StoryboardPanel } from '../types';

interface NotesWidgetProps {
  notes: ProjectNote[];
  panels: StoryboardPanel[];
  topOffset: number;
  rightOffset?: number;
  onAddNote: (text: string, panelId?: string, panelIndexHint?: number, excerpt?: string) => void;
  onToggleNoteDone: (noteId: string) => void;
  onDeleteNote: (noteId: string) => void;
  onClearCompletedBin: () => void;
  onJumpToPanel: (panelIndex: number) => void;
}

export const NotesWidget: React.FC<NotesWidgetProps> = ({
  notes,
  panels,
  topOffset,
  rightOffset = 12,
  onAddNote,
  onToggleNoteDone,
  onDeleteNote,
  onClearCompletedBin,
  onJumpToPanel,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [showBin, setShowBin] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [expandedNoteIds, setExpandedNoteIds] = useState<Set<string>>(new Set());
  const wrapRef = useRef<HTMLDivElement>(null);

  const toggleNoteExpand = (noteId: string) => {
    setExpandedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  };

  const activeNotes = useMemo(() => notes.filter((n) => !n.done), [notes]);
  const completedNotes = useMemo(() => notes.filter((n) => n.done), [notes]);

  // Close popover when clicking outside
  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && e.target instanceof Node && !wrapRef.current.contains(e.target)) {
        setExpanded(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [expanded]);

  const resolvePanelIndex = (note: ProjectNote): number | null => {
    if (note.panelId) {
      const idx = panels.findIndex((p) => p.id === note.panelId);
      if (idx >= 0) return idx;
    }
    if (note.panelIndexHint !== undefined && note.panelIndexHint >= 0 && note.panelIndexHint < panels.length) {
      return note.panelIndexHint;
    }
    return null;
  };

  const handleSubmit = () => {
    const title = titleDraft.trim();
    const body = bodyDraft.trim();
    const combined = title && body ? `${title}\n${body}` : title || body;
    if (!combined) return;
    onAddNote(combined);
    setTitleDraft('');
    setBodyDraft('');
  };

  return (
    <div
      ref={wrapRef}
      style={{
        position: 'fixed',
        top: `calc(${topOffset}px + var(--ss-safe-top))`,
        right: rightOffset,
        zIndex: 51,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-end',
        transition: 'right 180ms ease',
      }}
    >
      {/* Compact Expandable Bubble directly below the % Done Circle Graph */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="ss-panel-bar"
        title="Notes & To-Do Checklist"
        style={{
          borderRadius: 999,
          padding: '5px 10px',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          cursor: 'pointer',
          color: '#e5e5e5',
          border: expanded
            ? '1px solid rgba(255,255,255,0.38)'
            : '1px solid rgba(255,255,255,0.12)',
          boxShadow: '0 6px 18px rgba(0,0,0,0.45)',
          fontSize: 11,
          fontWeight: 600,
        }}
      >
        <StickyNote size={13} color="#e5e5e5" />
        <span>Notes</span>
        {activeNotes.length > 0 && (
          <span
            className="font-script"
            style={{
              background: '#e5e5e5',
              color: '#141414',
              borderRadius: 99,
              padding: '0 5px',
              fontSize: 10,
              fontWeight: 800,
              lineHeight: '15px',
            }}
          >
            {activeNotes.length}
          </span>
        )}
      </button>

      {/* Expanded Notes Bubble Panel */}
      {expanded && (
        <div
          className="ss-panel-bar"
          style={{
            marginTop: 8,
            width: 320,
            maxHeight: '62vh',
            borderRadius: 12,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 16px 42px rgba(0,0,0,0.68)',
          }}
        >
          {/* Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '9px 12px',
              background: '#222222',
              borderBottom: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 700 }}>
              <StickyNote size={14} />
              <span>{showBin ? 'Completed Notes Bin' : 'Project Notes'}</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                className={`ss-btn ${showBin ? 'ss-btn-active' : ''}`}
                style={{ padding: '2px 7px', fontSize: 10.5 }}
                onClick={() => setShowBin((v) => !v)}
                title={showBin ? 'Back to active checklist' : 'View completed notes bin'}
              >
                <Archive size={11} />
                {showBin ? 'Active' : `Done (${completedNotes.length})`}
              </button>
              <button
                className="ss-btn"
                style={{ padding: 3 }}
                onClick={() => setExpanded(false)}
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {/* Add New Note: 1-line box + 3-line box (no placeholder clutter) */}
          {!showBin && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                padding: '8px 10px',
                borderBottom: '1px solid rgba(255,255,255,0.07)',
                background: '#1a1a1a',
              }}
            >
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  className="ss-input"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSubmit();
                    }
                  }}
                  style={{ flex: 1, fontSize: 12, fontWeight: 600, padding: '4px 8px' }}
                />
                <button
                  className="ss-btn ss-btn-active"
                  style={{ padding: '5px 8px' }}
                  onClick={handleSubmit}
                  disabled={!titleDraft.trim() && !bodyDraft.trim()}
                  title="Add Note (Enter)"
                >
                  <Plus size={14} />
                </button>
              </div>
              <textarea
                className="ss-input"
                value={bodyDraft}
                onChange={(e) => setBodyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                rows={3}
                style={{ width: '100%', fontSize: 11.5, padding: '5px 8px', resize: 'vertical', lineHeight: 1.35 }}
              />
            </div>
          )}

          {/* Completed Bin Clear Bar */}
          {showBin && completedNotes.length > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 10px',
                background: '#1a1a1a',
                borderBottom: '1px solid rgba(255,255,255,0.07)',
                fontSize: 11,
                color: '#999999',
              }}
            >
              <span>{completedNotes.length} finished note{completedNotes.length === 1 ? '' : 's'}</span>
              <button
                className="ss-btn"
                style={{ padding: '2px 7px', fontSize: 10.5, color: '#f87171' }}
                onClick={onClearCompletedBin}
              >
                <Trash2 size={11} /> Clear Bin
              </button>
            </div>
          )}

          {/* Checklist / Bin Items */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            {(showBin ? completedNotes : activeNotes).length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  color: '#7a7a7a',
                  fontSize: 11.5,
                  padding: '22px 10px',
                }}
              >
                {showBin
                  ? 'No completed notes in the bin.'
                  : 'No active notes. Add one above or attach a note to any panel or highlighted line.'}
              </div>
            ) : (
              (showBin ? completedNotes : activeNotes).map((note) => {
                const targetIdx = resolvePanelIndex(note);
                const lines = note.text.split(/\r?\n/);
                const headline = lines[0] || '';
                const bodyText = lines.slice(1).join('\n').trim();
                const hasBody = bodyText.length > 0;
                const isNoteExpanded = expandedNoteIds.has(note.id);
                return (
                  <div
                    key={note.id}
                    style={{
                      background: '#242424',
                      borderRadius: 8,
                      padding: '7px 9px',
                      border: '1px solid rgba(255,255,255,0.07)',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onToggleNoteDone(note.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        padding: 1,
                        marginTop: 1,
                        cursor: 'pointer',
                        color: note.done ? '#4ade80' : '#a3a3a3',
                        flexShrink: 0,
                      }}
                      title={note.done ? 'Restore to active notes' : 'Mark finished (moves to bin)'}
                    >
                      {note.done ? <RotateCcw size={13} /> : <Square size={14} />}
                    </button>

                    <div
                      style={{ flex: 1, minWidth: 0, cursor: hasBody ? 'pointer' : 'default' }}
                      onClick={() => {
                        if (hasBody) toggleNoteExpand(note.id);
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 12,
                          fontWeight: 600,
                          lineHeight: 1.35,
                          color: note.done ? '#8c8c8c' : '#f2f2f2',
                          textDecoration: note.done ? 'line-through' : 'none',
                          wordBreak: 'break-word',
                        }}
                      >
                        {hasBody && (
                          <span style={{ color: '#999999', display: 'inline-flex', flexShrink: 0 }}>
                            {isNoteExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          </span>
                        )}
                        <span>{headline}</span>
                      </div>

                      {hasBody && isNoteExpanded && (
                        <div
                          style={{
                            marginTop: 5,
                            paddingLeft: 16,
                            fontSize: 11.5,
                            lineHeight: 1.42,
                            color: note.done ? '#777777' : '#cccccc',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                          }}
                        >
                          {bodyText}
                        </div>
                      )}

                      {(targetIdx !== null || note.excerpt) && (
                        <button
                          type="button"
                          onClick={() => {
                            if (targetIdx !== null) {
                              onJumpToPanel(targetIdx);
                              setExpanded(false);
                            }
                          }}
                          className="font-script"
                          style={{
                            marginTop: 4,
                            background: 'rgba(255,255,255,0.07)',
                            border: 'none',
                            borderRadius: 4,
                            padding: '2px 6px',
                            fontSize: 10,
                            color: '#bdbdbd',
                            cursor: targetIdx !== null ? 'pointer' : 'default',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            maxWidth: '100%',
                            textAlign: 'left',
                          }}
                          title={targetIdx !== null ? `Jump to Panel #${targetIdx + 1}` : undefined}
                        >
                          {targetIdx !== null && <CornerDownLeft size={10} />}
                          {targetIdx !== null && <strong>#{targetIdx + 1}</strong>}
                          {note.excerpt && (
                            <span
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                maxWidth: 180,
                              }}
                            >
                              “{note.excerpt}”
                            </span>
                          )}
                        </button>
                      )}
                    </div>

                    {showBin && (
                      <button
                        type="button"
                        onClick={() => onDeleteNote(note.id)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          padding: 2,
                          cursor: 'pointer',
                          color: '#808080',
                          flexShrink: 0,
                        }}
                        title="Delete permanently"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
