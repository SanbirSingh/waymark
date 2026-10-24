import type { AgeBand, LifeStage } from '@shared/types';
import { CATEGORIES, CATEGORY_KEYS } from '@shared/categories';
import type { TxCategory } from '@shared/categories';

const MINUS = '−';

const cad0 = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 });
const cad2 = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** CAD: whole dollars, cents only when the amount is under $100 and not whole. Negative uses a true minus. */
export function money(value: number, forceCents = false): string {
  const abs = Math.abs(value);
  const showCents = forceCents || (abs < 100 && !Number.isInteger(abs));
  const text = (showCents ? cad2 : cad0).format(abs);
  return value < 0 ? `${MINUS}${text}` : text;
}

/** Signed amount for transaction lists: "in" / "out" are also shown as text by the caller. */
export function signedMoney(value: number, direction: 'in' | 'out'): string {
  return `${direction === 'in' ? '+' : MINUS}${money(value, true)}`;
}

const pctFmt = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 1 });
export function pct(value: number): string {
  return `${pctFmt.format(value)}%`;
}
export function signedPct(value: number): string {
  return `${value > 0 ? '+' : value < 0 ? MINUS : ''}${pctFmt.format(Math.abs(value))}%`;
}
export function months(value: number): string {
  return `${value.toFixed(1)} months`;
}
export function share(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export const ALL_CATEGORIES: TxCategory[] = CATEGORY_KEYS;
export function categoryLabel(category: TxCategory): string {
  return (CATEGORIES[category] ?? CATEGORIES.other).label; // unknown keys (older server data) fall back to Other
}

const LIFE_STAGE_LABELS: Record<LifeStage, string> = {
  starting_out: 'Starting out', building: 'Building', first_home: 'First home',
  family: 'Family', established: 'Established', pre_retirement: 'Pre-retirement',
};
export function lifeStageLabel(stage: LifeStage): string {
  return LIFE_STAGE_LABELS[stage];
}

export const AGE_BAND_ORDER: AgeBand[] = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'];

export function todayIso(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** "2026-09" or "2026-09-01" to "Sep 2026". Falls back to the raw text. */
export function monthYear(iso: string): string {
  const d = new Date(iso.length === 7 ? `${iso}-01T12:00:00` : `${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric' }).format(d);
}

export function shortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric' }).format(d);
}

/** Local wall-clock datetime without a zone, e.g. 2026-10-23T12:10:00 (what ?at= expects). */
export function localIsoNow(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${todayIso()}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Local HH:MM for entries dated today, otherwise null. */
export function timeIfToday(date: string): string | null {
  if (date !== todayIso()) return null;
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Parses a money-ish string ("1,200.50", "$40") to a number, or null. */
export function parseMoney(text: string): number | null {
  const cleaned = text.replace(/[^0-9.]/g, '');
  if (cleaned === '' || cleaned === '.') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
