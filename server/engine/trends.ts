// Deterministic trend detection over the user's own monthly series. No AI: the engine finds the
// trend, suggestions cite it as evidence, and Scout's weekly note may only reword these signals.
//
// Series use full calendar months only (same rule as features.ts: the current month and a partial
// first month are excluded), up to 12, oldest first, zero-filled inside the covered range.

import { CATEGORIES, CATEGORY_KEYS, GROUPS, categoriesInGroup, type CategoryGroup } from '../../shared/categories.ts';
import type { TrendSignal, TrendSubjectKind } from '../../shared/insights.ts';
import type { Account, AccountType, Features, Transaction, TxCategory } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { fullMonthsBefore, monthBounds, monthKey } from './dates.ts';
import { cpiForCategory } from './economy.ts';
import { activeMonths, balanceOf, buildLedgers } from './features.ts';
import { clamp, formatCad, round } from './format.ts';
import { isSavingCategory, kindOf } from './labels.ts';

// ---------------------------------------------------------------------------
// Thresholds (tuned for monthly household spending; review before changing)
// ---------------------------------------------------------------------------

/** Months of history in a series (the sparkline window). */
export const TREND_MAX_MONTHS = 12;
/** No signal below this many full months. */
export const TREND_MIN_MONTHS = 4;
/** Window compared: median of the last N months vs the N before (N = 3, or floor(points/2) with < 6 months). */
const WINDOW = 3;
/** Direction is flat unless the window change beats BOTH 8% and $15/mo. */
const FLAT_PCT = 0.08;
const FLAT_DOLLARS = 15;
/**
 * Month-over-month moves under 3% (or $1) are noise: one wobble neither counts toward nor breaks a
 * streak, but two noise moves in a row (a flat stretch) end it.
 */
const STREAK_NOISE_PCT = 0.03;
const STREAK_NOISE_DOLLARS = 1;
const STREAK_MAX_CONSECUTIVE_NOISE = 1;
/** Spike: a month above 1.8× the median of the other months AND more than $75 above it. */
const SPIKE_RATIO = 1.8;
const SPIKE_MIN_DOLLARS = 75;
/** Severity scale: a change worth 10% of monthly income scores the full "size" component. */
const SEVERITY_INCOME_SHARE = 0.1;
const SEVERITY_MIN_SCALE = 100;
/** A streak this long scores the full "persistence" component. */
const SEVERITY_FULL_STREAK = 6;
const SEVERITY_SIZE_WEIGHT = 0.7;
const SEVERITY_STREAK_WEIGHT = 0.3;
const SEVERITY_SPIKE_WEIGHT = 0.5;
/** Good-direction moves (spending down, income up) still show, but rank below bad-direction ones. */
const GOOD_DIRECTION_FACTOR = 0.5;
/** Aggregates rank slightly below the categories that drive them, so suggestions cite the specific cause. */
const AGGREGATE_FACTOR: Partial<Record<TrendSubjectKind, number>> = { group: 0.9, spending: 0.85 };
/** Categories/groups under 2% of income are capped so they never outrank real money. */
const TINY_SHARE_OF_INCOME = 0.02;
const TINY_SEVERITY_CAP = 0.3;
const HEADLINE_MAX = 60;
const NOTE_MAX = 160;
/** A reconstructed cushion balance below this means the flows don't explain the balance. */
const CUSHION_TOLERANCE = -1;

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CUSHION_TYPES: readonly AccountType[] = ['savings', 'tfsa'];
const SAVING_TARGET_TYPES: readonly AccountType[] = ['savings', 'tfsa', 'fhsa', 'rrsp'];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TrendPoint {
  month: string;
  value: number;
}

export interface TrendSubject {
  kind: TrendSubjectKind;
  /** Category key, group id, or the kind itself for income/spending/left_over/cushion. */
  key: string;
}

export interface DetectOptions {
  /** Look for one-off spikes. Off for balance series (cushion), where a jump is not a one-off cost. */
  spikes?: boolean;
}

export type DetectedTrend = Omit<TrendSignal, 'id' | 'subject' | 'priceChangePct' | 'goodDirection' | 'severity' | 'headline'>;

type Ledgers = ReturnType<typeof buildLedgers>;
type Ledger = NonNullable<ReturnType<Ledgers['get']>>;

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------

/** Full months with history, oldest first, ≤ 12. Same months features.ts would count. */
export function trendMonths(input: EngineInput): string[] {
  return activeMonths(input.transactions, fullMonthsBefore(input.today, TREND_MAX_MONTHS));
}

/** The last full calendar month ('YYYY-MM'): the `asOf` of a TrendsResponse. */
export function lastFullMonth(today: string): string {
  return fullMonthsBefore(today, 1)[0] ?? monthKey(today);
}

function isSpendingCategory(category: TxCategory): boolean {
  const kind = kindOf(category);
  return kind === 'need' || kind === 'want' || kind === 'debt';
}

/** Net outflow for one category in a month (refunds in that category reduce it), never below 0. */
function categoryOut(ledger: Ledger, category: TxCategory): number {
  return Math.max(0, ledger.out[category] ?? 0);
}

/** Mirrors features.ts sumOut (not exported there): net outflow across matching categories, ≥ 0. */
function sumOut(ledger: Ledger, predicate: (c: TxCategory) => boolean): number {
  let total = 0;
  for (const [cat, value] of Object.entries(ledger.out) as [TxCategory, number][]) {
    if (predicate(cat)) total += value;
  }
  return Math.max(0, total);
}

function spendingOf(ledger: Ledger): number {
  return sumOut(ledger, isSpendingCategory);
}

function valueFor(ledger: Ledger, subject: TrendSubject): number {
  switch (subject.kind) {
    case 'category':
      return isKnownCategory(subject.key) ? categoryOut(ledger, subject.key) : 0;
    case 'group':
      return sumOut(ledger, (c) => CATEGORIES[c].group === subject.key && isSpendingCategory(c));
    case 'income':
      return Math.max(0, ledger.income);
    case 'spending':
      return spendingOf(ledger);
    case 'left_over':
      return ledger.income - spendingOf(ledger);
    case 'cushion':
      return 0; // balances are not in the ledger; see cushionSeries
  }
}

function isKnownCategory(key: string): key is TxCategory {
  return (CATEGORY_KEYS as string[]).includes(key);
}

function isKnownGroup(key: string): key is CategoryGroup {
  return GROUPS.some((g) => g.id === key);
}

function seriesFromLedgers(ledgers: Ledgers, months: string[], subject: TrendSubject): TrendPoint[] {
  return months.map((month) => {
    const ledger = ledgers.get(month);
    return { month, value: round(ledger ? valueFor(ledger, subject) : 0) };
  });
}

/**
 * Monthly series for one subject. Empty when there are no full months yet, or for 'cushion' when the
 * balance can't be reconstructed reliably (see cushionSeries).
 */
export function monthlySeries(input: EngineInput, subject: TrendSubject): TrendPoint[] {
  const months = trendMonths(input);
  if (months.length === 0) return [];
  if (subject.kind === 'cushion') return cushionSeries(input, months);
  return seriesFromLedgers(buildLedgers(input.transactions, months), months, subject);
}

/** The cushion account a saving transfer landed in, 'other' for a non-cushion account, or null if unknown. */
function savingTarget(tx: Transaction, accounts: Account[]): Account | 'other' | null {
  if (tx.accountId) {
    const account = accounts.find((a) => a.id === tx.accountId);
    if (!account) return null;
    return CUSHION_TYPES.includes(account.type) ? account : 'other';
  }
  // Unlinked (legacy) row: attributable only when the user has exactly one place savings can go.
  const targets = accounts.filter((a) => SAVING_TARGET_TYPES.includes(a.type));
  const only = targets.length === 1 ? targets[0] : undefined;
  if (!only) return null;
  return CUSHION_TYPES.includes(only.type) ? only : 'other';
}

/**
 * Savings + TFSA balance at the end of each month, reconstructed backwards from today's balance using
 * linked transfer_savings / investments flows (out = deposit, in = withdrawal). Interest and market
 * moves are not modelled. Returns [] (skip the subject) when there is no cushion account, when a
 * saving transfer can't be attributed to an account, or when the result goes negative (the flows
 * don't explain the balance).
 */
function cushionSeries(input: EngineInput, months: string[]): TrendPoint[] {
  const { accounts, transactions, today } = input;
  if (!accounts.some((a) => CUSHION_TYPES.includes(a.type))) return [];
  const flows: { date: string; amount: number }[] = [];
  for (const tx of transactions) {
    if (!isSavingCategory(tx.category) || tx.date > today || !Number.isFinite(tx.amount)) continue;
    const target = savingTarget(tx, accounts);
    if (target === null) return [];
    if (target === 'other') continue;
    flows.push({ date: tx.date, amount: tx.direction === 'out' ? tx.amount : -tx.amount });
  }
  const current = balanceOf(accounts, ...CUSHION_TYPES);
  const points = months.map((month) => {
    const end = monthBounds(month)[1];
    const later = flows.filter((f) => f.date > end).reduce((sum, f) => sum + f.amount, 0);
    return { month, value: round(current - later) };
  });
  return points.some((p) => p.value < CUSHION_TOLERANCE) ? [] : points;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

function mean(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] ?? 0;
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + hi) / 2 : hi;
}

interface Windows {
  size: number;
  recent: number; // typical (median) month of the last `size` months
  before: number; // typical (median) month of the `size` months before those
}

/**
 * Medians, not means: one odd month (a third biweekly paycheque, a one-off purchase) must not
 * flip the direction. One-offs are reported separately as spikes.
 */
function windows(points: TrendPoint[]): Windows {
  const size = Math.min(WINDOW, Math.floor(points.length / 2));
  const values = points.map((p) => p.value);
  return {
    size,
    recent: median(values.slice(values.length - size)),
    before: median(values.slice(values.length - 2 * size, values.length - size)),
  };
}

function directionOf(w: Windows): TrendSignal['direction'] {
  const delta = w.recent - w.before;
  const threshold = Math.max(FLAT_PCT * Math.abs(w.before), FLAT_DOLLARS);
  if (Math.abs(delta) < threshold) return 'flat';
  return delta > 0 ? 'up' : 'down';
}

function isNoise(prev: number, next: number): boolean {
  return Math.abs(next - prev) < Math.max(STREAK_NOISE_PCT * Math.abs(prev), STREAK_NOISE_DOLLARS);
}

interface Streak {
  months: number;
  /** Index of the month the streak started from (the base before the first counted move). */
  startIndex: number;
}

/** Consecutive month-over-month moves in `direction` ending at the latest month; noise moves are skipped. */
function streakOf(points: TrendPoint[], direction: TrendSignal['direction']): Streak {
  const last = points.length - 1;
  if (direction === 'flat') return { months: 0, startIndex: last };
  let months = 0;
  let startIndex = last;
  let noiseRun = 0;
  for (let i = last; i > 0; i -= 1) {
    const prev = points[i - 1]?.value ?? 0;
    const next = points[i]?.value ?? 0;
    if (isNoise(prev, next)) {
      noiseRun += 1;
      if (noiseRun > STREAK_MAX_CONSECUTIVE_NOISE) break;
      continue;
    }
    if ((next > prev) !== (direction === 'up')) break;
    noiseRun = 0;
    months += 1;
    startIndex = i - 1;
  }
  return { months, startIndex };
}

/**
 * Most recent month above 1.8× the median of the other months and more than $75 above it, whose
 * neighbouring months are not (so a step up to a new level is a trend, not a one-off).
 */
function spikeOf(points: TrendPoint[]): TrendSignal['spike'] {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const point = points[i];
    if (!point) continue;
    const typical = median(points.filter((_, j) => j !== i).map((p) => p.value));
    if (typical < 0) continue;
    const above = (value: number): boolean => value > typical * SPIKE_RATIO && value - typical > SPIKE_MIN_DOLLARS;
    const neighbours = [points[i - 1], points[i + 1]].filter((p): p is TrendPoint => p !== undefined);
    if (above(point.value) && !neighbours.some((p) => above(p.value))) {
      return { month: point.month, value: round(point.value), typical: round(typical) };
    }
  }
  return null;
}

/**
 * Direction (last 3 vs prior 3 with a noise floor), streak and spike for one series.
 * Null with fewer than 4 months of points.
 */
export function detectTrend(points: TrendPoint[], opts: DetectOptions = {}): DetectedTrend | null {
  if (points.length < TREND_MIN_MONTHS) return null;
  const clean = points.map((p) => ({ month: p.month, value: round(p.value) }));
  const w = windows(clean);
  const direction = directionOf(w);
  // Whole percent: the one number every place cites (Trends, evidence chips, suggestions, Scout).
  const changePct = w.before <= 0 ? null : Math.round(((w.recent - w.before) / w.before) * 100);
  return {
    points: clean,
    direction,
    changePct,
    streakMonths: streakOf(clean, direction).months,
    spike: opts.spikes === false ? null : spikeOf(clean),
  };
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

function monthName(month: string): string {
  return MONTH_ABBR[Number(month.slice(5, 7)) - 1] ?? month;
}

function labelFor(subject: TrendSubject): string {
  switch (subject.kind) {
    case 'category': return isKnownCategory(subject.key) ? CATEGORIES[subject.key].label : subject.key;
    case 'group': return GROUPS.find((g) => g.id === subject.key)?.label ?? subject.key;
    case 'income': return 'Income';
    case 'spending': return 'Total spending';
    case 'left_over': return 'Left over';
    case 'cushion': return 'Safety cushion';
  }
}

function idFor(subject: TrendSubject): string {
  return subject.kind === 'category' || subject.kind === 'group' ? `${subject.kind}:${subject.key}` : subject.kind;
}

function goodDirectionFor(kind: TrendSubjectKind): TrendSignal['goodDirection'] {
  return kind === 'income' || kind === 'left_over' || kind === 'cushion' ? 'up' : 'down';
}

/** Headline ("Up 4 months in a row") and the matching sentence phrase ("is up 4 months in a row"). */
interface Wording {
  headline: string;
  phrase: string;
}

function money(value: number, perMonth: boolean): string {
  const rounded = Math.abs(value) >= 100 ? Math.round(value / 10) * 10 : Math.round(value);
  return `${formatCad(rounded)}${perMonth ? '/mo' : ''}`;
}

function wordingFor(t: DetectedTrend, subject: TrendSubject): Wording {
  const perMonth = subject.kind !== 'cushion';
  const w = windows(t.points);
  if (t.direction !== 'flat') {
    const verb = t.direction === 'up' ? 'Up' : 'Down';
    const lower = verb.toLowerCase();
    if (t.streakMonths >= 3) {
      const text = `${t.streakMonths} months in a row`;
      return { headline: `${verb} ${text}`, phrase: `is ${lower} ${text}` };
    }
    // Without a sustained streak, a one-off spike is the better explanation of the window change.
    if (t.spike) return spikeWording(t.spike, subject);
    // Left-over hovers near zero, so a percent reads wrong ("down 179%"): say dollars instead.
    if (t.changePct !== null && subject.kind !== 'left_over') {
      const text = `${Math.abs(Math.round(t.changePct))}% in ${w.size} months`;
      return { headline: `${verb} ${text}`, phrase: `is ${lower} ${text}` };
    }
    if (subject.kind === 'left_over') {
      const text = `about ${money(Math.abs(w.recent - w.before), perMonth)} in ${w.size} months`;
      return { headline: `${verb} ${text}`, phrase: `is ${lower} ${text}` };
    }
    const streak = streakOf(t.points, t.direction);
    const start = t.points[streak.startIndex];
    if (streak.months > 0 && start) {
      return { headline: `${verb} since ${monthName(start.month)}`, phrase: `is ${lower} since ${monthName(start.month)}` };
    }
    const text = `to about ${money(w.recent, perMonth)}`;
    return { headline: `${verb} ${text}`, phrase: `is ${lower} ${text}` };
  }
  if (t.spike) return spikeWording(t.spike, subject);
  const text = `about ${money(w.recent, perMonth)}`;
  return { headline: `Steady at ${text}`, phrase: `is steady at ${text}` };
}

function spikeWording(spike: NonNullable<TrendSignal['spike']>, subject: TrendSubject): Wording {
  const noun = goodDirectionFor(subject.kind) === 'down' ? 'spike' : 'high';
  const month = monthName(spike.month);
  const amount = formatCad(spike.value);
  return { headline: `One-off ${noun} in ${month}: ${amount}`, phrase: `had a one-off ${noun} in ${month} (${amount})` };
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

interface SeverityContext {
  incomeBase: number;
}

/**
 * 0–1 for ranking: the larger of a trend part (size of the monthly $ change relative to income,
 * plus persistence) and a spike part (spike size relative to income); halved for good-direction
 * moves; aggregates slightly discounted; small categories capped.
 */
function severityOf(t: DetectedTrend, subject: TrendSubject, ctx: SeverityContext): number {
  const scale = Math.max(SEVERITY_MIN_SCALE, ctx.incomeBase * SEVERITY_INCOME_SHARE);
  const w = windows(t.points);
  const good = goodDirectionFor(subject.kind);
  let trendPart = 0;
  if (t.direction !== 'flat') {
    const size = clamp(Math.abs(w.recent - w.before) / scale, 0, 1);
    const persistence = clamp(t.streakMonths / SEVERITY_FULL_STREAK, 0, 1);
    trendPart = (SEVERITY_SIZE_WEIGHT * size + SEVERITY_STREAK_WEIGHT * persistence)
      * (t.direction === good ? GOOD_DIRECTION_FACTOR : 1);
  }
  let spikePart = 0;
  if (t.spike) {
    const size = clamp((t.spike.value - t.spike.typical) / scale, 0, 1);
    // A spike is an upward outlier: bad for spending, good for income/left-over.
    spikePart = SEVERITY_SPIKE_WEIGHT * size * (good === 'up' ? GOOD_DIRECTION_FACTOR : 1);
  }
  let severity = Math.max(trendPart, spikePart) * (AGGREGATE_FACTOR[subject.kind] ?? 1);
  if (subject.kind === 'category' || subject.kind === 'group') {
    const typicalSize = Math.max(Math.abs(w.recent), Math.abs(w.before));
    if (typicalSize < TINY_SHARE_OF_INCOME * ctx.incomeBase) severity = Math.min(severity, TINY_SEVERITY_CAP);
  }
  return round(clamp(severity, 0, 1), 3);
}

function priceChangeFor(input: EngineInput, subject: TrendSubject, ledgers: Ledgers, months: string[]): number | null {
  if (subject.kind === 'category') {
    return isKnownCategory(subject.key) ? cpiForCategory(input.economy, subject.key)?.pct ?? null : null;
  }
  if (subject.kind !== 'group' || !isKnownGroup(subject.key)) return null;
  // A group follows its dominant category (largest spend over the series).
  const totals = categoriesInGroup(subject.key)
    .map((c) => ({ c, total: months.reduce((s, m) => s + categoryOutOf(ledgers, m, c), 0) }))
    .filter((x) => x.total > 0)
    .sort((a, b) => b.total - a.total || a.c.localeCompare(b.c));
  const dominant = totals[0]?.c;
  return dominant ? cpiForCategory(input.economy, dominant)?.pct ?? null : null;
}

function categoryOutOf(ledgers: Ledgers, month: string, category: TxCategory): number {
  const ledger = ledgers.get(month);
  return ledger ? categoryOut(ledger, category) : 0;
}

function subjectsFor(ledgers: Ledgers, months: string[]): TrendSubject[] {
  const spent = (c: TxCategory): boolean => isSpendingCategory(c) && months.some((m) => categoryOutOf(ledgers, m, c) > 0);
  const categories = CATEGORY_KEYS.filter(spent);
  const groups = GROUPS.map((g) => g.id).filter((g) => categories.some((c) => CATEGORIES[c].group === g));
  return [
    ...categories.map((key): TrendSubject => ({ kind: 'category', key })),
    ...groups.map((key): TrendSubject => ({ kind: 'group', key })),
    { kind: 'spending', key: 'spending' },
    { kind: 'income', key: 'income' },
    { kind: 'left_over', key: 'left_over' },
    { kind: 'cushion', key: 'cushion' },
  ];
}

/** Every trend worth showing, ranked by severity (ties by id). Flat signals without a spike are dropped, except income and left-over. */
export function detectTrends(input: EngineInput, features: Features): TrendSignal[] {
  const months = trendMonths(input);
  if (months.length < TREND_MIN_MONTHS) return [];
  const ledgers = buildLedgers(input.transactions, months);
  const incomeSeries = seriesFromLedgers(ledgers, months, { kind: 'income', key: 'income' });
  const incomeBase = features.monthlyIncome > 0 ? features.monthlyIncome : Math.max(0, mean(incomeSeries.map((p) => p.value)));
  const ctx: SeverityContext = { incomeBase };

  const signals: TrendSignal[] = [];
  for (const subject of subjectsFor(ledgers, months)) {
    const points = subject.kind === 'cushion' ? cushionSeries(input, months) : seriesFromLedgers(ledgers, months, subject);
    const trend = detectTrend(points, { spikes: subject.kind !== 'cushion' });
    if (!trend) continue;
    const alwaysShow = subject.kind === 'income' || subject.kind === 'left_over';
    if (trend.direction === 'flat' && !trend.spike && !alwaysShow) continue;
    signals.push({
      id: idFor(subject),
      subject: { kind: subject.kind, key: subject.key, label: labelFor(subject) },
      ...trend,
      priceChangePct: priceChangeFor(input, subject, ledgers, months),
      goodDirection: goodDirectionFor(subject.kind),
      severity: severityOf(trend, subject, ctx),
      headline: clip(wordingFor(trend, subject).headline, HEADLINE_MAX),
    });
  }
  return signals.sort((a, b) => b.severity - a.severity || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Lookups for suggestions
// ---------------------------------------------------------------------------

export function trendForCategory(signals: TrendSignal[], category: TxCategory): TrendSignal | null {
  return signals.find((s) => s.id === `category:${category}`) ?? null;
}

/**
 * The ONE 3-month change for a category that engine text cites: the detected trend signal's changePct
 * when there is one, else the features' trend; always a whole percent. Null when neither exists.
 */
export function categoryChangePct(signals: readonly TrendSignal[] | undefined, features: Features, category: TxCategory): number | null {
  const signal = signals?.find((s) => s.id === `category:${category}`) ?? null;
  const pct = signal?.changePct ?? features.categoryTrendPct[category] ?? null;
  return pct === null || !Number.isFinite(pct) ? null : Math.round(pct);
}

export function trendForGroup(signals: TrendSignal[], group: CategoryGroup): TrendSignal | null {
  return signals.find((s) => s.id === `group:${group}`) ?? null;
}

// ---------------------------------------------------------------------------
// "Scout noticed" note
// ---------------------------------------------------------------------------

function isNotable(s: TrendSignal): boolean {
  return s.direction !== 'flat' || s.spike !== null;
}

/**
 * The top 3 signals flattened into facts for the AI note. Every number the note may say is here
 * (the AI guard rejects numbers that are not). Null values are left out.
 */
export function trendNoteFacts(signals: TrendSignal[]): Record<string, number | string | boolean> {
  const top = signals.slice(0, 3);
  const facts: Record<string, number | string | boolean> = {
    trendCount: top.length,
    notableCount: signals.filter(isNotable).length,
  };
  top.forEach((s, i) => {
    const p = `trend${i + 1}`;
    const w = windows(s.points);
    const latest = s.points[s.points.length - 1];
    facts[`${p}Label`] = s.subject.label;
    facts[`${p}Kind`] = s.subject.kind;
    facts[`${p}Headline`] = s.headline;
    facts[`${p}Direction`] = s.direction;
    facts[`${p}IsGoodNews`] = s.direction !== 'flat' && s.direction === s.goodDirection;
    facts[`${p}StreakMonths`] = s.streakMonths;
    facts[`${p}WindowMonths`] = w.size;
    facts[`${p}RecentMonthly`] = round(w.recent);
    facts[`${p}BeforeMonthly`] = round(w.before);
    facts[`${p}MonthlyChange`] = round(Math.abs(w.recent - w.before));
    if (s.changePct !== null) facts[`${p}ChangePct`] = Math.round(Math.abs(s.changePct));
    if (latest) {
      facts[`${p}LatestMonth`] = monthName(latest.month);
      facts[`${p}Latest`] = latest.value;
    }
    if (s.spike) {
      facts[`${p}SpikeMonth`] = monthName(s.spike.month);
      facts[`${p}SpikeValue`] = s.spike.value;
      facts[`${p}SpikeTypical`] = s.spike.typical;
    }
    if (s.priceChangePct !== null) facts[`${p}PriceChangePct`] = s.priceChangePct;
  });
  return facts;
}

/** Deterministic ≤ 2 sentences, ≤ 160 chars, used when AI is off or its text fails the guard. */
export function fallbackTrendNote(signals: TrendSignal[]): string {
  if (signals.length === 0) return 'Not enough full months yet to spot trends.';
  const notable = signals.filter(isNotable).slice(0, 2);
  if (notable.length === 0) return 'No big changes in your monthly money lately.';
  const sentences = notable.map((s) => {
    const subject: TrendSubject = { kind: s.subject.kind, key: s.subject.key };
    return `${s.subject.label} ${wordingFor(s, subject).phrase}.`;
  });
  const both = sentences.join(' ');
  if (both.length <= NOTE_MAX) return both;
  return clip(sentences[0] ?? '', NOTE_MAX);
}
