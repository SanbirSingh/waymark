// Formatting helpers shared by every deterministic sentence the engine produces.
// All money is CAD, formatted for en-CA. Percent inputs are already in percent units (22 → "22%").

const CAD_WHOLE = new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD', minimumFractionDigits: 0, maximumFractionDigits: 0,
});
const CAD_CENTS = new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD', minimumFractionDigits: 2, maximumFractionDigits: 2,
});

/** "$1,600". Pass cents=true for "$1,600.50". Non-finite values render as "$0". */
export function formatCad(value: number, cents = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  return cents ? CAD_CENTS.format(safe) : CAD_WHOLE.format(Math.round(safe));
}

/** formatPct(22) → "22%", formatPct(3.14, 1) → "3.1%". */
export function formatPct(value: number, digits = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  const nf = new Intl.NumberFormat('en-CA', { minimumFractionDigits: 0, maximumFractionDigits: digits });
  return `${nf.format(round(safe, digits))}%`;
}

/** Ratio (0.22) → "22%". */
export function formatShare(ratio: number, digits = 0): string {
  return formatPct(ratio * 100, digits);
}

/** 1 → "1 month", 1.43 → "1.4 months". */
export function formatMonths(months: number): string {
  const r = round(Number.isFinite(months) ? months : 0, 1);
  return r === 1 ? '1 month' : `${r} months`;
}

/** Percentage points: 0.6 → "0.6 points". */
export function formatPoints(value: number): string {
  const r = round(Math.abs(Number.isFinite(value) ? value : 0), 1);
  return r === 1 ? '1 point' : `${r} points`;
}

export function round(value: number, digits = 2): number {
  if (!Number.isFinite(value)) return 0;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Division that never returns NaN or Infinity. */
export function safeDiv(numerator: number, denominator: number, fallback = 0): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return fallback;
  return numerator / denominator;
}

export function roundUpTo(value: number, step: number): number {
  if (!Number.isFinite(value) || step <= 0) return 0;
  return Math.ceil(value / step) * step;
}

export function roundDownTo(value: number, step: number): number {
  if (!Number.isFinite(value) || step <= 0) return 0;
  return Math.floor(value / step) * step;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function capitalize(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toUpperCase() + text.slice(1);
}

/** "a, b and c" */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
