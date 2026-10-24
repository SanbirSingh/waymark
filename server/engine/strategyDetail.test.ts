import { describe, expect, it } from 'vitest';
import type { Account, Features, PulseStrategy, Strategy, StrategyProgress, Transaction, TxCategory } from '../../shared/types.ts';
import type { StrategyDetailResponse } from '../../shared/insights.ts';
import type { EngineInput } from './types.ts';
import { strategyDetail } from './strategyDetail.ts';
import { makeInput } from './testFixtures.ts';

function features(overrides: Partial<Features> = {}): Features {
  return {
    ageBand: '25-34', lifeStage: 'building', monthlyIncome: 4000, incomeVolatility: 0, monthlyEssentials: 2000,
    monthlySpend: 3000, savingsRate: 0.25, liquidAssets: 3000, cushionBalance: 2000, cushionMonths: 1,
    emergencyTargetMonths: 3, idleChequing: 0, totalDebt: 0, highInterestDebt: 0, debtToIncome: 0, netWorth: 3000,
    rentDetected: true, hasCarLoan: false, hasMortgage: false, categoryMonthly: {}, categoryTrendPct: {},
    split: { needs: 0.5, wants: 0.25, savings: 0.25 }, ...overrides,
  };
}

function strategy(overrides: Partial<Strategy>): Strategy {
  return {
    id: 's1', userId: 'u1', source: 'suggestion', template: 'auto_transfer_payday', title: 'Save', category: null,
    monthlyAmount: 300, targetAmount: 1800, startDate: '2026-07-01', endDate: '2027-01-01', status: 'active',
    closeReason: null, pulseId: null, goalId: null, createdAt: '2026-07-01T00:00:00Z', ...overrides,
  };
}

const PROGRESS: StrategyProgress = {
  strategyId: 's1', status: 'on_track', pctComplete: 0.5, expectedSoFar: 900, actualSoFar: 900, drivers: [],
  why: { now: [], expected: [], because: '' },
};

let seq = 0;
function tx(date: string, amount: number, category: TxCategory, accountId: string | null = null, direction: 'in' | 'out' = 'out'): Transaction {
  seq += 1;
  return { id: `t${seq}`, userId: 'u1', date, amount, direction, merchant: category, category, accountId, time: null, source: 'seed', note: null };
}

function monthly(months: string[], amount: number, category: TxCategory, accountId: string | null = null): Transaction[] {
  return months.map((m) => tx(`${m}-05`, amount, category, accountId));
}

function account(id: string, type: Account['type'], balance: number, interestRate: number | null): Account {
  return { id, userId: 'u1', type, name: type, balance, interestRate, updatedAt: '2026-10-01' };
}

function detail(s: Strategy, input: Partial<EngineInput>, f: Features = features(), pulse: PulseStrategy | null = null): StrategyDetailResponse {
  return strategyDetail(s, PROGRESS, makeInput(input), f, pulse);
}

const values = (series: { value: number }[]): number[] => series.map((p) => p.value);

function expectWellFormed(d: StrategyDetailResponse): void {
  for (const series of [d.planned, d.actual, d.projected]) {
    series.forEach((p, i) => {
      expect(Number.isInteger(p.month)).toBe(true);
      expect(Number.isFinite(p.value)).toBe(true);
      expect(Math.round(p.value * 100) / 100).toBe(p.value);
      if (i > 0) expect(p.month).toBe((series[i - 1]?.month ?? -2) + 1);
    });
  }
  const months = d.checkpoints.map((c) => c.month);
  expect([...months].sort((a, b) => a - b)).toEqual(months);
  expect(JSON.stringify(d)).not.toMatch(/NaN|Infinity/);
}

const JUL_SEP = ['2026-07', '2026-08', '2026-09'];
const APR_JUN = ['2026-04', '2026-05', '2026-06'];

describe('strategyDetail — savings', () => {
  it('on plan: planned, actual, projected and checkpoints line up', () => {
    const d = detail(strategy({}), { today: '2026-10-01', transactions: monthly(JUL_SEP, 300, 'transfer_savings') });
    expectWellFormed(d);
    expect(values(d.planned)).toEqual([0, 300, 600, 900, 1200, 1500, 1800]);
    // Month 4 (October) has only just started: no actual point for it, the projection starts at month 3.
    expect(values(d.actual)).toEqual([0, 300, 600, 900]);
    expect(d.projected[0]).toEqual({ month: 3, value: 900 });
    expect(d.projected[d.projected.length - 1]?.month).toBe(6);
    expect(d.projected.every((p) => p.value <= 1800)).toBe(true);
    expect(d.finishEstimate.monthsLate).toBe(0);
    expect(d.checkpoints).toEqual([
      { month: 2, label: '$600 saved by month 2', met: true },
      { month: 3, label: '$900 saved by month 3', met: true },
      { month: 5, label: '$1,500 saved by month 5', met: null },
      { month: 6, label: '$1,800 saved by month 6', met: null },
    ]);
    expect(d.steps.length).toBeGreaterThanOrEqual(2);
    expect(d.peers).toBeNull();
  });

  it('counts investments as savings too', () => {
    const d = detail(strategy({}), {
      today: '2026-10-01', transactions: [...monthly(JUL_SEP, 200, 'transfer_savings'), ...monthly(JUL_SEP, 100, 'investments')],
    });
    expect(values(d.actual)).toEqual([0, 300, 600, 900]);
  });

  it('behind: projects a late finish at the observed pace', () => {
    const d = strategyDetail(strategy({}), { ...PROGRESS, status: 'behind' }, makeInput({ today: '2026-10-01', transactions: monthly(JUL_SEP, 100, 'transfer_savings') }), features(), null);
    expectWellFormed(d);
    // pace ≈ $99/month → 1,500 more takes ~15 months → about 12 months late
    expect(d.finishEstimate.monthsLate).toBe(12);
    expect(d.finishEstimate.date).toBe('2028-01-06'); // start + 18.2 months
    expect(d.projected[d.projected.length - 1]?.month).toBe(18);
    expect(d.checkpoints[0]?.met).toBe(false);
  });

  it('no activity: the plan never finishes at this pace', () => {
    const d = detail(strategy({}), { today: '2026-10-01', transactions: [] });
    expect(d.finishEstimate).toEqual({ date: null, monthsLate: null });
    expect(values(d.projected).every((v) => v === 0)).toBe(true);
  });

  it('reached early: one-time move counted in month 1, nothing left to project', () => {
    const s = strategy({ template: 'move_idle_cash', monthlyAmount: 1000, targetAmount: 1000, endDate: '2026-08-01' });
    const d = detail(s, { today: '2026-09-15', transactions: [tx('2026-07-03', 1000, 'transfer_savings')] });
    expectWellFormed(d);
    expect(values(d.planned)).toEqual([0, 1000]);
    expect(values(d.actual)).toEqual([0, 1000]);
    expect(d.projected).toEqual([]);
    expect(d.finishEstimate).toEqual({ date: '2026-08-01', monthsLate: 0 });
    expect(d.checkpoints).toEqual([{ month: 1, label: '$1,000 saved by month 1', met: true }]);
  });

  it('not started yet: plan only', () => {
    const d = detail(strategy({ startDate: '2026-11-01', endDate: '2027-05-01' }), { today: '2026-10-23' });
    expect(d.actual).toEqual([]);
    expect(d.projected).toEqual([]);
    expect(d.finishEstimate).toEqual({ date: '2027-05-01', monthsLate: 0 });
    expect(d.checkpoints.every((c) => c.met === null)).toBe(true);
  });
});

describe('strategyDetail — debt avalanche', () => {
  it('counts payments above the pre-start baseline on the targeted account only', () => {
    const accounts = [account('card', 'credit_card', 3200, 21.99), account('car', 'car_loan', 9000, 6.9)];
    const transactions = [
      ...monthly(APR_JUN, 96, 'loan_payment', 'card'),
      ...monthly(JUL_SEP, 196, 'loan_payment', 'card'),
      ...monthly([...APR_JUN, ...JUL_SEP], 400, 'loan_payment', 'car'),
      tx('2026-08-20', 900, 'loan_payment', 'car'), // a one-off car payment must not count
    ];
    const s = strategy({ template: 'debt_avalanche', title: 'Extra $100 to the card', monthlyAmount: 100, targetAmount: null, endDate: '2027-07-01' });
    const d = detail(s, { today: '2026-10-01', accounts, transactions });
    expectWellFormed(d);
    expect(values(d.planned).slice(0, 4)).toEqual([0, 100, 200, 300]);
    expect(values(d.actual).slice(0, 4)).toEqual([0, 100, 200, 300]);
    expect(d.checkpoints[0]).toEqual({ month: 3, label: '$300 extra paid by month 3', met: true });
    expect(d.steps[0]?.title).toBe('Pay $100 extra on your 21.99% card');
    expect(d.finishEstimate.monthsLate).toBe(0);
  });
});

describe('strategyDetail — category cap', () => {
  const s = strategy({ template: 'category_cap', title: 'Cap food delivery', category: 'food_delivery', monthlyAmount: 200, targetAmount: null, endDate: '2026-10-01' });

  it('compares money freed against the plan', () => {
    const transactions = [...monthly(APR_JUN, 350, 'food_delivery'), ...monthly(JUL_SEP, 180, 'food_delivery')];
    const d = detail(s, { today: '2026-10-15', transactions });
    expectWellFormed(d);
    expect(values(d.planned)).toEqual([0, 150, 300, 450]);
    expect(values(d.actual)).toEqual([0, 170, 340, 510]);
    expect(d.projected).toEqual([]);
    expect(d.finishEstimate).toEqual({ date: '2026-10-01', monthsLate: 0 });
    expect(d.checkpoints.map((c) => c.met)).toEqual([true, true, true]);
    expect(d.checkpoints[0]?.label).toBe('$150 freed by month 1');
    expect(d.steps[0]?.title).toBe('Cap food delivery at $200 a month');
  });

  it('when usual spend is already under the cap, checks staying under it (cumulative, ±10%)', () => {
    const transactions = [...monthly(APR_JUN, 100, 'food_delivery'), ...monthly(['2026-07', '2026-08'], 150, 'food_delivery'), tx('2026-09-05', 400, 'food_delivery')];
    const d = detail(s, { today: '2026-10-15', transactions });
    expectWellFormed(d);
    expect(values(d.planned)).toEqual([0, 0, 0, 0]);
    expect(values(d.actual)).toEqual([0, 50, 100, 0]);
    expect(d.checkpoints).toEqual([
      { month: 1, label: 'Under the cap through month 1', met: true },
      { month: 2, label: 'Under the cap through month 2', met: true },
      { month: 3, label: 'Under the cap through month 3', met: false }, // $700 spent vs $600 allowed
    ]);
  });
});

describe('strategyDetail — peers', () => {
  it('attaches example peer outcomes for Pulse strategies', () => {
    const pulse: PulseStrategy = {
      id: 'pulse-001', username: 'QuietOtter27', ageBand: '25-34', incomeBand: '$50–75k', title: 'Payday transfer', description: '',
      template: 'auto_transfer_payday', monthlyAmount: 300, durationMonths: 6, resultText: '', triedCount: 250, completedCount: 170, isExample: true,
    };
    const d = detail(strategy({ source: 'pulse' }), { today: '2026-10-01' }, features(), pulse);
    expect(d.peers?.isExample).toBe(true);
    expect(d.peers?.finishRate).toBe(0.68);
  });
});
