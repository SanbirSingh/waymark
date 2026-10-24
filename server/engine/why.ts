// Structured "Why?" (now / expected / because) built from the same numbers as each reason sentence.
// Labels ≤ 24 chars, values ≤ 16 chars, because ≤ 90 chars — enforced here so every caller stays short.
import type { Features, TxCategory, WhyBreakdown, WhyRow } from '../../shared/types.ts';
import { CATEGORIES } from '../../shared/categories.ts';
import { monthlySurplus } from './features.ts';
import { formatCad, formatMonths, formatPct, round } from './format.ts';

export const LABEL_MAX = 24;
export const VALUE_MAX = 16;
export const BECAUSE_MAX = 90;

type Tone = WhyRow['tone'];

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function row(label: string, value: string, tone: Tone = null): WhyRow {
  return { label: clip(label, LABEL_MAX), value: clip(value, VALUE_MAX), tone };
}

/** Keeps the shape the UI expects: 2–4 "now" rows, 1–3 "expected" rows, one short line. */
export function why(now: WhyRow[], expected: WhyRow[], because: string): WhyBreakdown {
  return { now: now.slice(0, 4), expected: expected.slice(0, 3), because: clip(because, BECAUSE_MAX) };
}

// --- value formats ---------------------------------------------------------------

/** "$3,092" */
export const cad = (n: number): string => formatCad(n);
/** "$3,092/mo" */
export const perMo = (n: number): string => `${formatCad(n)}/mo`;
/** "+$57/mo" / "−$52/mo" (real minus sign) */
export const signedPerMo = (n: number): string => `${n < 0 ? '−' : '+'}${formatCad(Math.abs(round(n)))}/mo`;
/** "+$57" / "−$52" */
export const signedCad = (n: number): string => `${n < 0 ? '−' : '+'}${formatCad(Math.abs(round(n)))}`;
export const months = (n: number): string => formatMonths(n);
export const pct = (n: number, digits = 0): string => formatPct(n, digits);
export const signedPct = (n: number): string => `${n < 0 ? '−' : '+'}${formatPct(Math.abs(n))}`;

/** "Mar 2027" for a YYYY-MM-DD date. */
export function monthYear(date: string): string {
  return new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/** "Oct 23, 2026" for a YYYY-MM-DD date. */
export function shortDate(date: string): string {
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/** Sentence-case category name for a row label ("Food delivery", "Restaurants & coffee"). */
export function categoryName(category: TxCategory): string {
  return CATEGORIES[category].label;
}

// --- common rows -------------------------------------------------------------------

export const moneyIn = (f: Features): WhyRow => row('Money in', perMo(f.monthlyIncome));
export const moneyOut = (f: Features): WhyRow => row('Money out', perMo(f.monthlySpend));

export function leftOver(f: Features, delta = 0): WhyRow {
  const value = monthlySurplus(f) + delta;
  return row('Left over', signedPerMo(value), value < 0 ? 'caution' : delta > 0 ? 'positive' : null);
}

export const cushion = (f: Features): WhyRow => row('Cushion', cad(f.cushionBalance), f.cushionMonths < 1 ? 'caution' : null);

export const cushionMonthsRow = (f: Features): WhyRow =>
  row('Cushion', months(f.cushionMonths), f.cushionMonths < f.emergencyTargetMonths ? 'caution' : 'positive');

export const targetMonthsRow = (f: Features): WhyRow => row('Target', months(f.emergencyTargetMonths));
