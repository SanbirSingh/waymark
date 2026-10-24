// Plans that bend, not break (decided Oct 24, 2026; survey n=13: 85% said unexpected costs wrecked a plan, 62% gave
// up on one). Every savings plan reserves a SURPRISE BUFFER sized from the user's own irregular costs, and when an
// unplanned cost lands the goal page offers a one-tap RE-PLAN instead of the plan silently failing.
//
// Definitions (reviewable):
// - Surprise-type categories (IRREGULAR_CATEGORIES): car_maintenance, health, home_maintenance, pets, travel, gifts,
//   education, fees, other — all `fixed: false` in shared/categories.ts. Fixed categories (rent, utilities, phone,
//   insurance, subscriptions, childcare), income, savings/investing transfers and loan payments are never surprises.
// - A known bill is never a surprise: an outflow matched to an ACTIVE tracked recurring item (same merchant key; or,
//   for an item not tied to an account, same category with the amount within 10%), or a bill-like merchant in the
//   history (≥ 3 months with a charge within 10% of its median, at most one such charge a month, and ≥ 60% of its
//   charges look like that — e.g. a gym membership filed under health).
// - irregularHistory: surprise-type outflows (known bills excluded) per FULL month over the last 12 full months with
//   history. Fewer than 3 such months = no history (no buffer).
// - bufferSize: typical = (median + 75th percentile) / 2 of the monthly totals, rounded to $5, capped at 25% of the
//   money available (left-over; Step 2 money for two-phase plans) and 40% of the plan's monthly amount. Null with
//   no history, no irregular costs, nothing available, or a result under $5. `balance` is 0 at plan start; the
//   tracking view estimates it (planTracking.ts).
// - detectSurprises: since `since`, a single surprise-type outflow ≥ max($150, 25% of the monthly left-over), or a
//   category month ≥ 1.8× its typical month AND ≥ $75 above it (no single surprise in that category-month already;
//   the event amount is the excess over typical). Known bills excluded. Newest first.
// - bendPlan: 2–4 ReplanOptions, exactly one recommended:
//     use_buffer when the buffer covers ≥ 80% of what the surprise puts the plan behind by;
//     else push_date when the delay is ≤ 6 weeks (delay = shortfall ÷ plan monthly, in days);
//     else trim_category (a want category, rising first, never avoided; ≤ 6 months to cover the shortfall);
//     else raise_monthly (catch up over the months left; only when plan + buffer + extra ≤ 80% of left-over);
//     else lower_target (savings goals only, never below half the target); else push_date.
//   "Behind by" = the surprise minus any slack the plan already has (money ahead of the plan pace).
import type { PlanBend, ReplanOption, SurpriseBuffer, SurpriseEvent } from '../../shared/plans.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { Features, Goal, Strategy, Transaction, TxCategory, WhyRow } from '../../shared/types.ts';
import { CATEGORIES } from '../../shared/categories.ts';
import type { CapCandidate } from './goalPlans.ts';
import type { EngineInput } from './types.ts';
import * as W from './why.ts';
import { activeMonths, buildLedgers, monthlySurplus } from './features.ts';
import { addDays, daysBetween, fullMonthsBefore, monthBounds, monthKey, monthsBetween, shiftMonth } from './dates.ts';
import { formatCad, round, roundDownTo, roundUpTo } from './format.ts';
import { displayMerchant, merchantKey } from './merchants.ts';

/** Categories whose costs typically come as surprises (all non-fixed in shared/categories.ts). */
export const IRREGULAR_CATEGORIES: readonly TxCategory[] = [
  'car_maintenance', 'health', 'home_maintenance', 'pets', 'travel', 'gifts', 'education', 'fees', 'other',
].filter((c) => !CATEGORIES[c as TxCategory].fixed) as TxCategory[];

const HISTORY_MONTHS = 12;
export const MIN_HISTORY_MONTHS = 3;
const BUFFER_STEP = 5;
const BUFFER_MIN = 5;
/** Buffer caps: share of the money available each month, and of the plan's own monthly amount. */
export const BUFFER_LEFTOVER_SHARE = 0.25;
export const BUFFER_PLAN_SHARE = 0.4;
/** Single-outflow surprise threshold: max($150, 25% of the monthly left-over). */
export const SURPRISE_MIN = 150;
export const SURPRISE_LEFTOVER_SHARE = 0.25;
/** Category-month surprise: ≥ 1.8× typical and ≥ $75 above it (same thresholds as Trends spikes). */
export const SPIKE_RATIO = 1.8;
const SPIKE_MIN_EXCESS = 75;
/** Known-bill detection. */
const BILL_AMOUNT_PCT = 0.1;
const BILL_MIN_MONTHS = 3;
const BILL_MIN_SHARE = 0.6;
const RECURRING_MATCH_PCT = 0.1;
/** Bend choices. */
const USE_BUFFER_COVER = 0.8;
export const PUSH_MAX_DAYS = 42;
const TRIM_MAX_MONTHS = 6;
const RAISE_LEFTOVER_SHARE = 0.8;
const LOWER_TARGET_FLOOR = 0.5;
const MAX_OPTIONS = 4;
const MAX_RAISE_MONTHS = 120;
const DAYS_PER_MONTH = 30.4375;
const LABEL_CHARS = 40;
const DETAIL_CHARS = 60;
const BASIS_CHARS = 60;

/** "car repair" — the noun used in sentences ("A $640 car repair came up"). */
const SURPRISE_NOUN: Partial<Record<TxCategory, string>> = {
  car_maintenance: 'car repair', health: 'health bill', home_maintenance: 'home repair', pets: 'vet bill',
  travel: 'travel cost', gifts: 'gift cost', education: 'school cost', fees: 'bank fee', other: 'unplanned cost',
};

export function surpriseNoun(category: TxCategory): string {
  return SURPRISE_NOUN[category] ?? 'unplanned cost';
}

function money(n: number): number {
  return round(Number.isFinite(n) ? n : 0, 2);
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function isIrregular(category: TxCategory): boolean {
  return IRREGULAR_CATEGORIES.includes(category);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/** Linear-interpolated percentile (0–1). */
function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return (s[lo] ?? 0) + ((s[hi] ?? 0) - (s[lo] ?? 0)) * (pos - lo);
}

// ---------------------------------------------------------------------------
// Known bills
// ---------------------------------------------------------------------------

/** Predicate: true when an outflow is a known bill (tracked recurring item or bill-like merchant history). */
export function knownBillMatcher(input: EngineInput): (tx: Transaction) => boolean {
  const items = (input.recurring ?? []).filter((i) => i.direction === 'out' && i.status === 'active');
  const itemKeys = new Set(items.filter((i) => i.merchant).map((i) => merchantKey(i.merchant ?? '')));
  const byMerchant = new Map<string, Transaction[]>();
  for (const t of input.transactions) {
    if (t.direction !== 'out' || !isIrregular(t.category)) continue;
    const key = `${t.category}|${merchantKey(t.merchant)}`;
    byMerchant.set(key, [...(byMerchant.get(key) ?? []), t]);
  }
  const billLike = new Map<string, number>(); // key → median bill amount
  for (const [key, txs] of byMerchant) {
    const mid = median(txs.map((t) => t.amount));
    const near = txs.filter((t) => Math.abs(t.amount - mid) <= mid * BILL_AMOUNT_PCT);
    const perMonth = new Map<string, number>();
    for (const t of near) perMonth.set(monthKey(t.date), (perMonth.get(monthKey(t.date)) ?? 0) + 1);
    const onceAMonth = [...perMonth.values()].every((n) => n <= 1);
    if (perMonth.size >= BILL_MIN_MONTHS && onceAMonth && near.length >= txs.length * BILL_MIN_SHARE) billLike.set(key, mid);
  }
  return (tx: Transaction): boolean => {
    if (tx.direction !== 'out') return false;
    const mk = merchantKey(tx.merchant);
    if (itemKeys.has(mk)) return true;
    if (items.some((i) => i.accountId === null && i.category === tx.category && Math.abs(tx.amount - i.amount) <= i.amount * RECURRING_MATCH_PCT)) return true;
    const mid = billLike.get(`${tx.category}|${mk}`);
    return mid !== undefined && Math.abs(tx.amount - mid) <= mid * BILL_AMOUNT_PCT;
  };
}

/** Surprise-type outflows that are not known bills (refund-style inflows are ignored). */
function irregularOutflows(input: EngineInput): Transaction[] {
  const isBill = knownBillMatcher(input);
  return input.transactions.filter((t) => t.direction === 'out' && isIrregular(t.category) && Number.isFinite(t.amount) && !isBill(t));
}

// ---------------------------------------------------------------------------
// History + buffer size
// ---------------------------------------------------------------------------

export interface IrregularHistory {
  months: string[];                                     // full months used, oldest first
  monthly: number[];                                    // irregular spend per month (same order)
  byCategory: Partial<Record<TxCategory, number[]>>;    // per category, per month (same order)
}

/** Monthly irregular spend over the last 12 full months with history (null with fewer than 3). */
export function irregularHistory(input: EngineInput): IrregularHistory | null {
  const months = activeMonths(input.transactions, fullMonthsBefore(input.today, HISTORY_MONTHS));
  if (months.length < MIN_HISTORY_MONTHS) return null;
  const ledgers = buildLedgers(irregularOutflows(input), months);
  const byCategory: Partial<Record<TxCategory, number[]>> = {};
  for (const c of IRREGULAR_CATEGORIES) {
    const series = months.map((m) => money(Math.max(0, ledgers.get(m)?.out[c] ?? 0)));
    if (series.some((v) => v > 0)) byCategory[c] = series;
  }
  const monthly = months.map((_, i) => money(Object.values(byCategory).reduce((s, series) => s + (series?.[i] ?? 0), 0)));
  return { months, monthly, byCategory };
}

/** Typical monthly irregular spend: the median blended with the 75th percentile. */
export function typicalIrregular(history: IrregularHistory): number {
  return money((median(history.monthly) + percentile(history.monthly, 0.75)) / 2);
}

export interface BufferPlan {
  monthly: number;      // the plan's monthly amount (what leaves the user each month)
  available: number;    // money available each month (left-over; Step 2 money for two-phase plans)
}

/** The basis line, ≤ 60 chars, with the user's real numbers. */
export function bufferBasis(history: IrregularHistory, monthly: number): string {
  const typical = Math.round(typicalIrregular(history) / BUFFER_STEP) * BUFFER_STEP;
  const n = history.months.length;
  const text = monthly < typical
    ? `Your surprises ran ~${formatCad(typical)}/mo over ${n} mo; capped to fit`
    : `Your surprises ran about ${formatCad(typical)}/mo over ${n} months`;
  return clip(text, BASIS_CHARS);
}

/**
 * Monthly surprise buffer from the user's own irregular costs. Without `plan` only the left-over cap applies.
 * Null with no history, no irregular costs, nothing available, or under $5.
 */
export function bufferSize(history: IrregularHistory | null, features: Features, plan: BufferPlan | null = null): SurpriseBuffer | null {
  if (!history || history.monthly.every((v) => v <= 0)) return null;
  const available = plan ? plan.available : monthlySurplus(features);
  if (!(available > 0)) return null;
  const typical = typicalIrregular(history);
  const cap = Math.min(available * BUFFER_LEFTOVER_SHARE, plan ? plan.monthly * BUFFER_PLAN_SHARE : Number.POSITIVE_INFINITY);
  const rounded = Math.round(typical / BUFFER_STEP) * BUFFER_STEP;
  const monthly = rounded <= cap ? rounded : roundDownTo(cap, BUFFER_STEP);
  if (monthly < BUFFER_MIN) return null;
  return { monthly, basis: bufferBasis(history, monthly), balance: 0 };
}

// ---------------------------------------------------------------------------
// Surprises
// ---------------------------------------------------------------------------

/** Stable identity of a surprise (so a handled one never re-prompts): the transaction, or the category-month. */
export function surpriseKey(e: Pick<SurpriseEvent, 'transactionId' | 'category' | 'date'>): string {
  return e.transactionId ? `tx:${e.transactionId}` : `cat:${e.category}:${monthKey(e.date)}`;
}

const GENERIC_MERCHANTS = new Set(['unknown', 'e transfer', 'etransfer', 'interac', 'cash', 'other']);

function singleLabel(tx: Transaction): string {
  const mk = merchantKey(tx.merchant);
  if (GENERIC_MERCHANTS.has(mk) || mk === tx.category || mk.replace(/ /g, '_') === tx.category) {
    const noun = surpriseNoun(tx.category);
    return noun.charAt(0).toUpperCase() + noun.slice(1);
  }
  return clip(displayMerchant(tx.merchant), LABEL_CHARS);
}

/** Single-outflow threshold: max($150, 25% of the monthly left-over). */
export function surpriseThreshold(features: Features): number {
  return Math.max(SURPRISE_MIN, SURPRISE_LEFTOVER_SHARE * Math.max(0, monthlySurplus(features)));
}

/**
 * Unplanned costs since `since` (inclusive) up to today, newest first. Known bills and transfers are never
 * surprises. (`goal` / `strategies` are part of the contract for later per-goal rules; unused today.)
 */
export function detectSurprises(
  _goal: Goal, _strategies: Strategy[], input: EngineInput, since: string, features: Features,
  history: IrregularHistory | null = irregularHistory(input),
): SurpriseEvent[] {
  const today = input.today;
  if (since > today) return [];
  const threshold = surpriseThreshold(features);
  const outflows = irregularOutflows(input).filter((t) => t.date >= since && t.date <= today);
  const events: SurpriseEvent[] = outflows
    .filter((t) => t.amount >= threshold)
    .map((t) => ({
      transactionId: t.id, date: t.date, label: singleLabel(t), category: t.category,
      amount: money(t.amount), coveredByBuffer: 0, uncovered: money(t.amount),
    }));

  // Category months well above their typical month (no single surprise already explains them).
  const singles = new Set(events.map((e) => `${e.category}|${monthKey(e.date)}`));
  for (let m = monthKey(since); m <= monthKey(today); m = shiftMonth(m, 1)) {
    for (const category of IRREGULAR_CATEGORIES) {
      if (singles.has(`${category}|${m}`)) continue;
      const typical = median(history?.byCategory[category] ?? []);
      if (typical <= 0) continue;
      const inMonth = outflows.filter((t) => t.category === category && monthKey(t.date) === m);
      const total = inMonth.reduce((s, t) => s + t.amount, 0);
      const excess = total - typical;
      if (total < typical * SPIKE_RATIO || excess < SPIKE_MIN_EXCESS) continue;
      const last = inMonth.map((t) => t.date).sort().pop() ?? monthBounds(m)[0];
      const name = CATEGORIES[category].label.toLowerCase();
      events.push({
        transactionId: null, date: last, label: clip(`More ${name} than usual`, LABEL_CHARS), category,
        amount: money(excess), coveredByBuffer: 0, uncovered: money(excess),
      });
    }
  }
  return events.sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount || surpriseKey(a).localeCompare(surpriseKey(b)));
}

// ---------------------------------------------------------------------------
// Bend
// ---------------------------------------------------------------------------

export interface BendContext {
  /** Money toward the goal per month the plan promises (goal portion, buffer excluded). */
  plannedMonthly: number;
  /** What leaves the user each month for the plan (goal portion + buffer). Defaults to plannedMonthly + buffer. */
  monthlyTotal?: number;
  /** Money already ahead of the plan pace (≥ 0): absorbs part of the surprise before the plan falls behind. */
  slack?: number;
  /** Progress so far (for lower_target: never below what is already saved). */
  current?: number;
  /** Want categories that could be trimmed (goalPlans.capCandidates with the plan's avoid list), best first. */
  trimCandidates?: CapCandidate[];
  /** Categories the goal's active caps already cover (not offered again). */
  cappedCategories?: TxCategory[];
}

/** Days the goal moves when `shortfall` comes out of `monthly` goal money. */
export function delayDays(shortfall: number, monthly: number): number | null {
  if (shortfall <= 0) return 0;
  if (!(monthly > 0)) return null;
  return Math.ceil((shortfall / monthly) * DAYS_PER_MONTH - 1e-9);
}

function delayText(days: number): string {
  if (days < 14) return `${days} day${days === 1 ? '' : 's'}`;
  if (days < 63) {
    const weeks = Math.round(days / 7);
    return `${weeks} weeks`;
  }
  const months = Math.round(days / DAYS_PER_MONTH);
  return `${months} months`;
}

/** Months the raised amount runs for: until the goal date, else until the plan's own finish (≤ 120), else 12. */
function monthsLeft(goal: Goal, today: string, remaining: number | null, monthly: number): number {
  if (goal.targetDate && goal.targetDate > today) return Math.min(MAX_RAISE_MONTHS, Math.max(1, Math.round(monthsBetween(today, goal.targetDate))));
  if (remaining !== null && monthly > 0) return Math.min(MAX_RAISE_MONTHS, Math.max(1, Math.ceil(remaining / monthly - 1e-9)));
  return 12;
}

interface Built {
  option: ReplanOption;
  rank: number;   // priority for the recommendation (lower = preferred), see header
}

function option(
  kind: ReplanOption['kind'], label: string, detail: string, fields: Partial<ReplanOption>, now: WhyRow[], expected: WhyRow[], because: string,
): ReplanOption {
  return {
    id: `bend-${kind}`, kind, label: clip(label, LABEL_CHARS), detail: clip(detail, DETAIL_CHARS),
    newTargetDate: null, newMonthly: null, category: null, capAmount: null, months: null, recommended: false,
    ...fields,
    why: W.why(now, expected, because),
  };
}

function dateValue(date: string | null, days: number | null): string {
  if (date) return W.shortDate(date);
  if (days === null) return 'Later';
  return days <= 0 ? 'Unchanged' : `+${delayText(days)}`;
}

/**
 * Ways to bend the plan for one surprise: 2–4 options (fewer only when the plan has nothing to bend, e.g. no
 * monthly amount and no buffer), exactly one recommended. Pure: the service applies the chosen one.
 */
export function bendPlan(
  goal: Goal, _strategies: Strategy[], surprise: SurpriseEvent, buffer: SurpriseBuffer | null, _input: EngineInput,
  features: Features, _signals: TrendSignal[], today: string, ctx: BendContext = { plannedMonthly: 0 },
): PlanBend {
  const plan = Math.max(0, ctx.plannedMonthly);
  const total = ctx.monthlyTotal ?? plan + (buffer?.monthly ?? 0);
  const shortfall = money(Math.max(0, surprise.amount - Math.max(0, ctx.slack ?? 0)));
  const balance = Math.max(0, buffer?.balance ?? 0);
  const impactDays = delayDays(shortfall, plan);
  const nowRows: WhyRow[] = [
    W.row('Surprise', W.cad(surprise.amount), 'caution'),
    W.row('Buffer', buffer ? W.cad(balance) : 'None yet', buffer && balance > 0 ? 'positive' : null),
    W.row('Behind by', W.cad(shortfall), shortfall > 0 ? 'caution' : 'positive'),
  ];
  const noun = surpriseNoun(surprise.category);
  const target = goal.targetAmount;
  const remaining = target !== null ? Math.max(0, target - (ctx.current ?? 0)) : null;
  const built: Built[] = [];

  // 1. Use the buffer.
  if (buffer && balance > 0) {
    const covered = money(Math.min(surprise.amount, balance));
    const still = money(Math.max(0, shortfall - covered));
    const days = delayDays(still, plan);
    const full = still <= 0;
    built.push({
      rank: covered >= USE_BUFFER_COVER * shortfall ? 0 : 50,
      option: option('use_buffer',
        full ? 'Use the surprise buffer' : `Use ${formatCad(covered)} of the buffer`,
        full ? `Covers it; ${formatCad(balance - covered)} left in the buffer` : `Covers ${formatCad(covered)} of ${formatCad(surprise.amount)}`,
        { newTargetDate: full || !goal.targetDate || days === null ? goal.targetDate : addDays(goal.targetDate, days) },
        nowRows,
        [W.row('Buffer after', W.cad(balance - covered)), full ? W.row('New date', 'Unchanged', 'positive') : W.row('Still behind', W.cad(still), 'caution')],
        full ? `This is what the buffer is for: the ${noun} is covered and the plan holds.`
          : `The buffer takes most of the ${noun}; the rest moves the date a little.`),
    });
  }

  // 2. Push the date (shortfall ÷ plan monthly → days).
  if (shortfall > 0 && plan > 0 && impactDays !== null) {
    const newDate = goal.targetDate ? addDays(goal.targetDate, impactDays) : null;
    const text = delayText(impactDays);
    built.push({
      rank: impactDays <= PUSH_MAX_DAYS ? 10 : 90,
      option: option('push_date', `Push goal ${text}`,
        newDate ? `New date ${W.shortDate(newDate)}, same ${formatCad(plan)}/mo` : `Finish about ${text} later, same ${formatCad(plan)}/mo`,
        { newTargetDate: newDate },
        nowRows,
        [W.row('New date', dateValue(newDate, impactDays), 'caution'), W.row('New monthly', `Same ${W.perMo(plan)}`)],
        `Keeps the same monthly amount; the ${noun} just moves the finish line a little.`),
    });
  }

  // 3. Trim a want category for a few months (rising first; never an avoided or already-capped one).
  const capped = new Set(ctx.cappedCategories ?? []);
  const trim = (ctx.trimCandidates ?? [])
    .filter((c) => !capped.has(c.category) && c.freed > 0)
    .map((c) => ({ c, months: Math.ceil(shortfall / c.freed - 1e-9) }))
    .filter((x) => x.months >= 1 && x.months <= TRIM_MAX_MONTHS)
    .sort((a, b) => Number(b.c.rising) - Number(a.c.rising) || a.months - b.months || b.c.freed - a.c.freed)[0];
  if (shortfall > 0 && trim) {
    const name = W.categoryName(trim.c.category);
    built.push({
      rank: 20,
      option: option('trim_category', `Trim ${name.toLowerCase()} for ${trim.months} mo`,
        `Cap at ${formatCad(trim.c.cap)}/mo, frees ${formatCad(trim.c.freed)}/mo; same date`,
        { category: trim.c.category, capAmount: trim.c.cap, months: trim.months, newTargetDate: goal.targetDate },
        nowRows,
        [W.row(`Cap ${name.toLowerCase()}`, W.perMo(trim.c.cap)), W.row('For', `${trim.months} month${trim.months === 1 ? '' : 's'}`), W.row('New date', 'Unchanged', 'positive')],
        trim.c.rising ? `${name} has been rising; a short cap pays for the ${noun}.`
          : `A short trim on ${name.toLowerCase()} pays for the ${noun} without moving the date.`),
    });
  }

  // 4. Raise the monthly amount to catch up over the months left (only when it still fits the left-over).
  if (shortfall > 0) {
    const months = monthsLeft(goal, today, remaining, plan);
    const extra = roundUpTo(shortfall / months, 5);
    const leftOver = monthlySurplus(features);
    if (extra > 0 && leftOver > 0 && total + extra <= leftOver * RAISE_LEFTOVER_SHARE) {
      const newMonthly = money(plan + extra);
      built.push({
        rank: 30,
        option: option('raise_monthly', `Add ${formatCad(extra)}/mo to catch up`,
          goal.targetDate ? `${formatCad(newMonthly)}/mo instead of ${formatCad(plan)} until ${W.monthYear(goal.targetDate)}`
            : `${formatCad(newMonthly)}/mo instead of ${formatCad(plan)} from now on`,
          { newMonthly, months, newTargetDate: goal.targetDate },
          nowRows,
          [W.row('New monthly', W.perMo(newMonthly), 'caution'), W.row('New date', 'Unchanged', 'positive')],
          `Spreads the ${noun} over the months left; your left-over still has room.`),
      });
    }
  }

  // 5. Lower the target (savings goals only; never below half of it or what is already saved).
  if (shortfall > 0 && goal.kind !== 'pay_off_debt' && target !== null && target > 0) {
    const newTarget = loweredTarget(target, shortfall);
    if (newTarget >= target * LOWER_TARGET_FLOOR && newTarget > (ctx.current ?? 0)) {
      built.push({
        rank: 40,
        option: option('lower_target', `Lower goal to ${formatCad(newTarget)}`,
          `Same date and ${formatCad(plan)}/mo; ${formatCad(target - newTarget)} less at the end`,
          { newTargetDate: goal.targetDate },
          nowRows,
          [W.row('New goal', W.cad(newTarget)), W.row('New date', 'Unchanged', 'positive')],
          `Keeps the date and the monthly amount by aiming a little lower.`),
      });
    }
  }

  // Exactly one recommended (see header), at most 4 options keeping the recommended one.
  const pick = [...built].sort((a, b) => a.rank - b.rank)[0];
  const ordered = pick ? [pick, ...built.filter((b) => b !== pick)] : [];
  const kept = new Set(ordered.slice(0, MAX_OPTIONS));
  const options = built.filter((b) => kept.has(b)).map((b) => ({ ...b.option, recommended: b === pick }));
  return {
    surprise,
    impact: { shortfall, daysLate: impactDays },
    options,
  };
}

/** lower_target: the target minus the shortfall rounded up to $10 (the service applies the same number). */
export function loweredTarget(target: number, shortfall: number): number {
  return money(target - roundUpTo(Math.max(0, shortfall), 10));
}

/** Checks that a date is within `days` of today (inclusive). */
export function withinDays(date: string, today: string, days: number): boolean {
  const gap = daysBetween(date, today);
  return gap >= 0 && gap <= days;
}
