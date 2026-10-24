import { describe, expect, it } from 'vitest';
import type { Features } from '../../shared/types.ts';
import { computeFeatures, emergencyTargetMonths, MONTHS_CAP, coefficientOfVariation } from './features.ts';
import { fullMonthsBefore } from './dates.ts';
import { acct, everyMonth, LAST_3, makeEconomy, makeInput, makeProfile, PRIOR_3, steadyTransactions, tx } from './testFixtures.ts';

function allFinite(f: Features): boolean {
  const nums = [
    f.monthlyIncome, f.incomeVolatility, f.monthlyEssentials, f.monthlySpend, f.savingsRate, f.liquidAssets,
    f.cushionBalance, f.cushionMonths, f.emergencyTargetMonths, f.idleChequing, f.totalDebt, f.highInterestDebt,
    f.debtToIncome, f.netWorth, f.split.needs, f.split.wants, f.split.savings,
    ...Object.values(f.categoryMonthly), ...Object.values(f.categoryTrendPct),
  ];
  return nums.every((n) => Number.isFinite(n));
}

describe('dates', () => {
  it('picks the last 3 full months and the 3 before', () => {
    expect(fullMonthsBefore('2026-10-23', 3)).toEqual(LAST_3);
    expect(fullMonthsBefore('2026-10-23', 3, 3)).toEqual(PRIOR_3);
    expect(fullMonthsBefore('2026-01-05', 2)).toEqual(['2025-11', '2025-12']);
  });
});

describe('computeFeatures', () => {
  it('falls back to self-reported numbers with no transactions', () => {
    const f = computeFeatures(makeInput({ accounts: [acct('savings', 2500)] }));
    expect(f.monthlyIncome).toBe(4000);
    expect(f.monthlyEssentials).toBe(2000);
    // assumed wants = half of what is left after essentials
    expect(f.monthlySpend).toBe(3000);
    expect(f.savingsRate).toBe(0.25);
    expect(f.cushionMonths).toBe(1.25);
    expect(f.categoryMonthly).toEqual({});
    expect(allFinite(f)).toBe(true);
  });

  it('never produces NaN or Infinity when everything is zero', () => {
    const f = computeFeatures(makeInput({ profile: makeProfile({ monthlyTakeHome: 0, monthlyEssentials: 0 }) }));
    expect(allFinite(f)).toBe(true);
    expect(f.cushionMonths).toBe(0);
    expect(f.savingsRate).toBe(0);
    expect(f.debtToIncome).toBe(0);
    expect(f.split).toEqual({ needs: 0, wants: 0, savings: 0 });
  });

  it('uses a capped sentinel for cushion months when essentials are 0', () => {
    const f = computeFeatures(makeInput({
      profile: makeProfile({ monthlyEssentials: 0 }), accounts: [acct('savings', 500)],
    }));
    expect(f.cushionMonths).toBe(MONTHS_CAP);
  });

  it('computes observed averages from the last 3 full months, excluding transfers from spend', () => {
    const f = computeFeatures(makeInput({ transactions: steadyTransactions(), accounts: [acct('chequing', 3000), acct('savings', 3800)] }));
    expect(f.monthlyIncome).toBe(4000);
    expect(f.monthlyEssentials).toBe(1900);
    expect(f.monthlySpend).toBe(2400);
    expect(f.categoryMonthly.transfer_savings).toBe(300);
    expect(f.savingsRate).toBe(0.4);
    expect(f.split).toEqual({ needs: 0.475, wants: 0.125, savings: 0.4 });
    expect(f.cushionMonths).toBe(2);
    expect(f.idleChequing).toBe(1100);
    expect(f.incomeVolatility).toBe(0);
  });

  it('ignores the current partial month and computes trends vs the prior 3 months', () => {
    const txs = [
      ...steadyTransactions(),
      ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 200 }]),
      ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 300 }]),
      tx('2026-10-02', 5000, 'food_delivery'),
    ];
    const f = computeFeatures(makeInput({ transactions: txs }));
    expect(f.categoryMonthly.food_delivery).toBe(300);
    expect(f.categoryTrendPct.food_delivery).toBe(50);
    expect(f.categoryTrendPct.rent).toBe(0);
  });

  it('falls back when there is less than 2 months of history', () => {
    const txs = everyMonth(['2026-09'], [{ category: 'salary', amount: 9000 }, { category: 'rent', amount: 100 }]);
    const f = computeFeatures(makeInput({ transactions: txs }));
    expect(f.monthlyIncome).toBe(4000);
    expect(f.monthlyEssentials).toBe(2000);
  });

  it('keeps self-reported essentials when logging looks incomplete', () => {
    const txs = everyMonth(LAST_3, [{ category: 'salary', amount: 4000 }, { category: 'groceries', amount: 300 }, { category: 'shopping', amount: 200 }]);
    const f = computeFeatures(makeInput({ transactions: txs }));
    expect(f.monthlyEssentials).toBe(2000);
    expect(f.monthlySpend).toBe(2200);
  });

  it('measures income volatility for irregular earners', () => {
    const incomes = [1000, 5000, 2000, 6000, 1500, 4500];
    const txs = incomes.map((v, i) => tx(`2026-${String(i + 4).padStart(2, '0')}-10`, v, 'salary'));
    const f = computeFeatures(makeInput({ transactions: txs, profile: makeProfile({ payPattern: 'irregular' }) }));
    expect(f.incomeVolatility).toBeGreaterThan(0.25);
    expect(f.emergencyTargetMonths).toBe(5);
    expect(coefficientOfVariation([])).toBe(0);
    expect(coefficientOfVariation([0, 0])).toBe(0);
  });

  it('classifies debt: cards always high-interest, low-rate loans not, mortgage excluded from totalDebt', () => {
    const f = computeFeatures(makeInput({
      accounts: [acct('credit_card', 1200), acct('student_loan', 8000, 5.5), acct('line_of_credit', 2000, 12), acct('mortgage', 300000, 4.5), acct('savings', 1000)],
    }));
    expect(f.highInterestDebt).toBe(3200);
    expect(f.totalDebt).toBe(11200);
    expect(f.hasMortgage).toBe(true);
    expect(f.netWorth).toBe(1000 - 11200);
    expect(f.debtToIncome).toBe(0.233);
  });

  it('flags car loans from accounts or car payments', () => {
    expect(computeFeatures(makeInput({ accounts: [acct('car_loan', 9000, 6.9)] })).hasCarLoan).toBe(true);
    expect(computeFeatures(makeInput()).hasCarLoan).toBe(false);
  });
});

describe('emergencyTargetMonths', () => {
  it('starts at 3 and adds for irregular income, dependents and rising unemployment, capped at 6', () => {
    expect(emergencyTargetMonths(makeProfile(), 0, null)).toBe(3);
    expect(emergencyTargetMonths(makeProfile({ payPattern: 'irregular' }), 0, null)).toBe(5);
    expect(emergencyTargetMonths(makeProfile({ dependents: 2 }), 0, null)).toBe(4);
    expect(emergencyTargetMonths(makeProfile(), 0.3, makeEconomy({ unemploymentChange12m: 0.5 }))).toBe(6);
    expect(emergencyTargetMonths(makeProfile({ payPattern: 'irregular', dependents: 1 }), 0, makeEconomy({ unemploymentChange12m: 1 }))).toBe(6);
  });
});
