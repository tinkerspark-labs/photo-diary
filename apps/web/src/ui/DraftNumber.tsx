import { useEffect, useState } from 'react';

/**
 * A number box that lets her type naturally: clearing it, retyping, or typing a year digit by digit. What she types is
 * kept as text while she types, and only a complete, valid value is saved. An empty box saves "nothing" (for an
 * optional number). When the saved value changes from outside, the box shows it.
 */
export function DraftNumber({
  id,
  value,
  onCommit,
  valid,
  optional,
  min,
  max,
  className,
}: {
  id: string;
  value: number | undefined;
  /** Receives the number, or undefined for an emptied optional box. */
  onCommit: (n: number | undefined) => void;
  /** Whether a typed number is complete and sensible (the day fits the month, the year has four digits). */
  valid: (n: number) => boolean;
  optional?: boolean;
  min?: number;
  max?: number;
  className?: string;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    setText(value === undefined ? '' : String(value));
  }, [value]);
  return (
    <input
      id={id}
      type="number"
      className={className}
      min={min}
      max={max}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') {
          if (optional) onCommit(undefined);
          return;
        }
        const n = Number(t);
        if (Number.isInteger(n) && valid(n)) onCommit(n);
      }}
      onBlur={() => setText(value === undefined ? '' : String(value))}
    />
  );
}
