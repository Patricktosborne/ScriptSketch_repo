import React, { useState } from 'react';

interface NumericFieldProps {
  value: number;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  onCommit: (nextValue: number) => void;
  onDone?: () => void;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
}

/**
 * Click-to-clear numeric field: clicking/focusing immediately clears the field
 * (showing the previous number subtly as placeholder) and waits for you to type
 * a new number. Commits on Enter or blur; cancels cleanly on Escape or empty blur.
 */
export const NumericField: React.FC<NumericFieldProps> = ({
  value,
  min,
  max,
  allowDecimal = false,
  onCommit,
  onDone,
  className = 'ss-input',
  style,
  title,
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');

  const commitDraft = () => {
    const trimmed = draft.trim();
    if (trimmed !== '' && trimmed !== '.') {
      const parsed = Number(trimmed);
      if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
        let clamped = parsed;
        if (min !== undefined) clamped = Math.max(min, clamped);
        if (max !== undefined) clamped = Math.min(max, clamped);
        if (!allowDecimal) clamped = Math.round(clamped);
        onCommit(clamped);
      }
    }
    setFocused(false);
    setDraft('');
  };

  return (
    <input
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      className={className}
      value={focused ? draft : String(value)}
      placeholder={focused ? String(value) : undefined}
      onFocus={() => {
        setFocused(true);
        setDraft('');
      }}
      onChange={(e) => {
        const raw = e.target.value;
        const cleaned = allowDecimal
          ? raw.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
          : raw.replace(/[^0-9]/g, '');
        setDraft(cleaned);
      }}
      onBlur={() => {
        commitDraft();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commitDraft();
          onDone?.();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setFocused(false);
          setDraft('');
          onDone?.();
          e.currentTarget.blur();
        }
      }}
      style={style}
      title={title}
    />
  );
};
