// Goal-plan tracking from real transactions: progress, a habit-based prediction, monthly check-ins and
// the final review. Deterministic; Scout only words the notes.
//
// Definitions (reviewable):
// - Progress toward a savings goal = what was already counted when the plan started (goals.start_amount)
//   + net transfers to savings/investments since the goal was created (the same money definition as the
//   strategy board). Money freed by a cap counts once it is swept to savings, so caps are tracked as a habit
//   (months under the cap), not added twice.
// - Debt goals: principal paid on the targeted (highest-rate) debt = payments − estimated interest.
// - Pace = average monthly progress over FULL calendar months since the plan started (a start month counts
//   only if the plan began by the 3rd). With no full month yet, the plan's own pace is used and the basis
//   says so.
// - Range = pace ± max(1 std dev, 10% of pace (15% with < 3 months), $5); the late side widens another 10%
//   of pace when a cap was missed in more than half the months.
// - Goal status follows the SAME pace as the prediction (Oct 24, 2026 QA fix: a dateless goal with a $0
//   plan showed "On track" next to a "Not yet" prediction). When the pace can't reach the target within
//   the goal horizon (pace ≤ 0, or too slow) there is no prediction, so the status is 'not_started'
//   without a date and 'behind' with one. Otherwise the usual actual-vs-plan status stands.
// - Goal horizon (Oct 24, 2026 fix): predictions look as far as the goal's date needs —
//   goalHorizonMonths(today, targetDate) = max(36, months to the date + 3), capped at 60 (projection.ts).
//   It was a flat 36, so a 4-year goal had no prediction and read "behind" right after it was accepted.
// - Check-in status: actual vs plan for the month, ±10% = on track. Suggest an adjustment when ≥ 15% behind
//   or a cap was missed two months running.
// - Two-phase plans (spending above income when the plan started; see goalPlans.ts):
//   · Two-phase = the plan's observed left-over at the goal's creation (features as of that day, i.e. the
//     same 3 full months the options were sized from) was ≤ 0. Recomputed from transactions, not stored,
//     so no extra column; back-logging old months can change it.
//   · Phase = 'free_up' until the latest full plan month's left-over (income − needs − wants, transfers to
//     savings excluded) is ≥ 0, then 'saving'. A month that slips back below 0 returns to 'free_up'.
//   · Expected progress and the planned series start STEP_TWO_DELAY_MONTHS after the plan start.
//   · (see below)
// - Starting point: only an emergency fund counts money already set aside (its cushion at the start).
//   Every other goal starts at $0 even if an older row stored a start amount, so pre-existing money can
//   never "reach" a goal on day one. Done ONE-TIME account moves linked to the goal's strategies (the
//   "Use savings" option) count on their done date; they write balances, not ledger transactions.
//   · Check-ins for a month in 'free_up' (the month before it was not yet ≥ 0) judge the caps and the gap,
//     not goal savings: closed + caps held = ahead; caps held + gap ≥ 10% smaller than at start = on track;
//     otherwise behind (suggest adjusting when a cap missed twice or the gap is not shrinking).
// - Surprise buffer + bends (Oct 24, 2026; sizing/detection rules in surprises.ts):
//   · Plans with a buffer (goals.buffer_monthly) count savings transfers MINUS the buffer set aside inside them
//     (calendar-month fractions from the plan start; two-phase plans from Step 2), so following the plan exactly
//     (transfer monthlyTotal) reads on track against plan_monthly = the goal portion.
//   · Buffer balance = buffer set aside since then, capped at what was actually transferred to savings, minus what
//     handled surprises took from it ("use buffer"). An estimate: the app can't see which pot paid the bill.
//   · Surprises count from the plan start, plus up to 14 days before it in the same calendar month (the plan was
//     sized from FULL past months that never saw them, and they come out of the first plan month's left-over).
//     Newest 5 are shown; coveredByBuffer is what a handled one actually took from the buffer (0 until handled).
//   · Bend = the newest UNHANDLED surprise from the last 60 days (older ones never re-prompt) when it puts the
//     plan behind (amount > money already ahead of the plan pace) or would use > 50% of the buffer balance.
//     Plan goals only (basis set), active goals only. A handled surprise is stored in plan_bends and never
//     prompts again.
//   · Check-in for a month with a handled surprise reads neutral: the re-plan absorbed it, so the month is judged
//     on savings + the handled amount, suggestAdjust is false, and the line says what was done ("A $640 car
//     repair came up; you used the buffer — still on track").
import type { GoalPlanView, PlanBend, PlanCheckIn, PlanConstraints, PlanPrediction, PlanReview, ReplanOption, SurpriseBuffer, SurpriseEvent } from '../../shared/plans.ts';
import type { SeriesPoint, TrendSignal } from '../../shared/insights.ts';
import type { Features, Goal, Strategy, TrackStatus, TxCategory, WhyRow } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import * as W from './why.ts';
import { addDays, addMonths, daysBetween, localDate, monthBounds, monthKey, monthsBetween, shiftMonth } from './dates.ts';
import { buildLedgers, computeFeatures, emergencyTargetAmount, monthlySurplus } from './features.ts';
import { capCandidates, STEP_TWO_DELAY_MONTHS } from './goalPlans.ts';
import { bendPlan, bufferBasis, detectSurprises, irregularHistory, surpriseKey, surpriseNoun, withinDays } from './surprises.ts';
import { isEssentialCategory, isWantCategory } from './labels.ts';
import { clamp, formatCad, round, safeDiv } from './format.ts';
import { avalancheRate, avalancheTarget, goalHorizonMonths } from './projection.ts';
import { debtTransactions, netOut, preStartMonthly, SAVINGS_CATEGORIES } from './strategy.ts';
import { trendForCategory } from './trends.ts';
import { goalSnapshot } from './widgets.ts';

const TRACK_BAND = 0.1;
const GRACE_DAYS = 7;
const DAYS_PER_MONTH = 30.4375;
const FULL_FIRST_MONTH_MAX_DAY = 3;
const SPREAD_SHARE = 0.1;
const SPREAD_SHARE_EARLY = 0.15;
const SPREAD_MIN = 5;
const CAP_MISS_WIDEN = 0.1;
const CAP_TOLERANCE = 0.05;
const ADJUST_BEHIND = 0.15;
/** Free-up check-in: the gap counts as shrinking when it is at least 10% smaller than at the start. */
const GAP_SHRINK = 0.1;

const SAVINGS_PLAN_TEMPLATES = new Set<Strategy['template']>(['auto_transfer_payday', 'starter_buffer', 'fhsa_contribution', 'round_up']);

/** What the accepted plan fixed at the start: money already counted, and the promised pace (null = derive). */
export interface PlanBasis {
  startAmount: number;
  plannedMonthly: number | null;
  /** Surprise buffer set aside each month inside the plan's monthly amount (null/0 = none; see surprises.ts). */
  bufferMonthly?: number | null;
}

export interface GoalProgress {
  current: number;
  target: number | null;
  pct: number;                 // 0–1
  status: TrackStatus;
  startAmount: number;
  contributed: number;         // since the goal was created
  plannedMonthly: number;      // plan pace (money toward the goal per month)
  planStart: string;           // pace is measured from here (restarts move it)
  isDebt: boolean;
}

function money(n: number): number {
  return round(Number.isFinite(n) ? n : 0, 2);
}

function linkedTo(goal: Goal, strategies: Strategy[]): Strategy[] {
  return strategies.filter((s) => s.goalId === goal.id && s.status !== 'abandoned');
}

function goalStart(goal: Goal): string {
  return localDate(goal.createdAt);
}

/** Pace is measured from the latest (re)start of the plan's strategies, else the goal's creation. */
function planStartOf(goal: Goal, linked: Strategy[]): string {
  const starts = linked.map((s) => s.startDate).sort();
  const start = goalStart(goal);
  const first = starts[0];
  return first && first > start ? first : start;
}

/** Full calendar months since `start` (oldest first), ending before today's month. */
export function fullPlanMonths(start: string, today: string): string[] {
  const startDay = Number(start.slice(8, 10));
  let m = startDay <= FULL_FIRST_MONTH_MAX_DAY ? monthKey(start) : shiftMonth(monthKey(start), 1);
  const out: string[] = [];
  while (m < monthKey(today) && out.length < 240) {
    out.push(m);
    m = shiftMonth(m, 1);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Money toward the goal
// ---------------------------------------------------------------------------

interface Measure {
  isDebt: boolean;
  /** Money toward the goal between two dates (inclusive). */
  between: (from: string, to: string) => number;
  interestMonthly: number;
  /** Local dates of done one-time moves linked to the goal (for "when was it reached"). */
  moveDates: string[];
}

/** Done one-time moves linked to one of the goal's strategies, as { date (local), amount }. */
export function goalMoves(goal: Goal, strategies: Strategy[], input: EngineInput): { date: string; amount: number }[] {
  const ids = new Set(linkedTo(goal, strategies).map((s) => s.id));
  return (input.moves ?? [])
    .filter((m) => m.status === 'done' && m.repeat === null && m.strategyId !== null && ids.has(m.strategyId) && m.doneAt !== null)
    .map((m) => ({ date: localDate(m.doneAt ?? ''), amount: Number.isFinite(m.amount) ? Math.max(0, m.amount) : 0 }));
}

function movedBetween(moves: { date: string; amount: number }[], from: string, to: string): number {
  return moves.filter((m) => m.date >= from && m.date <= to).reduce((s, m) => s + m.amount, 0);
}

/** Buffer money set aside per month (0 = none) and the day it starts (plan start; Step 2 for two-phase plans). */
export function bufferAccrual(goal: Goal, strategies: Strategy[], input: EngineInput, basis: PlanBasis | null): { monthly: number; start: string } | null {
  const monthly = basis?.bufferMonthly ?? 0;
  if (!(monthly > 0) || goal.kind === 'pay_off_debt') return null;
  const start = planStartOf(goal, linkedTo(goal, strategies));
  const delay = shortfallAtStart(goal, input, basis) !== null ? STEP_TWO_DELAY_MONTHS : 0;
  return { monthly, start: delay > 0 ? addMonths(start, delay) : start };
}

/** Buffer set aside between two dates (inclusive), by calendar-month fractions (a full month = exactly `monthly`). */
export function bufferBetween(accrual: { monthly: number; start: string } | null, from: string, to: string): number {
  if (!accrual) return 0;
  const a = from > accrual.start ? from : accrual.start;
  if (a > to) return 0;
  let total = 0;
  for (let m = monthKey(a); m <= monthKey(to); m = shiftMonth(m, 1)) {
    const [first, last] = monthBounds(m);
    const lo = a > first ? a : first;
    const hi = to < last ? to : last;
    const days = daysBetween(lo, hi) + 1;
    total += (accrual.monthly * Math.max(0, days)) / (daysBetween(first, last) + 1);
  }
  return total;
}

/**
 * Money toward the goal. Savings goals: net transfers to savings/investing (+ done one-time moves) MINUS the
 * surprise buffer set aside inside the same transfers (buffer plans only; see surprises.ts), never below 0.
 */
function measureFor(goal: Goal, input: EngineInput, strategies: Strategy[], basis: PlanBasis | null = null): Measure {
  const moves = goalMoves(goal, strategies, input);
  const moveDates = moves.map((m) => m.date);
  if (goal.kind !== 'pay_off_debt') {
    const accrual = bufferAccrual(goal, strategies, input, basis);
    return {
      isDebt: false, interestMonthly: 0, moveDates,
      between: (from, to) => {
        const raw = netOut(input.transactions, SAVINGS_CATEGORIES, from, to) + movedBetween(moves, from, to);
        return accrual ? Math.max(0, raw - bufferBetween(accrual, from, to)) : raw;
      },
    };
  }
  const account = avalancheTarget(input.accounts);
  const debtTxs = debtTransactions(input.transactions, input.accounts);
  const balance = goal.targetAmount ?? account?.balance ?? 0;
  const interestMonthly = account ? (balance * avalancheRate(account)) / 1200 : 0;
  return {
    isDebt: true,
    interestMonthly,
    moveDates,
    between: (from, to) => {
      const paid = netOut(debtTxs, ['loan_payment'], from, to) + movedBetween(moves, from, to);
      const months = Math.max(0, daysBetween(from, to) + 1) / DAYS_PER_MONTH;
      return Math.max(0, paid - interestMonthly * months);
    },
  };
}

/**
 * Plan pace: the pace the accepted option promised (it already nets out any shortfall), else derived from
 * the strategies: savings transfers + money a cap frees (+ for debt: usual payment + extra − interest).
 */
export function plannedMonthly(goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, basis: PlanBasis | null = null): number {
  if (basis?.plannedMonthly !== null && basis?.plannedMonthly !== undefined) return money(Math.max(0, basis.plannedMonthly));
  const linked = linkedTo(goal, strategies);
  const measure = measureFor(goal, input, strategies);
  let total = 0;
  for (const s of linked) {
    if (SAVINGS_PLAN_TEMPLATES.has(s.template)) total += Math.max(0, s.monthlyAmount);
    else if (s.template === 'category_cap' && s.category) {
      const before = preStartMonthly(input.transactions, [s.category], s.startDate);
      const usual = before > 0 ? before : (features.categoryMonthly[s.category] ?? 0);
      total += Math.max(0, usual - s.monthlyAmount);
    } else if (s.template === 'debt_avalanche') {
      const baseline = preStartMonthly(debtTransactions(input.transactions, input.accounts), ['loan_payment'], s.startDate);
      total += Math.max(0, s.monthlyAmount + baseline - measure.interestMonthly);
    }
  }
  return money(total);
}

function oneTimeAmount(goal: Goal, strategies: Strategy[]): number {
  return linkedTo(goal, strategies).filter((s) => s.template === 'move_idle_cash').reduce((sum, s) => sum + s.monthlyAmount, 0);
}

function targetOf(goal: Goal, features: Features, current: number, isDebt: boolean): number | null {
  if (goal.targetAmount !== null && goal.targetAmount > 0) return goal.targetAmount;
  if (goal.kind === 'emergency_fund') return emergencyTargetAmount(features) > 0 ? emergencyTargetAmount(features) : null;
  return isDebt && current > 0 ? current : null;
}

function statusFor(contributed: number, expected: number, elapsedDays: number, reached: boolean): TrackStatus {
  if (reached) return 'ahead';
  if (elapsedDays <= 0 || (contributed <= 0 && elapsedDays < GRACE_DAYS)) return 'not_started';
  if (expected <= 0) return contributed > 0 ? 'ahead' : 'on_track';
  const ratio = contributed / expected;
  if (ratio > 1 + TRACK_BAND) return 'ahead';
  return ratio >= 1 - TRACK_BAND ? 'on_track' : 'behind';
}

/**
 * Where the goal stands today. `basis` is what the plan fixed at the start (null for goals that were not
 * created as a plan: those use the Home goal widget's numbers).
 */
export function goalProgress(goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, basis: PlanBasis | null = null): GoalProgress {
  const raw = rawGoalProgress(goal, strategies, input, features, basis);
  return { ...raw, status: paceStatus(goal, raw, strategies, input, basis) };
}

/** Months to reach the target at the prediction's pace; null = no prediction (pace ≤ 0 or beyond the goal horizon). */
function predictedMonths(goal: Goal, progress: GoalProgress, strategies: Strategy[], input: EngineInput, basis: PlanBasis | null): number | null {
  if (progress.target === null) return null;
  const remaining = Math.max(0, progress.target - progress.current);
  if (remaining <= 0) return 0;
  const pace = paceOf(goal, strategies, input, progress.planStart, progress.plannedMonthly, basis).pace;
  if (!(pace > 0)) return null;
  const months = remaining / pace;
  return months <= goalHorizonMonths(input.today, goal.targetDate) ? months : null;
}

/** Status that agrees with the prediction (see the header): no prediction → not started / behind. */
function paceStatus(goal: Goal, progress: GoalProgress, strategies: Strategy[], input: EngineInput, basis: PlanBasis | null): TrackStatus {
  if (progress.target !== null && progress.current >= progress.target - 0.005) return progress.status;
  const noPrediction = progress.target === null
    ? paceOf(goal, strategies, input, progress.planStart, progress.plannedMonthly, basis).pace <= 0
    : predictedMonths(goal, progress, strategies, input, basis) === null;
  if (noPrediction) return goal.targetDate ? 'behind' : 'not_started';
  return progress.status;
}

function rawGoalProgress(goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, basis: PlanBasis | null): GoalProgress {
  const linked = linkedTo(goal, strategies);
  const measure = measureFor(goal, input, strategies, basis);
  const planStart = planStartOf(goal, linked);
  const plan = plannedMonthly(goal, strategies, input, features, basis);
  if (basis === null && linked.length === 0) {
    const snap = goalSnapshot(input, features);
    if (snap && snap.goal.id === goal.id) {
      return {
        current: snap.current, target: snap.target, pct: clamp(safeDiv(snap.current, snap.target ?? 0), 0, 1), status: snap.status,
        startAmount: snap.current, contributed: 0, plannedMonthly: plan, planStart, isDebt: measure.isDebt,
      };
    }
  }
  const start = goal.kind === 'emergency_fund' ? Math.max(0, basis?.startAmount ?? 0) : 0;
  const today = input.today;
  const contributed = today >= goalStart(goal) ? measure.between(goalStart(goal), today) : 0;
  const sincePlan = today >= planStart ? measure.between(planStart, today) : 0;
  const current = money(Math.max(0, start + contributed));
  const target = targetOf(goal, features, current, measure.isDebt);
  const reached = target !== null && current >= target - 0.005;
  const elapsedMonths = Math.max(0, monthsBetween(planStart, today));
  const delay = shortfallAtStart(goal, input, basis) !== null ? STEP_TWO_DELAY_MONTHS : 0;
  const expected = plan * Math.max(0, elapsedMonths - delay) + (elapsedMonths >= 0.5 ? oneTimeAmount(goal, strategies) : 0);
  return {
    current: target !== null ? Math.min(current, money(target)) : current,
    target: target !== null ? money(target) : null,
    pct: target !== null ? round(clamp(safeDiv(current, target), 0, 1), 3) : 0,
    status: statusFor(sincePlan, expected, daysBetween(planStart, today), reached),
    startAmount: money(start), contributed: money(contributed), plannedMonthly: plan, planStart, isDebt: measure.isDebt,
  };
}

// ---------------------------------------------------------------------------
// Two-phase plans: Step 1 frees money until the monthly gap is closed, Step 2 saves
// ---------------------------------------------------------------------------

/** Monthly shortfall when the plan was built (≥ 0), or null when it was not a two-phase plan. */
export function shortfallAtStart(goal: Goal, input: EngineInput, basis: PlanBasis | null): number | null {
  if (basis === null) return null;
  const atStart = computeFeatures({ ...input, today: goalStart(goal) });
  const leftOver = monthlySurplus(atStart);
  return leftOver <= 0 ? money(-leftOver) : null;
}

/** Income − needs − wants for one calendar month (transfers to savings and loan payments excluded). */
export function monthLeftOver(input: EngineInput, month: string): number {
  const ledger = buildLedgers(input.transactions, [month]).get(month);
  const income = ledger && ledger.income > 0 ? ledger.income : Math.max(0, input.profile.monthlyTakeHome);
  let needs = 0;
  let wants = 0;
  for (const [category, value] of Object.entries(ledger?.out ?? {}) as [TxCategory, number][]) {
    if (isEssentialCategory(category)) needs += value;
    else if (isWantCategory(category)) wants += value;
  }
  return money(income - Math.max(0, needs) - Math.max(0, wants));
}

export interface PlanPhaseInfo {
  phase: GoalPlanView['phase'];
  phaseOne: GoalPlanView['phaseOne'];
  /** Facts for Scout's wording (empty-ish for one-phase plans). */
  facts: { twoPhase: boolean; shortfall: number; freesPerMonth: number; step2Monthly: number; phase: GoalPlanView['phase'] };
}

/** What the caps linked to the goal free per month (usual spend before the cap − the cap). */
function capsFreePerMonth(goal: Goal, strategies: Strategy[], input: EngineInput, features: Features): number {
  return money(linkedTo(goal, strategies).filter((s) => s.template === 'category_cap' && s.category !== null).reduce((sum, s) => {
    const before = preStartMonthly(input.transactions, [s.category ?? 'other'], s.startDate);
    const usual = before > 0 ? before : (features.categoryMonthly[s.category ?? 'other'] ?? 0);
    return sum + Math.max(0, usual - s.monthlyAmount);
  }, 0));
}

/** True when the plan is still in Step 1 at the start of `month` (the full plan month before it wasn't ≥ 0). */
function freeUpIn(month: string, planMonths: string[], input: EngineInput): boolean {
  const prev = shiftMonth(month, -1);
  return !(planMonths.includes(prev) && monthLeftOver(input, prev) >= 0);
}

/** Current phase of a goal plan and the Step-1 numbers (phaseOne null for one-phase plans). */
export function planPhase(goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, basis: PlanBasis | null = null): PlanPhaseInfo {
  const atStart = shortfallAtStart(goal, input, basis);
  const plan = plannedMonthly(goal, strategies, input, features, basis);
  if (atStart === null) {
    return { phase: 'saving', phaseOne: null, facts: { twoPhase: false, shortfall: 0, freesPerMonth: 0, step2Monthly: plan, phase: 'saving' } };
  }
  const planStart = planStartOf(goal, linkedTo(goal, strategies));
  const months = fullPlanMonths(planStart, input.today);
  const closed = !freeUpIn(monthKey(input.today), months, input);
  const phase: GoalPlanView['phase'] = closed ? 'saving' : 'free_up';
  const shortfallNow = money(Math.max(0, -monthlySurplus(features)));
  return {
    phase,
    phaseOne: { shortfallNow, shortfallAtStart: atStart, closed },
    facts: { twoPhase: true, shortfall: atStart, freesPerMonth: capsFreePerMonth(goal, strategies, input, features), step2Monthly: plan, phase },
  };
}

function phaseRow(info: PlanPhaseInfo, input: EngineInput, months: string[]): WhyRow | null {
  const one = info.phaseOne;
  if (!one) return null;
  if (info.phase === 'saving') return W.row('Step 1', 'Gap closed', 'positive');
  const last = months[months.length - 1];
  const gapNow = last ? money(Math.max(0, -monthLeftOver(input, last))) : one.shortfallNow;
  const value = `${formatCad(one.shortfallAtStart)} → ${W.perMo(gapNow)}`;
  return value.length <= W.VALUE_MAX ? W.row('Step 1 · gap', value, 'caution') : W.row('Step 1 · gap now', W.perMo(gapNow), 'caution');
}

// ---------------------------------------------------------------------------
// Prediction
// ---------------------------------------------------------------------------

interface CapRecord {
  strategy: Strategy;
  months: { month: string; spend: number; under: boolean }[];
}

function capRecords(goal: Goal, strategies: Strategy[], input: EngineInput, months: string[]): CapRecord[] {
  return linkedTo(goal, strategies)
    .filter((s) => s.template === 'category_cap' && s.category !== null)
    .map((s) => ({
      strategy: s,
      months: months.map((month) => {
        const [from, to] = monthBounds(month);
        const spend = Math.max(0, netOut(input.transactions, [s.category ?? 'other'], from, to));
        return { month, spend: money(spend), under: spend <= s.monthlyAmount * (1 + CAP_TOLERANCE) };
      }),
    }));
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

function dateAtPace(remaining: number, pace: number, today: string, horizon: number): string | null {
  if (remaining <= 0) return today;
  if (!(pace > 0)) return null;
  const months = remaining / pace;
  return months <= horizon ? addDays(today, Math.round(months * DAYS_PER_MONTH)) : null;
}

export interface Paces {
  pace: number;
  low: number;
  high: number;
  fromHistory: boolean;
  monthly: number[];
  caps: CapRecord[];
}

/** The prediction's pace: average over full plan months, else the plan's own pace. Shared with the status. */
function paceOf(
  goal: Goal, strategies: Strategy[], input: EngineInput, planStart: string, plannedMonthly: number, basis: PlanBasis | null = null,
): { pace: number; monthly: number[]; months: string[] } {
  const months = fullPlanMonths(planStart, input.today);
  const measure = measureFor(goal, input, strategies, basis);
  const monthly = months.map((m) => {
    const [from, to] = monthBounds(m);
    return money(measure.between(from, to));
  });
  const pace = monthly.length >= 1 ? monthly.reduce((s, v) => s + v, 0) / monthly.length : plannedMonthly;
  return { pace, monthly, months };
}

/** Habit-based pace and its range, from full months since the plan started. */
export function planPaces(
  goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, progress: GoalProgress, basis: PlanBasis | null = null,
): Paces {
  const { pace, monthly, months } = paceOf(goal, strategies, input, progress.planStart, progress.plannedMonthly, basis);
  const fromHistory = monthly.length >= 1;
  const share = monthly.length < 3 ? SPREAD_SHARE_EARLY : SPREAD_SHARE;
  const spread = Math.max(stdDev(monthly), pace * share, SPREAD_MIN);
  const caps = capRecords(goal, strategies, input, months);
  const missedMostly = caps.some((c) => c.months.length > 0 && c.months.filter((m) => !m.under).length > c.months.length / 2);
  const low = Math.max(0, pace - spread - (missedMostly ? pace * CAP_MISS_WIDEN : 0));
  return { pace: money(pace), low: money(low), high: money(pace + spread), fromHistory, monthly, caps };
}

function chance(target: string | null, likely: string | null, early: string | null, late: string | null): PlanPrediction['onTimeChance'] {
  if (!target) return null;
  if (late && late <= target) return 'high';
  if (likely && likely <= target) return 'medium';
  if (early && early <= target) return 'low';
  return 'low';
}

function trendValue(signal: TrendSignal): string {
  if (signal.direction === 'flat') return 'flat';
  const months = signal.streakMonths;
  return months > 0 ? `${signal.direction} ${months} month${months === 1 ? '' : 's'}` : signal.direction;
}

function basisRows(progress: GoalProgress, paces: Paces, signals: TrendSignal[], phase: WhyRow | null = null): WhyRow[] {
  const rows: WhyRow[] = phase ? [phase] : [];
  const verb = progress.isDebt ? 'Paid down per month' : 'Saved per month';
  if (paces.fromHistory) {
    const tone = paces.pace >= progress.plannedMonthly * (1 - TRACK_BAND) ? 'positive' : 'caution';
    const full = `${formatCad(paces.pace)} (plan ${formatCad(progress.plannedMonthly)})`;
    if (full.length <= W.VALUE_MAX) rows.push(W.row(verb, full, tone));
    else rows.push(W.row(verb, W.perMo(paces.pace), tone), W.row('Plan per month', W.perMo(progress.plannedMonthly)));
  } else {
    rows.push(W.row('Pace used', 'Plan, no history'), W.row('Plan per month', W.perMo(progress.plannedMonthly)));
  }
  for (const cap of paces.caps) {
    if (cap.months.length === 0 || rows.length >= 4) continue;
    const under = cap.months.filter((m) => m.under).length;
    const name = W.categoryName(cap.strategy.category ?? 'other');
    rows.push(W.row(`${name} under cap`, `${under} of ${cap.months.length} months`, under * 2 >= cap.months.length ? 'positive' : 'caution'));
  }
  const capCategory = paces.caps[0]?.strategy.category ?? null;
  const signal = capCategory ? trendForCategory(signals, capCategory) : signals.find((s) => s.id === 'left_over') ?? null;
  if (signal && rows.length < 4) {
    const bad = signal.direction !== 'flat' && signal.direction !== signal.goodDirection;
    const name = capCategory ? W.categoryName(capCategory) : 'Left-over';
    rows.push(W.row(`${name} trend`, trendValue(signal), bad ? 'caution' : null));
  }
  return rows.slice(0, 4);
}

/** Prediction from actual habits since the plan started (not the plan's promise). */
export function predictPlan(
  goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, signals: TrendSignal[], today: string,
  basis: PlanBasis | null = null,
): PlanPrediction {
  const scoped = { ...input, today };
  const progress = goalProgress(goal, strategies, scoped, features, basis);
  const paces = planPaces(goal, strategies, scoped, features, progress, basis);
  const info = planPhase(goal, strategies, scoped, features, basis);
  const rows = basisRows(progress, paces, signals, phaseRow(info, scoped, fullPlanMonths(progress.planStart, today)));
  if (progress.target === null) return { likelyDate: null, earlyDate: null, lateDate: null, onTimeChance: null, basis: rows };
  const remaining = Math.max(0, progress.target - progress.current);
  const horizon = goalHorizonMonths(today, goal.targetDate);
  const likely = dateAtPace(remaining, paces.pace, today, horizon);
  const early = dateAtPace(remaining, paces.high, today, horizon);
  const late = dateAtPace(remaining, paces.low, today, horizon);
  return { likelyDate: likely, earlyDate: early, lateDate: late, onTimeChance: chance(goal.targetDate, likely, early, late), basis: rows };
}

// ---------------------------------------------------------------------------
// Series
// ---------------------------------------------------------------------------

export interface PlanSeries {
  planned: SeriesPoint[];
  actual: SeriesPoint[];
  predicted: SeriesPoint[];
  predictedLow: SeriesPoint[];
  predictedHigh: SeriesPoint[];
}

function capped(value: number, target: number | null): number {
  return money(target !== null ? Math.min(target, value) : value);
}

/** Cumulative $ by month since the plan start: planned, actual, and the habit-based prediction from now. */
export function planSeries(
  goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, today: string, basis: PlanBasis | null = null,
): PlanSeries {
  const scoped = { ...input, today };
  const progress = goalProgress(goal, strategies, scoped, features, basis);
  const paces = planPaces(goal, strategies, scoped, features, progress, basis);
  const measure = measureFor(goal, scoped, strategies, basis);
  const start = progress.planStart;
  const target = progress.target;
  const base = progress.startAmount + (start > goalStart(goal) ? measure.between(goalStart(goal), addDays(start, -1)) : 0);
  const elapsed = Math.max(0, monthsBetween(start, today));
  const k = today >= start ? Math.ceil(elapsed - 1e-9) : 0;

  const plan = progress.plannedMonthly;
  const delay = shortfallAtStart(goal, scoped, basis) !== null ? STEP_TWO_DELAY_MONTHS : 0;
  const oneTime = oneTimeAmount(goal, strategies);
  const remainingAtStart = target !== null ? Math.max(0, target - base - oneTime) : null;
  const planMonths = remainingAtStart !== null && plan > 0 ? delay + Math.ceil(remainingAtStart / plan - 1e-9) : 12;
  const byDate = goal.targetDate ? Math.ceil(Math.max(0, monthsBetween(start, goal.targetDate)) - 1e-9) : 0;
  const plannedLen = clamp(Math.max(planMonths, byDate, k, 1), 1, goalHorizonMonths(start, goal.targetDate));
  const planned = Array.from({ length: plannedLen + 1 }, (_, m) => ({
    month: m, value: capped(base + (m >= 1 ? oneTime : 0) + plan * Math.max(0, m - delay), target),
  }));

  const actual: SeriesPoint[] = [{ month: 0, value: capped(base, target) }];
  for (let m = 1; m <= k; m++) {
    const to = addMonths(start, m) < today ? addDays(addMonths(start, m), -1) : today;
    actual.push({ month: m, value: capped(base + measure.between(start, to), target) });
  }

  const now = progress.current;
  const predicted: SeriesPoint[] = [];
  const predictedLow: SeriesPoint[] = [];
  const predictedHigh: SeriesPoint[] = [];
  const reached = target !== null && now >= target - 0.005;
  if (!reached) {
    const predictMonths = goalHorizonMonths(today, goal.targetDate);
    const until = target !== null && paces.low > 0
      ? Math.min(k + predictMonths, k + Math.ceil((target - now) / paces.low))
      : k + 12;
    for (let m = k; m <= Math.min(until, k + predictMonths); m++) {
      const ahead = m - k;
      predicted.push({ month: m, value: capped(now + paces.pace * ahead, target) });
      predictedLow.push({ month: m, value: capped(now + paces.low * ahead, target) });
      predictedHigh.push({ month: m, value: capped(now + paces.high * ahead, target) });
    }
  }
  return { planned, actual, predicted, predictedLow, predictedHigh };
}

// ---------------------------------------------------------------------------
// Monthly check-in
// ---------------------------------------------------------------------------

function monthName(month: string): string {
  return W.monthYear(`${month}-01`).split(' ')[0] ?? month;
}

function checkStatus(actual: number, expected: number): TrackStatus {
  if (expected <= 0) return 'on_track';
  if (actual <= 0) return 'behind';
  const ratio = actual / expected;
  if (ratio > 1 + TRACK_BAND) return 'ahead';
  return ratio >= 1 - TRACK_BAND ? 'on_track' : 'behind';
}

const CHECK_TONE: Record<TrackStatus, WhyRow['tone']> = { ahead: 'positive', on_track: 'positive', behind: 'caution', not_started: null };

/** "How did it go" for one full month of the plan. The note is filled in by the service. */
export function monthlyCheckIn(
  goal: Goal, strategies: Strategy[], month: string, input: EngineInput, features: Features, signals: TrendSignal[],
  basis: PlanBasis | null = null,
  /** Surprises the user already handled with a re-plan (any month); a month with one reads neutral. */
  handled: HandledSurprise[] = [],
): PlanCheckIn {
  const measure = measureFor(goal, input, strategies, basis);
  const progress = goalProgress(goal, strategies, input, features, basis);
  const [from, to] = monthBounds(month);
  const actual = money(measure.between(from, to));
  const expected = progress.plannedMonthly;
  const status = checkStatus(actual, expected);
  const months = fullPlanMonths(progress.planStart, input.today);
  const prev = shiftMonth(month, -1);
  const caps = capRecords(goal, strategies, input, months.includes(prev) ? [prev, month] : [month]);
  const missedNow = caps.filter((c) => c.months[c.months.length - 1]?.under === false);
  const missedTwice = caps.some((c) => c.months.length === 2 && c.months.every((m) => !m.under));
  const behindBy = expected > 0 ? 1 - actual / expected : 0;
  const atStart = shortfallAtStart(goal, input, basis);
  if (atStart !== null && freeUpIn(month, months, input)) {
    return freeUpCheckIn(month, input, atStart, expected, caps, missedTwice, signals);
  }

  const cumulative = progress.startAmount + (to >= goalStart(goal) ? measure.between(goalStart(goal), to) : 0);
  const name = monthName(month);
  const handledHere = handled.filter((h) => monthKey(h.surprise.date) === month);
  if (handledHere.length > 0) {
    return handledCheckIn(month, name, actual, expected, cumulative, progress, handledHere, caps);
  }
  const now: WhyRow[] = [
    W.row(`${progress.isDebt ? 'Paid down' : 'Saved'} in ${name}`, W.cad(actual), CHECK_TONE[status]),
    W.row('Plan', W.cad(expected)),
  ];
  const cap = caps[0];
  const capMonth = cap?.months[cap.months.length - 1];
  if (cap && capMonth) {
    now.push(W.row(W.categoryName(cap.strategy.category ?? 'other'), `${formatCad(capMonth.spend)} / ${formatCad(cap.strategy.monthlyAmount)}`, capMonth.under ? 'positive' : 'caution'));
  }
  const expectedRows: WhyRow[] = [W.row('Total so far', W.cad(progress.target !== null ? Math.min(cumulative, progress.target) : cumulative))];
  if (progress.target !== null) expectedRows.push(W.row('Left to go', W.cad(Math.max(0, progress.target - cumulative))));
  const signal = cap?.strategy.category ? trendForCategory(signals, cap.strategy.category) : null;
  return {
    month,
    status,
    why: W.why(now, expectedRows, checkInBecause(status, missedNow.length > 0, cap?.strategy.category ?? null, signal)),
    note: null,
    suggestAdjust: behindBy >= ADJUST_BEHIND || missedTwice,
  };
}

const HANDLED_PHRASE: Record<ReplanOption['kind'], string> = {
  use_buffer: 'you used the buffer',
  push_date: 'you moved the date a little',
  trim_category: 'a short trim covers it',
  raise_monthly: 'a small top-up covers it',
  lower_target: 'you eased the target a little',
};

/** A month where a surprise came up and was handled: judged on savings + the handled amount, never scolding. */
function handledCheckIn(
  month: string, name: string, actual: number, expected: number, cumulative: number, progress: GoalProgress,
  handledHere: HandledSurprise[], caps: CapRecord[],
): PlanCheckIn {
  const absorbed = money(handledHere.reduce((s, h) => s + h.surprise.amount, 0));
  const status = checkStatus(actual + absorbed, expected);
  const tone: WhyRow['tone'] = status === 'behind' ? null : 'positive';
  const now: WhyRow[] = [
    W.row(`${progress.isDebt ? 'Paid down' : 'Saved'} in ${name}`, W.cad(actual), tone),
    W.row('Plan', W.cad(expected)),
    W.row('Surprise handled', W.cad(absorbed)),
  ];
  const cap = caps[0];
  const capMonth = cap?.months[cap.months.length - 1];
  if (cap && capMonth) {
    now.push(W.row(W.categoryName(cap.strategy.category ?? 'other'), `${formatCad(capMonth.spend)} / ${formatCad(cap.strategy.monthlyAmount)}`, capMonth.under ? 'positive' : null));
  }
  const expectedRows: WhyRow[] = [W.row('Total so far', W.cad(progress.target !== null ? Math.min(cumulative, progress.target) : cumulative))];
  if (progress.target !== null) expectedRows.push(W.row('Left to go', W.cad(Math.max(0, progress.target - cumulative))));
  const first = handledHere[handledHere.length - 1] as HandledSurprise;
  const lead = `A ${formatCad(first.surprise.amount)} ${surpriseNoun(first.surprise.category)} came up; ${HANDLED_PHRASE[first.kind]}`;
  const because = status === 'behind' ? `${lead}.` : `${lead} — still on track.`;
  return { month, status, why: W.why(now, expectedRows, because), note: null, suggestAdjust: false };
}

/** Step-1 check-in: did the caps hold, and is the monthly gap closing? (Not goal savings.) */
function freeUpCheckIn(
  month: string, input: EngineInput, shortfallStart: number, step2Monthly: number, caps: CapRecord[], missedTwice: boolean,
  signals: TrendSignal[],
): PlanCheckIn {
  const leftOver = monthLeftOver(input, month);
  const gap = money(Math.max(0, -leftOver));
  const closed = leftOver >= 0;
  const capsHeld = caps.every((c) => c.months[c.months.length - 1]?.under !== false);
  const shrinking = closed || gap <= shortfallStart * (1 - GAP_SHRINK);
  const status: TrackStatus = closed && capsHeld ? 'ahead' : capsHeld && shrinking ? 'on_track' : 'behind';
  const name = monthName(month);
  const now: WhyRow[] = [
    W.row(`Gap in ${name}`, closed ? 'Closed' : W.perMo(gap), CHECK_TONE[status]),
    W.row('Gap at start', W.perMo(shortfallStart)),
  ];
  const cap = caps[0];
  const capMonth = cap?.months[cap.months.length - 1];
  if (cap && capMonth) {
    now.push(W.row(W.categoryName(cap.strategy.category ?? 'other'), `${formatCad(capMonth.spend)} / ${formatCad(cap.strategy.monthlyAmount)}`, capMonth.under ? 'positive' : 'caution'));
  }
  const expected: WhyRow[] = [
    W.row('Step', closed ? 'Step 2 next' : 'Step 1: free up'),
    W.row('Toward goal after', W.perMo(step2Monthly)),
  ];
  const signal = cap?.strategy.category ? trendForCategory(signals, cap.strategy.category) : null;
  let because: string;
  if (!capsHeld && cap?.strategy.category) because = checkInBecause('behind', true, cap.strategy.category, signal);
  else if (closed) because = 'Spending fit inside income, so Step 2 saving can start.';
  else if (shrinking) because = 'The gap is shrinking; keep the caps going.';
  else because = 'Spending is still above income; the caps need to hold.';
  return { month, status, why: W.why(now, expected, because), note: null, suggestAdjust: missedTwice || !shrinking };
}

function checkInBecause(status: TrackStatus, capMissed: boolean, category: Strategy['category'], signal: TrendSignal | null): string {
  if (capMissed && category) {
    const rising = signal !== null && signal.direction !== 'flat' && signal.direction !== signal.goodDirection;
    return `${W.categoryName(category)} went over the cap${rising ? ' and is still trending up' : ''}.`;
  }
  if (status === 'ahead') return 'More went toward the goal than planned this month.';
  if (status === 'on_track') return 'This month matched the plan.';
  return 'Less went toward the goal than planned this month.';
}

// ---------------------------------------------------------------------------
// Final review
// ---------------------------------------------------------------------------

/** First date the running total reached the target (savings: by transaction day; debt: by month end). */
function reachedOn(goal: Goal, input: EngineInput, measure: Measure, startAmount: number, target: number): string | null {
  const from = goalStart(goal);
  if (startAmount >= target) return from;
  const dates = measure.isDebt
    ? Array.from({ length: Math.max(0, Math.ceil(monthsBetween(from, input.today))) + 1 }, (_, i) => {
      const d = addDays(addMonths(from, i + 1), -1);
      return d < input.today ? d : input.today;
    })
    : [...new Set([
      ...input.transactions.filter((t) => SAVINGS_CATEGORIES.includes(t.category) && t.date >= from && t.date <= input.today).map((t) => t.date),
      ...measure.moveDates.filter((d) => d >= from && d <= input.today),
    ])].sort();
  for (const d of dates) {
    if (startAmount + measure.between(from, d) >= target - 0.005) return d;
  }
  return null;
}

function contributionsFor(goal: Goal, strategies: Strategy[], input: EngineInput, progress: GoalProgress): PlanReview['contributions'] {
  const linked = linkedTo(goal, strategies);
  const months = fullPlanMonths(progress.planStart, input.today);
  let pool = Math.max(0, progress.contributed);
  const out: { title: string; amount: number }[] = [];
  if (progress.startAmount > 0) out.push({ title: 'Already set aside', amount: progress.startAmount });
  for (const s of linked.filter((x) => x.template === 'category_cap' && x.category !== null)) {
    const usual = preStartMonthly(input.transactions, [s.category ?? 'other'], s.startDate);
    const freed = months.reduce((sum, m) => {
      const [from, to] = monthBounds(m);
      return sum + Math.max(0, usual - Math.max(0, netOut(input.transactions, [s.category ?? 'other'], from, to)));
    }, 0);
    const amount = Math.min(pool, freed);
    pool -= amount;
    out.push({ title: s.title, amount });
  }
  const others = linked.filter((x) => x.template !== 'category_cap');
  const weight = others.reduce((s, x) => s + Math.max(0, x.monthlyAmount), 0);
  for (const s of others) out.push({ title: s.title, amount: weight > 0 ? (pool * Math.max(0, s.monthlyAmount)) / weight : pool / others.length });
  if (others.length === 0 && pool > 0) out.push({ title: progress.isDebt ? 'Payments' : 'Other savings', amount: pool });
  const total = out.reduce((s, c) => s + c.amount, 0);
  return out.map((c) => ({ title: c.title, amount: money(c.amount), share: round(safeDiv(c.amount, total), 3) }));
}

const OUTCOME_LABEL: Record<PlanReview['outcome'], string> = {
  reached: 'Reached', reached_late: 'Reached, late', missed: 'Not reached', stopped: 'Stopped',
};

function reviewBecause(outcome: PlanReview['outcome'], contributions: PlanReview['contributions']): string {
  const top = [...contributions].sort((a, b) => b.amount - a.amount)[0];
  const lead = top && top.amount > 0 ? `${top.title} did the most.` : '';
  if (outcome === 'reached') return lead || 'The plan got you there.';
  if (outcome === 'reached_late') return `Got there after the date. ${lead}`.trim();
  if (outcome === 'missed') return 'The date passed before the goal was reached.';
  return 'The plan was stopped before the goal was reached.';
}

/**
 * The end result once the goal is reached, its date passes, or it is stopped; null while it's running.
 * A goal closed without reaching its target counts as stopped (missed if its date had passed).
 */
export function planReview(
  goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, today: string, basis: PlanBasis | null = null,
): PlanReview | null {
  const scoped = { ...input, today };
  const progress = goalProgress(goal, strategies, scoped, features, basis);
  const measure = measureFor(goal, scoped, strategies, basis);
  const target = progress.target;
  const reachedDate = target !== null && progress.current >= target - 0.005
    ? reachedOn(goal, scoped, measure, progress.startAmount, target) ?? today : null;
  const datePassed = goal.targetDate !== null && today > goal.targetDate;
  let outcome: PlanReview['outcome'] | null = null;
  if (reachedDate) outcome = goal.targetDate && reachedDate > goal.targetDate ? 'reached_late' : 'reached';
  else if (datePassed && goal.status !== 'dropped') outcome = 'missed';
  else if (goal.status !== 'active') outcome = 'stopped';
  if (outcome === null) return null;

  const end = reachedDate ?? (outcome === 'missed' && goal.targetDate ? goal.targetDate : today);
  const months = Math.max(1, Math.round(monthsBetween(goalStart(goal), end)));
  // Reached on day one from money that was already there (an emergency fund's cushion) is not "early".
  const fromStartMoney = reachedDate !== null && progress.contributed <= 0 && progress.startAmount >= (target ?? Number.POSITIVE_INFINITY) - 0.005;
  const daysEarlyOrLate = reachedDate && goal.targetDate && !fromStartMoney ? daysBetween(goal.targetDate, reachedDate) : null;
  const contributions = contributionsFor(goal, strategies, scoped, progress);
  const tone: WhyRow['tone'] = outcome === 'reached' ? 'positive' : outcome === 'reached_late' ? null : 'caution';
  const expected: WhyRow[] = [W.row('Months', String(months))];
  if (daysEarlyOrLate !== null) {
    expected.push(W.row(daysEarlyOrLate <= 0 ? 'Days early' : 'Days late', String(Math.abs(daysEarlyOrLate)), daysEarlyOrLate <= 0 ? 'positive' : 'caution'));
  } else if (goal.targetDate) {
    expected.push(W.row('Target date', W.monthYear(goal.targetDate)));
  }
  const now: WhyRow[] = [W.row('Outcome', OUTCOME_LABEL[outcome], tone), W.row('Final', W.cad(progress.current))];
  if (target !== null) now.push(W.row('Target', W.cad(target)));
  return {
    outcome,
    finalAmount: money(progress.current),
    target,
    months,
    daysEarlyOrLate,
    contributions,
    why: W.why(now, expected, reviewBecause(outcome, contributions)),
    note: null,
  };
}

// ---------------------------------------------------------------------------
// Surprise buffer + bends (see the header and surprises.ts)
// ---------------------------------------------------------------------------

/** A surprise the user already re-planned for (stored in plan_bends). */
export interface HandledSurprise {
  key: string;                         // surpriseKey(): 'tx:<id>' or 'cat:<category>:<YYYY-MM>'
  surprise: SurpriseEvent;
  kind: ReplanOption['kind'];
  covered: number;                     // what it took from the buffer (use_buffer only, else 0)
}

export interface PlanSurprises {
  buffer: SurpriseBuffer | null;
  surprises: SurpriseEvent[];          // newest first, ≤ 5
  bend: PlanBend | null;
}

export const PRE_START_GRACE_DAYS = 14;
export const BEND_RECENT_DAYS = 60;
const BEND_BUFFER_SHARE = 0.5;
const MAX_SURPRISES = 5;

/** Surprises count from the plan start, or up to 14 days before it within the same calendar month. */
export function surprisesSince(planStart: string): string {
  const grace = addDays(planStart, -PRE_START_GRACE_DAYS);
  const monthStart = monthBounds(monthKey(planStart))[0];
  return grace > monthStart ? grace : monthStart;
}

/** Estimated buffer: set aside since it started (capped at what reached savings) minus what handled surprises took. */
export function bufferNow(
  goal: Goal, strategies: Strategy[], input: EngineInput, basis: PlanBasis | null, handled: HandledSurprise[],
): SurpriseBuffer | null {
  const accrual = bufferAccrual(goal, strategies, input, basis);
  if (!accrual) return null;
  const today = input.today;
  const setAside = bufferBetween(accrual, accrual.start, today);
  const saved = today >= accrual.start
    ? netOut(input.transactions, SAVINGS_CATEGORIES, accrual.start, today) + movedBetween(goalMoves(goal, strategies, input), accrual.start, today)
    : 0;
  const covered = handled.reduce((s, h) => s + Math.max(0, h.covered), 0);
  const history = irregularHistory(input);
  return {
    monthly: accrual.monthly,
    basis: history ? bufferBasis(history, accrual.monthly) : `${formatCad(accrual.monthly)}/mo set aside for surprises`,
    balance: money(Math.max(0, Math.min(setAside, Math.max(0, saved)) - covered)),
  };
}

/**
 * The plan's buffer, its recent surprises (handled ones carry what they took from the buffer) and, when the
 * newest unhandled surprise puts the plan behind or would use over half the buffer, the ways to bend it.
 */
export function planSurprises(
  goal: Goal, strategies: Strategy[], input: EngineInput, features: Features, signals: TrendSignal[], today: string,
  basis: PlanBasis | null = null, handled: HandledSurprise[] = [], avoidCategories: TxCategory[] = [],
): PlanSurprises {
  const scoped = { ...input, today };
  const progress = goalProgress(goal, strategies, scoped, features, basis);
  const buffer = bufferNow(goal, strategies, scoped, basis, handled);
  const since = surprisesSince(progress.planStart);
  const byKey = new Map(handled.map((h) => [h.key, h]));
  const detected = detectSurprises(goal, strategies, scoped, since, features);
  const seen = new Set(detected.map((e) => surpriseKey(e)));
  const all: SurpriseEvent[] = [
    ...detected.map((e) => {
      const h = byKey.get(surpriseKey(e));
      if (!h) return e;
      const covered = money(Math.min(e.amount, Math.max(0, h.covered)));
      return { ...e, coveredByBuffer: covered, uncovered: money(e.amount - covered) };
    }),
    // Handled surprises no longer detected (e.g. the transaction was edited) still show in the history.
    ...handled.filter((h) => !seen.has(h.key) && h.surprise.date >= since).map((h) => h.surprise),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);

  let bend: PlanBend | null = null;
  const open = all.find((e) => !byKey.has(surpriseKey(e)) && withinDays(e.date, today, BEND_RECENT_DAYS));
  if (open && basis !== null && goal.status === 'active') {
    const delay = shortfallAtStart(goal, scoped, basis) !== null ? STEP_TWO_DELAY_MONTHS : 0;
    const elapsed = Math.max(0, monthsBetween(progress.planStart, today) - delay);
    const slack = Math.max(0, progress.current - progress.startAmount - progress.plannedMonthly * elapsed);
    const balance = buffer?.balance ?? 0;
    const behind = open.amount > slack + 0.005;
    const heavy = balance > 0 && Math.min(open.amount, balance) > balance * BEND_BUFFER_SHARE;
    if (behind || heavy) {
      const constraints: PlanConstraints = { maxMonthly: null, targetDate: null, avoidCategories, noCuts: false, preferTemplates: [] };
      const linked = linkedTo(goal, strategies);
      const candidate = bendPlan(goal, strategies, open, buffer, scoped, features, signals, today, {
        plannedMonthly: progress.plannedMonthly,
        monthlyTotal: progress.plannedMonthly + (buffer?.monthly ?? 0),
        slack,
        current: progress.current,
        trimCandidates: capCandidates(features, signals, constraints, true),
        cappedCategories: linked.filter((s) => s.template === 'category_cap' && s.status === 'active' && s.category !== null)
          .map((s) => s.category as TxCategory),
      });
      bend = candidate.options.length > 0 ? candidate : null;
    }
  }
  return { buffer, surprises: all.slice(0, MAX_SURPRISES), bend };
}
