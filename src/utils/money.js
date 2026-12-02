/**
 * Formats an amount in integer minor units (cents / halala) the way the
 * invoice PDF prints it: thousands separators and exactly two decimals,
 * e.g. 245035 → "2,450.35".
 */
export function formatMinor(minor) {
  if (minor == null) return '—';
  return (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** A plain number string with separators: "844632.24" → "844,632.24"; decimals 0 → "1,000". Empty stays empty. */
export function formatGrouped(value, decimals) {
  if (value === '' || value == null) return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
