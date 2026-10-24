// Learned quick-add: buttons come from what the user actually buys often, not a fixed list.
import { CATEGORIES } from '../../shared/categories.ts';
import type { QuickAddButton } from '../../shared/api.ts';
import type { Struggle, Transaction, TxCategory } from '../../shared/types.ts';
import { addDays } from './dates.ts';
import { round } from './format.ts';
import { displayMerchant, merchantKey } from './merchants.ts';

export const MAX_QUICK_ADD = 8;
const LOOKBACK_DAYS = 60;
const MAX_SMALL_AMOUNT = 100;
const MIN_OCCURRENCES = 2;
/** Below this many learned buttons we add starters, up to STARTER_FILL buttons in total. */
const MIN_LEARNED = 4;
const STARTER_FILL = 6;

interface Starter {
  label: string;
  amount: number;
  category: TxCategory;
  merchant: string;
}

const STARTERS_BY_STRUGGLE: Partial<Record<Struggle, Starter[]>> = {
  overspend_food: [
    { label: 'Coffee', amount: 3, category: 'restaurants', merchant: 'Coffee' },
    { label: 'Lunch', amount: 15, category: 'restaurants', merchant: 'Lunch' },
    { label: 'Delivery', amount: 30, category: 'food_delivery', merchant: 'Delivery' },
  ],
};

const GENERIC_STARTERS: Starter[] = [
  { label: 'Groceries', amount: 40, category: 'groceries', merchant: 'Groceries' },
  { label: 'Transit', amount: 3.35, category: 'transit', merchant: 'Transit' },
  { label: 'Coffee', amount: 3, category: 'restaurants', merchant: 'Coffee' },
];

/** Small, flexible purchases only: no fixed bills, transfers, loan payments or income. */
function isQuickAddCandidate(tx: Transaction): boolean {
  const meta = CATEGORIES[tx.category];
  return tx.direction === 'out' && tx.amount > 0 && tx.amount <= MAX_SMALL_AMOUNT && !meta.fixed
    && (meta.kind === 'need' || meta.kind === 'want');
}

function mostCommon<T extends string | number>(values: T[]): { value: T; count: number } | null {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: { value: T; count: number } | null = null;
  for (const [value, count] of counts) {
    if (!best || count > best.count || (count === best.count && String(value) < String(best.value))) best = { value, count };
  }
  return best;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] ?? 0 : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

// ---------------------------------------------------------------------------
// Time context
// ---------------------------------------------------------------------------

export type Daypart = 'night' | 'morning' | 'midday' | 'afternoon' | 'evening';
type DayClass = 'weekday' | 'weekend';

/** Local wall-clock moment the buttons are for. */
export interface QuickAddContext {
  date: string;   // YYYY-MM-DD
  time: string;   // HH:MM
}

/** night 0–5, morning 5–11, midday 11–15, afternoon 15–18, evening 18–24. */
export function daypart(time: string): Daypart {
  const hour = Number(time.slice(0, 2));
  if (hour < 5) return 'night';
  if (hour < 11) return 'morning';
  if (hour < 15) return 'midday';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Saturday, Sunday and Friday evenings/nights behave like the weekend (takeout, nights out). */
function dayClass(date: string, part: Daypart): DayClass {
  const dow = dayOfWeek(date);
  if (dow === 0 || dow === 6) return 'weekend';
  if (dow === 5 && (part === 'evening' || part === 'night')) return 'weekend';
  return 'weekday';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Reads the client's `at` timestamp. A timestamp with an explicit offset (or none) is taken at its
 * own wall-clock time — that is the user's local time, whatever the server's timezone. A UTC ("Z")
 * timestamp or no `at` falls back to the server's local clock.
 */
export function quickAddContext(at: string | undefined, now: Date): QuickAddContext {
  const m = at ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?([+-]\d{2}:?\d{2})?$/.exec(at) : null;
  if (m?.[1] && m[2] && m[3] && Number(m[2]) < 24 && Number(m[3]) < 60) return { date: m[1], time: `${m[2]}:${m[3]}` };
  const parsed = at ? new Date(at) : now;
  const d = Number.isNaN(parsed.getTime()) ? now : parsed;
  return { date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}` };
}

// ---------------------------------------------------------------------------
// Learning + ranking
// ---------------------------------------------------------------------------

const RECENT_DAYS = 14;
const RECENT_WEIGHT = 2;
const SAME_WEEKDAY_BOOST = 2;
const SAME_CLASS_BOOST = 1.5;
const OTHER_CLASS_BOOST = 0.5;
/** "Suggested now": at least 2 visits in this context and ≥ 30% of the merchant's timed visits. */
const MIN_CONTEXT_VISITS = 2;
const MIN_CONTEXT_SHARE = 0.3;
const DOW_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYPART_PLURAL: Record<Daypart, string> = {
  night: 'nights', morning: 'mornings', midday: 'lunchtimes', afternoon: 'afternoons', evening: 'evenings',
};

interface Group {
  key: string;
  txs: Transaction[];
  latest: string;
}

interface Scored {
  button: QuickAddButton;
  frequency: number;
  contextScore: number;
  latest: string;
  key: string;
}

function baseButton(group: Group): Omit<QuickAddButton, 'hint' | 'suggestedNow'> {
  const amounts = group.txs.map((t) => round(t.amount));
  // A "usual price" needs real repetition (3+ visits and a quarter of them); otherwise use the median.
  const mode = mostCommon(amounts);
  const amount = mode && mode.count >= 3 && mode.count / amounts.length >= 0.25 ? mode.value : round(median(amounts));
  const category = mostCommon(group.txs.map((t) => t.category))?.value ?? 'other';
  const merchant = displayMerchant(mostCommon(group.txs.map((t) => t.merchant.trim()))?.value ?? group.key);
  return { id: `learned:${group.key}`, label: merchant, amount, category, merchant };
}

/** Dominant habit, e.g. "Weekday mornings", when one weekday/weekend × daypart slot holds ≥ 60% (3+ visits). */
function habitHint(timed: Transaction[]): string | null {
  const slots = timed.map((t) => {
    const part = daypart(t.time ?? '12:00');
    return `${dayClass(t.date, part)}|${part}`;
  });
  const top = mostCommon(slots);
  if (!top || top.count < 3 || top.count / timed.length < 0.6) return null;
  const [cls, part] = top.value.split('|') as [DayClass, Daypart];
  return `${cls === 'weekday' ? 'Weekday' : 'Weekend'} ${DAYPART_PLURAL[part]}`;
}

function score(group: Group, ctx: QuickAddContext): Scored {
  const recentFrom = addDays(ctx.date, -RECENT_DAYS);
  const ctxPart = daypart(ctx.time);
  const ctxClass = dayClass(ctx.date, ctxPart);
  const ctxDow = dayOfWeek(ctx.date);
  const timed = group.txs.filter((t) => t.time !== null);
  let frequency = 0;
  let contextScore = 0;
  let matches = 0;
  let sameDow = 0;
  for (const t of group.txs) {
    const weight = t.date >= recentFrom ? RECENT_WEIGHT : 1;
    frequency += weight;
    if (t.time === null) continue;
    const part = daypart(t.time);
    if (dayOfWeek(t.date) === ctxDow) sameDow += 1;
    if (part !== ctxPart) continue;
    const dowMatch = dayOfWeek(t.date) === ctxDow;
    const classMatch = dayClass(t.date, part) === ctxClass;
    contextScore += weight * (dowMatch ? SAME_WEEKDAY_BOOST : classMatch ? SAME_CLASS_BOOST : OTHER_CLASS_BOOST);
    if (dowMatch || classMatch) matches += 1;
  }
  const suggestedNow = matches >= MIN_CONTEXT_VISITS && matches / Math.max(1, timed.length) >= MIN_CONTEXT_SHARE;
  let hint: string | null;
  if (suggestedNow) {
    hint = sameDow >= 2 && sameDow / timed.length >= 0.5 ? `Most ${DOW_NAME[ctxDow]}s` : 'Usually around now';
  } else {
    hint = timed.length > 0 ? habitHint(timed) : null;
  }
  return { button: { ...baseButton(group), hint, suggestedNow }, frequency, contextScore, latest: group.latest, key: group.key };
}

/**
 * Up to 8 buttons from the last 60 days of small, flexible outflows, grouped by merchant key (≥ 2 visits).
 * Merchants that match the user's habit right now (same daypart, same weekday/weekend) come first,
 * by context score; the rest follow by frequency (last 14 days count double), then recency.
 * When fewer than 4 are learned, starter buttons (by struggle, then generic) fill up to 6.
 */
export function learnQuickAdd(transactions: Transaction[], struggles: Struggle[], ctx: QuickAddContext): QuickAddButton[] {
  const since = addDays(ctx.date, -LOOKBACK_DAYS);
  const groups = new Map<string, Group>();
  for (const tx of transactions) {
    if (tx.date < since || tx.date > ctx.date || !isQuickAddCandidate(tx)) continue;
    const key = merchantKey(tx.merchant);
    const g = groups.get(key) ?? { key, txs: [], latest: tx.date };
    g.txs.push(tx);
    if (tx.date > g.latest) g.latest = tx.date;
    groups.set(key, g);
  }
  const scored = [...groups.values()].filter((g) => g.txs.length >= MIN_OCCURRENCES).map((g) => score(g, ctx));
  const now = scored.filter((s) => s.button.suggestedNow)
    .sort((a, b) => b.contextScore - a.contextScore || b.frequency - a.frequency || a.key.localeCompare(b.key));
  const rest = scored.filter((s) => !s.button.suggestedNow)
    .sort((a, b) => b.frequency - a.frequency || b.latest.localeCompare(a.latest) || a.key.localeCompare(b.key));
  const learned = [...now, ...rest].slice(0, MAX_QUICK_ADD).map((s) => s.button);
  if (learned.length >= MIN_LEARNED) return learned;
  return [...learned, ...starters(struggles, learned)].slice(0, Math.max(learned.length, STARTER_FILL));
}

function starters(struggles: Struggle[], existing: QuickAddButton[]): QuickAddButton[] {
  const seen = new Set(existing.map((b) => `${b.category}:${merchantKey(b.label)}`));
  const out: QuickAddButton[] = [];
  const pool = [...struggles.flatMap((s) => STARTERS_BY_STRUGGLE[s] ?? []), ...GENERIC_STARTERS];
  for (const s of pool) {
    const k = `${s.category}:${merchantKey(s.label)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ id: `starter:${s.category}:${merchantKey(s.label).replace(/ /g, '-')}`, ...s, hint: null, suggestedNow: false });
  }
  return out;
}
