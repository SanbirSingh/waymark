import type {
  Account, AccountType, Features, Goal, Transaction, TxCategory, UserProfile, EconomySnapshot,
} from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { fullMonthsBefore, monthKey, shiftMonth } from './dates.ts';
import { clamp, round, safeDiv } from './format.ts';
import { isDebtCategory, isEssentialCategory, isIncomeCategory, isWantCategory, kindOf } from './labels.ts';
import { ageBand, deriveLifeStage } from './lifeStage.ts';
import { recurringMonthlyTotals } from './recurring.ts';

/** Starter buffer before bigger goals (common planning guidance). */
export const STARTER_BUFFER = 1000;
/** Sentinel for "months of essentials" when essentials are 0 but money is set aside. */
export const MONTHS_CAP = 99;
/** Below this many observed months we trust the self-reported onboarding numbers instead. */
const MIN_OBSERVED_MONTHS = 2;
/**
 * If logged essentials are under half of what the user reported, logging is probably incomplete
 * (manual-entry app), so we keep the self-reported figure.
 */
const MIN_ESSENTIALS_COVERAGE = 0.5;
/**
 * With no spending history we only know essentials. We assume half of what is left after
 * essentials goes to wants, so suggested amounts stay conservative until real data arrives.
 */
const FALLBACK_WANTS_SHARE_OF_LEFTOVER = 0.5;
/** Prior volatility for irregular earners before we have 3 months of income data. */
const IRREGULAR_VOLATILITY_PRIOR = 0.3;
const HIGH_INTEREST_RATE = 10;
const DEBT_TYPES: readonly AccountType[] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit', 'mortgage'];

// ---------------------------------------------------------------------------
// Monthly ledgers
// ---------------------------------------------------------------------------

interface MonthLedger {
  income: number;
  /** Outflows per category, net of refunds ('in' transactions in a spending category). */
  out: Partial<Record<TxCategory, number>>;
}

function emptyLedger(): MonthLedger {
  return { income: 0, out: {} };
}

function addToLedger(ledger: MonthLedger, tx: Transaction): void {
  if (kindOf(tx.category) === 'income') {
    // Refunds are neither income nor spending (see isIncomeCategory).
    if (tx.direction === 'in' && isIncomeCategory(tx.category)) ledger.income += tx.amount;
    return;
  }
  const sign = tx.direction === 'out' ? 1 : -1;
  ledger.out[tx.category] = (ledger.out[tx.category] ?? 0) + sign * tx.amount;
}

export function buildLedgers(transactions: Transaction[], months: string[]): Map<string, MonthLedger> {
  const ledgers = new Map<string, MonthLedger>(months.map((m) => [m, emptyLedger()]));
  for (const tx of transactions) {
    const ledger = ledgers.get(monthKey(tx.date));
    if (ledger && Number.isFinite(tx.amount)) addToLedger(ledger, tx);
  }
  return ledgers;
}

/** A first month only counts as a full month of history if logging started in its first few days. */
const FULL_FIRST_MONTH_MAX_DAY = 3;

/**
 * Months in the window with a full month of history: on or after the user's first transaction, and
 * excluding that first month when logging started mid-month (a partial month would drag averages down).
 */
export function activeMonths(transactions: Transaction[], months: string[]): string[] {
  if (transactions.length === 0) return [];
  const first = transactions.reduce((min, tx) => (tx.date < min ? tx.date : min), transactions[0]?.date ?? '');
  const startedEarly = Number(first.slice(8, 10)) <= FULL_FIRST_MONTH_MAX_DAY;
  const firstMonth = startedEarly ? monthKey(first) : shiftMonth(monthKey(first), 1);
  return months.filter((m) => m >= firstMonth);
}

function averageBy(ledgers: Map<string, MonthLedger>, months: string[], pick: (l: MonthLedger) => number): number {
  if (months.length === 0) return 0;
  const total = months.reduce((sum, m) => sum + pick(ledgers.get(m) ?? emptyLedger()), 0);
  return total / months.length;
}

function sumOut(ledger: MonthLedger, predicate: (c: TxCategory) => boolean): number {
  let total = 0;
  for (const [cat, value] of Object.entries(ledger.out) as [TxCategory, number][]) {
    if (predicate(cat)) total += value;
  }
  return Math.max(0, total);
}

function categoryAverages(ledgers: Map<string, MonthLedger>, months: string[]): Partial<Record<TxCategory, number>> {
  const totals: Partial<Record<TxCategory, number>> = {};
  for (const m of months) {
    const ledger = ledgers.get(m);
    if (!ledger) continue;
    for (const [cat, value] of Object.entries(ledger.out) as [TxCategory, number][]) {
      totals[cat] = (totals[cat] ?? 0) + value;
    }
  }
  const out: Partial<Record<TxCategory, number>> = {};
  for (const [cat, total] of Object.entries(totals) as [TxCategory, number][]) {
    const avg = round(Math.max(0, total) / months.length);
    if (avg > 0) out[cat] = avg;
  }
  return out;
}

function trendPct(
  last: Partial<Record<TxCategory, number>>, prior: Partial<Record<TxCategory, number>>,
): Partial<Record<TxCategory, number>> {
  const out: Partial<Record<TxCategory, number>> = {};
  for (const [cat, before] of Object.entries(prior) as [TxCategory, number][]) {
    if (before <= 0) continue;
    out[cat] = round((safeDiv(last[cat] ?? 0, before) - 1) * 100, 1);
  }
  return out;
}

/** Coefficient of variation (population std / mean). 0 when the mean is 0. */
export function coefficientOfVariation(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean <= 0) return 0;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return round(Math.sqrt(variance) / mean, 2);
}

// ---------------------------------------------------------------------------
// Observed money flow
// ---------------------------------------------------------------------------

interface Flow {
  monthlyIncome: number;
  incomeVolatility: number;
  monthlyEssentials: number;
  monthlyWants: number;
  categoryMonthly: Partial<Record<TxCategory, number>>;
  categoryTrendPct: Partial<Record<TxCategory, number>>;
}

/** Number of full months (out of the last 3) with transaction history. */
export function observedMonthCount(transactions: Transaction[], today: string): number {
  return activeMonths(transactions, fullMonthsBefore(today, 3)).length;
}

export function hasObservedHistory(transactions: Transaction[], today: string): boolean {
  return observedMonthCount(transactions, today) >= MIN_OBSERVED_MONTHS;
}

function observedIncome(ledgers: Map<string, MonthLedger>, months: string[], reported: number): number {
  const monthsWithIncome = months.filter((m) => (ledgers.get(m)?.income ?? 0) > 0).length;
  if (monthsWithIncome < MIN_OBSERVED_MONTHS) return reported;
  return averageBy(ledgers, months, (l) => l.income);
}

function incomeVolatility(transactions: Transaction[], profile: UserProfile, today: string): number {
  const window = activeMonths(transactions, fullMonthsBefore(today, 6));
  const ledgers = buildLedgers(transactions, window);
  const incomes = window.map((m) => ledgers.get(m)?.income ?? 0);
  const prior = profile.payPattern === 'irregular' ? IRREGULAR_VOLATILITY_PRIOR : 0;
  if (incomes.filter((v) => v > 0).length < 3) return prior;
  return coefficientOfVariation(incomes);
}

/**
 * Known fixed essential bills per month from ACTIVE, FIXED recurring items (rent, phone, insurance…),
 * normalised to a month. 0 when nothing is tracked.
 */
export function trackedEssentialBills(input: EngineInput): number {
  const items = (input.recurring ?? []).filter((i) => i.direction === 'out' && i.amountType === 'fixed' && isEssentialCategory(i.category));
  return items.length > 0 ? recurringMonthlyTotals(items, input.today).fixedOut : 0;
}

/**
 * Recurring refinement (only where it makes the number MORE accurate): monthly essentials never go
 * below the fixed essential bills the user tracks. Observed needs that come in lower are missing a bill
 * (paid from an unlogged account, or not yet seen); a self-reported figure lower than the tracked bills
 * is stale. Estimates (groceries ~$100/week) are not used: observed spending is better evidence.
 */
function withTrackedBills(flow: Flow, input: EngineInput): Flow {
  const tracked = trackedEssentialBills(input);
  return tracked > flow.monthlyEssentials ? { ...flow, monthlyEssentials: tracked } : flow;
}

function computeFlow(input: EngineInput): Flow {
  return withTrackedBills(computeObservedFlow(input), input);
}

function computeObservedFlow(input: EngineInput): Flow {
  const { transactions, profile, today } = input;
  const reportedIncome = Math.max(0, profile.monthlyTakeHome);
  const reportedEssentials = Math.max(0, profile.monthlyEssentials);
  const last = activeMonths(transactions, fullMonthsBefore(today, 3));
  const prior = activeMonths(transactions, fullMonthsBefore(today, 3, 3));
  const volatility = incomeVolatility(transactions, profile, today);

  if (last.length < MIN_OBSERVED_MONTHS) {
    const leftover = Math.max(0, reportedIncome - reportedEssentials);
    return {
      monthlyIncome: reportedIncome, incomeVolatility: volatility, monthlyEssentials: reportedEssentials,
      monthlyWants: leftover * FALLBACK_WANTS_SHARE_OF_LEFTOVER, categoryMonthly: {}, categoryTrendPct: {},
    };
  }

  const ledgers = buildLedgers(transactions, [...prior, ...last]);
  const needs = averageBy(ledgers, last, (l) => sumOut(l, isEssentialCategory));
  const useObservedNeeds = needs > 0 && needs >= reportedEssentials * MIN_ESSENTIALS_COVERAGE;
  const categoryMonthly = categoryAverages(ledgers, last);
  return {
    monthlyIncome: observedIncome(ledgers, last, reportedIncome),
    incomeVolatility: volatility,
    monthlyEssentials: useObservedNeeds ? needs : reportedEssentials,
    monthlyWants: averageBy(ledgers, last, (l) => sumOut(l, isWantCategory)),
    categoryMonthly,
    categoryTrendPct: prior.length >= MIN_OBSERVED_MONTHS ? trendPct(categoryMonthly, categoryAverages(ledgers, prior)) : {},
  };
}

// ---------------------------------------------------------------------------
// Balances
// ---------------------------------------------------------------------------

export function balanceOf(accounts: Account[], ...types: AccountType[]): number {
  return accounts.filter((a) => types.includes(a.type)).reduce((sum, a) => sum + Math.max(0, a.balance), 0);
}

/** Credit cards count as high-interest even without a known rate (Canadian cards are typically ~20%). */
export function isHighInterest(account: Account): boolean {
  if (!DEBT_TYPES.includes(account.type) || account.balance <= 0) return false;
  if (account.type === 'credit_card') return true;
  return account.interestRate !== null && account.interestRate >= HIGH_INTEREST_RATE;
}

/** Home signal: an active save_for_home goal, an FHSA, or home words in the goal text. */
export function hasHomeIntent(profile: UserProfile, goals: Goal[], accounts: Account[]): boolean {
  const active = goals.filter((g) => g.status === 'active');
  if (active.some((g) => g.kind === 'save_for_home')) return true;
  if (accounts.some((a) => a.type === 'fhsa')) return true;
  const text = [profile.goalText, ...active.map((g) => `${g.label} ${g.sourceText ?? ''}`)].join(' ');
  return /\b(home|house|condo|down ?payment|first place)\b/i.test(text);
}

/**
 * Emergency target: 3 months base; +2 for irregular/volatile income; +1 with dependents;
 * +1 when unemployment rose ≥ 0.5 points over 12 months. Clamped to the common 3–6 month range.
 */
export function emergencyTargetMonths(
  profile: UserProfile, incomeVolatility: number, economy: EconomySnapshot | null,
): number {
  let months = 3;
  if (profile.payPattern === 'irregular' || incomeVolatility > 0.25) months += 2;
  if (profile.dependents > 0) months += 1;
  if ((economy?.unemploymentChange12m ?? 0) >= 0.5) months += 1;
  return clamp(months, 3, 6);
}

export function monthsOf(amount: number, monthlyEssentials: number): number {
  if (monthlyEssentials <= 0) return amount > 0 ? MONTHS_CAP : 0;
  return round(Math.min(MONTHS_CAP, amount / monthlyEssentials), 2);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function computeFeatures(input: EngineInput): Features {
  const { profile, accounts, goals, economy } = input;
  const flow = computeFlow(input);
  const income = round(flow.monthlyIncome);
  const essentials = round(flow.monthlyEssentials);
  const spend = round(flow.monthlyEssentials + flow.monthlyWants);

  const chequing = balanceOf(accounts, 'chequing');
  const cushionBalance = balanceOf(accounts, 'savings', 'tfsa');
  const assets = balanceOf(accounts, 'chequing', 'savings', 'tfsa', 'fhsa', 'rrsp');
  const totalDebt = balanceOf(accounts, 'credit_card', 'car_loan', 'student_loan', 'line_of_credit');
  const homeValue = profile.homeValue ?? null;
  const highInterestDebt = accounts.filter(isHighInterest).reduce((s, a) => s + a.balance, 0);
  const cushionMonths = monthsOf(cushionBalance, essentials);
  const savingsRate = round(safeDiv(income - spend, income), 3);
  const hasMortgage = profile.housing === 'own_mortgage' || balanceOf(accounts, 'mortgage') > 0;
  const rentDetected = profile.housing === 'rent' || (flow.categoryMonthly.rent ?? 0) > 0;
  const needsShare = income > 0 ? clamp(essentials / income, 0, 1) : 0;
  const wantsShare = income > 0 ? clamp(flow.monthlyWants / income, 0, 1) : 0;

  const lifeStage = deriveLifeStage(profile, {
    cushionMonths, highInterestDebt, hasMortgage, rentDetected,
    incomeVolatility: flow.incomeVolatility, homeIntent: hasHomeIntent(profile, goals, accounts),
  });

  return {
    ageBand: ageBand(profile.age),
    lifeStage,
    monthlyIncome: income,
    incomeVolatility: flow.incomeVolatility,
    monthlyEssentials: essentials,
    monthlySpend: spend,
    savingsRate,
    liquidAssets: round(chequing + cushionBalance),
    cushionBalance: round(cushionBalance),
    cushionMonths,
    emergencyTargetMonths: emergencyTargetMonths(profile, flow.incomeVolatility, economy),
    idleChequing: round(Math.max(0, chequing - essentials)),
    totalDebt: round(totalDebt),
    highInterestDebt: round(highInterestDebt),
    debtToIncome: round(safeDiv(totalDebt, income * 12), 3),
    // Same rule as accounts.accountsOverview: with no known home value the home AND the mortgage are left out
    // (financial net worth); with one, net worth = assets + home − all debts.
    netWorth: round(homeValue !== null ? assets + homeValue - totalDebt - balanceOf(accounts, 'mortgage') : assets - totalDebt),
    rentDetected,
    hasCarLoan: balanceOf(accounts, 'car_loan') > 0,
    hasMortgage,
    categoryMonthly: flow.categoryMonthly,
    categoryTrendPct: flow.categoryTrendPct,
    split: {
      needs: round(needsShare, 3),
      wants: round(wantsShare, 3),
      savings: income > 0 ? round(clamp(1 - needsShare - wantsShare, 0, 1), 3) : 0,
    },
  };
}

/** Income minus spending (transfers to savings are not spending, so they are part of the surplus). */
export function monthlySurplus(features: Features): number {
  return round(features.monthlyIncome - features.monthlySpend);
}

/** Emergency cushion target in dollars. */
export function emergencyTargetAmount(features: Features): number {
  return round(features.emergencyTargetMonths * features.monthlyEssentials);
}

/** The most recently created active goal, or null. */
export function primaryActiveGoal(goals: Goal[]): Goal | null {
  const active = goals.filter((g) => g.status === 'active');
  active.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return active[0] ?? null;
}

// ---------------------------------------------------------------------------
// Per-loan payments
// ---------------------------------------------------------------------------

const NON_MORTGAGE_DEBT: readonly AccountType[] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit'];

/**
 * The account a debt payment went to: its own accountId, or — for legacy/unlinked rows — the user's
 * only non-mortgage debt account when there is exactly one. Otherwise null (unattributed).
 */
export function paymentAccountId(tx: Transaction, accounts: Account[]): string | null {
  if (tx.accountId) return tx.accountId;
  const debts = accounts.filter((a) => NON_MORTGAGE_DEBT.includes(a.type));
  return debts.length === 1 ? debts[0]?.id ?? null : null;
}

/**
 * Average monthly payment per debt account over the same full months used for features
 * (last 3 full months with history). Payments that can't be attributed are keyed 'unlinked'.
 */
export function loanPaymentsByAccount(input: EngineInput): Map<string, number> {
  const months = activeMonths(input.transactions, fullMonthsBefore(input.today, 3));
  const out = new Map<string, number>();
  if (months.length === 0) return out;
  const inWindow = new Set(months);
  for (const tx of input.transactions) {
    if (!isDebtCategory(tx.category) || !inWindow.has(monthKey(tx.date))) continue;
    const key = paymentAccountId(tx, input.accounts) ?? 'unlinked';
    const sign = tx.direction === 'out' ? 1 : -1;
    out.set(key, (out.get(key) ?? 0) + sign * tx.amount);
  }
  for (const [k, v] of out) out.set(k, round(Math.max(0, v) / months.length));
  return out;
}
