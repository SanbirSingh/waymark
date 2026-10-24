// Goal plans: 2–3 deterministic options (Steady / Balanced / Faster, or Slower when the date is out of
// reach) sized from the user's real left-over money and spending trends. Scout only words the reply.
//
// Sizing (reviewable thresholds):
// - Savings transfers use a share of the observed monthly left-over (income − spending; transfers to
//   savings count as left-over): Steady/Slower 30%, Balanced 50%, Faster 80%, rounded down to $10.
// - A cap is offered only on a "want" category that is not avoided and is either rising (bad-direction
//   trend signal, or features trend ≥ 10%) or above 8% of income. A rising category is capped near its
//   pre-rise level, otherwise trimmed 20%; never below 60% of today's spend. The money it frees is swept
//   to the goal at month-end.
// - "max $X a month" limits the money going to the goal per month (transfers + swept cap money).
// - Left-over ≤ 0 → two-phase plan (decided Oct 23, 2026). Step 1: caps close the monthly shortfall.
//   Step 2: what the caps free beyond the shortfall (plus the option's own savings sizing, which with
//   nothing left over is only the extras such as round-ups) goes to the goal. So
//   phaseOne = { shortfall: max(0, −leftOver), freesPerMonth: Σ cap.freed, closesGap: frees ≥ shortfall,
//   step2Monthly: towardGoal(shape) }, and monthlyTotal = step2Monthly. A share of the post-cap surplus
//   is NOT added on top — it is the same money that is already swept to the goal.
//   Caps take effect from the next full month, so Step 2 starts STEP_TWO_DELAY_MONTHS later: the finish
//   date and the projection are shifted by it (debt goals: the amortization projection starts the extra
//   payment after the delay and its payoff month IS the finish date — one computation for the chart, the
//   finish, the why and the reply). If even these caps can't close the gap the option is still offered
//   (closesGap false, finishDate null, fit 'too_much' "Doesn't close the gap yet", and a FLAT projection:
//   nothing reaches the goal or the debt while spending stays above income) and its "why" says so.
//   No cap possible (no flexible spending, or "no cuts") → no options.
// - Debt goals: extra payments on the highest-rate debt (avalanche), finish from amortization.
// - Ordering (Oct 24, 2026 QA fix): after "max $X a month" the options are sorted by money toward the goal
//   per month (two-phase: then by money freed), options that collapse to about the same amount (within
//   max($10, 5%); two-phase: same amount AND same money freed) are merged keeping the higher amount, and
//   labels are given by rank: 3 → Steady/Balanced/Faster, 2 → Steady/Balanced, 1 → Balanced (Steady →
//   Slower when the date is out of reach). So a lower label never has a higher amount or a later finish.
//   The recommendation is never dominated: if another monthly option asks the same or less per month AND
//   finishes earlier, it moves there ('Use savings' is a one-time move, not part of this comparison).
// - Starting point: only an emergency fund counts money already set aside (it IS the cushion). Every
//   other goal starts at $0 — progress is money added after the plan starts (Oct 23, 2026 fix: Mei's
//   trip was "reached" instantly from $27k she already had).
// - "Use savings" (label 'Use savings', listed first): when savings + TFSA beyond the emergency target
//   already cover a non-emergency, non-debt goal, offer a one-time guided move of the target amount
//   (`useSavings`, finish today). Source: a savings or TFSA account holding the whole amount (plain
//   savings preferred — no contribution-room effects — then the bigger balance). Destination: where the
//   goal's money belongs — home → FHSA, investing → TFSA (from savings) or RRSP, anything you spend
//   (trip, purchase, …) → chequing, the account you pay from. No fitting destination → no option. Never
//   from a debt, never into a mortgage, from ≠ to. It is recommended only when the user asked to use
//   money they already have (constraints.preferTemplates includes 'move_idle_cash') or when it is the
//   only option; otherwise the monthly options keep the recommendation.
// - Surprise buffer (Oct 24, 2026, "plans that bend, not break"; sizing in surprises.ts): each monthly option of a
//   savings goal reserves `surpriseBuffer` out of its monthly set-aside. monthlyTotal stays what leaves the user
//   each month (components and transfers are unchanged); the GOAL portion is monthlyTotal − buffer, and the finish
//   date and projection use that goal portion. Shown as ONE why row (no extra component): "Goal + surprise buffer
//   · $270 + $180/mo" (two-phase: "Then goal + buffer"); when the value would not fit, "Per month" + "Surprise
//   buffer" rows. The buffer is capped at 25% of the money available (left-over; for two-phase plans the Step 2
//   money — the buffer only starts in Step 2) and 40% of monthlyTotal. Null when: no irregular-cost history,
//   nothing available, a debt goal (extra payments go straight to the debt, so there is no pot to hold it), an
//   emergency fund (the goal IS the buffer), or the one-time "Use savings" option. On accept the goal stores
//   plan_monthly = goal portion and buffer_monthly (see services/plans.ts, planTracking.ts).
// - Horizon (Oct 24, 2026 fix): finish dates, meetsTargetDate and the chart look as far as the goal's
//   date needs — `goalHorizonMonths` in projection.ts: max(36, months to the target date + 3), capped at
//   60. Before, everything stopped at 36 months, so a 4-year goal had no finish and read as "behind". A
//   finish beyond the horizon is null (Finish "After Oct 2030", or "Not in N years" with no date); beyond
//   60 months it is never invented. Known limit: a date more than ~57 months out is judged against the
//   60-month cap, so a plan finishing between month 60 and that date reads as not meeting it.
import type { PlanComponent, PlanConstraints, PlanGoalDraft, PlanOption, PlanPhaseOne } from '../../shared/plans.ts';
import type { FitCheck, Projection, SeriesPoint, TrendSignal } from '../../shared/insights.ts';
import type { MoveProposal } from '../../shared/accounts.ts';
import type { StrategyStep } from '../../shared/insights.ts';
import type { Account, Features, GoalKind, StrategyTemplateId, Transaction, TxCategory, WhyRow } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import * as W from './why.ts';
import { addMonths, fullMonthsBefore, monthKey, monthsBetween } from './dates.ts';
import { emergencyTargetAmount, monthlySurplus } from './features.ts';
import { clamp, formatCad, round, roundDownTo, roundUpTo } from './format.ts';
import { CATEGORY_LABEL, isWantCategory } from './labels.ts';
import {
  avalancheTarget, fitCheck, goalHorizonMonths, horizonYears, LOW_CASE_SHARE, MAX_HORIZON_MONTHS, MIN_HORIZON_MONTHS, projectPlan,
} from './projection.ts';
import { MAX_STEP_CHARS, strategySteps } from './steps.ts';
import { trendForCategory } from './trends.ts';
import { bufferSize, irregularHistory, type IrregularHistory } from './surprises.ts';

/** Share of the monthly left-over each option puts toward the goal. */
export const PLAN_SHARES = { Slower: 0.3, Steady: 0.3, Balanced: 0.5, Faster: 0.8 } as const;
const MIN_MONTHLY = 10;
const MAX_COMPONENTS = 3;
/** Cap candidates: a want category above 8% of income, or rising ≥ 10% (features) / a bad-direction trend. */
const CAP_INCOME_SHARE = 0.08;
const CAP_RISE_PCT = 10;
const CAP_MIN_MONTHLY = 30;
const CAP_FLOOR_SHARE = 0.6;
const CAP_TRIM_SHARE = 0.8;
const MIN_FREED = 10;
/** Round-ups: about 50¢ per card purchase (estimate from the last 3 full months). */
const ROUND_UP_PER_PURCHASE = 0.5;
/** When options collapse to one (e.g. tight max), a second one at 60% of it. */
const FALLBACK_SLOWER_SHARE = 0.6;
/** Options within max($10, 5%) of each other per month are "the same amount" and get merged. */
const NEAR_SAME_DOLLARS = 10;
const NEAR_SAME_SHARE = 0.05;
/** Two-phase plans: caps take effect from the next full month, so Step 2 saving starts one month later. */
export const STEP_TWO_DELAY_MONTHS = 1;

const SAVINGS_KIND_TEMPLATE: Record<GoalKind, StrategyTemplateId> = {
  emergency_fund: 'auto_transfer_payday', save_for_home: 'fhsa_contribution', pay_off_debt: 'debt_avalanche',
  cut_spending: 'auto_transfer_payday', big_purchase: 'auto_transfer_payday', start_investing: 'auto_transfer_payday',
  get_organized: 'auto_transfer_payday',
};
const MAIN_TEMPLATES: readonly StrategyTemplateId[] = ['auto_transfer_payday', 'fhsa_contribution'];

export interface CapCandidate {
  category: TxCategory;
  monthly: number;
  cap: number;
  freed: number;
  rising: boolean;
}

/** What the options are built from (also used by the service for the reply facts). */
export interface PlanOptionsContext {
  leftOver: number;
  target: number | null;
  startAmount: number;
  remaining: number | null;
  targetDate: string | null;
  isDebt: boolean;
  debt: Account | null;
  maxMonthly: number | null;
  /** How far finish dates and projections look: goalHorizonMonths(today, targetDate), 36–60. */
  horizonMonths: number;
}

function money(n: number): number {
  return round(Number.isFinite(n) ? n : 0, 2);
}

// ---------------------------------------------------------------------------
// Starting point
// ---------------------------------------------------------------------------

/**
 * Money already counted toward the goal when the plan starts: an emergency fund IS the cushion; every
 * other goal starts at $0 (progress = money added after the plan starts). Money already beyond the
 * cushion is offered separately as the "Use savings" option instead of being counted silently.
 */
export function alreadySaved(kind: GoalKind, _input: EngineInput, f: Features): number {
  return kind === 'emergency_fund' ? money(Math.max(0, f.cushionBalance)) : 0;
}

/** Savings + TFSA beyond the emergency target: money a goal could use right away. */
export function savingsBeyondCushion(f: Features): number {
  return money(Math.max(0, f.cushionBalance - emergencyTargetAmount(f)));
}

/** The goal amount: the user's own, else the emergency target / the targeted debt's balance. */
export function planTarget(goal: PlanGoalDraft, input: EngineInput, f: Features): number | null {
  if (goal.targetAmount !== null && goal.targetAmount > 0) return money(goal.targetAmount);
  if (goal.kind === 'emergency_fund') return emergencyTargetAmount(f) > 0 ? emergencyTargetAmount(f) : null;
  if (goal.kind === 'pay_off_debt') return avalancheTarget(input.accounts)?.balance ?? null;
  return null;
}

export function planContext(goal: PlanGoalDraft, constraints: PlanConstraints, input: EngineInput, f: Features): PlanOptionsContext {
  const isDebt = goal.kind === 'pay_off_debt';
  const target = planTarget(goal, input, f);
  const startAmount = alreadySaved(goal.kind, input, f);
  const targetDate = constraints.targetDate ?? goal.targetDate;
  return {
    leftOver: monthlySurplus(f),
    target,
    startAmount,
    remaining: target === null ? null : money(Math.max(0, target - startAmount)),
    targetDate,
    isDebt,
    debt: isDebt ? avalancheTarget(input.accounts) : null,
    maxMonthly: constraints.maxMonthly,
    horizonMonths: goalHorizonMonths(input.today, targetDate),
  };
}

// ---------------------------------------------------------------------------
// Caps
// ---------------------------------------------------------------------------

/** Rising = a bad-direction trend signal for the category, else the features trend ≥ 10%. */
export function isRising(category: TxCategory, f: Features, signals: TrendSignal[]): { rising: boolean; pct: number | null } {
  const signal = trendForCategory(signals, category);
  if (signal && signal.direction !== 'flat' && signal.direction !== signal.goodDirection) {
    return { rising: true, pct: signal.changePct };
  }
  const pct = f.categoryTrendPct[category] ?? null;
  return { rising: pct !== null && pct >= CAP_RISE_PCT, pct };
}

/** Cap level: near the pre-rise level for a rising category, else a 20% trim; never below 60% of today. */
export function capLevel(monthly: number, rising: boolean, risePct: number | null): number {
  const floor = roundUpTo(monthly * CAP_FLOOR_SHARE, 10);
  const preRise = rising && risePct !== null && risePct > 0 ? monthly / (1 + risePct / 100) : monthly * CAP_TRIM_SHARE;
  return Math.max(floor, roundDownTo(preRise, 10));
}

/**
 * Want categories worth capping, biggest money freed first. Normally only rising or big (> 8% of income)
 * ones; with nothing left over (`deficit`) every want ≥ $30 is a candidate (20% trim unless rising).
 */
export function capCandidates(f: Features, signals: TrendSignal[], constraints: PlanConstraints, deficit = false): CapCandidate[] {
  if (constraints.noCuts) return [];
  const out: CapCandidate[] = [];
  for (const [category, raw] of Object.entries(f.categoryMonthly) as [TxCategory, number][]) {
    const monthly = Number.isFinite(raw) ? raw : 0;
    if (!isWantCategory(category) || monthly < CAP_MIN_MONTHLY || constraints.avoidCategories.includes(category)) continue;
    const trend = isRising(category, f, signals);
    const bigShare = f.monthlyIncome > 0 && monthly > f.monthlyIncome * CAP_INCOME_SHARE;
    if (!trend.rising && !bigShare && !deficit) continue;
    const cap = capLevel(monthly, trend.rising, trend.pct);
    const freed = roundDownTo(monthly - cap, 5);
    if (freed < MIN_FREED) continue;
    out.push({ category, monthly: money(monthly), cap, freed, rising: trend.rising });
  }
  return out.sort((a, b) => b.freed - a.freed || a.category.localeCompare(b.category));
}

/** A deeper or lighter version of a cap (still ≥ 60% of today's spend). */
function scaledCap(c: CapCandidate, depth: 'light' | 'normal' | 'deep'): CapCandidate {
  if (depth === 'normal') return c;
  const floor = roundUpTo(c.monthly * CAP_FLOOR_SHARE, 10);
  const cap = depth === 'light'
    ? roundDownTo((c.monthly + c.cap) / 2, 10)
    : Math.max(floor, c.cap - roundUpTo(c.monthly * 0.1, 10));
  const freed = roundDownTo(c.monthly - cap, 5);
  return freed >= MIN_FREED ? { ...c, cap, freed } : c;
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

interface StepContext {
  input: EngineInput;
  debt: Account | null;
}

function component(template: StrategyTemplateId, monthlyAmount: number, ctx: StepContext, cap: CapCandidate | null = null): PlanComponent {
  const amount = cap ? cap.cap : monthlyAmount;
  const steps = strategySteps(template, amount, {
    payPattern: ctx.input.profile.payPattern, category: cap?.category ?? null, debt: ctx.debt,
  });
  return {
    template,
    title: componentTitle(template, amount, cap, steps[0]?.title ?? ''),
    monthlyAmount: money(cap ? cap.freed : monthlyAmount),
    category: cap?.category ?? null,
    capAmount: cap ? cap.cap : null,
    steps,
  };
}

function componentTitle(template: StrategyTemplateId, amount: number, cap: CapCandidate | null, firstStep: string): string {
  if (cap) return `Cap ${CATEGORY_LABEL[cap.category]} at ${formatCad(cap.cap)}/month`;
  if (template === 'round_up') return `Round-ups, about ${formatCad(amount)}/month`;
  if (template === 'move_idle_cash') return `Move ${formatCad(amount)} from chequing once`;
  if (template === 'fhsa_contribution') return `Put ${formatCad(amount)}/month in your FHSA`;
  return firstStep;
}

/** About 50¢ per card purchase, from the last 3 full months. */
export function roundUpEstimate(input: EngineInput): number {
  return roundUpFrom(input.transactions, input.today);
}

/** Same estimate from plain transactions (used by Strategy Pulse resizing). */
export function roundUpFrom(transactions: readonly Transaction[], today: string): number {
  const months = new Set(fullMonthsBefore(today, 3));
  const purchases = transactions.filter((t) => t.direction === 'out' && months.has(monthKey(t.date))
    && t.category !== 'transfer_savings' && t.category !== 'investments' && t.category !== 'loan_payment').length;
  return roundDownTo((purchases / 3) * ROUND_UP_PER_PURCHASE, 5);
}

// ---------------------------------------------------------------------------
// Option shapes
// ---------------------------------------------------------------------------

interface Shape {
  label: PlanOption['label'];
  transfer: number;            // monthly savings transfer / extra debt payment
  caps: CapCandidate[];
  roundUp: number;
  idleMove: number;            // one-time move from chequing
}

function mainTemplate(goal: PlanGoalDraft, constraints: PlanConstraints): StrategyTemplateId {
  if (goal.kind === 'pay_off_debt') return 'debt_avalanche';
  const preferred = constraints.preferTemplates.find((t) => MAIN_TEMPLATES.includes(t));
  return preferred ?? SAVINGS_KIND_TEMPLATE[goal.kind];
}

/** Money reaching the goal each month: transfers + round-ups + swept cap money, minus any shortfall. */
function towardGoal(shape: Shape, leftOver: number): number {
  const freed = shape.caps.reduce((s, c) => s + c.freed, 0);
  const shortfall = Math.min(0, leftOver);
  return Math.floor(Math.max(0, shape.transfer + shape.roundUp + freed + shortfall)); // whole dollars
}

/** Applies "max $X a month": trims the transfer first, then round-ups, then caps (largest first). */
function applyMax(shape: Shape, max: number | null, leftOver: number): Shape {
  if (max === null || max <= 0) return shape;
  let s = { ...shape, caps: [...shape.caps] };
  let over = towardGoal(s, leftOver) - max;
  if (over <= 0) return s;
  const cut = Math.min(s.transfer, roundUpTo(over, 10));
  s = { ...s, transfer: Math.max(0, s.transfer - cut) };
  over = towardGoal(s, leftOver) - max;
  if (over > 0) s = { ...s, roundUp: 0 };
  over = towardGoal(s, leftOver) - max;
  while (over > 0 && s.caps.length > 0) {
    const last = s.caps[s.caps.length - 1] as CapCandidate;
    const keepFreed = roundDownTo(last.freed - over, 5);
    if (keepFreed >= MIN_FREED) {
      s.caps[s.caps.length - 1] = { ...last, freed: keepFreed, cap: roundUpTo(last.monthly - keepFreed, 5) };
    } else {
      s.caps.pop();
    }
    over = towardGoal(s, leftOver) - max;
  }
  return s;
}

function baseShape(label: PlanOption['label'], share: number, leftOver: number, caps: CapCandidate[], extras: { roundUp: number; idle: number }): Shape {
  const transfer = leftOver > 0 ? roundDownTo(leftOver * share, 10) : 0;
  return { label, transfer: transfer >= MIN_MONTHLY ? transfer : 0, caps, roundUp: extras.roundUp, idleMove: extras.idle };
}

/** The 3 shapes before constraints: lighter → heavier. Index 0 is Steady (or Slower), 1 Balanced, 2 Faster. */
function shapes(ctx: PlanOptionsContext, candidates: CapCandidate[], extras: { roundUp: number; idle: number }): Shape[] {
  const L = ctx.leftOver;
  const top = candidates[0] ?? null;
  const second = candidates[1] ?? null;
  if (L <= 0) {
    // Free money first: more caps (and deeper ones for Faster); only what's above the shortfall reaches the goal.
    if (!top) return [];
    return [
      baseShape('Steady', 0, L, candidates.length > 1 ? candidates.slice(0, 2) : [scaledCap(top, 'light')], extras),
      baseShape('Balanced', 0, L, candidates.slice(0, MAX_COMPONENTS), extras),
      baseShape('Faster', 0, L, candidates.slice(0, MAX_COMPONENTS).map((c) => scaledCap(c, 'deep')), extras),
    ];
  }
  return [
    baseShape('Steady', PLAN_SHARES.Steady, L, [], extras),
    baseShape('Balanced', PLAN_SHARES.Balanced, L, top ? [top] : [], extras),
    baseShape('Faster', PLAN_SHARES.Faster, L, [top, second].filter((c): c is CapCandidate => c !== null), extras),
  ];
}

// ---------------------------------------------------------------------------
// Finish + projection
// ---------------------------------------------------------------------------

interface Finish {
  months: number | null;     // whole months from today, null = not within the goal horizon
  date: string | null;
}

function savingsFinish(remaining: number | null, monthly: number, oneTime: number, today: string, horizon: number, delay = 0): Finish {
  if (remaining === null) return { months: null, date: null };
  const left = remaining - oneTime;
  if (left <= 0) return { months: 0, date: today };
  if (monthly <= 0) return { months: null, date: null };
  const months = delay + Math.ceil(left / monthly - 1e-9);
  return months <= horizon ? { months, date: addMonths(today, months) } : { months: null, date: null };
}

function series(values: number[]): SeriesPoint[] {
  return values.map((v, month) => ({ month, value: money(v) }));
}

/**
 * Goal projection in the plan's own terms: what's already counted + money toward the goal each month.
 * `delay` = months before the monthly amount starts (two-phase plans: Step 1 first). `maxHorizon` = the
 * goal horizon (36–60 months).
 */
export function planProjection(
  label: string, startAmount: number, target: number | null, monthly: number, oneTime: number, today: string, finishMonths: number | null,
  delay = 0, buffer = 0, maxHorizon = MAX_HORIZON_MONTHS,
): Projection {
  const horizon = clamp(Math.max(MIN_HORIZON_MONTHS, finishMonths ?? (target !== null ? maxHorizon : 0)), MIN_HORIZON_MONTHS, maxHorizon);
  const path = (share: number): number[] => Array.from({ length: horizon + 1 }, (_, m) => {
    const value = startAmount + (m >= 1 ? oneTime * share : 0) + monthly * share * Math.max(0, m - delay);
    return target !== null ? Math.min(target, value) : value;
  });
  const milestones: Projection['milestones'] = [];
  if (target !== null && finishMonths !== null && finishMonths > 0 && finishMonths <= horizon) {
    milestones.push({ month: finishMonths, label: `${formatCad(target)} reached`, value: money(target) });
  }
  return {
    metric: 'goal', label, startDate: today, horizonMonths: horizon,
    baseline: series(Array.from({ length: horizon + 1 }, () => startAmount)),
    withPlan: series(path(1)), withPlanLow: series(path(LOW_CASE_SHARE)),
    target: target !== null ? money(target) : null, milestones,
    assumptions: [
      startAmount > 0 ? `Starting from ${formatCad(startAmount)} already set aside` : 'Starting from $0 toward this goal',
      (delay > 0 ? `Step 1 first: caps close the monthly gap, then ${formatCad(monthly)}/month toward the goal` : `${formatCad(monthly)}/month toward the goal`)
        + (buffer > 0 ? ` (+ ${formatCad(buffer)} surprise buffer)` : ''),
      `Low case: you stick to 70% (${formatCad(monthly * LOW_CASE_SHARE)}/month)`,
    ],
  };
}

/** The payoff month straight from the (already delayed) amortization projection: one computation. */
function debtFinish(projection: Projection, today: string, horizon: number): Finish {
  const paid = projection.milestones.find((m) => m.label === 'Paid off');
  if (!paid || paid.month > horizon) return { months: null, date: null };
  return { months: paid.month, date: addMonths(today, paid.month) };
}

/** Nothing reaches the goal (or the debt) while spending stays above income: a flat line, no milestones. */
function flatProjection(p: Projection, isDebt: boolean): Projection {
  const start = p.withPlan[0]?.value ?? p.baseline[0]?.value ?? 0;
  const flat = p.baseline.map((pt) => ({ month: pt.month, value: start }));
  return {
    ...p, baseline: flat, withPlan: flat, withPlanLow: flat, milestones: [],
    assumptions: [
      p.assumptions[0] ?? (isDebt ? 'Your balance today' : 'Starting from $0 toward this goal'),
      'Even with these caps, spending stays above income',
      isDebt ? 'Nothing extra reaches the debt until the gap closes' : 'Nothing reaches the goal until the gap closes',
    ],
  };
}

// ---------------------------------------------------------------------------
// Why
// ---------------------------------------------------------------------------

function nowRows(ctx: PlanOptionsContext, f: Features, phaseOne: PlanPhaseOne | null): WhyRow[] {
  const rows = [phaseOne ? W.row('Shortfall', W.signedPerMo(-phaseOne.shortfall), phaseOne.shortfall > 0 ? 'negative' : null) : W.leftOver(f)];
  if (ctx.target !== null) rows.push(W.row(ctx.isDebt ? 'Debt to clear' : 'Goal', W.cad(ctx.target)));
  if (!ctx.isDebt) rows.push(W.row('Saved so far', W.cad(ctx.startAmount), ctx.startAmount > 0 ? 'positive' : null));
  return rows;
}

/**
 * The Finish value when nothing is reached within the goal horizon: "After Oct 2030" when the date is
 * inside the horizon (it always is, unless the date is past the 60-month cap), else "Not in N years".
 */
function beyondLabel(ctx: PlanOptionsContext, today: string): string {
  if (ctx.targetDate && monthsBetween(today, ctx.targetDate) < ctx.horizonMonths) return `After ${W.monthYear(ctx.targetDate)}`;
  return `Not in ${horizonYears(ctx.horizonMonths)} years`;
}

function finishRow(finish: Finish, meets: boolean | null, phaseOne: PlanPhaseOne | null, beyond: string): WhyRow {
  const value = finish.date ? W.monthYear(finish.date) : phaseOne && !phaseOne.closesGap ? 'Not yet' : beyond;
  return W.row('Finish', value, meets === false || finish.date === null ? 'caution' : 'positive');
}

/** "Goal + surprise buffer · $270 + $180/mo" (one row), or "Per month" + "Surprise buffer" when it doesn't fit. */
function amountRows(total: number, buffer: number, label: string, tone: WhyRow['tone']): WhyRow[] {
  if (buffer <= 0) return [W.row(label === 'Per month' ? label : 'Toward goal after', W.perMo(total), tone)];
  const split = `${formatCad(total - buffer)} + ${formatCad(buffer)}/mo`;
  if (split.length <= W.VALUE_MAX) return [W.row(label === 'Per month' ? 'Goal + surprise buffer' : 'Then goal + buffer', split, tone)];
  return [W.row(label, W.perMo(total), tone), W.row('Surprise buffer', W.perMo(buffer))];
}

function expectedRows(
  total: number, finish: Finish, meets: boolean | null, caps: CapCandidate[], phaseOne: PlanPhaseOne | null, beyond: string, buffer = 0,
): WhyRow[] {
  if (phaseOne) {
    // Two-phase: Shortfall (now) → Frees up → Toward goal after (goal + buffer) → Finish.
    const amounts = amountRows(total, buffer, 'Toward goal after', total > 0 ? 'positive' : 'caution');
    return [W.row('Frees up', W.signedPerMo(phaseOne.freesPerMonth), 'positive'), ...amounts, finishRow(finish, meets, phaseOne, beyond)]
      .filter((_, i, all) => all.length <= 3 || i !== 2);
  }
  const amounts = amountRows(total, buffer, 'Per month', null);
  const rows = [...amounts, finishRow(finish, meets, null, beyond)];
  const cap = caps[0];
  if (cap) rows.push(W.row(`Cap ${W.categoryName(cap.category).toLowerCase()}`, W.perMo(cap.cap)));
  return rows;
}

function becauseLine(shape: Shape, ctx: PlanOptionsContext, f: Features, meets: boolean | null, unreachable: boolean, phaseOne: PlanPhaseOne | null): string {
  const cap = shape.caps[0];
  if (phaseOne) {
    if (!phaseOne.closesGap) return 'Even these caps leave spending above income, so the goal has to wait.';
    if (towardGoal(shape, ctx.leftOver) <= 0) return 'These caps narrow the gap, but spending would still be above income.';
    return f.monthlySpend > f.monthlyIncome
      ? 'Step 1 frees money with caps to close the gap; Step 2 puts the rest toward this.'
      : 'Nothing is left over yet, so a cap frees money for this first.';
  }
  if (unreachable && shape.label === 'Faster') {
    return ctx.maxMonthly !== null
      ? `Your date needs more than your ${formatCad(ctx.maxMonthly)} a month limit, so this lands later.`
      : 'Your date needs more than 80% of what is left over, so this lands later.';
  }
  if (unreachable && meets === false) return 'A realistic pace that keeps room for surprises.';
  if (cap && cap.rising) return `${W.categoryName(cap.category)} rose lately; capping it near its old level funds this.`;
  if (cap) return `${W.categoryName(cap.category)} is a big share of spending, so a small trim helps.`;
  if (shape.label === 'Steady' || shape.label === 'Slower') return 'Smallest monthly step: takes longer but leaves the most room.';
  if (shape.label === 'Faster') return 'Biggest monthly step: done soonest, with less room for surprises.';
  return 'Uses about half of what is left over, so there is still a buffer.';
}

// ---------------------------------------------------------------------------
// Use savings now (money already beyond the cushion covers the goal)
// ---------------------------------------------------------------------------

interface SavingsMove {
  from: Account;
  to: Account;
  amount: number;
  excess: number;
}

function destinationFor(kind: GoalKind, from: Account, accounts: Account[]): Account | null {
  const first = (type: Account['type']): Account | null =>
    accounts.filter((a) => a.type === type && a.id !== from.id).sort((a, b) => a.id.localeCompare(b.id))[0] ?? null;
  if (kind === 'save_for_home') return first('fhsa');
  if (kind === 'start_investing') return from.type === 'savings' ? first('tfsa') ?? first('rrsp') : first('rrsp');
  return first('chequing');
}

export function useSavingsMove(goal: PlanGoalDraft, ctx: PlanOptionsContext, input: EngineInput, f: Features): SavingsMove | null {
  if (ctx.isDebt || goal.kind === 'emergency_fund' || ctx.target === null || ctx.target <= 0) return null;
  const excess = savingsBeyondCushion(f);
  const amount = money(ctx.target);
  if (excess < amount) return null;
  const from = input.accounts
    .filter((a) => (a.type === 'savings' || a.type === 'tfsa') && a.balance >= amount)
    .sort((a, b) => (a.type === b.type ? 0 : a.type === 'savings' ? -1 : 1) || b.balance - a.balance || a.id.localeCompare(b.id))[0];
  if (!from) return null;
  const to = destinationFor(goal.kind, from, input.accounts);
  if (!to || to.type === 'mortgage' || to.id === from.id) return null;
  return { from, to, amount, excess };
}

function clipStep(title: string): string {
  return title.length <= MAX_STEP_CHARS ? title : `${title.slice(0, MAX_STEP_CHARS - 1)}…`;
}

function clipLabel(label: string): string {
  return label.length <= W.LABEL_MAX ? label : `${label.slice(0, W.LABEL_MAX - 1)}…`;
}

function useSavingsOption(goal: PlanGoalDraft, ctx: PlanOptionsContext, f: Features, move: SavingsMove, today: string): PlanOption {
  const { from, to, amount, excess } = move;
  const steps: StrategyStep[] = [
    { title: clipStep(`Move ${formatCad(amount)} from ${from.name} to ${to.name}`), cadence: 'once' },
    { title: 'Tap Done once the money has moved', cadence: 'once' },
  ];
  const why = W.why(
    [W.row('Beyond your cushion', W.cad(excess), 'positive'), W.row('Goal', W.cad(amount)), W.row(clipLabel(from.name), W.cad(from.balance))],
    [W.row('One-time move', W.cad(amount), 'positive'), W.row('Left beyond cushion', W.cad(excess - amount)), W.row('Finish', 'Today', 'positive')],
    `Uses ${formatCad(amount)} of your ${formatCad(excess)} savings beyond your cushion, in one move.`,
  );
  const base = planProjection(goal.label, ctx.startAmount, ctx.target, 0, amount, today, 0, 0, 0, ctx.horizonMonths);
  const projection: Projection = {
    ...base, withPlanLow: base.withPlan,
    assumptions: [
      `One move of ${formatCad(amount)} from ${from.name}`,
      `Leaves ${formatCad(excess - amount)} beyond your safety cushion`,
      'No monthly amount needed',
    ],
  };
  const proposal: MoveProposal = { fromAccountId: from.id, toAccountId: to.id, amount, repeat: null, why };
  return {
    surpriseBuffer: null,
    id: 'opt-use-savings',
    phaseOne: null,
    useSavings: proposal,
    label: 'Use savings',
    recommended: false,
    components: [{
      template: 'move_idle_cash', title: `Use ${formatCad(amount)} you already have`, monthlyAmount: amount,
      category: null, capAmount: null, steps,
    }],
    monthlyTotal: 0,
    finishDate: today,
    meetsTargetDate: ctx.targetDate ? today <= ctx.targetDate : null,
    projection,
    fit: { ...fitCheck(0, f), note: `One move from the ${formatCad(excess)} beyond your cushion` },
    why,
  };
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function fitFor(shape: Shape, total: number, f: Features, phaseOne: PlanPhaseOne | null): FitCheck {
  if (phaseOne) {
    // Two-phase: the question is whether Step 1 closes the monthly gap, not what a cap costs.
    const base = { monthlyAmount: money(total), monthlyLeftOver: money(monthlySurplus(f)), shareOfLeftOver: null };
    return phaseOne.closesGap
      ? { ...base, verdict: 'fits', note: `Frees ${formatCad(phaseOne.freesPerMonth)}/mo, closing your ${formatCad(phaseOne.shortfall)}/mo gap` }
      : { ...base, verdict: 'too_much', note: `Doesn't close the gap yet: frees ${formatCad(phaseOne.freesPerMonth)} of ${formatCad(phaseOne.shortfall)}/mo` };
  }
  if (shape.transfer > 0) return fitCheck(shape.transfer + shape.roundUp, f);
  const cap = shape.caps[0];
  if (cap) {
    const base = fitCheck(cap.cap, f, { template: 'category_cap', category: cap.category });
    return { ...base, monthlyAmount: money(total) };
  }
  return fitCheck(total, f);
}

/** The option's surprise buffer (see the header): null for debt, emergency funds, or nothing available. */
function optionBuffer(goal: PlanGoalDraft, history: IrregularHistory | null, f: Features, total: number, available: number): PlanOption['surpriseBuffer'] {
  if (goal.kind === 'pay_off_debt' || goal.kind === 'emergency_fund' || total <= 0) return null;
  return bufferSize(history, f, { monthly: total, available });
}

function toOption(
  shape: Shape, goal: PlanGoalDraft, ctx: PlanOptionsContext, input: EngineInput, f: Features, mainT: StrategyTemplateId, unreachable: boolean,
  history: IrregularHistory | null = null,
): PlanOption {
  const steps: StepContext = { input, debt: ctx.debt };
  const components: PlanComponent[] = [];
  if (shape.idleMove > 0) components.push(component('move_idle_cash', shape.idleMove, steps));
  if (shape.transfer > 0) components.push(component(mainT, shape.transfer, steps));
  for (const c of shape.caps) components.push(component('category_cap', c.freed, steps, c));
  if (shape.roundUp > 0) components.push(component('round_up', shape.roundUp, steps));
  const trimmed = components.slice(0, MAX_COMPONENTS);
  const total = towardGoal(shape, ctx.leftOver);
  const today = input.today;
  const phaseOne = phaseOneOf(shape, ctx.leftOver, trimmed, total);
  const delay = phaseOne ? STEP_TWO_DELAY_MONTHS : 0;
  // Two-phase: the buffer only starts in Step 2, from the Step 2 money (never while closing the gap).
  const surpriseBuffer = phaseOne && !phaseOne.closesGap ? null : optionBuffer(goal, history, f, total, phaseOne ? total : ctx.leftOver);
  const bufferMonthly = surpriseBuffer?.monthly ?? 0;
  const goalMonthly = Math.max(0, total - bufferMonthly);

  let projection: Projection;
  let finish: Finish;
  if (ctx.isDebt) {
    projection = projectPlan({
      template: 'debt_avalanche', monthlyAmount: goalMonthly, targetAmount: null, startDate: today, delayMonths: delay,
      maxHorizonMonths: ctx.horizonMonths,
    }, { features: f, accounts: input.accounts, transactions: input.transactions });
    finish = debtFinish(projection, today, ctx.horizonMonths);
  } else {
    finish = savingsFinish(ctx.remaining, goalMonthly, shape.idleMove, today, ctx.horizonMonths, delay);
    projection = planProjection(
      goal.label, ctx.startAmount, ctx.target, goalMonthly, shape.idleMove, today, finish.months, delay, bufferMonthly, ctx.horizonMonths,
    );
  }
  if (phaseOne && !phaseOne.closesGap) {
    finish = { months: null, date: null };
    projection = flatProjection(projection, ctx.isDebt);
  }
  const meets = ctx.targetDate ? finish.date !== null && finish.date <= ctx.targetDate : null;
  return {
    surpriseBuffer,
    id: `opt-${shape.label.toLowerCase()}`,
    phaseOne,
    useSavings: null,
    label: shape.label,
    recommended: false,
    components: trimmed,
    monthlyTotal: total,
    finishDate: finish.date,
    meetsTargetDate: meets,
    projection,
    fit: fitFor(shape, total, f, phaseOne),
    why: W.why(
      nowRows(ctx, f, phaseOne), expectedRows(total, finish, meets, shape.caps, phaseOne, beyondLabel(ctx, today), bufferMonthly),
      becauseLine(shape, ctx, f, meets, unreachable, phaseOne),
    ),
  };
}

/** Step 1 of a two-phase plan (left-over ≤ 0): the caps that close the shortfall; null otherwise. */
function phaseOneOf(shape: Shape, leftOver: number, components: PlanComponent[], step2Monthly: number): PlanPhaseOne | null {
  if (leftOver > 0) return null;
  const shortfall = money(Math.max(0, -leftOver));
  const freesPerMonth = money(shape.caps.reduce((s, c) => s + c.freed, 0));
  return {
    shortfall,
    freesPerMonth,
    components: components.filter((c) => c.template === 'category_cap'),
    closesGap: freesPerMonth >= shortfall,
    step2Monthly: money(step2Monthly),
  };
}

/**
 * The lightest option that meets the date; else Balanced; but never one that puts nothing toward the goal
 * when another option does. `pace` ("slower"/"faster") moves it one step.
 */
function pickRecommended(options: PlanOption[], pace: 'slower' | 'faster' | null): number {
  if (options.length === 0) return -1;
  const balanced = options.findIndex((o) => o.label === 'Balanced');
  const meeting = options.findIndex((o) => o.meetsTargetDate === true);
  let index = meeting >= 0 ? meeting : balanced >= 0 ? balanced : Math.min(1, options.length - 1);
  if ((options[index]?.monthlyTotal ?? 0) <= 0) {
    const moving = options.findIndex((o) => o.monthlyTotal > 0);
    if (moving >= 0) index = moving;
  }
  if (pace === 'slower') index = Math.max(0, index - 1);
  if (pace === 'faster') index = Math.min(options.length - 1, index + 1);
  return index;
}

function freedOf(s: Shape): number {
  return s.caps.reduce((sum, c) => sum + c.freed, 0);
}

function componentCount(s: Shape): number {
  return s.caps.length + (s.transfer > 0 ? 1 : 0) + (s.roundUp > 0 ? 1 : 0) + (s.idleMove > 0 ? 1 : 0);
}

/** Labels by rank (lightest first): 3 → Steady/Balanced/Faster, 2 → Steady/Balanced, 1 → Balanced. */
const RANK_LABELS: Record<number, PlanOption['label'][]> = {
  1: ['Balanced'], 2: ['Steady', 'Balanced'], 3: ['Steady', 'Balanced', 'Faster'],
};

/**
 * Orders options by money toward the goal per month (two-phase: then money freed), merges options that
 * collapse to about the same amount (keeping the higher amount, then the simpler one), drops options that
 * add nothing, adds a Slower one when only one is left, and relabels by rank so labels match the order.
 */
function normalize(list: Shape[], leftOver: number): Shape[] {
  const items = list
    .map((s, index) => ({ s, index, total: towardGoal(s, leftOver), freed: freedOf(s) }))
    .filter((x) => !(x.total <= 0 && x.s.caps.length === 0))
    .sort((a, b) => a.total - b.total || a.freed - b.freed || a.index - b.index);
  const same = (a: { total: number; freed: number }, b: { total: number; freed: number }): boolean => (leftOver > 0
    ? Math.abs(a.total - b.total) < Math.max(NEAR_SAME_DOLLARS, NEAR_SAME_SHARE * Math.max(a.total, b.total))
    : Math.abs(a.total - b.total) < 1 && Math.abs(a.freed - b.freed) < 1);
  const out: typeof items = [];
  for (const x of items) {
    const prev = out[out.length - 1];
    if (prev && same(prev, x)) {
      if (x.total > prev.total || (x.total === prev.total && componentCount(x.s) < componentCount(prev.s))) out[out.length - 1] = x;
      continue;
    }
    out.push(x);
  }
  const shapesOut = out.map((x) => x.s);
  if (shapesOut.length === 1 && leftOver > 0) {
    const only = shapesOut[0] as Shape;
    const slower = roundDownTo(towardGoal(only, leftOver) * FALLBACK_SLOWER_SHARE, 10);
    if (slower >= MIN_MONTHLY) shapesOut.unshift({ label: 'Steady', transfer: slower, caps: [], roundUp: 0, idleMove: only.idleMove });
  }
  const labels = RANK_LABELS[Math.min(3, shapesOut.length)] ?? [];
  return shapesOut.slice(0, 3).map((s, i) => ({ ...s, label: labels[i] ?? s.label }));
}

/** `b` dominates `a`: the same or less per month AND an earlier finish (no finish = never). */
function dominates(b: PlanOption, a: PlanOption): boolean {
  const at = (o: PlanOption): string => o.finishDate ?? '9999-12-31';
  return b.monthlyTotal <= a.monthlyTotal && at(b) < at(a);
}

/** Moves the recommendation off an option another one dominates (to the earliest-finishing dominator). */
function undominated(options: PlanOption[], index: number): number {
  const rec = options[index];
  if (!rec) return index;
  const better = options
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => o.useSavings === null && dominates(o, rec))
    .sort((a, b) => (a.o.finishDate ?? '9999').localeCompare(b.o.finishDate ?? '9999') || a.o.monthlyTotal - b.o.monthlyTotal);
  return better[0]?.i ?? index;
}

/**
 * 2–3 options for a goal, exactly one recommended. `pace` ("make it slower/faster") moves the
 * recommendation one step. Returns [] when nothing can be put toward the goal (no left-over and
 * nothing to cap).
 */
export function buildPlanOptions(
  goal: PlanGoalDraft, constraints: PlanConstraints, input: EngineInput, features: Features, signals: TrendSignal[], today: string,
  pace: 'slower' | 'faster' | null = null,
): PlanOption[] {
  const scoped: EngineInput = { ...input, today };
  const ctx = planContext(goal, constraints, scoped, features);
  const candidates = capCandidates(features, signals, constraints, ctx.leftOver <= 0);
  const mainT = mainTemplate(goal, constraints);
  const extras = {
    roundUp: constraints.preferTemplates.includes('round_up') && !ctx.isDebt ? roundUpEstimate(scoped) : 0,
    idle: constraints.preferTemplates.includes('move_idle_cash') && !ctx.isDebt && ctx.remaining !== null
      ? roundDownTo(Math.min(features.idleChequing, ctx.remaining), 10) : 0,
  };
  let list = shapes(ctx, candidates, extras).map((s) => applyMax(s, constraints.maxMonthly, ctx.leftOver));
  list = normalize(list, ctx.leftOver);
  const history = irregularHistory(scoped);
  let options = list.map((s) => toOption(s, goal, ctx, scoped, features, mainT, false, history));

  // Date out of reach even at the heaviest option → Faster (closest), Balanced, and a Slower one.
  const unreachable = ctx.targetDate !== null && options.length > 0 && options.every((o) => o.meetsTargetDate === false);
  if (unreachable) {
    options = list.map((s) => toOption(s.label === 'Steady' ? { ...s, label: 'Slower' } : s, goal, ctx, scoped, features, mainT, true, history));
  }
  const rec = undominated(options, pickRecommended(options, pace));
  const monthly = options.map((o, i) => ({ ...o, recommended: i === rec }));
  const move = useSavingsMove(goal, ctx, scoped, features);
  if (!move) return monthly;
  const preferred = constraints.preferTemplates.includes('move_idle_cash') || monthly.length === 0;
  const use = { ...useSavingsOption(goal, ctx, features, move, today), recommended: preferred };
  return [use, ...monthly.map((o) => (preferred ? { ...o, recommended: false } : o))];
}
