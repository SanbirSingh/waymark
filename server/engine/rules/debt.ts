// Debt rules. Car loans get car-specific tips only: a car loan is never a signal for home or mortgage content.

import type { Account, SuggestionDraft } from '../../../shared/types.ts';
import type { Rule, RuleContext } from '../types.ts';
import * as W from '../why.ts';
import { addMonths } from '../dates.ts';
import { isHighInterest, loanPaymentsByAccount, monthlySurplus } from '../features.ts';
import { ASSUMED_CARD_RATE, payoffMonths } from '../finance.ts';
import { capitalize, formatCad, formatMonths, formatPct, round, safeDiv } from '../format.ts';
import { draft, learn, meta, monthlyInterest, sizeMonthly } from './helpers.ts';

/** Payoff estimates beyond this many months are not promised. */
const MAX_PROMISE_MONTHS = 60;
/** Car loans at or above this rate are worth a refinancing question. */
const REFINANCE_PROMPT_RATE = 7;
/** 20/4/10 rule of thumb: total car costs under ~10% of income. */
const CAR_COST_SHARE = 0.1;

function rateOf(a: Account): number {
  return a.interestRate ?? (a.type === 'credit_card' ? ASSUMED_CARD_RATE : 0);
}

const DEBT_NAME: Record<string, string> = {
  credit_card: 'credit card', car_loan: 'car loan', student_loan: 'student loan', line_of_credit: 'line of credit',
};

// ---------------------------------------------------------------------------

const avalancheMeta = meta(
  'high_interest_debt_avalanche', 'Pay off high-interest debt first (avalanche)', 'Investing suggestions, debt payoff',
  'Common planning principle (debt avalanche; pay off high-interest debt before investing)',
);

function highInterestDebt(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (f.highInterestDebt <= 0) return null;
  const debts = ctx.input.accounts.filter(isHighInterest).sort((a, b) => rateOf(b) - rateOf(a) || a.id.localeCompare(b.id));
  const top = debts[0];
  if (!top) return null;
  const rate = rateOf(top);
  const interest = round(monthlyInterest(top, ASSUMED_CARD_RATE));
  const name = DEBT_NAME[top.type] ?? 'debt';
  const rateText = top.interestRate === null ? `around ${formatPct(rate)} (a typical card rate)` : formatPct(rate, 2);
  const facts = {
    highInterestDebt: f.highInterestDebt, topDebtBalance: top.balance, topDebtRate: rate,
    rateAssumed: top.interestRate === null, monthlyInterest: interest,
  };
  const head = `Your ${name} at ${rateText} costs about ${formatCad(interest)} a month in interest`;
  const balanceLabel = top.type === 'credit_card' ? 'Card balance' : `${capitalize(name)} balance`;
  const debtNow = [
    W.row(balanceLabel, W.cad(f.highInterestDebt)), W.row('Rate', top.interestRate === null ? `~${W.pct(rate)}` : W.pct(rate, 2)),
    W.row('Interest', W.perMo(interest), 'negative'),
  ];
  const because = 'Paying the highest-rate debt first saves the most interest.';
  const monthly = sizeMonthly(f, f.highInterestDebt / 12);
  // No surplus: keep the debt visible as its own suggestion (not another spending cap) so it isn't lost.
  if (monthly === 0) {
    return draft(avalancheMeta, {
      title: `Put freed-up money toward your ${name}`, riskTag: 'low', priority: 85, action: learn('debt_avalanche'), facts,
      why: W.why([...debtNow, W.leftOver(f)], [W.row('Extra payments', 'When room frees')], because),
      reason: `${head}. Once spending fits your income, extra payments on the highest-rate debt save the most.`,
    });
  }
  // Real amortization: today's payments to these debts + the extra, at their blended rate.
  const payments = loanPaymentsByAccount(ctx.input);
  const current = debts.reduce((s, a) => s + (payments.get(a.id) ?? 0), 0);
  const blended = safeDiv(debts.reduce((s, a) => s + a.balance * rateOf(a), 0), f.highInterestDebt);
  const payoff = payoffMonths(f.highInterestDebt, blended, current + monthly);
  const months = payoff !== null && payoff <= MAX_PROMISE_MONTHS ? payoff : null;
  const outcome = months !== null
    ? `An extra ${formatCad(monthly)} a month on top of today's payments clears ${formatCad(f.highInterestDebt)} in about ${formatMonths(months)}.`
    : `An extra ${formatCad(monthly)} a month on top of today's payments cuts the interest and speeds up payoff.`;
  return draft(avalancheMeta, {
    title: `Put an extra ${formatCad(monthly)}/month on your ${name}`,
    why: W.why(
      [...debtNow, W.row('Paying now', W.perMo(current))],
      [W.row('Extra payment', W.signedPerMo(monthly)), months !== null
        ? W.row('Paid off by', W.monthYear(addMonths(ctx.input.today, months)), 'positive')
        : W.row('Interest', 'Goes down', 'positive')],
      because,
    ),
    reason: `${head}; paying the highest-rate debt first saves the most. ${outcome}`,
    riskTag: 'low',
    priority: 85,
    action: { kind: 'create_strategy', template: 'debt_avalanche', monthlyAmount: monthly, months: months ?? 12, targetAmount: months !== null ? round(f.highInterestDebt) : null },
    facts: { ...facts, monthlyAmount: monthly, currentPayments: round(current), payoffMonths: months ?? 'not promised', monthlySurplus: monthlySurplus(f) },
  });
}

// ---------------------------------------------------------------------------

const carMeta = meta(
  'car_loan_payoff', 'Car loan payoff and refinancing tips', 'Users with a car loan',
  'Common rule of thumb (20/4/10 car costs)',
);

function carSituation(balance: number, rate: number | null, carCosts: number, share: number): string {
  const loan = balance > 0 ? `Your car loan has ${formatCad(balance)} left${rate !== null ? ` at ${formatPct(rate, 2)}` : ''}` : 'You have regular car payments';
  if (carCosts <= 0) return `${loan}.`;
  const vs = share > CAR_COST_SHARE ? 'above the common guideline of under 10%' : 'within the common guideline of under 10%';
  return `${loan}; car payments and gas take ${formatPct(share * 100)} of your take-home, ${vs}.`;
}

function carLoan(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (!f.hasCarLoan) return null;
  const loans = ctx.input.accounts.filter((a) => a.type === 'car_loan' && a.balance > 0);
  // High-rate car loans are already covered by the avalanche rule.
  if (loans.some(isHighInterest)) return null;
  const balance = loans.reduce((s, a) => s + a.balance, 0);
  const rates = loans.map((a) => a.interestRate).filter((r): r is number => r !== null);
  const rate = rates.length > 0 ? Math.max(...rates) : null;
  // Per-loan payments: only what actually went to the car loan(s), plus gas.
  const payments = loanPaymentsByAccount(ctx.input);
  const carPayment = loans.reduce((s, a) => s + (payments.get(a.id) ?? 0), 0);
  const carCosts = carPayment + (f.categoryMonthly.gas ?? 0);
  const share = safeDiv(carCosts, f.monthlyIncome);
  const carNow = [
    W.row('Car loan', W.cad(balance)), ...(rate !== null ? [W.row('Rate', W.pct(rate, 2))] : []),
    W.row('Car payment', W.perMo(carPayment)),
    ...(carCosts > 0 ? [W.row('Car costs (with gas)', W.pct(share * 100), share > CAR_COST_SHARE ? 'caution' as const : null)] : []),
  ];
  const first = carSituation(balance, rate, carCosts, share);
  const refinance = rate !== null && rate >= REFINANCE_PROMPT_RATE ? 'It may be worth asking your lender or a credit union about a lower rate' : '';
  const facts = { carLoanBalance: balance, carLoanRate: rate ?? 'unknown', carLoanPayment: round(carPayment), carCostsMonthly: round(carCosts), carCostShare: round(share, 3) };
  const ready = f.cushionMonths >= f.emergencyTargetMonths && balance > 0;
  const monthly = ready ? sizeMonthly(f, balance / 24) : 0;
  if (monthly > 0) {
    const before = rate !== null ? payoffMonths(balance, rate, carPayment) : null;
    const after = rate !== null ? payoffMonths(balance, rate, carPayment + monthly) : null;
    const sooner = before !== null && after !== null && before > after ? `, finishing about ${formatMonths(before - after)} sooner` : '';
    const extra = `an extra ${formatCad(monthly)} a month goes straight to principal${sooner}`;
    return draft(carMeta, {
      title: `Pay an extra ${formatCad(monthly)}/month on your car loan`,
      why: W.why(
        carNow,
        [W.row('Extra payment', W.signedPerMo(monthly)), ...(before !== null && after !== null && before > after
          ? [W.row('Done sooner by', W.months(before - after), 'positive' as const)] : [])],
        refinance ? 'A lower rate could cut the cost further.' : 'Extra payments go straight to principal.',
      ),
      reason: `${first} ${refinance ? `${refinance}, and ${extra}.` : `With your cushion in place, ${extra}.`}`,
      riskTag: 'low', priority: 40,
      action: { kind: 'create_strategy', template: 'debt_avalanche', monthlyAmount: monthly, months: after !== null && after <= MAX_PROMISE_MONTHS ? after : 12, targetAmount: round(balance) },
      facts: { ...facts, monthlyAmount: monthly, carLoanPayment: round(carPayment) },
    });
  }
  const wait = 'extra payments can wait until your safety cushion is built';
  return draft(carMeta, {
    title: 'Car loan: payoff and refinancing tips',
    why: W.why(carNow, [W.row('Extra payments', 'After cushion')],
      refinance ? 'A lower rate could cut costs; build your cushion before paying extra.' : 'Build your safety cushion before paying extra.'),
    reason: `${first} ${refinance ? `${refinance}; ${wait}.` : `For now, ${wait}.`}`,
    riskTag: 'low', priority: 40, action: learn('debt_avalanche'), facts,
  });
}

export const DEBT_RULES: Rule[] = [
  { meta: avalancheMeta, evaluate: highInterestDebt },
  { meta: carMeta, evaluate: carLoan },
];
