// Planned vs actual vs projected series for a strategy on the user's board.
// Series are cumulative dollars by month offset from startDate (0 = start). Month m covers
// [startDate + (m-1) months, startDate + m months); the last month of the plan also includes endDate.
//
// The "actual" definitions mirror strategyProgress() in strategy.ts:
// - savings templates: net transfers to savings + investments since the start;
// - debt_avalanche: loan payments ABOVE the 3-month pre-start average (minimums are assumed to continue),
//   limited to the targeted account when payments carry its accountId;
// - category_cap: money freed = usual monthly spend (3-month pre-start average, at least the cap) − actual
//   spend, so a cap the user was already under shows the money kept under the cap.
//
// Oct 24, 2026 QA fixes:
// - Month 0 is the start month. The actual line only has points for months that have fully happened
//   (a point at month 1 would claim a month that hasn't ended); the projection starts at the last full month.
// - The finish line agrees with the board status (progress.status, the same pace with a ±10% band): a
//   'behind' strategy never reads "on pace" (at least 1 month late, or no finish), and an on-track/ahead
//   one never reads late (its finish is the planned end).
import type { Features, PulseStrategy, Strategy, StrategyProgress, Transaction, TxCategory } from '../../shared/types.ts';
import type { SeriesPoint, StrategyDetailResponse } from '../../shared/insights.ts';
import type { EngineInput } from './types.ts';
import { addDays, addMonths, daysBetween } from './dates.ts';
import { formatCad, round, safeDiv } from './format.ts';
import { peerOutcomes } from './peerOutcomes.ts';
import { avalancheTarget } from './projection.ts';
import { strategySteps } from './steps.ts';
import { debtTransactions, netOut, preStartMonthly, SAVINGS_CATEGORIES } from './strategy.ts';

/** Same ±10% band as strategy.ts uses for "on track". */
const TRACK_BAND = 0.1;
/** Before half a month of history, the projection assumes the plan pace. */
const MIN_PACE_MONTHS = 0.5;
const DAYS_PER_MONTH = 30.4375;
const MAX_EXTRA_PROJECTION_MONTHS = 12;
const MAX_FINISH_MONTHS = 120;
const CHECKPOINT_SHARES = [0.25, 0.5, 0.75, 1] as const;

type Kind = 'savings' | 'debt' | 'cap';

interface Bucket {
  month: number;
  from: string;
  to: string;          // inclusive
  fraction: number;    // share of the month elapsed (1 for completed months)
}

interface Timeline {
  totalMonths: number;
  buckets: Bucket[];   // months 1..k that have started (last one may be partial)
  fullMonths: number;  // months fully elapsed
  elapsed: number;     // fractional months elapsed
}

function money(value: number): number {
  return round(Number.isFinite(value) ? value : 0, 2);
}

function kindOf(strategy: Strategy): Kind {
  if (strategy.template === 'debt_avalanche') return 'debt';
  if (strategy.template === 'category_cap') return 'cap';
  return 'savings';
}

function planMonths(strategy: Strategy): number {
  let m = 0;
  while (m < 600 && addMonths(strategy.startDate, m + 1) <= strategy.endDate) m += 1;
  return Math.max(1, m);
}

function timeline(strategy: Strategy, today: string): Timeline {
  const total = planMonths(strategy);
  const start = strategy.startDate;
  const windowEnd = today < strategy.endDate ? today : strategy.endDate;
  const buckets: Bucket[] = [];
  let fullMonths = 0;
  if (today >= start) {
    for (let m = 1; m <= total; m++) {
      const from = addMonths(start, m - 1);
      const nextStart = addMonths(start, m);
      const to = m === total ? strategy.endDate : addDays(nextStart, -1);
      if (from > windowEnd) break;
      const complete = to <= windowEnd;
      const fraction = complete ? 1 : Math.min(1, safeDiv(daysBetween(from, windowEnd) + 1, daysBetween(from, nextStart), 1));
      buckets.push({ month: m, from, to: complete ? to : windowEnd, fraction });
      if (complete) fullMonths = m;
    }
  }
  const elapsed = buckets.reduce((s, b) => s + b.fraction, 0);
  return { totalMonths: total, buckets, fullMonths, elapsed };
}

// Progress math is shared with the strategy board (strategy.ts) so both always agree.

interface Measures {
  /** Planned cumulative value at month m (0..total). */
  plannedAt: (m: number) => number;
  /** Raw (unclamped) value achieved within one bucket. */
  bucketValue: (b: Bucket) => number;
  goal: number;
  /** Cap strategies: spend allowed per month and the spend per bucket (for "under the cap" checks). */
  cap: number | null;
  spendIn: ((b: Bucket) => number) | null;
  capPlannedZero: boolean;
}

function measures(strategy: Strategy, input: EngineInput, features: Features, kind: Kind, total: number): Measures {
  const txs = input.transactions;
  const monthly = Math.max(0, strategy.monthlyAmount);
  if (kind === 'cap') {
    const category = strategy.category ?? 'other';
    const before = preStartMonthly(txs, [category], strategy.startDate);
    const usual = Math.max(before > 0 ? before : (features.categoryMonthly[category] ?? 0), monthly);
    const freedPerMonth = usual - monthly;
    const spendIn = (b: Bucket): number => Math.max(0, netOut(txs, [category], b.from, b.to));
    return {
      plannedAt: (m) => freedPerMonth * m,
      bucketValue: (b) => usual * b.fraction - spendIn(b),
      goal: freedPerMonth * total,
      cap: monthly,
      spendIn,
      capPlannedZero: freedPerMonth <= 0,
    };
  }
  const goal = Math.max(0, strategy.targetAmount ?? monthly * total);
  const plannedAt = strategy.template === 'move_idle_cash'
    ? (m: number): number => (m >= 1 ? goal : 0)
    : (m: number): number => Math.min(goal, monthly * m);
  if (kind === 'debt') {
    const debtTxs = debtTransactions(txs, input.accounts);
    const baseline = preStartMonthly(debtTxs, ['loan_payment'], strategy.startDate);
    return {
      plannedAt, goal, cap: null, spendIn: null, capPlannedZero: false,
      bucketValue: (b) => netOut(debtTxs, ['loan_payment'], b.from, b.to) - baseline * b.fraction,
    };
  }
  return {
    plannedAt, goal, cap: null, spendIn: null, capPlannedZero: false,
    bucketValue: (b) => netOut(txs, SAVINGS_CATEGORIES, b.from, b.to),
  };
}

function checkpointLabel(kind: Kind, planned: number, month: number, capPlannedZero: boolean): string {
  if (kind === 'cap') return capPlannedZero ? `Under the cap through month ${month}` : `${formatCad(planned)} freed by month ${month}`;
  if (kind === 'debt') return `${formatCad(planned)} extra paid by month ${month}`;
  return `${formatCad(planned)} saved by month ${month}`;
}

export function strategyDetail(
  strategy: Strategy, progress: StrategyProgress, input: EngineInput, features: Features, pulse: PulseStrategy | null,
): StrategyDetailResponse {
  const kind = kindOf(strategy);
  const tl = timeline(strategy, input.today);
  const total = tl.totalMonths;
  const m = measures(strategy, input, features, kind, total);
  const notStarted = tl.buckets.length === 0;

  const planned: SeriesPoint[] = Array.from({ length: total + 1 }, (_, month) => ({ month, value: money(m.plannedAt(month)) }));

  // Actual: cumulative, clamped at 0 for display; raw values are kept for checkpoint checks.
  const raw: number[] = [0];
  const spend: number[] = [0];
  for (const b of tl.buckets) {
    raw.push((raw[raw.length - 1] ?? 0) + m.bucketValue(b));
    spend.push((spend[spend.length - 1] ?? 0) + (m.spendIn ? m.spendIn(b) : 0));
  }
  const actual: SeriesPoint[] = notStarted ? [] : raw.slice(0, tl.fullMonths + 1).map((v, month) => ({ month, value: money(Math.max(0, v)) }));
  const k = tl.buckets.length;
  const now = Math.max(0, raw[k] ?? 0);
  const behind = progress.status === 'behind';
  const early = tl.elapsed < MIN_PACE_MONTHS && !behind;
  const pace = early ? null : safeDiv(now, tl.elapsed);
  const capsAtGoal = kind !== 'cap';
  const reachedGoal = capsAtGoal && m.goal > 0 && now >= m.goal - 0.005;

  // Finish estimate.
  let finishMonths: number | null = null;   // fractional months from the start, null = never at this pace
  let finishDate: string | null = null;
  if (notStarted || (early && !reachedGoal)) {
    finishMonths = total;
    finishDate = strategy.endDate;
  } else if (reachedGoal) {
    const hit = raw.findIndex((v) => v >= m.goal - 0.005);
    finishMonths = hit >= 0 ? hit : k;
    const bucket = tl.buckets[Math.max(0, finishMonths - 1)];
    finishDate = bucket ? bucket.to : input.today;
  } else if (kind === 'cap' && m.capPlannedZero) {
    const keptCap = (spend[k] ?? 0) <= (m.cap ?? 0) * tl.elapsed * (1 + TRACK_BAND);
    finishMonths = keptCap ? total : null;
    finishDate = keptCap ? strategy.endDate : null;
  } else if (pace !== null && pace > 0) {
    const need = tl.elapsed + (m.goal - now) / pace;
    if (need <= MAX_FINISH_MONTHS) {
      finishMonths = kind === 'cap' ? Math.max(total, need) : need;
      finishDate = finishMonths === total ? strategy.endDate : addDays(strategy.startDate, Math.round(finishMonths * DAYS_PER_MONTH));
    }
  }
  let monthsLate = finishMonths === null ? null : Math.round(finishMonths - total) || 0;
  // One pace: the finish line agrees with the status band.
  if (behind && finishMonths !== null && monthsLate !== null && monthsLate <= 0 && !reachedGoal) {
    monthsLate = Math.max(1, Math.ceil(finishMonths - total - 1e-9));
    finishDate = addMonths(strategy.endDate, monthsLate);
  } else if (!behind && monthsLate !== null && monthsLate > 0) {
    monthsLate = 0;
    finishDate = strategy.endDate;
  }

  // Projected: from the current month to the end (or to the late finish) at the observed pace.
  const projected: SeriesPoint[] = [];
  if (!notStarted && !reachedGoal) {
    const end = monthsLate !== null && monthsLate > 0 ? total + Math.min(monthsLate, MAX_EXTRA_PROJECTION_MONTHS) : total;
    const from = tl.fullMonths;
    if (end > from) {
      projected.push({ month: from, value: money(Math.max(0, raw[from] ?? 0)) });
      for (let month = from + 1; month <= end; month++) {
        const value = pace === null ? Math.max(now, m.plannedAt(Math.min(month, total))) : now + pace * (month - tl.elapsed);
        projected.push({ month, value: money(capsAtGoal ? Math.min(m.goal, value) : value) });
      }
    }
  }

  // Checkpoints at 25/50/75/100% of the plan (one per month).
  const byMonth = new Map<number, number>();
  for (const share of CHECKPOINT_SHARES) byMonth.set(Math.max(1, Math.ceil(total * share - 1e-9)), share);
  const checkpoints = [...byMonth.keys()].sort((a, b) => a - b).map((month) => {
    const plannedValue = m.plannedAt(month);
    let met: boolean | null = null;
    if (month <= tl.fullMonths) {
      met = kind === 'cap' && m.capPlannedZero
        ? (spend[month] ?? 0) <= (m.cap ?? 0) * month * (1 + TRACK_BAND)
        : (raw[month] ?? 0) >= plannedValue * (1 - TRACK_BAND);
    } else if (!notStarted && plannedValue > 0 && now >= plannedValue) {
      met = true; // already there ahead of schedule
    }
    return { month, label: checkpointLabel(kind, plannedValue, month, m.capPlannedZero), met };
  });

  const debt = kind === 'debt' ? avalancheTarget(input.accounts) : null;
  return {
    strategy,
    progress,
    steps: strategySteps(strategy.template, strategy.monthlyAmount, {
      payPattern: input.profile.payPattern, category: strategy.category, title: strategy.title, debt,
    }),
    planned,
    actual,
    projected,
    finishEstimate: { date: finishDate, monthsLate },
    checkpoints,
    peers: pulse ? peerOutcomes(pulse) : null,
  };
}
