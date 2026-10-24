import { describe, expect, it } from 'vitest';
import type { Account, Features, Goal, StrategyTemplateId, Transaction } from '../../shared/types.ts';
import type { Projection } from '../../shared/insights.ts';
import { payoffMonths } from './finance.ts';
import { addMonths } from './dates.ts';
import { avalancheTarget, fitCheck, goalHorizonMonths, horizonYears, projectPlan } from './projection.ts';

function features(overrides: Partial<Features> = {}): Features {
  return {
    ageBand: '25-34', lifeStage: 'starting_out', monthlyIncome: 3600, incomeVolatility: 0, monthlyEssentials: 2000,
    monthlySpend: 3200, savingsRate: 0.11, liquidAssets: 1400, cushionBalance: 400, cushionMonths: 0.2,
    emergencyTargetMonths: 3, idleChequing: 0, totalDebt: 0, highInterestDebt: 0, debtToIncome: 0, netWorth: 400,
    rentDetected: true, hasCarLoan: false, hasMortgage: false, categoryMonthly: {}, categoryTrendPct: {},
    split: { needs: 0.55, wants: 0.33, savings: 0.11 }, ...overrides,
  };
}

function account(id: string, type: Account['type'], balance: number, interestRate: number | null): Account {
  return { id, userId: 'u1', type, name: type, balance, interestRate, updatedAt: '2026-10-01' };
}

function payment(date: string, amount: number, accountId: string | null): Transaction {
  return {
    id: `t-${date}-${accountId ?? 'x'}`, userId: 'u1', date, amount, direction: 'out', merchant: 'Bank', category: 'loan_payment',
    accountId, time: null, source: 'seed', note: null,
  };
}

const START = '2026-10-23';
const values = (series: { value: number }[]): number[] => series.map((p) => p.value);

function expectWellFormed(p: Projection): void {
  for (const series of [p.baseline, p.withPlan, p.withPlanLow]) {
    expect(series.length).toBe(p.horizonMonths + 1);
    series.forEach((pt, i) => {
      expect(pt.month).toBe(i);
      expect(Number.isFinite(pt.value)).toBe(true);
      expect(pt.value).toBeGreaterThanOrEqual(0);
      expect(Math.round(pt.value * 100) / 100).toBe(pt.value);
    });
  }
  expect(p.horizonMonths).toBeGreaterThanOrEqual(1);
  expect(p.assumptions.length).toBeLessThanOrEqual(3);
  for (const ms of p.milestones) {
    expect(Number.isInteger(ms.month)).toBe(true);
    expect(ms.month).toBeGreaterThan(0);
    expect(ms.month).toBeLessThanOrEqual(p.horizonMonths);
  }
  const months = p.milestones.map((m) => m.month);
  expect([...months].sort((a, b) => a - b)).toEqual(months);
}

describe('projectPlan — savings', () => {
  it('a $150/month auto-transfer from a $400 cushion crosses $1,000 at month 4 (baseline flat)', () => {
    const p = projectPlan({ template: 'auto_transfer_payday', monthlyAmount: 150, targetAmount: null, startDate: START }, { features: features(), accounts: [] });
    expectWellFormed(p);
    expect(p.metric).toBe('cushion');
    expect(p.withPlan[4]?.value).toBe(1000);
    expect(p.withPlanLow[4]?.value).toBe(820);
    expect(new Set(values(p.baseline))).toEqual(new Set([400]));
    expect(p.milestones[0]).toEqual({ month: 4, label: '$1,000 starter buffer', value: 1000 });
    // 1 month of essentials ($2,000) at month 11; 3 months ($6,000) is beyond the 36-month cap → horizon 36, crossed at 38 → not shown.
    expect(p.milestones.map((m) => m.label)).toContain('1 month of essentials');
    expect(p.horizonMonths).toBe(36);
    expect(p.target).toBe(6000);
    expect(p.assumptions[0]).toBe('Starting from your $400 cushion');
  });

  it('grows the baseline by observed savings and uses the 12-month floor for a plan target', () => {
    const p = projectPlan(
      { template: 'auto_transfer_payday', monthlyAmount: 200, targetAmount: 600, startDate: START },
      { features: features({ categoryMonthly: { transfer_savings: 100 } }), accounts: [] },
    );
    expectWellFormed(p);
    expect(p.target).toBe(1000);
    expect(p.horizonMonths).toBe(12);
    expect(p.baseline[12]?.value).toBe(1600);
    expect(p.withPlan[12]?.value).toBe(4000);
    expect(p.assumptions[1]).toBe('Based on your usual $100/month to savings');
  });

  it('moves idle cash once, in month 1', () => {
    const p = projectPlan({ template: 'move_idle_cash', monthlyAmount: 1200, targetAmount: 1200, startDate: START }, { features: features(), accounts: [] });
    expect(values(p.withPlan).slice(0, 4)).toEqual([400, 1600, 1600, 1600]);
    expect(values(p.withPlanLow).slice(0, 2)).toEqual([400, 1240]);
    expect(p.milestones[0]).toMatchObject({ month: 1, value: 1000 });
  });

  it('uses the goal target when a savings goal applies', () => {
    const goal: Goal = {
      id: 'g1', userId: 'u1', kind: 'big_purchase', label: 'new laptop', targetAmount: 2200, targetDate: null,
      sourceText: null, status: 'active', createdAt: '2026-10-01T00:00:00Z',
    };
    const p = projectPlan({ template: 'auto_transfer_payday', monthlyAmount: 300, targetAmount: null, startDate: START }, { features: features(), accounts: [], goal });
    expect(p.metric).toBe('goal');
    expect(p.label).toBe('New laptop');
    expect(p.target).toBe(2200);
    expect(p.milestones.find((m) => m.label === 'New laptop reached')?.month).toBe(6);
  });

  it('tracks the FHSA balance for FHSA contributions', () => {
    const p = projectPlan(
      { template: 'fhsa_contribution', monthlyAmount: 500, targetAmount: 6000, startDate: START },
      { features: features(), accounts: [account('f1', 'fhsa', 2000, null)] },
    );
    expect(p.label).toBe('FHSA balance');
    expect(p.withPlan[12]?.value).toBe(8000);
    expect(p.milestones).toEqual([{ month: 12, label: 'FHSA balance reached', value: 8000 }]);
  });
});

describe('projectPlan — debt avalanche', () => {
  it('Jordan: $3,200 card at 21.99%, $100 extra on an assumed 3% minimum → paid off at month 20', () => {
    const accounts = [account('car', 'car_loan', 9000, 6.9), account('card', 'credit_card', 3200, 21.99)];
    expect(avalancheTarget(accounts)?.id).toBe('card');
    const p = projectPlan({ template: 'debt_avalanche', monthlyAmount: 100, targetAmount: 3200, startDate: START }, { features: features(), accounts });
    expectWellFormed(p);
    expect(p.metric).toBe('debt');
    expect(p.label).toBe('Card balance');
    expect(p.target).toBe(0);
    expect(payoffMonths(3200, 21.99, 196)).toBe(20);
    expect(p.milestones).toEqual([{ month: 20, label: 'Paid off', value: 0 }]);
    expect(p.horizonMonths).toBe(20);
    expect(p.withPlan[20]?.value).toBe(0);
    expect(p.withPlan[19]?.value).toBeGreaterThan(0);
    expect(p.baseline[20]?.value).toBeGreaterThan(1000);    // 3% minimum alone takes ~52 months
    expect(p.withPlanLow[20]?.value).toBeGreaterThan(0);
    for (let m = 1; m <= p.horizonMonths; m++) {
      expect(p.withPlan[m]?.value ?? 0).toBeLessThanOrEqual(p.withPlanLow[m]?.value ?? 0);
      expect(p.withPlanLow[m]?.value ?? 0).toBeLessThanOrEqual(p.baseline[m]?.value ?? 0);
      expect(p.withPlan[m]?.value ?? 0).toBeLessThanOrEqual(p.withPlan[m - 1]?.value ?? 0);
    }
    expect(p.assumptions).toEqual([
      '$3,200 at 21.99% interest', 'Current payment $96/month (assumed 3% minimum)', 'Low case: 70% of the extra ($70/month)',
    ]);
  });

  it('uses observed payments to the targeted account and says when the baseline never clears', () => {
    const accounts = [account('card', 'credit_card', 10000, 29.99)];
    const txs = ['2026-07-10', '2026-08-10', '2026-09-10'].flatMap((d) => [payment(d, 200, 'card'), payment(d, 400, 'other')]);
    const p = projectPlan(
      { template: 'debt_avalanche', monthlyAmount: 150, targetAmount: null, startDate: '2026-10-01' },
      { features: features(), accounts, transactions: txs },
    );
    expectWellFormed(p);
    expect(p.assumptions[1]).toBe('Current payment $200/month (seen in your last 3 months)');
    expect(p.assumptions[2]).toBe('At $200/month alone it never clears');
    expect(p.baseline[p.horizonMonths]?.value).toBeGreaterThan(10000);
  });
});

describe('projectPlan — category cap', () => {
  it('frees (usual − cap) each month', () => {
    const p = projectPlan(
      { template: 'category_cap', monthlyAmount: 200, targetAmount: null, category: 'food_delivery', startDate: START },
      { features: features({ categoryMonthly: { food_delivery: 350 } }), accounts: [] },
    );
    expectWellFormed(p);
    expect(p.metric).toBe('freed_cash');
    expect(p.horizonMonths).toBe(12);
    expect(p.withPlan[12]?.value).toBe(1800);
    expect(p.withPlanLow[12]?.value).toBe(1260);
    expect(p.baseline[12]?.value).toBe(0);
    expect(p.milestones).toEqual([{ month: 7, label: '$1,000 freed up', value: 1000 }]);
    expect(p.assumptions[0]).toBe('Your usual $350/month on food delivery');
  });
});

describe('projectPlan — never NaN', () => {
  const templates: StrategyTemplateId[] = ['auto_transfer_payday', 'category_cap', 'debt_avalanche', 'starter_buffer', 'move_idle_cash', 'fhsa_contribution', 'round_up'];
  it('handles empty data and zero amounts for every template', () => {
    const empty = features({ monthlyIncome: 0, monthlySpend: 0, monthlyEssentials: 0, cushionBalance: 0 });
    for (const template of templates) {
      for (const amount of [0, 150, Number.NaN]) {
        const p = projectPlan({ template, monthlyAmount: amount, targetAmount: null, startDate: START }, { features: empty, accounts: [] });
        expectWellFormed(p);
        expect(JSON.stringify(p)).not.toMatch(/NaN|Infinity/);
      }
    }
  });
});

describe('fitCheck', () => {
  const f = features({ monthlyIncome: 3600, monthlySpend: 3200 }); // $400 left over
  it('grades by share of the usual left-over', () => {
    expect(fitCheck(150, f)).toMatchObject({ verdict: 'fits', monthlyLeftOver: 400, shareOfLeftOver: 0.375 });
    expect(fitCheck(200, f).verdict).toBe('fits');
    expect(fitCheck(300, f).verdict).toBe('stretch');
    expect(fitCheck(400, f).verdict).toBe('stretch');
    expect(fitCheck(450, f).verdict).toBe('too_much');
    expect(fitCheck(150, f).note).toBe('Uses 38% of your usual $400 left over');
  });

  it('is too much when nothing is left over', () => {
    expect(fitCheck(50, features({ monthlyIncome: 3000, monthlySpend: 3100 }))).toMatchObject({ verdict: 'too_much', shareOfLeftOver: null, monthlyLeftOver: -100 });
  });

  it('always fits a cap, which frees money', () => {
    const r = fitCheck(200, features({ monthlyIncome: 3000, monthlySpend: 3100, categoryMonthly: { food_delivery: 350 } }), { template: 'category_cap', category: 'food_delivery' });
    expect(r).toMatchObject({ verdict: 'fits', shareOfLeftOver: null, note: 'Frees about $150 a month instead of costing you' });
  });

  it('judges a one-time idle-cash move against idle chequing', () => {
    expect(fitCheck(1000, features({ idleChequing: 1500 }), { template: 'move_idle_cash' }).verdict).toBe('fits');
    expect(fitCheck(1800, features({ idleChequing: 1500 }), { template: 'move_idle_cash' }).verdict).toBe('stretch');
    expect(fitCheck(5000, features({ idleChequing: 1500 }), { template: 'move_idle_cash' }).verdict).toBe('too_much');
  });
});

describe('goalHorizonMonths (goal plans look as far as the date needs)', () => {
  it('max(36, months to the date + 3), capped at 60; 36 without a date', () => {
    expect(goalHorizonMonths(START, null)).toBe(36);
    expect(goalHorizonMonths(START, addMonths(START, 12))).toBe(36);
    expect(goalHorizonMonths(START, addMonths(START, 48))).toBe(51);
    expect(goalHorizonMonths(START, addMonths(START, 57))).toBe(60);
    expect(goalHorizonMonths(START, addMonths(START, 120))).toBe(60);
    expect([36, 51, 60].map(horizonYears)).toEqual([3, 4, 5]);
  });

  it('maxHorizonMonths lets a debt payoff past 36 months show, never past 60', () => {
    // 3% minimum on $10,000 at 21.99% clears in a little over 4 years.
    const accounts = [account('card', 'credit_card', 10000, 21.99)];
    const base = { template: 'debt_avalanche' as const, monthlyAmount: 0, targetAmount: null, startDate: START };
    const ctx = { features: features(), accounts };
    const plain = projectPlan(base, ctx);
    expect(plain.horizonMonths).toBe(36);
    expect(plain.milestones).toEqual([]);
    const capped = projectPlan({ ...base, maxHorizonMonths: 120 }, ctx);
    const paid = capped.milestones.find((m) => m.label === 'Paid off')?.month ?? 0;
    expect(paid).toBeGreaterThan(36);
    expect(paid).toBeLessThanOrEqual(60);
    expect(capped.horizonMonths).toBe(paid);
    expect(projectPlan({ ...base, maxHorizonMonths: 40 }, ctx).horizonMonths).toBe(40);
  });
});
