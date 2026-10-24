// Recurring money: schedules, detection from history, "Coming up" occurrence state, safe to spend
// until payday, heads-ups, and monthly totals for forecasts. Pure and deterministic (no I/O).
//
// Dates are local calendar strings 'YYYY-MM-DD'; all calendar math goes through ./dates.ts, which
// works on the date string itself (UTC arithmetic), so DST changes can never shift a due date.

import type { Account, Transaction, WhyRow } from '../../shared/types.ts';
import { CATEGORIES, type TxCategory } from '../../shared/categories.ts';
import type {
  HeadsUp, Occurrence, RecurringCandidate, RecurringFrequency, RecurringItem, SafeToSpend,
} from '../../shared/recurring.ts';
import { addDays, addMonths, daysBetween, fullMonthsBefore, localDate, monthBounds, monthKey } from './dates.ts';
import { round } from './format.ts';
import { displayMerchant, merchantKey } from './merchants.ts';
import { cad, row, why } from './why.ts';

// ---------------------------------------------------------------------------
// Thresholds (kept together for review)
// ---------------------------------------------------------------------------

interface FrequencySpec {
  nominal: number;       // typical days between occurrences
  tolerance: number;     // ± days a gap may differ from nominal and still fit
  window: number;        // days of history examined for this frequency
  perMonth: number;      // occurrences per month, for monthly totals
}

export const FREQUENCY_SPECS: Record<RecurringFrequency, FrequencySpec> = {
  weekly:      { nominal: 7,      tolerance: 1, window: 84,   perMonth: 52 / 12 },
  biweekly:    { nominal: 14,     tolerance: 2, window: 168,  perMonth: 26 / 12 },
  semimonthly: { nominal: 15.22,  tolerance: 3, window: 120,  perMonth: 2 },
  monthly:     { nominal: 30.44,  tolerance: 3, window: 200,  perMonth: 1 },
  yearly:      { nominal: 365.25, tolerance: 7, window: 1100, perMonth: 1 / 12 },
};

const FREQUENCY_ORDER: readonly RecurringFrequency[] = ['weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly'];

/** Fixed when every amount is within ±2% (or ±$1, whichever is larger) of the median. */
const FIXED_PCT = 0.02;
const FIXED_ABS = 1;
const MIN_OCCURRENCES = 3;
const HIGH_CONFIDENCE_OCCURRENCES = 4;
const MAX_CANDIDATES = 5;
/** Variable spend that looks one-off; only proposed when the amount is fixed. */
const ONE_OFF_CATEGORIES: ReadonlySet<TxCategory> = new Set<TxCategory>(['shopping', 'travel', 'gifts']);
/** Categories proposed as a per-category "regular" estimate (groceries ~$100/week). */
const ESTIMATE_CATEGORIES: readonly TxCategory[] = ['groceries', 'gas', 'transit'];
const ESTIMATE_ROUND_TO = 5;
/** Categories where the category label reads better than the merchant ("Rent - e-Transfer" → "Rent"). */
const CATEGORY_LABELLED: ReadonlySet<TxCategory> = new Set<TxCategory>([
  'rent', 'mortgage', 'property_tax', 'salary', 'transfer_savings',
]);
const COVERED_AMOUNT_PCT = 0.05;

const OVERDUE_LOOKBACK_DAYS = 7;
const MATCH_WINDOW_DAYS = 3;
const MATCH_FIXED_PCT = 0.1;

const BUFFER_MIN = 50;
const BUFFER_PCT_OF_PAYDAY = 0.05;
const PAYDAY_SEARCH_DAYS = 400;

const BIG_BILL_SHARE_OF_PAYDAY = 0.25;
const BIG_BILL_MIN = 500;
const BIG_BILL_WITHIN_DAYS = 5;
const MAX_HEADS_UPS = 2;
const TITLE_MAX = 60;
const MAX_SCHEDULE_DATES = 2000;

export interface OccurrenceLog {
  itemId: string;
  dueDate: string;
  state: 'logged' | 'skipped';
  transactionId: string | null;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}

function minDate(a: string, b: string): string {
  return a < b ? a : b;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1
    ? sorted[mid] ?? 0
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return Number.isFinite(value) ? value : 0;
}

function lastDayOfMonth(key: string): number {
  return Number(monthBounds(key)[1].slice(8, 10));
}

function dateInMonth(key: string, day: number): string {
  const clamped = Math.min(Math.max(1, day), lastDayOfMonth(key));
  return `${key}-${String(clamped).padStart(2, '0')}`;
}

function dayOf(date: string): number {
  return Number(date.slice(8, 10));
}

/** Whole months from a's month to b's month. */
function monthDiff(a: string, b: string): number {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return ((by ?? 0) - (ay ?? 0)) * 12 + ((bm ?? 1) - (am ?? 1));
}

/** "Nov 7" for a YYYY-MM-DD date. */
export function shortDay(date: string): string {
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function isPaydayCategory(category: TxCategory): boolean {
  return CATEGORIES[category].kind === 'income' && category !== 'refund';
}

// ---------------------------------------------------------------------------
// 1. Schedules
// ---------------------------------------------------------------------------

/**
 * The two days of the month a semimonthly schedule falls on, derived from the anchor day d:
 * d ≤ 15 → d and d + 15, otherwise d − 15 and d. A second day of 30 or later means "month end"
 * (the common 15th-and-last-day payroll), so it lands on the 31st / 30th / 28th / 29th.
 */
function semimonthlyDays(anchorDay: number): [number, number | 'end'] {
  const first = anchorDay <= 15 ? anchorDay : anchorDay - 15;
  const second = anchorDay <= 15 ? anchorDay + 15 : anchorDay;
  return [first, second >= 30 ? 'end' : second];
}

/**
 * Every scheduled date in [from, to] for a schedule anchored on `anchor`, in either direction
 * from the anchor (detection needs dates before it; items only use dates on/after it).
 */
function scheduleDates(anchor: string, frequency: RecurringFrequency, from: string, to: string): string[] {
  if (from > to) return [];
  const out: string[] = [];
  const push = (date: string): boolean => {
    if (date >= from && date <= to) out.push(date);
    return out.length < MAX_SCHEDULE_DATES;
  };
  switch (frequency) {
    case 'weekly':
    case 'biweekly': {
      const step = frequency === 'weekly' ? 7 : 14;
      let k = Math.ceil(daysBetween(anchor, from) / step);
      for (let date = addDays(anchor, k * step); date <= to; k += 1, date = addDays(anchor, k * step)) {
        if (!push(date)) break;
      }
      break;
    }
    case 'monthly': {
      for (let k = monthDiff(anchor, from) - 1; ; k += 1) {
        const date = addMonths(anchor, k);
        if (date > to) break;
        if (!push(date)) break;
      }
      break;
    }
    case 'semimonthly': {
      const [first, second] = semimonthlyDays(dayOf(anchor));
      let month = monthKey(from);
      while (month <= monthKey(to)) {
        const a = dateInMonth(month, first);
        const b = second === 'end' ? dateInMonth(month, 31) : dateInMonth(month, second);
        if (!push(a)) break;
        if (b !== a && !push(b)) break;
        month = monthKey(addMonths(`${month}-01`, 1));
      }
      break;
    }
    case 'yearly': {
      const mmdd = anchor.slice(5);
      const fromYear = Number(from.slice(0, 4));
      const toYear = Number(to.slice(0, 4));
      for (let y = fromYear; y <= toYear; y += 1) {
        const key = `${String(y).padStart(4, '0')}-${mmdd.slice(0, 2)}`;
        if (!push(dateInMonth(key, Number(mmdd.slice(3, 5))))) break;
      }
      break;
    }
  }
  return out;
}

/**
 * Exact due dates of an item in [from, to] (inclusive), never before its anchor or after its
 * end date. Paused items have no occurrences. Month-end days clamp (Jan 31 → Feb 28/29) without
 * drifting later months; yearly Feb 29 falls on Feb 28 in non-leap years.
 */
export function occurrencesBetween(item: RecurringItem, from: string, to: string): string[] {
  if (item.status === 'paused') return [];
  const start = maxDate(from, item.anchorDate);
  const end = item.endDate ? minDate(to, item.endDate) : to;
  return scheduleDates(item.anchorDate, item.frequency, start, end);
}

/** First due date strictly after `after`, or null (paused, ended, or nothing within ~13 months). */
export function nextOccurrence(item: RecurringItem, after: string): string | null {
  return occurrencesBetween(item, addDays(after, 1), addDays(after, PAYDAY_SEARCH_DAYS))[0] ?? null;
}

// ---------------------------------------------------------------------------
// 2. Detection
// ---------------------------------------------------------------------------

interface Point {
  date: string;
  amount: number;          // same-day transactions are summed
  category: TxCategory;
  merchant: string;        // raw merchant of the latest transaction that day
}

interface Fit {
  frequency: RecurringFrequency;
  points: Point[];         // the most recent unbroken run whose gaps fit
  allFit: boolean;         // every occurrence in the frequency's window fits
  residual: number;        // mean |days| from the anchored schedule (tie-break)
}

function gapFits(gap: number, spec: FrequencySpec): boolean {
  return Math.abs(gap - spec.nominal) <= spec.tolerance;
}

function isFixedAmount(amounts: number[]): boolean {
  const mid = median(amounts);
  const allowed = Math.max(mid * FIXED_PCT, FIXED_ABS);
  return amounts.every((a) => Math.abs(a - mid) <= allowed);
}

function scheduleResidual(points: Point[], frequency: RecurringFrequency): number {
  const last = points[points.length - 1];
  const first = points[0];
  if (!last || !first) return Number.MAX_SAFE_INTEGER;
  const dates = scheduleDates(last.date, frequency, addDays(first.date, -40), addDays(last.date, 40));
  let total = 0;
  for (const p of points) {
    let best = Number.MAX_SAFE_INTEGER;
    for (const d of dates) best = Math.min(best, Math.abs(daysBetween(p.date, d)));
    total += best;
  }
  return total / points.length;
}

/** Stale when the next expected occurrence is clearly missed. */
function isStale(lastDate: string, today: string, spec: FrequencySpec): boolean {
  const allowance = Math.max(2 * spec.tolerance, Math.round(spec.nominal * 0.25));
  return daysBetween(lastDate, today) > spec.nominal + allowance;
}

function fitFrequency(all: Point[], frequency: RecurringFrequency, today: string): Fit | null {
  const spec = FREQUENCY_SPECS[frequency];
  const since = addDays(today, -spec.window);
  const points = all.filter((p) => p.date >= since);
  const last = points[points.length - 1];
  if (!last || isStale(last.date, today, spec)) return null;
  let start = points.length - 1;
  while (start > 0) {
    const prev = points[start - 1];
    const cur = points[start];
    if (!prev || !cur || !gapFits(daysBetween(prev.date, cur.date), spec)) break;
    start -= 1;
  }
  const run = points.slice(start);
  const allFit = start === 0;
  const amounts = run.map((p) => p.amount);
  const fixed = isFixedAmount(amounts);
  const identical = amounts.every((a) => round(a) === round(amounts[0] ?? 0));
  const twoAllowed = run.length === 2 && (frequency === 'monthly' || frequency === 'yearly') && identical;
  if (run.length < MIN_OCCURRENCES && !twoAllowed) return null;
  // Variable amounts are easy to fake with noise (coffee every ~7 days), so they must fit throughout.
  if (!fixed && !allFit) return null;
  return { frequency, points: run, allFit, residual: scheduleResidual(run, frequency) };
}

function bestFit(points: Point[], today: string): Fit | null {
  let best: Fit | null = null;
  for (const frequency of FREQUENCY_ORDER) {
    const fit = fitFrequency(points, frequency, today);
    if (!fit) continue;
    if (
      !best
      || fit.residual < best.residual - 0.01
      || (Math.abs(fit.residual - best.residual) <= 0.01 && fit.points.length > best.points.length)
    ) best = fit;
  }
  return best;
}

function toPoints(transactions: Transaction[]): Point[] {
  const byDate = new Map<string, Point>();
  for (const tx of [...transactions].sort((a, b) => a.date.localeCompare(b.date))) {
    const existing = byDate.get(tx.date);
    if (existing) {
      existing.amount += tx.amount;
      existing.category = tx.category;
      existing.merchant = tx.merchant;
    } else {
      byDate.set(tx.date, { date: tx.date, amount: tx.amount, category: tx.category, merchant: tx.merchant });
    }
  }
  return [...byDate.values()];
}

function dominantCategory(points: Point[]): TxCategory {
  const counts = new Map<TxCategory, number>();
  for (const p of points) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  let best: TxCategory = points[points.length - 1]?.category ?? 'other';
  let bestCount = counts.get(best) ?? 0;
  for (const [category, count] of counts) {
    if (count > bestCount) { best = category; bestCount = count; }
  }
  return best;
}

function candidateLabel(merchant: string, category: TxCategory): string {
  if (CATEGORY_LABELLED.has(category)) return CATEGORIES[category].label;
  return clipText(displayMerchant(merchant), 40);
}

/** URL-safe slug of a merchant key or category group: "tim hortons" → "tim-hortons". */
function slug(groupKey: string): string {
  return groupKey.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown';
}

/** Stable, URL-safe: "out_rogers_monthly", "in_payroll-deposit_biweekly", "out_cat-groceries_weekly". */
export function candidateKey(direction: 'in' | 'out', groupKey: string, frequency: RecurringFrequency): string {
  return `${direction}_${slug(groupKey)}_${frequency}`;
}

/** A dismissal covers the merchant in that direction at any frequency (so it is not re-offered). */
function isDismissed(direction: 'in' | 'out', groupKey: string, dismissedKeys: string[]): boolean {
  const prefix = `${direction}_${slug(groupKey)}_`;
  return dismissedKeys.some((k) => k.startsWith(prefix));
}

function isCovered(
  direction: 'in' | 'out', mk: string, category: TxCategory, amount: number, frequency: RecurringFrequency,
  existing: RecurringItem[],
): boolean {
  return existing.some((item) => {
    if (item.direction !== direction) return false;
    if (item.merchant && merchantKey(item.merchant) === mk) return true;
    return item.category === category && item.frequency === frequency
      && Math.abs(amount - item.amount) <= item.amount * COVERED_AMOUNT_PCT;
  });
}

function nextFromAnchor(anchor: string, frequency: RecurringFrequency, today: string): string {
  // First scheduled date on or after today.
  return scheduleDates(anchor, frequency, today, addDays(today, PAYDAY_SEARCH_DAYS))[0] ?? addDays(today, 1);
}

type CandidateGroup = 'bill' | 'payday' | 'estimate';

interface RankedCandidate {
  group: CandidateGroup;
  candidate: RecurringCandidate;
  /** Already tracked or dismissed: not offered, but still blocks a duplicate category estimate. */
  suppressed: boolean;
}

function detectMerchantPatterns(
  transactions: Transaction[], today: string, existing: RecurringItem[], dismissedKeys: string[],
): RankedCandidate[] {
  const lookback = addDays(today, -FREQUENCY_SPECS.yearly.window);
  const groups = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (tx.date > today || tx.date < lookback || !(tx.amount > 0) || !Number.isFinite(tx.amount)) continue;
    if (tx.direction === 'in' && !isPaydayCategory(tx.category)) continue; // refunds, transfers back
    if (tx.direction === 'out' && CATEGORIES[tx.category].kind === 'income') continue;
    const key = `${tx.direction}|${merchantKey(tx.merchant)}`;
    const list = groups.get(key);
    if (list) list.push(tx); else groups.set(key, [tx]);
  }

  const found: RankedCandidate[] = [];
  for (const [groupId, txs] of groups) {
    const [dirText, mk = 'unknown'] = groupId.split('|');
    const direction: 'in' | 'out' = dirText === 'in' ? 'in' : 'out';
    if (mk === 'unknown') continue;
    const fit = bestFit(toPoints(txs), today);
    if (!fit) continue;
    const last = fit.points[fit.points.length - 1];
    if (!last) continue;
    const amounts = fit.points.map((p) => p.amount);
    const fixed = isFixedAmount(amounts);
    const category = dominantCategory(fit.points);
    if (!fixed && ONE_OFF_CATEGORIES.has(category)) continue;
    const amount = round(fixed ? last.amount : median(amounts));
    const suppressed = isDismissed(direction, mk, dismissedKeys)
      || isCovered(direction, mk, category, amount, fit.frequency, existing);
    found.push({
      suppressed,
      group: direction === 'in' ? 'payday' : 'bill',
      candidate: {
        key: candidateKey(direction, mk, fit.frequency),
        label: candidateLabel(last.merchant, category),
        merchant: displayMerchant(last.merchant),
        category,
        direction,
        amount,
        amountType: fixed ? 'fixed' : 'estimate',
        frequency: fit.frequency,
        anchorDate: last.date,
        nextDate: nextFromAnchor(last.date, fit.frequency, today),
        occurrences: fit.points.length,
        confidence: fit.allFit && fit.points.length >= HIGH_CONFIDENCE_OCCURRENCES ? 'high' : 'medium',
      },
    });
  }
  return found;
}

function roundEstimate(value: number): number {
  const rounded = Math.round(value / ESTIMATE_ROUND_TO) * ESTIMATE_ROUND_TO;
  return Math.max(ESTIMATE_ROUND_TO, rounded);
}

function detectCategoryEstimates(
  transactions: Transaction[], today: string, existing: RecurringItem[], dismissedKeys: string[],
  merchantFound: RankedCandidate[],
): RankedCandidate[] {
  const found: RankedCandidate[] = [];
  for (const category of ESTIMATE_CATEGORIES) {
    const groupKey = `cat ${category}`;
    if (isDismissed('out', groupKey, dismissedKeys)) continue;
    if (existing.some((i) => i.direction === 'out' && i.category === category)) continue;
    if (merchantFound.some((c) => c.candidate.direction === 'out' && c.candidate.category === category)) continue;
    const txs = transactions.filter((t) => t.category === category && t.date <= today && Number.isFinite(t.amount));
    const spend = txs.filter((t) => t.direction === 'out');
    const lastTx = spend.reduce<Transaction | null>((acc, t) => (!acc || t.date > acc.date ? t : acc), null);
    if (!lastTx) continue;
    const net = (from: string, to: string): number => txs
      .filter((t) => t.date >= from && t.date <= to)
      .reduce((sum, t) => sum + (t.direction === 'out' ? t.amount : -t.amount), 0);

    // Weekly: 7-day windows ending today, newest first.
    const weekly: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const end = addDays(today, -7 * i);
      weekly.push(Math.max(0, net(addDays(end, -6), end)));
    }
    const recentWeeks = weekly.slice(0, 4).filter((v) => v > 0).length;
    let frequency: RecurringFrequency | null = null;
    let amount = 0;
    let occurrences = 0;
    let confidence: 'high' | 'medium' = 'medium';
    if (recentWeeks >= 3) {
      frequency = 'weekly';
      amount = median(weekly);
      occurrences = weekly.filter((v) => v > 0).length;
      confidence = recentWeeks === 4 && occurrences >= 6 ? 'high' : 'medium';
    } else {
      const months = fullMonthsBefore(today, 3);
      const monthly = months.map((m) => { const [a, b] = monthBounds(m); return Math.max(0, net(a, b)); });
      if (monthly.every((v) => v > 0)) {
        frequency = 'monthly';
        amount = median(monthly);
        occurrences = monthly.length;
      }
    }
    if (!frequency || !(amount > 0)) continue;
    const rounded = roundEstimate(amount);
    if (isCovered('out', groupKey, category, rounded, frequency, existing)) continue;
    const label = CATEGORIES[category].label;
    found.push({
      suppressed: false,
      group: 'estimate',
      candidate: {
        key: candidateKey('out', groupKey, frequency),
        label,
        merchant: label,
        category,
        direction: 'out',
        amount: rounded,
        amountType: 'estimate',
        frequency,
        anchorDate: lastTx.date,
        nextDate: nextFromAnchor(lastTx.date, frequency, today),
        occurrences,
        confidence,
      },
    });
  }
  return found;
}

const GROUP_ORDER: Record<CandidateGroup, number> = { bill: 0, payday: 1, estimate: 2 };

function compareRanked(a: RankedCandidate, b: RankedCandidate): number {
  return GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
    || a.candidate.nextDate.localeCompare(b.candidate.nextDate)
    || b.candidate.amount - a.candidate.amount
    || a.candidate.key.localeCompare(b.candidate.key);
}

/** Bigger monthly impact first — decides which bills make the cut of 5 (display order is by date). */
function monthlyImpact(c: RecurringCandidate): number {
  return c.amount * FREQUENCY_SPECS[c.frequency].perMonth;
}

/**
 * Recurring patterns in history worth offering as "Track it?". Max 5, displayed bills (soonest
 * first), then paydays, then category estimates. One slot is reserved for the soonest payday and one
 * for the soonest estimate when they exist (the payday is what unlocks "Safe to spend"); the remaining
 * slots go to the bills with the biggest monthly impact, so rent beats a $3.99 storage plan.
 */
export function detectRecurring(
  transactions: Transaction[], today: string, existing: RecurringItem[], dismissedKeys: string[],
): RecurringCandidate[] {
  const merchantFound = detectMerchantPatterns(transactions, today, existing, dismissedKeys);
  const estimates = detectCategoryEstimates(transactions, today, existing, dismissedKeys, merchantFound);
  const all = [...merchantFound.filter((c) => !c.suppressed), ...estimates].sort(compareRanked);
  const reserved = new Set<RankedCandidate>();
  const firstPayday = all.find((c) => c.group === 'payday');
  const firstEstimate = all.find((c) => c.group === 'estimate');
  if (firstPayday) reserved.add(firstPayday);
  if (firstEstimate) reserved.add(firstEstimate);
  const chosen = new Set<RankedCandidate>(reserved);
  const byImpact = [...all].sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group]
    || monthlyImpact(b.candidate) - monthlyImpact(a.candidate) || compareRanked(a, b));
  for (const c of byImpact) {
    if (chosen.size >= MAX_CANDIDATES) break;
    chosen.add(c);
  }
  return all.filter((c) => chosen.has(c)).slice(0, MAX_CANDIDATES).map((c) => c.candidate);
}

// ---------------------------------------------------------------------------
// 3. Occurrence state
// ---------------------------------------------------------------------------

interface MatchContext {
  used: Set<string>;
  otherMerchantKeys: Map<string, Set<string>>; // itemId → merchant keys of the OTHER items
}

function findMatch(
  item: RecurringItem, dueDate: string, transactions: Transaction[], ctx: MatchContext,
): Transaction | null {
  const itemKey = item.merchant ? merchantKey(item.merchant) : null;
  const others = ctx.otherMerchantKeys.get(item.id) ?? new Set<string>();
  let best: Transaction | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const tx of transactions) {
    if (ctx.used.has(tx.id) || tx.direction !== item.direction) continue;
    const dayGap = Math.abs(daysBetween(dueDate, tx.date));
    if (dayGap > MATCH_WINDOW_DAYS) continue;
    if (item.amountType === 'fixed' && Math.abs(tx.amount - item.amount) > item.amount * MATCH_FIXED_PCT) continue;
    const txKey = merchantKey(tx.merchant);
    const sameAccount = item.accountId === null || tx.accountId === null || tx.accountId === item.accountId;
    const merchantMatch = itemKey !== null && txKey === itemKey && sameAccount;
    // A category match must not steal another tracked item's merchant (Crave is not Netflix).
    // Items tied to an account (extra loan payments, savings transfers) never match by category alone:
    // the regular $150 card payment must not count as the extra $150 one.
    const categoryMatch = item.accountId === null && tx.category === item.category && !others.has(txKey);
    if (!merchantMatch && !categoryMatch) continue;
    const score = (merchantMatch ? 0 : 100) + dayGap * 10 + Math.abs(tx.amount - item.amount) / Math.max(1, item.amount);
    if (score < bestScore || (score === bestScore && best !== null && tx.id < best.id)) {
      best = tx;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Occurrences from 7 days ago through today + `days`, sorted by date. Logged/skipped come from
 * `logs`; otherwise a matching transaction (same merchant or category, ±3 days, fixed amounts
 * within ±10%) counts as logged so manual users are not asked twice. Unconfirmed occurrences on or
 * before today are 'due'. Overdue dates before the item was created are left out.
 */
export function upcoming(
  items: RecurringItem[], transactions: Transaction[], today: string, days: number, logs: OccurrenceLog[],
): Occurrence[] {
  const from = addDays(today, -OVERDUE_LOOKBACK_DAYS);
  const to = addDays(today, Math.max(0, Math.round(Number.isFinite(days) ? days : 0)));
  const logByKey = new Map<string, OccurrenceLog>(logs.map((l) => [`${l.itemId}|${l.dueDate}`, l]));
  const txById = new Map<string, Transaction>(transactions.map((t) => [t.id, t]));
  const used = new Set<string>(logs.map((l) => l.transactionId).filter((id): id is string => id !== null));
  const merchantKeys = new Map<string, string>();
  for (const item of items) if (item.merchant) merchantKeys.set(item.id, merchantKey(item.merchant));
  const otherMerchantKeys = new Map<string, Set<string>>();
  for (const item of items) {
    otherMerchantKeys.set(item.id, new Set([...merchantKeys].filter(([id]) => id !== item.id).map(([, k]) => k)));
  }
  const ctx: MatchContext = { used, otherMerchantKeys };

  const pending: { item: RecurringItem; dueDate: string }[] = [];
  for (const item of items) {
    for (const dueDate of occurrencesBetween(item, from, to)) pending.push({ item, dueDate });
  }
  // Match the oldest first so each transaction goes to the occurrence it most likely paid.
  pending.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.item.id.localeCompare(b.item.id));

  const result: Occurrence[] = [];
  for (const { item, dueDate } of pending) {
    const base = {
      itemId: item.id, label: item.label, category: item.category, direction: item.direction,
      amountType: item.amountType, dueDate, daysAway: daysBetween(today, dueDate),
    };
    const log = logByKey.get(`${item.id}|${dueDate}`);
    if (log) {
      const tx = log.transactionId ? txById.get(log.transactionId) : undefined;
      result.push({ ...base, amount: round(tx?.amount ?? item.amount), state: log.state, transactionId: log.transactionId });
      continue;
    }
    const match = findMatch(item, dueDate, transactions, ctx);
    if (match) {
      used.add(match.id);
      result.push({ ...base, amount: round(match.amount), state: 'logged', transactionId: match.id });
      continue;
    }
    if (dueDate < today && dueDate < localDate(item.createdAt)) continue;
    result.push({ ...base, amount: round(item.amount), state: dueDate <= today ? 'due' : 'upcoming', transactionId: null });
  }
  return result.sort((a, b) => a.dueDate.localeCompare(b.dueDate)
    || (a.direction === b.direction ? 0 : a.direction === 'in' ? -1 : 1)
    || a.label.localeCompare(b.label));
}

/** Fixed, auto-log items whose occurrence is due (today or overdue) and still unconfirmed. */
export function occurrencesToAutoLog(items: RecurringItem[], occurrences: Occurrence[]): Occurrence[] {
  const autoIds = new Set(items.filter((i) => i.autoLog && i.amountType === 'fixed' && i.status === 'active').map((i) => i.id));
  return occurrences.filter((o) => autoIds.has(o.itemId) && o.state === 'due');
}

// ---------------------------------------------------------------------------
// 4. Safe to spend until payday
// ---------------------------------------------------------------------------

export interface SafeToSpendInput {
  accounts: Account[];
  transactions: Transaction[];
  items: RecurringItem[];
  logs: OccurrenceLog[];
  today: string;
  chequingUpdatedAt: string | null;
}

function localTime(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Last reported chequing plus what was logged after that update (conservative on the update day). */
function estimateChequing(input: SafeToSpendInput, chequing: Account[]): { balance: number; updatedDate: string } {
  const updatedAt = input.chequingUpdatedAt
    ?? chequing.map((a) => a.updatedAt).sort().at(-1) ?? input.today;
  const updatedDate = localDate(updatedAt);
  const updatedTime = localTime(updatedAt);
  const chequingIds = new Set(chequing.map((a) => a.id));
  let balance = chequing.reduce((sum, a) => sum + (Number.isFinite(a.balance) ? a.balance : 0), 0);
  for (const tx of input.transactions) {
    if (!Number.isFinite(tx.amount) || tx.date > input.today || tx.date < updatedDate) continue;
    // A transfer whose destination is chequing itself moves nothing out of chequing.
    if (tx.accountId && chequingIds.has(tx.accountId)) continue;
    if (tx.date === updatedDate) {
      // Same day as the update: count it only if it happened after; unknown time → count spending
      // (the lower estimate is the safer one) but not income.
      const after = tx.time && updatedTime ? tx.time > updatedTime : tx.direction === 'out';
      if (!after) continue;
    }
    // Transfers to savings / investments and loan payments leave chequing like any other outflow.
    balance += tx.direction === 'in' ? tx.amount : -tx.amount;
  }
  return { balance: round(balance), updatedDate };
}

interface Payday {
  date: string;
  amount: number;
}

function nextPayday(items: RecurringItem[], today: string): Payday | null {
  let best: Payday | null = null;
  for (const item of items) {
    if (item.direction !== 'in' || item.status !== 'active') continue;
    const date = nextOccurrence(item, today);
    if (!date) continue;
    if (!best || date < best.date || (date === best.date && item.amount > best.amount)) {
      best = { date, amount: item.amount };
    }
  }
  return best;
}

/**
 * ESTIMATE of what can be spent until the next payday: estimated chequing − unconfirmed bills due
 * before payday − buffer (max($50, 5% of the payday)), floored at 0. Null without a chequing
 * account or an active payday item.
 */
export function safeToSpend(input: SafeToSpendInput): SafeToSpend | null {
  const chequing = input.accounts.filter((a) => a.type === 'chequing');
  if (chequing.length === 0) return null;
  const payday = nextPayday(input.items, input.today);
  if (!payday) return null;

  const { balance, updatedDate } = estimateChequing(input, chequing);
  const horizon = Math.max(0, daysBetween(input.today, payday.date));
  const occurrences = upcoming(input.items, input.transactions, input.today, horizon, input.logs);
  const bills = round(occurrences
    .filter((o) => o.direction === 'out' && (o.state === 'upcoming' || o.state === 'due'))
    .filter((o) => o.dueDate < payday.date)
    // Overdue bills dated on/before the balance update are assumed to be in that balance already.
    .filter((o) => o.dueDate >= input.today || o.dueDate > updatedDate)
    .reduce((sum, o) => sum + o.amount, 0));
  const buffer = round(Math.max(BUFFER_MIN, payday.amount * BUFFER_PCT_OF_PAYDAY));
  const amount = round(Math.max(0, balance - bills - buffer));
  const tone: WhyRow['tone'] = amount <= 0 ? 'negative' : amount < buffer ? 'caution' : 'positive';

  return {
    amount,
    until: payday.date,
    isEstimate: true,
    why: why(
      [
        row('Chequing (est.)', cad(balance), balance < 0 ? 'negative' : null),
        row('Bills before payday', bills > 0 ? `−${cad(bills)}` : cad(0)),
        row('Buffer', `−${cad(buffer)}`),
      ],
      [row('Safe to spend', cad(amount), tone), row('Until', shortDay(payday.date))],
      "Estimated from your last balance update and what you've logged.",
    ),
  };
}

// ---------------------------------------------------------------------------
// 5. Heads-ups
// ---------------------------------------------------------------------------

function dayPhrase(daysAway: number): string {
  if (daysAway <= 0) return 'today';
  if (daysAway === 1) return 'tomorrow';
  return `in ${daysAway} days`;
}

const CATEGORY_LABELS: ReadonlySet<string> = new Set(Object.values(CATEGORIES).map((c) => c.label.toLowerCase()));

/** "Rent" → "rent" mid-sentence; merchant names ("Rogers") keep their capital. */
function inSentence(label: string): string {
  return CATEGORY_LABELS.has(label.toLowerCase()) ? label.toLowerCase() : label;
}

function title(text: string): string {
  return clipText(text, TITLE_MAX);
}

function shortLabel(label: string): string {
  return clipText(label, 28);
}

/**
 * At most two heads-ups, most urgent first: money tight until payday (negative), big bills due
 * within 5 days (≥ 25% of the next payday or ≥ $500), then overdue unconfirmed bills (caution).
 */
export function headsUps(occurrences: Occurrence[], safe: SafeToSpend | null, today: string): HeadsUp[] {
  const out: HeadsUp[] = [];
  const open = occurrences.filter((o) => o.direction === 'out' && (o.state === 'upcoming' || o.state === 'due'));

  if (safe && safe.amount <= 0 && safe.until) {
    out.push({
      id: `tight:${safe.until}`,
      tone: 'negative',
      title: title(`Money is tight until ${shortDay(safe.until)}`),
      why: why(
        safe.why.now.slice(0, 3),
        [row('Safe to spend', cad(safe.amount), 'negative'), row('Payday', shortDay(safe.until))],
        'Bills before payday take most of what is in chequing — hold off on extras.',
      ),
    });
  }

  const payday = occurrences
    .filter((o) => o.direction === 'in' && o.dueDate >= today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
  const bigThreshold = payday ? Math.min(BIG_BILL_MIN, payday.amount * BIG_BILL_SHARE_OF_PAYDAY) : BIG_BILL_MIN;
  const big = open
    .filter((o) => o.daysAway >= 0 && o.daysAway <= BIG_BILL_WITHIN_DAYS && o.amount >= bigThreshold)
    .sort((a, b) => a.daysAway - b.daysAway || b.amount - a.amount || a.itemId.localeCompare(b.itemId));
  for (const o of big) {
    const label = shortLabel(o.label);
    out.push({
      id: `bill:${o.itemId}:${o.dueDate}`,
      tone: safe && safe.amount <= 0 ? 'caution' : null,
      title: title(`${label} is due ${dayPhrase(o.daysAway)}`),
      why: why(
        [row(label, cad(o.amount)), row('Due', shortDay(o.dueDate))],
        safe && safe.until
          ? [row('Left after bills', cad(safe.amount), safe.amount <= 0 ? 'negative' : null), row('Until', shortDay(safe.until))]
          : [row('Set aside', cad(o.amount))],
        'Keep it in chequing so the payment goes through.',
      ),
    });
  }

  const overdue = open
    .filter((o) => o.state === 'due' && o.daysAway < 0)
    .sort((a, b) => b.daysAway - a.daysAway || b.amount - a.amount || a.itemId.localeCompare(b.itemId));
  for (const o of overdue) {
    const label = shortLabel(o.label);
    out.push({
      id: `overdue:${o.itemId}:${o.dueDate}`,
      tone: 'caution',
      title: title(`Did ${inSentence(label)} go out?`),
      why: why(
        [row(label, cad(o.amount)), row('Was due', shortDay(o.dueDate))],
        [row('Next step', 'Confirm or skip')],
        'Confirming keeps Coming up and your safe-to-spend accurate.',
      ),
    });
  }

  return out.slice(0, MAX_HEADS_UPS);
}

// ---------------------------------------------------------------------------
// 6. Forecast helper
// ---------------------------------------------------------------------------

/**
 * Active items normalised to a month (weekly × 52/12, biweekly × 26/12, semimonthly × 2,
 * yearly / 12). Pass `today` to also drop items whose end date has passed.
 */
export function recurringMonthlyTotals(
  items: RecurringItem[], today?: string,
): { fixedOut: number; estimateOut: number; in: number } {
  let fixedOut = 0;
  let estimateOut = 0;
  let income = 0;
  for (const item of items) {
    if (item.status !== 'active' || !Number.isFinite(item.amount)) continue;
    if (today && item.endDate && item.endDate < today) continue;
    const monthly = item.amount * FREQUENCY_SPECS[item.frequency].perMonth;
    if (item.direction === 'in') income += monthly;
    else if (item.amountType === 'fixed') fixedOut += monthly;
    else estimateOut += monthly;
  }
  return { fixedOut: round(fixedOut), estimateOut: round(estimateOut), in: round(income) };
}
