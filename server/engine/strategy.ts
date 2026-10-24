import type {
  Account, Features, PulseStrategy, WhyBreakdown, WhyRow, Strategy, StrategyProgress, StrategyTemplateId, SuggestionAction, TrackStatus, Transaction,
  TxCategory,
} from '../../shared/types.ts';
import type { PulseForYou } from '../../shared/pulse.ts';
import type { EngineInput } from './types.ts';
import * as W from './why.ts';
import { addDays, addMonths, daysBetween, formatDate, localDate, monthsBetween } from './dates.ts';
import { cpiForCategory } from './economy.ts';
import { clamp, capitalize, formatCad, formatPct, round, roundUpTo, safeDiv } from './format.ts';
import { CATEGORY_LABEL, isSavingCategory, isWantCategory } from './labels.ts';
import { CATEGORY_KEYS } from '../../shared/categories.ts';
import { avalancheTarget } from './projection.ts';

export type CreateStrategyAction = Extract<SuggestionAction, { kind: 'create_strategy' }>;
export type NewStrategy = Omit<Strategy, 'id' | 'createdAt'>;

/** ±10% around the expected amount counts as on track. */
const TRACK_BAND = 0.1;
/** Grace period before a strategy with no activity is "behind" rather than "not started". */
const GRACE_DAYS = 7;
/**
 * A cap's first half-month is judged against the whole month's cap, not a pro-rated slice: one order on
 * day one isn't "behind" (Oct 24, 2026 QA: $21 of delivery the day after starting a $430 cap). The
 * strategy detail uses the same half-month before projecting a pace, so status and finish agree.
 */
export const CAP_EARLY_MONTHS = 0.5;
const SAVINGS_TEMPLATES: readonly StrategyTemplateId[] = [
  'auto_transfer_payday', 'starter_buffer', 'move_idle_cash', 'fhsa_contribution', 'round_up',
];

export function strategyFromAction(userId: string, action: CreateStrategyAction, title: string, today: string): NewStrategy {
  const months = Math.max(1, Math.round(action.months));
  return {
    userId, source: 'suggestion', template: action.template, title, category: action.category ?? null,
    monthlyAmount: action.monthlyAmount, targetAmount: action.targetAmount,
    startDate: today, endDate: addMonths(today, months), status: 'active', closeReason: null, pulseId: null, goalId: null,
  };
}

const PULSE_CATEGORY_WORDS: [RegExp, TxCategory][] = [
  [/deliver/i, 'food_delivery'], [/restaurant|eating out|dining/i, 'restaurants'], [/grocer/i, 'groceries'],
  [/subscription|streaming/i, 'subscriptions'], [/shopping|clothes/i, 'shopping'], [/coffee|takeout/i, 'restaurants'],
  [/entertainment/i, 'entertainment'], [/travel/i, 'travel'],
];

/** Category for a pulse "category_cap" strategy: the stored category, else read from its title/description (legacy rows). */
function pulseCategory(pulse: PulseStrategy & { category?: TxCategory | null }): TxCategory | null {
  if (pulse.category) return pulse.category;
  if (pulse.template !== 'category_cap') return null;
  const text = `${pulse.title} ${pulse.description}`;
  return PULSE_CATEGORY_WORDS.find(([re]) => re.test(text))?.[1] ?? null;
}

/**
 * A strategy copied from a Pulse example. With `forYou` (the example resized to the viewer) its title,
 * amounts and duration are used; a cap stores the cap amount (capAmount) as its monthly amount, like
 * every category_cap strategy. Without it, the peer's own amounts are used.
 */
export function strategyFromPulse(
  userId: string, pulse: PulseStrategy & { category?: TxCategory | null }, today: string, forYou: PulseForYou | null = null,
): NewStrategy {
  const isCap = pulse.template === 'category_cap';
  const months = Math.max(1, Math.round(forYou?.durationMonths ?? pulse.durationMonths));
  const monthly = forYou ? (isCap ? forYou.capAmount ?? forYou.monthlyAmount : forYou.monthlyAmount) : pulse.monthlyAmount;
  return {
    userId, source: 'pulse', template: pulse.template, title: forYou?.title ?? pulse.title, category: pulseCategory(pulse),
    monthlyAmount: monthly, targetAmount: isCap ? null : round(monthly * months),
    startDate: today, endDate: addMonths(today, months), status: 'active', closeReason: null, pulseId: pulse.id, goalId: null,
  };
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

interface Window {
  start: string;
  end: string;            // min(today, endDate)
  elapsedMonths: number;
  totalMonths: number;
  elapsedDays: number;
}

function windowFor(strategy: Strategy, today: string): Window {
  const end = today < strategy.endDate ? today : strategy.endDate;
  return {
    start: strategy.startDate, end,
    elapsedMonths: Math.max(0, monthsBetween(strategy.startDate, end)),
    totalMonths: Math.max(0, monthsBetween(strategy.startDate, strategy.endDate)),
    elapsedDays: Math.max(0, daysBetween(strategy.startDate, end)),
  };
}

function inRange(tx: Transaction, from: string, to: string): boolean {
  return tx.date >= from && tx.date <= to;
}

/**
 * Money moved by done ONE-TIME guided moves linked to this strategy within its window. Those moves
 * write balances, not ledger transactions, so they are added here; repeating moves arrive as
 * ledger transactions (their recurring item's occurrences) and are already counted.
 */
function linkedMoveTotal(s: Strategy, input: EngineInput, w: Window): number {
  return round((input.moves ?? [])
    .filter((m) => m.strategyId === s.id && m.status === 'done' && m.repeat === null && m.doneAt !== null)
    .filter((m) => {
      const day = localDate(m.doneAt ?? '');
      return day >= w.start && day <= w.end;
    })
    .reduce((sum, m) => sum + m.amount, 0));
}

/** Categories that count as money set aside for savings templates (the board and the detail chart agree). */
export const SAVINGS_CATEGORIES: readonly TxCategory[] = CATEGORY_KEYS.filter(isSavingCategory);

/** Net outflow for categories in a date range (inflows such as refunds or withdrawals subtract). */
export function netOut(txs: Transaction[], categories: readonly TxCategory[], from: string, to: string): number {
  return txs.filter((t) => categories.includes(t.category) && inRange(t, from, to))
    .reduce((s, t) => s + (t.direction === 'out' ? t.amount : -t.amount), 0);
}

/** Monthly average for categories over the 3 months before `start` (the strategy's baseline). */
export function preStartMonthly(txs: Transaction[], categories: readonly TxCategory[], start: string): number {
  return netOut(txs, categories, addMonths(start, -3), addDays(start, -1)) / 3;
}

/**
 * Loan payments that count toward a debt strategy: those to the avalanche target account when the
 * user's payments carry account links, otherwise all loan payments.
 */
export function debtTransactions(txs: Transaction[], accounts: Account[]): Transaction[] {
  const target = avalancheTarget(accounts);
  const loanTxs = txs.filter((t) => t.category === 'loan_payment');
  const tagged = target !== null && loanTxs.some((t) => t.accountId === target.id);
  return tagged ? loanTxs.filter((t) => t.accountId === target?.id) : loanTxs;
}

function countOut(txs: Transaction[], category: TxCategory, from: string, to: string): number {
  return txs.filter((t) => t.category === category && t.direction === 'out' && inRange(t, from, to)).length;
}



function trackStatus(actual: number, expected: number, w: Window, lowerIsBetter: boolean): TrackStatus {
  if (w.elapsedDays === 0) return 'not_started';
  if (!lowerIsBetter && actual <= 0 && w.elapsedDays < GRACE_DAYS) return 'not_started';
  if (expected <= 0) return actual > 0 && !lowerIsBetter ? 'ahead' : 'on_track';
  const ratio = actual / expected;
  if (lowerIsBetter) {
    if (ratio < 1 - TRACK_BAND) return 'ahead';
    return ratio <= 1 + TRACK_BAND ? 'on_track' : 'behind';
  }
  if (ratio > 1 + TRACK_BAND) return 'ahead';
  return ratio >= 1 - TRACK_BAND ? 'on_track' : 'behind';
}

/** Want category whose monthly spending rose the most during the strategy vs. before it. */
function biggestRise(txs: Transaction[], w: Window): { category: TxCategory; extraMonthly: number } | null {
  if (w.elapsedMonths < 0.5) return null;
  const cats = [...new Set(txs.map((t) => t.category))].filter(isWantCategory).sort();
  let best: { category: TxCategory; extraMonthly: number } | null = null;
  for (const c of cats) {
    const during = netOut(txs, [c], w.start, w.end) / w.elapsedMonths;
    const extra = during - preStartMonthly(txs, [c], w.start);
    if (extra > 20 && (!best || extra > best.extraMonthly)) best = { category: c, extraMonthly: extra };
  }
  return best;
}

function cpiDriver(input: EngineInput, category: TxCategory): string | null {
  const price = cpiForCategory(input.economy, category);
  if (!price || price.pct <= 0) return null;
  return `${capitalize(price.label)} rose ${formatPct(price.pct, 1)} over the past year, so a small part of this is price.`;
}

interface Measured {
  actual: number;
  expected: number;
  pctComplete: number;
  status: TrackStatus;
  drivers: string[];
  why: WhyBreakdown;
}

const STATUS_TONE: Record<TrackStatus, 'positive' | 'caution' | null> = {
  ahead: 'positive', on_track: 'positive', behind: 'caution', not_started: null,
};

/** "Finish, at current pace" and (when behind) "Needed per month" for a goal-type strategy. */
function paceRows(actual: number, goal: number, w: Window, today: string, status: TrackStatus): WhyRow[] {
  const remaining = Math.max(0, goal - actual);
  if (remaining <= 0) return [W.row('Finish', 'Done', 'positive')];
  const pace = safeDiv(actual, w.elapsedMonths);
  const finish = pace > 0 ? W.monthYear(addMonths(today, Math.ceil(remaining / pace))) : 'Not at this pace';
  const rows = [W.row('Finish, at current pace', finish, status === 'behind' ? 'caution' : STATUS_TONE[status])];
  const monthsLeft = w.totalMonths - w.elapsedMonths;
  if (status === 'behind' && monthsLeft >= 0.5) rows.push(W.row('Needed per month', W.perMo(roundUpTo(remaining / monthsLeft, 10))));
  return rows;
}

function statusBecause(status: TrackStatus, rise: { category: TxCategory } | null): string {
  if (status === 'ahead') return "You're ahead of plan so far.";
  if (status === 'on_track') return "You're on track with the plan.";
  if (status === 'not_started') return 'Nothing recorded yet for this plan.';
  return rise ? `${W.categoryName(rise.category)} spending ran above your usual.` : 'Progress is below plan so far.';
}

function savingsProgress(s: Strategy, input: EngineInput, w: Window): Measured {
  const txs = input.transactions;
  const actual = round(netOut(txs, SAVINGS_CATEGORIES, w.start, w.end) + linkedMoveTotal(s, input, w));
  const planned = s.monthlyAmount * Math.max(1, w.totalMonths);
  const goal = s.targetAmount ?? planned;
  // One-off moves (move_idle_cash) are expected in full right away.
  const expected = round(s.template === 'move_idle_cash' ? goal : Math.min(goal, s.monthlyAmount * w.elapsedMonths));
  const status = trackStatus(actual, expected, w, false);
  const drivers = [`You've moved ${formatCad(actual)} to savings and investments since ${formatDate(w.start)}, against ${formatCad(expected)} planned so far.`];
  if (status === 'behind') {
    const rise = biggestRise(txs, w);
    if (rise) {
      drivers.push(`Spending on ${CATEGORY_LABEL[rise.category]} ran about ${formatCad(rise.extraMonthly)} a month above your usual, which is where most of the gap came from.`);
      const cpi = cpiDriver(input, rise.category);
      if (cpi) drivers.push(cpi);
    }
  } else if (status === 'ahead') {
    drivers.push(`That's ${formatCad(actual - expected)} more than planned, so you're ahead of schedule.`);
  }
  const why = W.why(
    [W.row('Saved so far', W.cad(actual), STATUS_TONE[status]), W.row('Planned by now', W.cad(expected))],
    paceRows(actual, goal, w, input.today, status),
    statusBecause(status, status === 'behind' ? biggestRise(txs, w) : null),
  );
  return { actual, expected, pctComplete: clamp(safeDiv(actual, goal), 0, 1), status, drivers, why };
}

function capProgress(s: Strategy, input: EngineInput, w: Window): Measured {
  const category = s.category ?? 'other';
  const label = CATEGORY_LABEL[category];
  const txs = input.transactions;
  const actual = round(Math.max(0, netOut(txs, [category], w.start, w.end)));
  const early = w.elapsedMonths < CAP_EARLY_MONTHS;
  const expected = round(early ? s.monthlyAmount : s.monthlyAmount * w.elapsedMonths);
  const status = early && w.elapsedDays > 0
    ? (actual > s.monthlyAmount * (1 + TRACK_BAND) ? 'behind' : 'on_track')
    : trackStatus(actual, expected, w, true);
  const months = Math.max(w.elapsedMonths, 1);
  const drivers = [`${capitalize(label)} came to ${formatCad(actual)} since ${formatDate(w.start)}, against ${formatCad(expected)} allowed by your ${formatCad(s.monthlyAmount)}/month cap.`];
  const countNow = countOut(txs, category, w.start, w.end) / months;
  const countBefore = countOut(txs, category, addMonths(w.start, -3), addDays(w.start, -1)) / 3;
  if (countBefore > 0 && w.elapsedMonths >= 0.5) {
    drivers.push(`That's about ${round(countNow, 1)} purchases a month, compared with ${round(countBefore, 1)} before you started.`);
  }
  if (status === 'behind') {
    const cpi = cpiDriver(input, category);
    if (cpi) drivers.push(cpi);
  }
  const monthsLeft = w.totalMonths - w.elapsedMonths;
  const roomLeft = Math.max(0, s.monthlyAmount * w.totalMonths - actual);
  const why = W.why(
    [W.row('Spent since start', W.cad(actual), status === 'behind' ? 'caution' : STATUS_TONE[status]), W.row(early ? 'Allowed this month' : 'Allowed by now', W.cad(expected))],
    [W.row('Cap', W.perMo(s.monthlyAmount)), ...(monthsLeft >= 0.5 ? [W.row('Room per month left', W.perMo(roomLeft / monthsLeft))] : [])],
    status === 'behind' ? `${W.categoryName(category)} is above the cap so far.` : statusBecause(status, null),
  );
  return { actual, expected, pctComplete: clamp(safeDiv(w.elapsedMonths, w.totalMonths), 0, 1), status, drivers, why };
}

/** Progress counts debt payments above the 3-month pre-strategy baseline (minimum payments are assumed to continue). */
function debtProgress(s: Strategy, input: EngineInput, w: Window): Measured {
  const txs = input.transactions;
  const debtTxs = debtTransactions(txs, input.accounts);
  const paid = netOut(debtTxs, ['loan_payment'], w.start, w.end);
  const baseline = preStartMonthly(debtTxs, ['loan_payment'], w.start);
  const actual = round(Math.max(0, paid - baseline * w.elapsedMonths) + linkedMoveTotal(s, input, w));
  const goal = s.targetAmount ?? s.monthlyAmount * Math.max(1, w.totalMonths);
  const expected = round(Math.min(goal, s.monthlyAmount * w.elapsedMonths));
  const status = trackStatus(actual, expected, w, false);
  const drivers = [`You've paid ${formatCad(round(paid))} toward debt since ${formatDate(w.start)}, about ${formatCad(actual)} above your usual payments, against ${formatCad(expected)} extra planned so far.`];
  const rise = status === 'behind' ? biggestRise(txs, w) : null;
  if (rise) drivers.push(`Spending on ${CATEGORY_LABEL[rise.category]} ran about ${formatCad(rise.extraMonthly)} a month above your usual, which left less for extra payments.`);
  const why = W.why(
    [W.row('Paid extra', W.cad(actual), STATUS_TONE[status]), W.row('Planned by now', W.cad(expected))],
    paceRows(actual, goal, w, input.today, status),
    statusBecause(status, rise),
  );
  return { actual, expected, pctComplete: clamp(safeDiv(actual, goal), 0, 1), status, drivers, why };
}

export function strategyProgress(strategy: Strategy, input: EngineInput, features: Features): StrategyProgress {
  const w = windowFor(strategy, input.today);
  if (input.today < strategy.startDate) {
    return {
      strategyId: strategy.id, status: 'not_started', pctComplete: 0, expectedSoFar: 0, actualSoFar: 0,
      drivers: [`This strategy starts on ${formatDate(strategy.startDate)}.`],
      why: W.why([W.row('Starts', W.shortDate(strategy.startDate)), W.row('Per month', W.perMo(strategy.monthlyAmount))],
        [W.row('Ends', W.monthYear(strategy.endDate))], 'This plan hasn\'t started yet.'),
    };
  }
  let m: Measured;
  if (strategy.template === 'category_cap') m = capProgress(strategy, input, w);
  else if (strategy.template === 'debt_avalanche') m = debtProgress(strategy, input, w);
  else m = savingsProgress(strategy, input, w);
  const drivers = SAVINGS_TEMPLATES.includes(strategy.template) && m.status === 'behind' && features.monthlyIncome > features.monthlySpend
    ? [...m.drivers, `There's still about ${formatCad(features.monthlyIncome - features.monthlySpend)} left in a typical month, so adjusting the amount or the timeline can bring it back on track.`]
    : m.drivers;
  return {
    strategyId: strategy.id, status: m.status, pctComplete: round(m.pctComplete, 3),
    expectedSoFar: m.expected, actualSoFar: m.actual, drivers, why: m.why,
  };
}
