import { describe, expect, it } from 'vitest';
import type { PulseStrategy, Strategy } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { computeFeatures } from './features.ts';
import { strategyFromAction, strategyFromPulse, strategyProgress } from './strategy.ts';
import { strategyDetail } from './strategyDetail.ts';
import { everyMonth, makeEconomy, makeInput, tx } from './testFixtures.ts';

function strategy(overrides: Partial<Strategy>): Strategy {
  return {
    id: 's1', userId: 'u1', source: 'suggestion', template: 'auto_transfer_payday', title: 'Save', category: null,
    monthlyAmount: 300, targetAmount: 1800, startDate: '2026-07-01', endDate: '2027-01-01', status: 'active',
    closeReason: null, pulseId: null, goalId: null, createdAt: '2026-07-01T00:00:00Z', ...overrides,
  };
}

function progress(s: Strategy, input: EngineInput): ReturnType<typeof strategyProgress> {
  return strategyProgress(s, input, computeFeatures(input));
}

const TODAY = '2026-10-01'; // 3 months after start
const income = everyMonth(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'], [{ category: 'salary', amount: 4000, day: 1 }]);

describe('strategyFromAction / strategyFromPulse', () => {
  it('builds an active strategy with an end date', () => {
    const s = strategyFromAction('u1', { kind: 'create_strategy', template: 'category_cap', monthlyAmount: 200, months: 3, targetAmount: null, category: 'food_delivery' }, 'Cap delivery', '2026-10-23');
    expect(s).toMatchObject({ source: 'suggestion', category: 'food_delivery', startDate: '2026-10-23', endDate: '2027-01-23', status: 'active', closeReason: null });
  });

  it('reads the category from a pulse cap and sets a savings target', () => {
    const pulse: PulseStrategy = {
      id: 'p1', username: 'QuietOtter27', ageBand: '25-34', incomeBand: '$50–75k', title: '$200/month food delivery cap',
      description: 'Cap delivery at $200', template: 'category_cap', monthlyAmount: 200, durationMonths: 3, resultText: '',
      triedCount: 10, completedCount: 7, isExample: true,
    };
    expect(strategyFromPulse('u1', pulse, '2026-01-31')).toMatchObject({ source: 'pulse', category: 'food_delivery', targetAmount: null, endDate: '2026-04-30' });
    expect(strategyFromPulse('u1', { ...pulse, template: 'auto_transfer_payday', title: 'Payday transfer' }, '2026-01-01'))
      .toMatchObject({ category: null, targetAmount: 600 });
  });
});

describe('strategyProgress — savings', () => {
  const s = strategy({});
  const transfers = (amount: number): EngineInput => makeInput({
    today: TODAY, transactions: [...income, ...everyMonth(['2026-07', '2026-08', '2026-09'], [{ category: 'transfer_savings', amount }])],
  });

  it('is on track within ±10%', () => {
    const p = progress(s, transfers(300));
    expect(p.status).toBe('on_track');
    expect(p.actualSoFar).toBe(900);
    expect(p.pctComplete).toBe(0.5);
    expect(p.drivers[0]).toContain('$900');
  });

  it('is ahead above +10%', () => {
    expect(progress(s, transfers(400)).status).toBe('ahead');
  });

  it('is behind below −10% and explains it from spending, with CPI context', () => {
    const input = makeInput({
      today: TODAY, economy: makeEconomy(),
      transactions: [
        ...income,
        ...everyMonth(['2026-07', '2026-08', '2026-09'], [{ category: 'transfer_savings', amount: 100 }]),
        ...everyMonth(['2026-04', '2026-05', '2026-06'], [{ category: 'restaurants', amount: 100 }]),
        ...everyMonth(['2026-07', '2026-08', '2026-09'], [{ category: 'restaurants', amount: 350 }]),
      ],
    });
    const p = progress(s, input);
    expect(p.status).toBe('behind');
    expect(p.drivers.join(' ')).toContain('Spending on restaurants & coffee ran about $2');
    expect(p.drivers.join(' ')).toContain('Restaurant prices rose 3.1% over the past year, so a small part of this is price.');
    for (const d of p.drivers) expect(d).not.toMatch(/fail|should have|bad/i);
  });

  it('is not started before the start date or with no activity in the first days', () => {
    expect(progress(strategy({ startDate: '2026-11-01' }), makeInput({ today: TODAY })).status).toBe('not_started');
    expect(progress(strategy({ startDate: '2026-09-28' }), makeInput({ today: TODAY })).status).toBe('not_started');
  });
});

describe('strategyProgress — category cap', () => {
  const cap = strategy({ template: 'category_cap', category: 'groceries', monthlyAmount: 500, targetAmount: null });
  const groceries = (amount: number): EngineInput => makeInput({
    today: TODAY, economy: makeEconomy(),
    transactions: [...income, ...everyMonth(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'], [{ category: 'groceries', amount }])],
  });

  it('is ahead when spending is well under the cap', () => {
    expect(progress(cap, groceries(300)).status).toBe('ahead');
  });

  it('is on track near the cap', () => {
    expect(progress(cap, groceries(500)).status).toBe('on_track');
  });

  it('is behind over the cap and mentions grocery inflation', () => {
    const p = progress(cap, groceries(650));
    expect(p.status).toBe('behind');
    expect(p.drivers.join(' ')).toContain('Grocery prices rose 4.2% over the past year, so a small part of this is price.');
    expect(p.pctComplete).toBeCloseTo(0.5, 1);
  });
});

describe('strategyProgress — debt avalanche', () => {
  it('counts payments above the pre-strategy baseline', () => {
    const s = strategy({ template: 'debt_avalanche', monthlyAmount: 200, targetAmount: 3000 });
    const input = makeInput({
      today: TODAY,
      transactions: [
        ...income,
        ...everyMonth(['2026-04', '2026-05', '2026-06'], [{ category: 'loan_payment', amount: 100 }]),
        ...everyMonth(['2026-07', '2026-08', '2026-09'], [{ category: 'loan_payment', amount: 300 }]),
        tx('2026-06-30', 0.01, 'other'),
      ],
    });
    const p = progress(s, input);
    expect(p.actualSoFar).toBeCloseTo(600, -1);
    expect(p.status).toBe('on_track');
  });
});

describe('QA m2: a cap\'s first days vs its status and the detail chart', () => {
  // Jordan: "Cap food delivery at $430/month" started Oct 23, one $21 order on Oct 24.
  const cap = strategy({
    template: 'category_cap', title: 'Cap food delivery at $430/month', category: 'food_delivery', monthlyAmount: 430, targetAmount: null,
    startDate: '2026-10-23', endDate: '2027-01-23',
  });
  const history = everyMonth(['2026-07', '2026-08', '2026-09'], [{ category: 'food_delivery', amount: 550, day: 10 }]);
  const input = makeInput({ today: '2026-10-24', transactions: [...income, ...history, tx('2026-10-24', 20.91, 'food_delivery')] });

  it('one order on day one is not "behind": the first half-month is judged against the whole month\'s cap', () => {
    const p = progress(cap, input);
    expect(p.status).toBe('on_track');
    expect(p.why.now[1]).toMatchObject({ label: 'Allowed this month', value: '$430' });
  });

  it('already over the whole month\'s cap in the first days is behind, and the detail never says "on pace"', () => {
    const over = makeInput({ today: '2026-10-26', transactions: [...income, ...history, tx('2026-10-25', 500, 'food_delivery')] });
    const p = progress(cap, over);
    expect(p.status).toBe('behind');
    const d = strategyDetail(cap, p, over, computeFeatures(over), null);
    expect(d.finishEstimate.date === null || (d.finishEstimate.monthsLate ?? 0) >= 1).toBe(true);
  });

  it('the detail starts at month 0 = the start month and plots no progress for a month that has not ended', () => {
    const p = progress(cap, input);
    const d = strategyDetail(cap, p, input, computeFeatures(input), null);
    expect(d.actual).toEqual([{ month: 0, value: 0 }]);
    expect(d.projected[0]?.month).toBe(0);
    expect(d.finishEstimate).toEqual({ date: '2027-01-23', monthsLate: 0 });
  });
});
