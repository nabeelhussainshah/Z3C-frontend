import { useLayoutEffect, useRef, useState } from 'react';
import { formatGrouped } from '../../utils/money.js';

/** Groups the whole part and keeps the decimals as typed: "842440.9" → "842,440.9". */
function groupAsTyped(raw) {
  const [whole, fraction] = raw.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

/** Position in `text` just after its `count`-th digit or decimal point. */
function positionAfter(text, count) {
  if (count <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (/[\d.]/.test(text[i]) && ++seen === count) return i + 1;
  }
  return text.length;
}

/**
 * A number field shown the way the invoice PDF prints numbers: 844,632.24.
 * Separators are kept while typing (the cursor stays after the same digit),
 * amounts are padded to `decimals` once the field is left, and onChange always
 * receives the plain number string (commas typed or pasted are dropped).
 * With `step`, ArrowUp / ArrowDown step the value within min..max.
 */
export default function FormattedNumberInput({ value, onChange, decimals = 2, step, min, max, onKeyDown, onBlur, ...rest }) {
  const input = useRef(null);
  const pendingCaret = useRef(null);
  const [typing, setTyping] = useState(false);
  const [, rerender] = useState(0);
  const raw = value == null ? '' : String(value);
  const shown = typing ? groupAsTyped(raw) : formatGrouped(raw, decimals);

  // After each edit put the cursor back after the same digit it followed.
  useLayoutEffect(() => {
    if (pendingCaret.current == null || input.current !== document.activeElement) return;
    const pos = positionAfter(shown, pendingCaret.current);
    pendingCaret.current = null;
    input.current.setSelectionRange(pos, pos);
  });

  const change = (next, digitsBeforeCaret) => {
    pendingCaret.current = digitsBeforeCaret;
    setTyping(true);
    rerender((n) => n + 1); // a refused keystroke still restores the cursor
    onChange(next);
  };

  const handleKeyDown = (e) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || !step || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const next = (Number(raw) || 0) + (e.key === 'ArrowUp' ? step : -step);
    change(String(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next))), Infinity);
  };

  return (
    <input
      {...rest}
      ref={input}
      type="text"
      inputMode={decimals > 0 ? 'decimal' : 'numeric'}
      value={shown}
      onChange={(e) => {
        const { value: text, selectionStart } = e.target;
        const digitsBeforeCaret = text.slice(0, selectionStart ?? text.length).replace(/[^\d.]/g, '').length;
        change(text.replace(/,/g, ''), digitsBeforeCaret);
      }}
      onBlur={(e) => {
        setTyping(false);
        onBlur?.(e);
      }}
      onKeyDown={handleKeyDown}
    />
  );
}
