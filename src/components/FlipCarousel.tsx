import React, { useEffect, useRef, useState } from 'react';
import { StoryboardPanel } from '../types';
import { PanelThumbnail } from './PanelThumbnail';

interface FlipCarouselProps {
  panels: StoryboardPanel[];
  currentIndex: number;
  aspectRatio: number;
  canvasBgColor?: string;
  navMinIndex?: number;
  navMaxIndex?: number;
  boundaryBumpTick?: number;
  onSelectPanel: (index: number) => void;
}

/**
 * Compact 5-panel carousel (current + 2 on either side) positioned right above
 * the bottom script/dialog bar. Fades in softly whenever you flip panels,
 * with the outer left & right panels fading away transparently, then gently
 * fades out so you can draw unobstructed.
 */
export const FlipCarousel: React.FC<FlipCarouselProps> = ({
  panels,
  currentIndex,
  aspectRatio,
  canvasBgColor,
  navMinIndex = 0,
  navMaxIndex = Math.max(0, panels.length - 1),
  boundaryBumpTick = 0,
  onSelectPanel,
}) => {
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [boundaryFlash, setBoundaryFlash] = useState(false);
  const prevIndexRef = useRef<number>(currentIndex);
  const prevBumpRef = useRef<number>(boundaryBumpTick);
  const hideTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const scheduleHide = () => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setVisible(false);
    }, 1600);
  };

  useEffect(() => {
    if (prevIndexRef.current !== currentIndex) {
      prevIndexRef.current = currentIndex;
      setBoundaryFlash(false);
      setVisible(true);
      if (!hovered) {
        scheduleHide();
      }
    }
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [currentIndex, hovered]);

  // Show carousel with soft transparent red feedback whenever user bumps against the start/end of the working group!
  useEffect(() => {
    if (prevBumpRef.current !== boundaryBumpTick) {
      prevBumpRef.current = boundaryBumpTick;
      setVisible(true);
      setBoundaryFlash(true);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => {
        setBoundaryFlash(false);
      }, 1400);
      if (!hovered) {
        scheduleHide();
      }
    }
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, [boundaryBumpTick, hovered]);

  // Keep visible while mouse hovers over the carousel, resume fade-out on leave
  useEffect(() => {
    if (hovered) {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else if (visible) {
      scheduleHide();
    }
  }, [hovered, visible]);

  const offsets = [-2, -1, 0, 1, 2];
  // Compact thumbnail width proportional to aspect ratio (keep height ~56px)
  const thumbHeight = 54;
  const thumbWidth = Math.round(Math.max(72, Math.min(132, thumbHeight * aspectRatio)));

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'fixed',
        bottom: 72,
        left: '50%',
        transform: `translateX(-50%) translateY(${visible ? 0 : 8}px)`,
        zIndex: 24,
        opacity: visible ? 1 : 0,
        pointerEvents: visible ? 'auto' : 'none',
        transition: visible
          ? 'opacity 220ms ease-out, transform 220ms ease-out'
          : 'opacity 520ms ease-in, transform 520ms ease-in',
        padding: '6px 18px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        // Smooth horizontal edge fade so the outer left & right panels dissolve transparently
        WebkitMaskImage:
          'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.85) 20%, #000 36%, #000 64%, rgba(0,0,0,0.85) 80%, transparent 100%)',
        maskImage:
          'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.85) 20%, #000 36%, #000 64%, rgba(0,0,0,0.85) 80%, transparent 100%)',
      }}
    >
      {offsets.map((offset) => {
        const idx = currentIndex + offset;
        const panel = idx >= 0 && idx < panels.length ? panels[idx] : null;
        const isCurrent = offset === 0;
        const absOff = Math.abs(offset);
        const slotOpacity = isCurrent ? 1 : absOff === 1 ? 0.72 : 0.38;
        const slotScale = isCurrent ? 1.06 : absOff === 1 ? 0.94 : 0.84;

        const isSceneBeginSlot = idx === navMinIndex - 1;
        const isSceneEndSlot = idx === navMaxIndex + 1;

        if (!panel) {
          // Empty placeholder keeps the current panel centered; show Courier "Scene Begin" / "Scene End" right beside the edge!
          return (
            <div
              key={`empty-${offset}`}
              className="font-script"
              style={{
                width: thumbWidth,
                height: thumbHeight + 18,
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.03em',
                color: boundaryFlash ? '#fca5a5' : 'rgba(220, 220, 220, 0.78)',
                textAlign: 'center',
                userSelect: 'none',
                transition: 'color 220ms ease',
              }}
            >
              {isSceneBeginSlot ? 'Scene Begin' : isSceneEndSlot ? 'Scene End' : ''}
            </div>
          );
        }

        const isOutOfWorkingGroup = idx < navMinIndex || idx > navMaxIndex;
        const showRedTone = isOutOfWorkingGroup || boundaryFlash;

        return (
          <button
            key={panel.id}
            type="button"
            onClick={() => {
              if (!isOutOfWorkingGroup) onSelectPanel(idx);
            }}
            style={{
              position: 'relative',
              width: thumbWidth,
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'column',
              background: '#1c1c1c',
              borderRadius: 6,
              overflow: 'hidden',
              border: showRedTone
                ? isCurrent
                  ? '2px solid rgba(248, 113, 113, 0.85)'
                  : '1px solid rgba(239, 68, 68, 0.55)'
                : isCurrent
                ? '2px solid #ebebeb'
                : '1px solid rgba(255, 255, 255, 0.16)',
              opacity: slotOpacity,
              transform: `scale(${slotScale})`,
              transition: 'transform 180ms ease, opacity 180ms ease, border-color 180ms ease',
              boxShadow: isCurrent ? '0 6px 18px rgba(0,0,0,0.55)' : '0 3px 10px rgba(0,0,0,0.35)',
              padding: 0,
              cursor: isOutOfWorkingGroup ? 'not-allowed' : 'pointer',
            }}
            title={
              isOutOfWorkingGroup
                ? `Panel #${idx + 1} (outside active Working Group)`
                : `Panel #${idx + 1}: ${panel.text || '(Blank)'}`
            }
          >
            <div style={{ width: '100%', background: '#0e0e0e', position: 'relative' }}>
              <PanelThumbnail
                elements={panel.elements}
                backgroundElements={panel.backgroundElements}
                aspectRatio={aspectRatio}
                canvasBgColor={panel.bgColor || canvasBgColor}
                width={220}
              />
              {showRedTone && (
                <div
                  className="font-script"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: isOutOfWorkingGroup
                      ? 'rgba(239, 68, 68, 0.38)'
                      : 'rgba(239, 68, 68, 0.22)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 10.5,
                    fontWeight: 700,
                    color: '#fee2e2',
                    textShadow: '0 1px 4px rgba(0,0,0,0.85)',
                    pointerEvents: 'none',
                    transition: 'background 220ms ease',
                  }}
                >
                  {isSceneBeginSlot ? 'Scene Begin' : isSceneEndSlot ? 'Scene End' : ''}
                </div>
              )}
            </div>
            <div
              className="font-script"
              style={{
                width: '100%',
                fontSize: 9.5,
                padding: '2px 4px',
                textAlign: 'center',
                color: showRedTone
                  ? '#fca5a5'
                  : isCurrent
                  ? '#ffffff'
                  : '#a3a3a3',
                background: showRedTone ? 'rgba(69, 10, 10, 0.72)' : '#161616',
                transition: 'background 220ms ease, color 220ms ease',
              }}
            >
              #{idx + 1}
            </div>
          </button>
        );
      })}
    </div>
  );
};
