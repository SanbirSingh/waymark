// Personal projection ("if you try it") and fit check, from the user's own numbers.
// Deterministic: the AI never computes these. Series are by month offset from startDate (0 = now).
//
// Modelling assumptions (reviewable):
// - Savings templates: baseline = today's balance growing by the user's observed monthly transfers to
//   savings (never shrinking). With plan = baseline + the plan amount each month (move_idle_cash: one
//   jump in month 1). Low case = baseline + 70% of the plan amount.
// - Horizon: max(12, months to the target), capped at 36 — or, for goal plans, at the goal horizon
//   (`goalHorizonMonths`: the goal's target date + a 3-month margin, between 36 and 60 months).
// - debt_avalanche: the highest-rate non-mortgage debt, amortized monthly at its rate. Baseline payment =
//   observed payments to that account (3 full months before start) when known, else 3% of the balance
//   (min $10). With plan = baseline + the extra; low case = baseline + 70% of the extra. `delayMonths`
//   (two-phase plans) starts the extra after that many months, so the payoff month in the projection IS the
//   plan's finish (one computation for the chart, the finish date and the reply).
// - Spending above income (left-over ≤ 0): recurring savings templates can't be funded, so the savings
//   projection stays flat at today's balance (no baseline growth, no plan growth) and says so. A one-time
//   move from idle chequing still counts (it doesn't need monthly room).
// - category_cap: money freed = (usual monthly spend in the category − cap) × months; low case 70%.
import type { Account, AccountType, Features, Goal, GoalKind, StrategyTemplateId, Transaction, TxCategory } from '../../shared/types.ts';
import type { FitCheck, Projection, SeriesPoint } from '../../shared/insights.ts';
import { addDays, addMonths, monthsBetween } from './dates.ts';
import { ASSUMED_CARD_RATE } from './finance.ts';
import { emergencyTargetAmount, monthlySurplus, STARTER_BUFFER } from './features.ts';
import { capitalize, clamp, formatCad, formatPct, round, safeDiv } from './format.ts';
import { CATEGORY_LABEL } from './labels.ts';

export const LOW_CASE_SHARE = 0.7;
export const MIN_HORIZON_MONTHS = 12;
export const MAX_HORIZON_MONTHS = 36;
/**
 * Goal horizons follow the goal's target date (Oct 24, 2026 fix: a 4-year down-payment goal read as
 * unreachable and "behind" because plans and predictions stopped at 36 months). The horizon is
 * max(36, whole months to the target date + GOAL_HORIZON_MARGIN_MONTHS), capped at 60. The margin lets a
 * plan that lands a little after the date still show its finish. No date (or a date within ~3 years)
 * keeps 36. A goal that can't be reached within 60 months is reported honestly as not reachable.
 */
export const GOAL_HORIZON_MARGIN_MONTHS = 3;
export const MAX_GOAL_HORIZON_MONTHS = 60;
/** Assumed minimum payment when we haven't seen any payments to the debt. */
export const ASSUMED_MIN_PAYMENT_SHARE = 0.03;
const MIN_PAYMENT_FLOOR = 10;
const FITS_SHARE = 0.5;
const STRETCH_SHARE = 1;

export const SAVINGS_TEMPLATES: readonly StrategyTemplateId[] = [
  'auto_transfer_payday', 'starter_buffer', 'move_idle_cash', 'round_up', 'fhsa_contribution',
];
const CUSHION_GOALS: readonly GoalKind[] = ['emergency_fund', 'save_for_home', 'big_purchase'];
const PAYOFF_DEBTS: readonly AccountType[] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit'];
const DEBT_LABEL: Record<AccountType, string> = {
  chequing: 'Chequing', savings: 'Savings', tfsa: 'TFSA', fhsa: 'FHSA', rrsp: 'RRSP',
  credit_card: 'Credit card', car_loan: 'Car loan', student_loan: 'Student loan',
  line_of_credit: 'Line of credit', mortgage: 'Mortgage',
};

export interface ProjectionInput {
  template: StrategyTemplateId;
  monthlyAmount: number;
  targetAmount: number | null;
  category?: TxCategory | null;
  startDate: string;
  /** debt_avalanche only: months before the extra payment starts (two-phase plans: Step 1 first). */
  delayMonths?: number;
  /** Longest horizon to look at (goal plans pass `goalHorizonMonths`); default 36. */
  maxHorizonMonths?: number;
}

export interface ProjectionContext {
  features: Features;
  accounts: Account[];
  goal?: Goal | null;
  /** Optional: lets debt projections use the payments actually seen for the targeted account. */
  transactions?: Transaction[];
}

export interface FitOptions {
  template?: StrategyTemplateId;
  category?: TxCategory | null;
}

function money(value: number): number {
  return round(Number.isFinite(value) ? value : 0, 2);
}

function finiteNonNeg(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** The goal horizon in months from `from` (see GOAL_HORIZON_MARGIN_MONTHS): 36–60, following the date. */
export function goalHorizonMonths(from: string, targetDate: string | null): number {
  if (!targetDate) return MAX_HORIZON_MONTHS;
  const toDate = Math.ceil(Math.max(0, monthsBetween(from, targetDate)) - 1e-9);
  return clamp(toDate + GOAL_HORIZON_MARGIN_MONTHS, MAX_HORIZON_MONTHS, MAX_GOAL_HORIZON_MONTHS);
}

/** Whole years in a horizon, for "over N years" / "Not in N years" wording (36 → 3, 51 → 4, 60 → 5). */
export function horizonYears(months: number): number {
  return Math.max(1, Math.floor(months / 12));
}

/** Clamps a requested maximum horizon to 36–60 months (default 36). */
function maxHorizon(input: ProjectionInput): number {
  const max = input.maxHorizonMonths;
  return max !== undefined && Number.isFinite(max) ? clamp(Math.round(max), MAX_HORIZON_MONTHS, MAX_GOAL_HORIZON_MONTHS) : MAX_HORIZON_MONTHS;
}

// ---------------------------------------------------------------------------
// Debt helpers (shared with strategyDetail)
// ---------------------------------------------------------------------------

/** Annual rate for payoff math. Unknown rates use the typical card rate (conservative: later payoff). */
export function avalancheRate(account: Account): number {
  return account.interestRate ?? ASSUMED_CARD_RATE;
}

/** The debt an avalanche targets: highest rate first (unknown card rates count as the typical card rate). */
export function avalancheTarget(accounts: Account[]): Account | null {
  const debts = accounts.filter((a) => PAYOFF_DEBTS.includes(a.type) && a.balance > 0);
  const known = (a: Account): number => a.interestRate ?? (a.type === 'credit_card' ? ASSUMED_CARD_RATE : -1);
  debts.sort((a, b) => known(b) - known(a) || b.balance - a.balance || a.id.localeCompare(b.id));
  return debts[0] ?? null;
}

export function debtLabel(type: AccountType): string {
  return DEBT_LABEL[type];
}

/** Average monthly payment to one account over the 3 full months before `startDate`; null if none seen. */
export function observedPayment(transactions: Transaction[], accountId: string, startDate: string): number | null {
  const from = addMonths(startDate, -3);
  const to = addDays(startDate, -1);
  const paid = transactions
    .filter((t) => t.category === 'loan_payment' && t.accountId === accountId && t.date >= from && t.date <= to)
    .reduce((s, t) => s + (t.direction === 'out' ? t.amount : -t.amount), 0);
  return paid > 0 ? paid / 3 : null;
}

interface Amortized {
  series: number[];        // balance at month 0..horizon
  paidOffMonth: number | null;
}

/** `payment` is the monthly payment, or a function of the month (1-based) for payments that change. */
function amortize(balance: number, ratePct: number, payment: number | ((month: number) => number), horizon: number): Amortized {
  const r = finiteNonNeg(ratePct) / 1200;
  const series = [balance];
  let bal = balance;
  let paidOffMonth: number | null = bal <= 0 ? 0 : null;
  for (let m = 1; m <= horizon; m++) {
    bal = Math.max(0, bal * (1 + r) - (typeof payment === 'number' ? payment : payment(m)));
    if (bal < 0.005) bal = 0;
    if (bal === 0 && paidOffMonth === null) paidOffMonth = m;
    series.push(bal);
  }
  return { series, paidOffMonth };
}

/** First month (≤ limit) at which a fixed payment clears the balance; null if it never does. */
function monthsToClear(balance: number, ratePct: number, payment: number | ((month: number) => number), limit: number): number | null {
  return amortize(balance, ratePct, payment, limit).paidOffMonth;
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function toSeries(values: number[]): SeriesPoint[] {
  return values.map((v, month) => ({ month, value: money(v) }));
}

/**
 * max(12, months to reach the target with the plan), capped at `max` (36, or the goal horizon up to 60).
 * A target that isn't reached within `max` months shows the full `max`. An explicit horizon wins (1–120).
 */
function horizonFor(monthsToTarget: number | null, hasTarget: boolean, override: number | undefined, max = MAX_HORIZON_MONTHS): number {
  if (override !== undefined && Number.isFinite(override)) return clamp(Math.round(override), 1, 120);
  const wanted = monthsToTarget ?? (hasTarget ? max : 0);
  return clamp(Math.max(MIN_HORIZON_MONTHS, wanted), MIN_HORIZON_MONTHS, max);
}

/** First month where a non-decreasing series reaches `level`, if it wasn't already there at month 0. */
function crossing(values: number[], level: number): number | null {
  if (!(level > 0) || (values[0] ?? 0) >= level) return null;
  const i = values.findIndex((v) => v >= level - 0.005);
  return i > 0 ? i : null;
}

interface SavingsShape {
  metric: Projection['metric'];
  label: string;
  start: number;
  growth: number;          // observed monthly savings (baseline)
  target: number | null;
  isFhsa: boolean;
}

function savingsShape(input: ProjectionInput, ctx: ProjectionContext): SavingsShape {
  const f = ctx.features;
  const extra = input.targetAmount !== null && Number.isFinite(input.targetAmount) ? Math.max(0, input.targetAmount) : null;
  if (input.template === 'fhsa_contribution') {
    const start = ctx.accounts.filter((a) => a.type === 'fhsa').reduce((s, a) => s + finiteNonNeg(a.balance), 0);
    const homeGoal = ctx.goal && ctx.goal.kind === 'save_for_home' && ctx.goal.targetAmount ? ctx.goal.targetAmount : null;
    return {
      metric: 'goal', label: 'FHSA balance', start, growth: 0,
      target: homeGoal ?? (extra !== null ? start + extra : null), isFhsa: true,
    };
  }
  const start = finiteNonNeg(f.cushionBalance);
  const growth = finiteNonNeg(f.categoryMonthly.transfer_savings ?? 0);
  const goal = ctx.goal && CUSHION_GOALS.includes(ctx.goal.kind) && ctx.goal.targetAmount && ctx.goal.targetAmount > 0
    ? ctx.goal : null;
  if (goal) return { metric: 'goal', label: capitalize(goal.label), start, growth, target: goal.targetAmount, isFhsa: false };
  let target: number | null = extra !== null && extra > 0 ? start + extra : null;
  if (input.template === 'starter_buffer' && target === null) target = STARTER_BUFFER;
  if (target === null && emergencyTargetAmount(f) > start) target = emergencyTargetAmount(f);
  return { metric: 'cushion', label: 'Safety cushion', start, growth, target, isFhsa: false };
}

function savingsProjection(input: ProjectionInput, ctx: ProjectionContext, horizonOverride: number | undefined): Projection {
  const f = ctx.features;
  const shape = savingsShape(input, ctx);
  const oneTime = input.template === 'move_idle_cash';
  // Spending above income: no monthly room, so neither the baseline nor a recurring plan can grow savings.
  const noRoom = monthlySurplus(f) <= 0 && !oneTime;
  const s = noRoom ? { ...shape, growth: 0 } : shape;
  const amount = noRoom ? 0 : finiteNonNeg(input.monthlyAmount);
  const path = (share: number, months: number): number[] => Array.from({ length: months + 1 }, (_, m) => {
    const planned = oneTime ? (m >= 1 ? amount * share : 0) : amount * share * m;
    return s.start + s.growth * m + planned;
  });

  const max = maxHorizon(input);
  const probe = path(1, max);
  const toTarget = s.target !== null ? crossing(probe, s.target) : null;
  const horizon = horizonFor(toTarget, s.target !== null && s.target > s.start, horizonOverride, max);
  const baseline = path(0, horizon);
  const withPlan = path(1, horizon);
  const withPlanLow = path(LOW_CASE_SHARE, horizon);

  const levels: { label: string; value: number }[] = [];
  if (!s.isFhsa) {
    levels.push({ label: `${formatCad(STARTER_BUFFER)} starter buffer`, value: STARTER_BUFFER });
    if (f.monthlyEssentials > 0) {
      levels.push({ label: '1 month of essentials', value: f.monthlyEssentials });
      levels.push({ label: `${f.emergencyTargetMonths} months of essentials`, value: emergencyTargetAmount(f) });
    }
  }
  if (s.target !== null) levels.push({ label: s.metric === 'goal' ? `${s.label} reached` : 'Target reached', value: s.target });

  const milestones: Projection['milestones'] = [];
  for (const level of levels) {
    const month = crossing(withPlan, level.value);
    if (month === null || month > horizon) continue;
    if (milestones.some((ms) => Math.abs(ms.value - level.value) < 1)) continue;
    milestones.push({ month, label: level.label, value: money(level.value) });
  }
  milestones.sort((a, b) => a.month - b.month || a.value - b.value);

  const startLine = s.isFhsa ? `Starting from ${formatCad(s.start)} in your FHSA` : `Starting from your ${formatCad(s.start)} cushion`;
  const assumptions = noRoom ? [
    startLine,
    "Spending is above income, so savings can't grow yet",
    'Free up money first (a spending cap), then start saving',
  ] : [
    startLine,
    s.isFhsa
      ? 'Assumes nothing else goes into your FHSA'
      : s.growth > 0 ? `Based on your usual ${formatCad(s.growth)}/month to savings` : 'No regular savings seen yet, so baseline stays flat',
    oneTime ? `Moves ${formatCad(amount)} once, low case ${formatCad(amount * LOW_CASE_SHARE)}` : `Low case: you stick to 70% (${formatCad(amount * LOW_CASE_SHARE)}/month)`,
  ];

  return {
    metric: s.metric, label: s.label, startDate: input.startDate, horizonMonths: horizon,
    baseline: toSeries(baseline), withPlan: toSeries(withPlan), withPlanLow: toSeries(withPlanLow),
    target: s.target !== null ? money(s.target) : null, milestones, assumptions,
  };
}

function debtProjection(input: ProjectionInput, ctx: ProjectionContext, horizonOverride: number | undefined): Projection {
  const account = avalancheTarget(ctx.accounts);
  const extra = finiteNonNeg(input.monthlyAmount);
  const balance = account ? finiteNonNeg(account.balance) : finiteNonNeg(ctx.features.highInterestDebt || ctx.features.totalDebt);
  const rate = account ? avalancheRate(account) : ASSUMED_CARD_RATE;
  const label = account ? (account.type === 'credit_card' ? 'Card balance' : `${debtLabel(account.type)} balance`) : 'Debt balance';
  const delay = Math.max(0, Math.round(input.delayMonths ?? 0));
  const nonMortgageDebts = ctx.accounts.filter((a) => PAYOFF_DEBTS.includes(a.type) && a.balance > 0);

  let payment: number | null = account && ctx.transactions ? observedPayment(ctx.transactions, account.id, input.startDate) : null;
  let paymentSource = 'seen in your last 3 months';
  if (payment === null && nonMortgageDebts.length === 1 && (ctx.features.categoryMonthly.loan_payment ?? 0) > 0) {
    payment = ctx.features.categoryMonthly.loan_payment ?? null;
    paymentSource = 'your usual loan payment';
  }
  if (payment === null) {
    payment = balance > 0 ? Math.max(MIN_PAYMENT_FLOOR, balance * ASSUMED_MIN_PAYMENT_SHARE) : 0;
    paymentSource = 'assumed 3% minimum';
  }
  payment = round(payment, 2);

  const base = payment;
  const withExtra = (share: number): ((m: number) => number) => (m: number): number => base + (m > delay ? extra * share : 0);
  const max = maxHorizon(input);
  const toTarget = monthsToClear(balance, rate, withExtra(1), max);
  const horizon = horizonFor(toTarget, balance > 0, horizonOverride, max);
  const baseline = amortize(balance, rate, base, horizon);
  const withPlan = amortize(balance, rate, withExtra(1), horizon);
  const withPlanLow = amortize(balance, rate, withExtra(LOW_CASE_SHARE), horizon);

  const milestones: Projection['milestones'] = [];
  if (withPlan.paidOffMonth !== null && withPlan.paidOffMonth > 0) {
    milestones.push({ month: withPlan.paidOffMonth, label: 'Paid off', value: 0 });
  }
  const interest = (balance * rate) / 1200;
  const third = payment <= interest && balance > 0
    ? `At ${formatCad(payment)}/month alone it never clears`
    : `Low case: 70% of the extra (${formatCad(extra * LOW_CASE_SHARE)}/month)`;

  return {
    metric: 'debt', label, startDate: input.startDate, horizonMonths: horizon,
    baseline: toSeries(baseline.series), withPlan: toSeries(withPlan.series), withPlanLow: toSeries(withPlanLow.series),
    target: 0, milestones,
    assumptions: [
      `${formatCad(balance)} at ${formatPct(rate, 2)} interest${account && account.interestRate === null ? ' (typical rate)' : ''}`,
      `Current payment ${formatCad(payment)}/month (${paymentSource})`,
      third,
    ],
  };
}

function capProjection(input: ProjectionInput, ctx: ProjectionContext, horizonOverride: number | undefined): Projection {
  const cap = finiteNonNeg(input.monthlyAmount);
  const category = input.category ?? null;
  const usual = category ? finiteNonNeg(ctx.features.categoryMonthly[category] ?? 0) : 0;
  const freed = Math.max(0, usual - cap);
  const target = input.targetAmount !== null && Number.isFinite(input.targetAmount) && input.targetAmount > 0 ? input.targetAmount : null;
  const toTarget = target !== null && freed > 0 ? Math.ceil(target / freed - 1e-9) : null;
  const horizon = horizonFor(toTarget, target !== null, horizonOverride, maxHorizon(input));
  const line = (perMonth: number): number[] => Array.from({ length: horizon + 1 }, (_, m) => perMonth * m);
  const withPlan = line(freed);

  const milestones: Projection['milestones'] = [];
  const bufferMonth = crossing(withPlan, STARTER_BUFFER);
  if (bufferMonth !== null) milestones.push({ month: bufferMonth, label: `${formatCad(STARTER_BUFFER)} freed up`, value: STARTER_BUFFER });
  if (target !== null && Math.abs(target - STARTER_BUFFER) >= 1) {
    const month = crossing(withPlan, target);
    if (month !== null) milestones.push({ month, label: 'Target reached', value: money(target) });
  }
  milestones.sort((a, b) => a.month - b.month);

  const label = category ? CATEGORY_LABEL[category] : 'this category';
  return {
    metric: 'freed_cash', label: 'Money freed up', startDate: input.startDate, horizonMonths: horizon,
    baseline: toSeries(line(0)), withPlan: toSeries(withPlan), withPlanLow: toSeries(line(freed * LOW_CASE_SHARE)),
    target: target !== null ? money(target) : null, milestones,
    assumptions: [
      usual > 0 ? `Your usual ${formatCad(usual)}/month on ${label}` : `No ${label} spending seen yet`,
      freed > 0 ? `A ${formatCad(cap)} cap frees ${formatCad(freed)}/month` : `You already spend under ${formatCad(cap)}`,
      'Low case: you keep 70% of the savings',
    ],
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function projectPlan(input: ProjectionInput, ctx: ProjectionContext, horizonMonths?: number): Projection {
  if (input.template === 'debt_avalanche') return debtProjection(input, ctx, horizonMonths);
  if (input.template === 'category_cap') return capProjection(input, ctx, horizonMonths);
  return savingsProjection(input, ctx, horizonMonths); // every other template is in SAVINGS_TEMPLATES
}

/**
 * Does the amount fit the user's usual left-over (income − spending, transfers to savings count as left-over)?
 * fits ≤ 50%, stretch ≤ 100%, too_much above that or when nothing is left over.
 * A category cap costs nothing (it frees money), so it always fits. A one-time idle-cash move is judged
 * against idle chequing first.
 */
export function fitCheck(monthlyAmount: number, features: Features, opts: FitOptions = {}): FitCheck {
  const amount = money(finiteNonNeg(monthlyAmount));
  const leftOver = monthlySurplus(features);
  const share = leftOver > 0 ? round(safeDiv(amount, leftOver), 3) : null;
  const base = { monthlyAmount: amount, monthlyLeftOver: money(leftOver), shareOfLeftOver: share };

  if (opts.template === 'category_cap') {
    const usual = opts.category ? finiteNonNeg(features.categoryMonthly[opts.category] ?? 0) : 0;
    const freed = Math.max(0, usual - amount);
    return {
      ...base, verdict: 'fits', shareOfLeftOver: leftOver > 0 ? 0 : null,
      note: freed > 0 ? `Frees about ${formatCad(freed)} a month instead of costing you` : "A cap doesn't cost anything extra",
    };
  }
  if (opts.template === 'move_idle_cash' && features.idleChequing > 0) {
    const idle = features.idleChequing;
    if (amount <= idle) return { ...base, verdict: 'fits', note: `Comes from ${formatCad(idle)} sitting idle in chequing` };
    if (leftOver > 0 && amount <= idle + leftOver) return { ...base, verdict: 'stretch', note: `More than the ${formatCad(idle)} idle in chequing` };
    return { ...base, verdict: 'too_much', note: `Well above the ${formatCad(idle)} idle in chequing` };
  }
  if (amount <= 0) return { ...base, verdict: 'fits', note: 'Nothing to set aside' };
  if (share === null) {
    return {
      ...base, verdict: 'too_much',
      note: leftOver < 0 ? 'Spending is above income, so free up room first' : 'Spending matches income now, so free up room first',
    };
  }
  const pct = formatPct(share * 100);
  if (share <= FITS_SHARE) return { ...base, verdict: 'fits', note: `Uses ${pct} of your usual ${formatCad(leftOver)} left over` };
  if (share <= STRETCH_SHARE) return { ...base, verdict: 'stretch', note: `Uses ${pct} of your usual ${formatCad(leftOver)} left over` };
  return { ...base, verdict: 'too_much', note: `More than your usual ${formatCad(leftOver)} left over` };
}
