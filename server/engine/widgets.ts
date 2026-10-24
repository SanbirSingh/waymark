import type {
  Account, AccountType, EconomyContextWidget, EmergencyFundWidget, Features, Goal, LifeStage, PeerComparisonWidget,
  SavingsGoalWidget, SpendingInsightWidget, TfsaFhsaWidget, TrackStatus, TxCategory, WidgetKind, WidgetSpec,
} from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import { categoryChangePct } from './trends.ts';
import { daysBetween, localDate, monthsBetween } from './dates.ts';
import { paymentFor, payoffMonths, rateForPayoff } from './finance.ts';
import { benchmarkForAge, cpiForCategory, CPI_FIELDS, priceVsVolumeSentence, type CpiComponent, type CpiField } from './economy.ts';
import {
  balanceOf, emergencyTargetAmount, hasHomeIntent, loanPaymentsByAccount, monthlySurplus, paymentAccountId, primaryActiveGoal,
} from './features.ts';
import { capitalize, clamp, formatCad, formatMonths, formatPct, formatPoints, formatShare, round, roundUpTo, safeDiv } from './format.ts';
import { CATEGORY_LABEL, categoriesForCpi, isDebtCategory, isSavingCategory, isWantCategory } from './labels.ts';
import { FHSA_ANNUAL_LIMIT, RRSP_DOLLAR_LIMIT, TFSA_ANNUAL_LIMIT } from './limits.ts';

const MAX_WIDGETS = 5;
/** Food (restaurants + delivery) above 6% of income, or rising ≥ 15%, makes the user a "heavy" food spender. */
const HEAVY_FOOD_SHARE = 0.06;
const HEAVY_FOOD_TREND = 15;
const RRSP_FOCUS_INCOME = 5000;

type Built = Omit<WidgetSpec, 'priority'>;

/** Base widget priorities per life stage; adjusted by the user's numbers below. */
const STAGE_PRIORITY: Record<LifeStage, Record<WidgetKind, number>> = {
  starting_out:   { emergency_fund: 90, spending_insight: 80, savings_goal: 75, tfsa_fhsa: 60, economy_context: 50, peer_comparison: 40 },
  building:       { savings_goal: 85, emergency_fund: 80, spending_insight: 75, tfsa_fhsa: 60, economy_context: 55, peer_comparison: 50 },
  first_home:     { savings_goal: 90, tfsa_fhsa: 85, emergency_fund: 75, spending_insight: 65, economy_context: 60, peer_comparison: 45 },
  family:         { emergency_fund: 90, spending_insight: 80, savings_goal: 75, economy_context: 60, tfsa_fhsa: 55, peer_comparison: 45 },
  established:    { tfsa_fhsa: 85, savings_goal: 80, peer_comparison: 70, emergency_fund: 60, economy_context: 55, spending_insight: 50 },
  pre_retirement: { tfsa_fhsa: 85, emergency_fund: 80, peer_comparison: 70, economy_context: 60, savings_goal: 55, spending_insight: 50 },
};

function foodMonthly(f: Features): number {
  return (f.categoryMonthly.restaurants ?? 0) + (f.categoryMonthly.food_delivery ?? 0);
}

function isHeavyFood(f: Features): boolean {
  const trend = Math.max(f.categoryTrendPct.restaurants ?? 0, f.categoryTrendPct.food_delivery ?? 0);
  return (f.monthlyIncome > 0 && foodMonthly(f) > f.monthlyIncome * HEAVY_FOOD_SHARE) || (trend >= HEAVY_FOOD_TREND && foodMonthly(f) > 0);
}

// ---------------------------------------------------------------------------
// Emergency fund
// ---------------------------------------------------------------------------

function emergencyWidget(f: Features): Built {
  const targetAmount = emergencyTargetAmount(f);
  const data: EmergencyFundWidget = {
    kind: 'emergency_fund', cushionBalance: f.cushionBalance, cushionMonths: f.cushionMonths,
    targetMonths: f.emergencyTargetMonths, targetAmount, monthlyEssentials: f.monthlyEssentials,
  };
  const headline = f.cushionMonths >= f.emergencyTargetMonths
    ? `Cushion: ${formatMonths(f.cushionMonths)} of essentials, above target`
    : `Cushion: ${formatMonths(f.cushionMonths)} of essentials (target ${f.emergencyTargetMonths})`;
  return { kind: 'emergency_fund', data, headline };
}

// ---------------------------------------------------------------------------
// Savings goal
// ---------------------------------------------------------------------------

function trackStatus(goal: Goal, current: number, target: number, today: string): TrackStatus {
  if (current <= 0) return 'not_started';
  if (current >= target) return 'ahead';
  if (!goal.targetDate) return 'on_track';
  const start = localDate(goal.createdAt);
  const expected = target * clamp(safeDiv(daysBetween(start, today), daysBetween(start, goal.targetDate), 1), 0, 1);
  if (expected <= 0) return 'on_track';
  const ratio = current / expected;
  if (ratio > 1.1) return 'ahead';
  return ratio >= 0.9 ? 'on_track' : 'behind';
}

/**
 * Savings toward a goal never reuses the emergency cushion: for home / big-purchase / investing goals
 * only money beyond the emergency target counts (plus the FHSA for home goals). For emergency_fund
 * goals the cushion IS the goal. So 100% means the goal is covered without touching the safety net.
 */
function savedTowardGoal(goal: Goal, input: EngineInput, f: Features): number {
  if (goal.kind === 'emergency_fund') return f.cushionBalance;
  const beyondCushion = Math.max(0, f.cushionBalance - emergencyTargetAmount(f));
  return goal.kind === 'save_for_home' ? balanceOf(input.accounts, 'fhsa') + beyondCushion : beyondCushion;
}

function savingsGoalView(goal: Goal, input: EngineInput, f: Features): Built | null {
  const target = goal.kind === 'emergency_fund' ? goal.targetAmount ?? emergencyTargetAmount(f) : goal.targetAmount;
  if (!target || target <= 0) return null;
  const saved = savedTowardGoal(goal, input, f);
  const current = Math.min(saved, target);
  const remaining = target - current;
  const monthsLeft = goal.targetDate ? monthsBetween(input.today, goal.targetDate) : 0;
  const monthlyNeeded = goal.targetDate && remaining > 0 ? (monthsLeft > 1 ? roundUpTo(remaining / monthsLeft, 10) : roundUpTo(remaining, 10)) : null;
  const data: SavingsGoalWidget = {
    kind: 'savings_goal', goalLabel: goal.label, current: round(current), target: round(target),
    targetDate: goal.targetDate, monthlyNeeded, status: trackStatus(goal, current, target, input.today),
  };
  const pct = formatShare(clamp(safeDiv(current, target), 0, 1));
  let headline: string;
  if (remaining <= 0) {
    headline = goal.kind === 'emergency_fund' ? `Reached: ${formatCad(saved)} set aside` : 'Covered by savings beyond your safety cushion';
  } else if (monthlyNeeded !== null) {
    headline = `${pct} of ${formatCad(target)}; ${formatCad(monthlyNeeded)}/month keeps pace`;
  } else {
    headline = `${formatCad(current)} of ${formatCad(target)} saved (${pct})`;
  }
  return { kind: 'savings_goal', data, headline };
}

// --- pay_off_debt goals: show what's left and the payoff timeline at today's payment ---

const DEBT_WORDS: [RegExp, AccountType][] = [
  [/\bcar|auto|vehicle/i, 'car_loan'], [/card|visa|mastercard|amex/i, 'credit_card'],
  [/student|osap/i, 'student_loan'], [/line of credit|\bloc\b/i, 'line_of_credit'],
];
const DEBT_LABEL: Partial<Record<AccountType, string>> = {
  car_loan: 'car loan', credit_card: 'credit card', student_loan: 'student loan', line_of_credit: 'line of credit',
};

function goalDebts(goal: Goal, input: EngineInput): { accounts: Account[]; type: AccountType | null } {
  const text = `${goal.label} ${goal.sourceText ?? ''}`;
  const type = DEBT_WORDS.find(([re]) => re.test(text))?.[1] ?? null;
  const debts = input.accounts.filter((a) => a.balance > 0 && a.type !== 'mortgage' && DEBT_LABEL[a.type] !== undefined);
  const matched = type ? debts.filter((a) => a.type === type) : [];
  return matched.length > 0 ? { accounts: matched, type } : { accounts: debts, type: null };
}

/** Blended annual rate for payoff math; null if any loan's rate is unknown (we won't invent a date). */
function blendedRate(accounts: Account[], balance: number): number | null {
  let weighted = 0;
  for (const a of accounts) {
    const rate = rateForPayoff(a);
    if (rate === null) return null;
    weighted += a.balance * rate;
  }
  return safeDiv(weighted, balance);
}

/**
 * For pay_off_debt goals: `current` = paid down since the goal started, `target` = the balance then
 * (or the user's own target), `monthlyNeeded` = payment needed by the target date, else today's payment.
 * Payments are per loan (by the transaction's account), never all debt payments lumped together.
 */
function debtGoalView(goal: Goal, input: EngineInput): Built | null {
  const { accounts, type } = goalDebts(goal, input);
  const balance = accounts.reduce((s, a) => s + a.balance, 0);
  if (balance <= 0) return null;
  const ids = new Set(accounts.map((a) => a.id));
  const perLoan = loanPaymentsByAccount(input);
  const payment = round(accounts.reduce((s, a) => s + (perLoan.get(a.id) ?? 0), 0));
  const since = localDate(goal.createdAt);
  const paid = input.transactions
    .filter((t) => isDebtCategory(t.category) && t.direction === 'out' && t.date >= since && ids.has(paymentAccountId(t, input.accounts) ?? ''))
    .reduce((s, t) => s + t.amount, 0);
  const target = goal.targetAmount ?? balance + paid;
  const current = clamp(target - balance, 0, target);
  const rate = blendedRate(accounts, balance);
  const months = rate !== null ? payoffMonths(balance, rate, payment) : null;
  const monthsLeft = goal.targetDate ? monthsBetween(input.today, goal.targetDate) : null;
  const monthlyNeeded = monthsLeft !== null && rate !== null
    ? roundUpTo(paymentFor(balance, rate, Math.max(1, Math.floor(monthsLeft))), 10)
    : (payment > 0 ? payment : null);
  let status: TrackStatus = payment > 0 ? 'on_track' : 'not_started';
  if (payment > 0 && monthsLeft !== null) status = months !== null && months <= monthsLeft ? 'on_track' : 'behind';
  const name = type ? DEBT_LABEL[type] ?? 'debt' : 'debt';
  let headline = `${formatCad(balance)} left on your ${name}`;
  if (payment > 0 && months !== null) headline = `${formatCad(balance)} left; paid off in about ${months} months at ${formatCad(payment)}/month`;
  else if (payment > 0 && rate !== null) headline = `${formatCad(balance)} left; today's payments barely cover interest`;
  else if (payment > 0) headline = `${formatCad(balance)} left; paying ${formatCad(payment)}/month`;
  const data: SavingsGoalWidget = {
    kind: 'savings_goal', goalLabel: goal.label, current: round(current), target: round(target),
    targetDate: goal.targetDate, monthlyNeeded, status,
  };
  return { kind: 'savings_goal', data, headline };
}

function savingsGoalWidget(input: EngineInput, f: Features): Built | null {
  const goal = primaryActiveGoal(input.goals);
  if (!goal) return null;
  if (goal.kind === 'pay_off_debt') return debtGoalView(goal, input);
  if (goal.kind === 'cut_spending' || goal.kind === 'get_organized') return null;
  return savingsGoalView(goal, input, f);
}

// ---------------------------------------------------------------------------
// Spending insight
// ---------------------------------------------------------------------------

function spendingFocus(f: Features): { category: TxCategory; monthly: number } | null {
  const wants = (Object.entries(f.categoryMonthly) as [TxCategory, number][]).filter(([c, v]) => isWantCategory(c) && v > 0);
  const rising = wants
    .filter(([c]) => (f.categoryTrendPct[c] ?? 0) >= 10)
    .sort((a, b) => (f.categoryTrendPct[b[0]] ?? 0) - (f.categoryTrendPct[a[0]] ?? 0) || a[0].localeCompare(b[0]));
  const pick = rising[0] ?? [...wants].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return pick ? { category: pick[0], monthly: pick[1] } : null;
}

function cpiPct(input: EngineInput, category: TxCategory): number | null {
  return cpiForCategory(input.economy, category)?.pct ?? null;
}

function spendingWidget(input: EngineInput, f: Features, signals?: readonly TrendSignal[]): Built | null {
  const focus = spendingFocus(f);
  if (!focus) return null;
  const trend = categoryChangePct(signals, f, focus.category);
  const top = (Object.entries(f.categoryMonthly) as [TxCategory, number][])
    .filter(([c]) => !isSavingCategory(c))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([category, monthly]) => ({ category, monthly }));
  const data: SpendingInsightWidget = {
    kind: 'spending_insight', category: focus.category, monthlyAvg: focus.monthly, trendPct: trend,
    priceChangePct: cpiPct(input, focus.category), split: f.split, topCategories: top,
  };
  const label = capitalize(CATEGORY_LABEL[focus.category]);
  const headline = trend !== null && trend >= 10
    ? `${label} up ${formatPct(trend)} in 3 months, to ${formatCad(focus.monthly)}/month`
    : `${label} is your top flexible cost: ${formatCad(focus.monthly)}/month`;
  return { kind: 'spending_insight', data, headline };
}

// ---------------------------------------------------------------------------
// TFSA / FHSA / RRSP education
// ---------------------------------------------------------------------------

type AccountFocus = 'tfsa' | 'fhsa' | 'rrsp';

/** FHSA only with a home signal; otherwise TFSA when there's none yet, RRSP for higher incomes / established / 55+. */
export function accountFocus(input: EngineInput, f: Features): AccountFocus {
  const { profile, goals, accounts } = input;
  if (hasHomeIntent(profile, goals, accounts) && !f.hasMortgage && profile.age <= 71) return 'fhsa';
  if (f.lifeStage === 'pre_retirement') return 'rrsp';
  if (!accounts.some((a) => a.type === 'tfsa')) return 'tfsa';
  if (f.lifeStage === 'established' || f.monthlyIncome >= RRSP_FOCUS_INCOME) return 'rrsp';
  return 'tfsa';
}

const ACCOUNT_NOTE: Record<AccountFocus, string> = {
  tfsa: `TFSA room grows by ${formatCad(TFSA_ANNUAL_LIMIT.amount)} in ${TFSA_ANNUAL_LIMIT.year}; unused room carries forward and growth isn't taxed.`,
  fhsa: `An FHSA takes up to ${formatCad(FHSA_ANNUAL_LIMIT.amount)} a year toward a first home: deductible going in, tax-free coming out.`,
  rrsp: `RRSP room is 18% of last year's earned income, up to ${formatCad(RRSP_DOLLAR_LIMIT.amount)} for ${RRSP_DOLLAR_LIMIT.year}; contributions are deductible.`,
};

const ACCOUNT_LIMIT: Record<AccountFocus, number> = {
  tfsa: TFSA_ANNUAL_LIMIT.amount, fhsa: FHSA_ANNUAL_LIMIT.amount, rrsp: RRSP_DOLLAR_LIMIT.amount,
};

function accountWidget(input: EngineInput, f: Features): Built {
  const focus = accountFocus(input, f);
  const hasAccount = input.accounts.some((a) => a.type === focus);
  const balance = hasAccount ? balanceOf(input.accounts, focus) : null;
  const data: TfsaFhsaWidget = { kind: 'tfsa_fhsa', focus, hasAccount, balance, annualLimit: ACCOUNT_LIMIT[focus], note: ACCOUNT_NOTE[focus] };
  const name = focus.toUpperCase();
  const article = focus === 'tfsa' ? 'a' : 'an';
  const headline = hasAccount ? `Your ${name}: ${formatCad(balance ?? 0)}, and how this year's room works` : `How ${article} ${name} could fit your plans`;
  return { kind: 'tfsa_fhsa', data, headline };
}

// ---------------------------------------------------------------------------
// Peer comparison (opt-in, strengths first, like-for-like only)
// ---------------------------------------------------------------------------

/**
 * Only like-for-like comparisons. StatCan medians are per family unit by age of the major income
 * earner, and debt/net-worth medians are dominated by mortgages and homes, so we never compare
 * consumer debt to median debt, and only compare net worth for non-owners (we don't know home value).
 */
function strengths(input: EngineInput, f: Features): string[] {
  const out: string[] = [];
  const age = input.profile.age;
  const holdings = benchmarkForAge(input.holdings ?? [], age);
  const bench = benchmarkForAge(input.benchmarks, age);
  const deposits = balanceOf(input.accounts, 'chequing', 'savings');
  const tfsa = balanceOf(input.accounts, 'tfsa');
  const consumerDebt = balanceOf(input.accounts, 'credit_card', 'car_loan');
  if (holdings?.depositsMedian && deposits >= holdings.depositsMedian) out.push(`Bank savings above the typical ${formatCad(holdings.depositsMedian)} for your age`);
  if (holdings?.tfsaMedian && tfsa >= holdings.tfsaMedian) out.push(`TFSA above the typical ${formatCad(holdings.tfsaMedian)} for holders your age`);
  if (consumerDebt === 0 && holdings?.consumerDebtPctHolding) {
    out.push(`No card or car debt; ${formatPct(holdings.consumerDebtPctHolding)} of households your age carry some`);
  } else if (f.highInterestDebt === 0) {
    out.push('No high-interest debt');
  }
  const savingRate = input.economy?.householdSavingRate ?? null;
  if (savingRate !== null && f.savingsRate * 100 > savingRate) out.push(`You keep ${formatShare(f.savingsRate)} of income vs Canada's ${formatPct(savingRate, 1)} saving rate`);
  if (f.cushionMonths >= f.emergencyTargetMonths) out.push(`Cushion covers ${formatMonths(f.cushionMonths)} of essentials`);
  const owner = input.profile.housing === 'own_mortgage' || input.profile.housing === 'own_outright';
  if (!owner && bench?.medianNetWorth && f.netWorth >= bench.medianNetWorth) out.push(`Net worth above the typical ${formatCad(bench.medianNetWorth)} for your age`);
  return out;
}

/** Next achievable milestone, never a comparison with top performers. */
function nextStep(input: EngineInput, f: Features): string | null {
  if (f.highInterestDebt > 0) return `One step ahead: clearing ${formatCad(f.highInterestDebt)} of high-interest debt`;
  if (f.cushionMonths < f.emergencyTargetMonths) {
    const next = Math.min(f.emergencyTargetMonths, Math.floor(f.cushionMonths) + 1);
    const more = Math.max(0, next * f.monthlyEssentials - f.cushionBalance);
    return `One step ahead: ${formatMonths(next)} of essentials set aside (${formatCad(more)} more)`;
  }
  const holdings = benchmarkForAge(input.holdings ?? [], input.profile.age);
  if (holdings?.tfsaMedian && !input.accounts.some((a) => a.type === 'tfsa')) return 'One step ahead: opening a TFSA for your cushion';
  return null;
}

function peerWidget(input: EngineInput, f: Features): Built | null {
  if (!input.profile.peerComparisonOptIn) return null;
  const bench = benchmarkForAge(input.benchmarks, input.profile.age);
  if (!bench) return null;
  const list = strengths(input, f);
  // No fair, true strength to lead with → no widget rather than filler.
  if (list.length === 0) return null;
  const owner = input.profile.housing === 'own_mortgage' || input.profile.housing === 'own_outright';
  const data: PeerComparisonWidget = {
    kind: 'peer_comparison', ageBand: bench.ageBand, refYear: bench.refYear, userNetWorth: f.netWorth,
    peerMedianNetWorth: owner ? null : bench.medianNetWorth,
    userDebt: round(f.totalDebt + balanceOf(input.accounts, 'mortgage')), peerMedianDebt: null,
    strengths: list, nextStep: nextStep(input, f),
  };
  return { kind: 'peer_comparison', data, headline: list[0] ?? 'How people your age are doing' };
}

// ---------------------------------------------------------------------------
// Economy context: the stat with the strongest personal link
// ---------------------------------------------------------------------------

export interface EconomyPick {
  /** Monthly dollars at stake as a share of monthly income — comparable across stats. */
  score: number;
  label: string;
  value: number;
  unit: '%' | 'pp';
  personalLink: string;
  headline: string;
}

interface PriceStat {
  link: CpiComponent;
  categories: TxCategory[];
  field: CpiField;
  name: string;
  /** Rent CPI mostly reaches existing tenants at renewal, so it counts half. */
  weight: number;
}

/**
 * One price stat per CPI component, with the categories the taxonomy links to it. Mortgage payments
 * are left out of "shelter": a mortgage payment doesn't move with CPI until renewal.
 */
const PRICE_STATS: PriceStat[] = (Object.keys(CPI_FIELDS) as CpiComponent[]).map((link) => ({
  link,
  categories: categoriesForCpi(link).filter((c) => c !== 'mortgage'),
  field: CPI_FIELDS[link].field,
  name: CPI_FIELDS[link].label,
  weight: link === 'rent' ? 0.5 : 1,
}));
/** Policy weights (same units: % of monthly income) for signals that aren't a price. */
const IRREGULAR_UNEMPLOYMENT_SCORE = 0.015;
const RISING_UNEMPLOYMENT_SCORE = 0.01;
const MIN_IDLE_FOR_RATE = 1000;

function upDown(pct: number): string {
  return pct >= 0 ? 'up' : 'down';
}

/** What the same purchases cost a year ago vs now: spend × (1 − 1/(1+p)). */
function extraVsYearAgo(spend: number, pct: number): number {
  return spend * (1 - 1 / (1 + pct / 100));
}

function pricePick(input: EngineInput, f: Features, stat: PriceStat): EconomyPick | null {
  const pct = input.economy?.[stat.field] ?? null;
  const spend = stat.categories.reduce((s, c) => s + (f.categoryMonthly[c] ?? 0), 0);
  if (pct === null || spend <= 0 || f.monthlyIncome <= 0) return null;
  const extra = extraVsYearAgo(spend, pct);
  const score = (Math.abs(extra) * stat.weight) / f.monthlyIncome;
  const name = capitalize(stat.name);
  const headline = `${name} are ${upDown(pct)} ${formatPct(Math.abs(pct), 1)} from a year ago`;
  let link = `${name} ${pct >= 0 ? 'rose' : 'fell'} ${formatPct(Math.abs(pct), 1)} over the past year. At your ${formatCad(spend)} a month, that's about ${formatCad(Math.abs(extra))} ${pct >= 0 ? 'more' : 'less'} than a year ago.`;
  if (stat.link === 'restaurants') {
    const cat: TxCategory = (f.categoryMonthly.food_delivery ?? 0) >= (f.categoryMonthly.restaurants ?? 0) ? 'food_delivery' : 'restaurants';
    const trend = f.categoryTrendPct[cat];
    if (trend !== undefined) link = priceVsVolumeSentence({ pct, label: stat.name }, CATEGORY_LABEL[cat], trend);
  } else if (stat.link === 'rent') {
    link = `Rents ${pct >= 0 ? 'rose' : 'fell'} ${formatPct(Math.abs(pct), 1)} over the past year; yours is ${formatCad(spend)}, ${formatShare(safeDiv(spend, f.monthlyIncome))} of take-home. Increases usually arrive at lease renewal.`;
  }
  return { score, label: `${name}, past year`, value: pct, unit: '%', personalLink: link, headline };
}

function unemploymentPick(input: EngineInput, f: Features): EconomyPick | null {
  const e = input.economy;
  if (!e || e.unemploymentRate === null) return null;
  const irregular = input.profile.payPattern === 'irregular' || f.incomeVolatility > 0.25;
  const rising = (e.unemploymentChange12m ?? 0) >= 0.5 && f.cushionMonths < f.emergencyTargetMonths;
  if (!irregular && !rising) return null;
  const change = e.unemploymentChange12m;
  const trend = change === null || change === 0 ? '' : `, ${upDown(change)} ${formatPoints(change)} in a year`;
  return {
    score: irregular ? IRREGULAR_UNEMPLOYMENT_SCORE : RISING_UNEMPLOYMENT_SCORE,
    label: 'Unemployment rate', value: e.unemploymentRate, unit: '%',
    personalLink: `Unemployment is ${formatPct(e.unemploymentRate, 1)}${trend}. With ${formatMonths(f.cushionMonths)} of essentials set aside, building toward ${formatMonths(f.emergencyTargetMonths)} carries you through slow months.`,
    headline: `Unemployment is ${formatPct(e.unemploymentRate, 1)}${trend}`,
  };
}

function policyRatePick(input: EngineInput, f: Features): EconomyPick | null {
  const e = input.economy;
  if (!e || e.policyRate === null || f.idleChequing < MIN_IDLE_FOR_RATE || f.monthlyIncome <= 0) return null;
  const monthlyInterest = (f.idleChequing * e.policyRate) / 1200;
  return {
    score: monthlyInterest / f.monthlyIncome,
    label: 'Bank of Canada policy rate', value: e.policyRate, unit: '%',
    personalLink: `With the Bank of Canada rate at ${formatPct(e.policyRate, 2)}, savings accounts still pay interest. About ${formatCad(f.idleChequing)} of your chequing sits above a month of essentials earning little.`,
    headline: `The Bank of Canada rate is ${formatPct(e.policyRate, 2)}`,
  };
}

function inflationPick(input: EngineInput): EconomyPick | null {
  const pct = input.economy?.inflationYoY ?? null;
  if (pct === null) return null;
  return {
    score: 0, label: 'Inflation, past year', value: pct, unit: '%',
    personalLink: `Prices overall ${pct >= 0 ? 'rose' : 'fell'} ${formatPct(Math.abs(pct), 1)} over the past year.`,
    headline: `Prices are ${upDown(pct)} ${formatPct(Math.abs(pct), 1)} from a year ago`,
  };
}

/** Highest relevance score wins: the user's own dollars at stake relative to income. */
export function pickEconomyStat(input: EngineInput, f: Features): EconomyPick | null {
  const picks = [
    ...PRICE_STATS.map((s) => pricePick(input, f, s)), unemploymentPick(input, f), policyRatePick(input, f),
  ].filter((p): p is EconomyPick => p !== null && p.score > 0);
  picks.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return picks[0] ?? inflationPick(input);
}

export type EconomyStat = 'inflation' | 'food' | 'restaurants' | 'rent' | 'gas' | 'unemployment' | 'policy_rate';

const STAT_LINK: Record<'food' | 'restaurants' | 'rent' | 'gas', CpiComponent> = {
  food: 'food_stores', restaurants: 'restaurants', rent: 'rent', gas: 'gasoline',
};

function genericPick(label: string, value: number, link: string, headline: string): EconomyPick {
  return { score: 0, label, value, unit: '%', personalLink: link, headline };
}

/**
 * A specific economy stat (for Ask Scout), with the user's personal link when they have spending in
 * it, otherwise a neutral line. `null` = the stat most relevant to this user (same as Home).
 */
export function economyForStat(input: EngineInput, f: Features, stat: EconomyStat | null): EconomyPick | null {
  const e = input.economy;
  if (!e) return null;
  if (stat === null) return pickEconomyStat(input, f);
  if (stat === 'inflation') return inflationPick(input);
  if (stat === 'unemployment') {
    if (e.unemploymentRate === null) return null;
    return unemploymentPick(input, f) ?? genericPick('Unemployment rate', e.unemploymentRate,
      `Canada's unemployment rate is ${formatPct(e.unemploymentRate, 1)}.`, `Unemployment is ${formatPct(e.unemploymentRate, 1)}`);
  }
  if (stat === 'policy_rate') {
    if (e.policyRate === null) return null;
    return policyRatePick(input, f) ?? genericPick('Bank of Canada policy rate', e.policyRate,
      `The Bank of Canada's policy rate is ${formatPct(e.policyRate, 2)}.`, `The Bank of Canada rate is ${formatPct(e.policyRate, 2)}`);
  }
  const priceStat = PRICE_STATS.find((p) => p.link === STAT_LINK[stat]);
  if (!priceStat) return null;
  const pct = e[priceStat.field];
  if (pct === null) return null;
  const name = capitalize(priceStat.name);
  return pricePick(input, f, priceStat) ?? genericPick(`${name}, past year`, pct,
    `${name} ${pct >= 0 ? 'rose' : 'fell'} ${formatPct(Math.abs(pct), 1)} over the past year.`,
    `${name} are ${upDown(pct)} ${formatPct(Math.abs(pct), 1)} from a year ago`);
}

export interface GoalSnapshot {
  goal: Goal;
  current: number;
  target: number | null;
  monthlyNeeded: number | null;
  status: TrackStatus;
}

/** The active goal's progress, using the same rules as the Home goal widget. */
export function goalSnapshot(input: EngineInput, f: Features): GoalSnapshot | null {
  const goal = primaryActiveGoal(input.goals);
  if (!goal) return null;
  const built = savingsGoalWidget(input, f);
  if (built && built.data.kind === 'savings_goal') {
    const d = built.data;
    return { goal, current: d.current, target: d.target, monthlyNeeded: d.monthlyNeeded, status: d.status };
  }
  return { goal, current: 0, target: goal.targetAmount, monthlyNeeded: null, status: 'not_started' };
}

function economyWidget(input: EngineInput, f: Features): Built | null {
  const e = input.economy;
  if (!e) return null;
  const pick = pickEconomyStat(input, f);
  if (!pick) return null;
  const data: EconomyContextWidget = {
    kind: 'economy_context', headlineStat: { label: pick.label, value: pick.value, unit: pick.unit },
    personalLink: pick.personalLink, asOf: e.asOf,
  };
  return { kind: 'economy_context', data, headline: pick.headline };
}

// ---------------------------------------------------------------------------

function adjust(kind: WidgetKind, input: EngineInput, f: Features): number {
  if (kind === 'emergency_fund' && f.cushionMonths < f.emergencyTargetMonths) return 10;
  if (kind === 'spending_insight' && (isHeavyFood(f) || monthlySurplus(f) < 0)) return 10;
  if (kind === 'savings_goal' && primaryActiveGoal(input.goals)) return 10;
  return 0;
}

/** `signals` (detectTrends) make the spending widget cite the same change % as Trends and suggestions. */
export function selectWidgets(input: EngineInput, features: Features, signals?: readonly TrendSignal[]): WidgetSpec[] {
  const base = STAGE_PRIORITY[features.lifeStage];
  const candidates = [
    emergencyWidget(features), savingsGoalWidget(input, features), spendingWidget(input, features, signals),
    accountWidget(input, features), peerWidget(input, features), economyWidget(input, features),
  ].filter((w): w is Built => w !== null);
  return candidates
    .map((w) => ({ ...w, priority: base[w.kind] + adjust(w.kind, input, features) }))
    .sort((a, b) => b.priority - a.priority || a.kind.localeCompare(b.kind))
    .slice(0, MAX_WIDGETS);
}
