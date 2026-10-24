import { describe, expect, it } from 'vitest';
import type { TrendSignal } from '../../shared/insights.ts';
import type { Goal, Strategy } from '../../shared/types.ts';
import type { AccountMove } from '../../shared/accounts.ts';
import { computeFeatures } from './features.ts';
import {
  fullPlanMonths, goalProgress, monthLeftOver, monthlyCheckIn, planPhase, planReview, planSeries, predictPlan, shortfallAtStart, type PlanBasis,
} from './planTracking.ts';
import { addMonths } from './dates.ts';
import { BECAUSE_MAX, LABEL_MAX, VALUE_MAX } from './why.ts';
import { acct, everyMonth, makeInput, PRIOR_3, SIX_MONTHS, TODAY, tx } from './testFixtures.ts';
import type { EngineInput } from './types.ts';

const PLAN_MONTHS = ['2026-07', '2026-08', '2026-09'];
const B = (startAmount: number): PlanBasis => ({ startAmount, plannedMonthly: null });

function planGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: 'g1', userId: 'u1', kind: 'big_purchase', label: 'Trip', targetAmount: 3000, targetDate: '2027-06-30',
    sourceText: null, status: 'active', createdAt: '2026-07-01T12:00:00.000Z', ...overrides,
  };
}

function strategy(overrides: Partial<Strategy> = {}): Strategy {
  return {
    id: 's1', userId: 'u1', source: 'intent', template: 'auto_transfer_payday', title: 'Auto-transfer $173 every payday',
    category: null, monthlyAmount: 375, targetAmount: 3000, startDate: '2026-07-01', endDate: '2027-06-30', status: 'active',
    closeReason: null, pulseId: null, goalId: 'g1', createdAt: '2026-07-01T12:00:00.000Z', ...overrides,
  };
}

/** Steady income and bills, plus monthly transfers to savings during the plan. */
function inputWith(savedPerMonth: number[], extra: ReturnType<typeof tx>[] = []): EngineInput {
  return makeInput({
    accounts: [acct('chequing', 1000)],
    transactions: [
      ...everyMonth(SIX_MONTHS, [
        { category: 'salary', amount: 2000, day: 1 }, { category: 'salary', amount: 2000, day: 15 },
        { category: 'rent', amount: 1500 }, { category: 'groceries', amount: 400 },
      ]),
      ...savedPerMonth.map((amount, i) => tx(`${PLAN_MONTHS[i] ?? '2026-09'}-05`, amount, 'transfer_savings')),
      ...extra,
    ],
  });
}

function expectRowsWithinLimits(rows: { label: string; value: string }[]): void {
  for (const r of rows) {
    expect(r.label.length).toBeLessThanOrEqual(LABEL_MAX);
    expect(r.value.length).toBeLessThanOrEqual(VALUE_MAX);
  }
}

describe('fullPlanMonths', () => {
  it('counts the start month only when the plan began by the 3rd', () => {
    expect(fullPlanMonths('2026-07-01', TODAY)).toEqual(PLAN_MONTHS);
    expect(fullPlanMonths('2026-07-15', TODAY)).toEqual(['2026-08', '2026-09']);
    expect(fullPlanMonths('2026-10-10', TODAY)).toEqual([]);
  });
});

describe('goalProgress', () => {
  it('emergency fund: adds the cushion already set aside to transfers since the start', () => {
    const input = inputWith([310, 310, 310]);
    const p = goalProgress(planGoal({ kind: 'emergency_fund' }), [strategy()], input, computeFeatures(input), B(200));
    expect(p.current).toBe(200 + 930 + 0);
    expect(p.target).toBe(3000);
    expect(p.plannedMonthly).toBe(375);
    expect(p.status).toBe('behind');
  });
});

describe('predictPlan', () => {
  it('behind: habit pace below plan, with the basis saying so and dates ordered', () => {
    const input = inputWith([300, 320, 310]);
    const pred = predictPlan(planGoal(), [strategy()], input, computeFeatures(input), [], TODAY, B(0));
    expect(pred.basis[0]).toMatchObject({ label: 'Saved per month', value: '$310 (plan $375)', tone: 'caution' });
    expect(pred.likelyDate).not.toBeNull();
    expect(pred.earlyDate! <= pred.likelyDate!).toBe(true);
    expect(pred.likelyDate! <= (pred.lateDate ?? '9999')).toBe(true);
    expect(pred.onTimeChance).not.toBeNull();
    expectRowsWithinLimits(pred.basis);
  });

  it('ahead: a faster habit predicts an earlier date than the behind case', () => {
    const behind = inputWith([300, 300, 300]);
    const ahead = inputWith([600, 600, 600]);
    const slow = predictPlan(planGoal(), [strategy()], behind, computeFeatures(behind), [], TODAY, B(0));
    const fast = predictPlan(planGoal(), [strategy()], ahead, computeFeatures(ahead), [], TODAY, B(0));
    expect(fast.likelyDate! < slow.likelyDate!).toBe(true);
    expect(fast.onTimeChance).toBe('high');
    expect(goalProgress(planGoal(), [strategy()], ahead, computeFeatures(ahead), B(0)).status).toBe('ahead');
  });

  it('no full month yet: uses the plan pace and says so', () => {
    const input = inputWith([]);
    const goal = planGoal({ createdAt: '2026-10-10T12:00:00.000Z' });
    const pred = predictPlan(goal, [strategy({ startDate: '2026-10-10' })], input, computeFeatures(input), [], TODAY, B(0));
    expect(pred.basis[0]).toMatchObject({ label: 'Pace used', value: 'Plan, no history' });
    expect(pred.likelyDate).not.toBeNull();
    expect(pred.earlyDate! <= pred.likelyDate!).toBe(true);
    expect(pred.likelyDate! <= pred.lateDate!).toBe(true);
  });

  it('uses the promised pace from the plan basis (a deficit plan promising $0 predicts no date)', () => {
    const input = inputWith([]);
    const goal = planGoal({ createdAt: '2026-10-10T12:00:00.000Z', kind: 'emergency_fund', targetAmount: 1000 });
    const pred = predictPlan(goal, [strategy({ startDate: '2026-10-10' })], input, computeFeatures(input), [], TODAY, { startAmount: 400, plannedMonthly: 0 });
    expect(pred.likelyDate).toBeNull();
    expect(pred.lateDate).toBeNull();
    expect(pred.basis.find((r) => r.label === 'Plan per month')?.value).toBe('$0/mo');
    expect(pred.onTimeChance).toBe('low');
  });

  it('reports cap adherence and the category trend', () => {
    const cap = strategy({ id: 's2', template: 'category_cap', title: 'Cap food delivery at $200/month', category: 'food_delivery', monthlyAmount: 200, targetAmount: null });
    const delivery = [...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 300, day: 9 }]),
      tx('2026-07-09', 180, 'food_delivery'), tx('2026-08-09', 260, 'food_delivery'), tx('2026-09-09', 190, 'food_delivery')];
    const input = inputWith([375, 375, 375], delivery);
    const signal: TrendSignal = {
      id: 'category:food_delivery', subject: { kind: 'category', key: 'food_delivery', label: 'Food delivery' }, points: [],
      direction: 'up', changePct: 20, streakMonths: 2, spike: null, priceChangePct: null, goodDirection: 'down', severity: 0.5, headline: 'Up',
    };
    const pred = predictPlan(planGoal(), [strategy(), cap], input, computeFeatures(input), [signal], TODAY, B(0));
    expect(pred.basis.find((r) => r.label === 'Food delivery under cap')?.value).toBe('2 of 3 months');
    expect(pred.basis.find((r) => r.label === 'Food delivery trend')?.value).toBe('up 2 months');
    expectRowsWithinLimits(pred.basis);
  });
});

describe('planSeries', () => {
  it('planned/actual/predicted are cumulative and finite, prediction starts at the current amount', () => {
    const input = inputWith([310, 310, 310]);
    const s = planSeries(planGoal(), [strategy()], input, computeFeatures(input), TODAY, B(0));
    expect(s.planned[0]?.value).toBe(0);
    expect(s.actual.length).toBeGreaterThan(1);
    expect(s.actual[s.actual.length - 1]?.value).toBe(930);
    expect(s.predicted[0]?.value).toBe(930);
    for (let i = 0; i < s.predicted.length; i++) {
      expect(s.predictedLow[i]!.value).toBeLessThanOrEqual(s.predicted[i]!.value);
      expect(s.predicted[i]!.value).toBeLessThanOrEqual(s.predictedHigh[i]!.value);
    }
  });
});

describe('monthlyCheckIn', () => {
  it('behind ≥ 15% suggests an adjustment; on plan does not', () => {
    const input = inputWith([375, 300, 380]);
    const f = computeFeatures(input);
    const jul = monthlyCheckIn(planGoal(), [strategy()], '2026-07', input, f, [], B(0));
    const aug = monthlyCheckIn(planGoal(), [strategy()], '2026-08', input, f, [], B(0));
    expect(jul).toMatchObject({ month: '2026-07', status: 'on_track', suggestAdjust: false, note: null });
    expect(aug).toMatchObject({ status: 'behind', suggestAdjust: true });
    expect(aug.why.now[0]).toMatchObject({ label: 'Saved in Aug', value: '$300' });
    expectRowsWithinLimits([...aug.why.now, ...aug.why.expected]);
    expect(aug.why.because.length).toBeLessThanOrEqual(BECAUSE_MAX);
  });

  it('a cap missed two months running suggests an adjustment even when savings are on plan', () => {
    const cap = strategy({ id: 's2', template: 'category_cap', title: 'Cap food delivery', category: 'food_delivery', monthlyAmount: 200, targetAmount: null });
    const input = inputWith([375, 375, 375], [tx('2026-08-09', 260, 'food_delivery'), tx('2026-09-09', 290, 'food_delivery')]);
    const sep = monthlyCheckIn(planGoal(), [strategy(), cap], '2026-09', input, computeFeatures(input), [], B(0));
    expect(sep.suggestAdjust).toBe(true);
    expect(sep.why.because).toMatch(/over the cap/);
  });

  it('is deterministic for the same month (idempotent input → same output)', () => {
    const input = inputWith([375, 300, 380]);
    const f = computeFeatures(input);
    expect(monthlyCheckIn(planGoal(), [strategy()], '2026-08', input, f, [], B(0)))
      .toEqual(monthlyCheckIn(planGoal(), [strategy()], '2026-08', input, f, [], B(0)));
  });
});

describe('planReview', () => {
  const small = (overrides: Partial<Goal> = {}): Goal => planGoal({ targetAmount: 900, ...overrides });

  it('is null while running and before the target date', () => {
    const input = inputWith([310, 310, 100]);
    expect(planReview(planGoal(), [strategy()], input, computeFeatures(input), TODAY, B(0))).toBeNull();
  });

  it('reached before the date: negative days, contributions sum to the total', () => {
    const input = inputWith([310, 310, 310]);
    const review = planReview(small(), [strategy()], input, computeFeatures(input), TODAY, B(0));
    expect(review?.outcome).toBe('reached');
    expect(review?.finalAmount).toBe(900);
    expect(review?.daysEarlyOrLate).toBeLessThan(0);
    const shares = review?.contributions.reduce((s, c) => s + c.share, 0) ?? 0;
    expect(shares).toBeCloseTo(1, 2);
  });

  it('reached after the date → reached_late', () => {
    const input = inputWith([310, 310, 310]);
    expect(planReview(small({ targetDate: '2026-08-15' }), [strategy()], input, computeFeatures(input), TODAY, B(0))?.outcome).toBe('reached_late');
  });

  it('date passed without reaching → missed; stopped when dropped', () => {
    const input = inputWith([310, 310, 310]);
    const f = computeFeatures(input);
    expect(planReview(planGoal({ targetDate: '2026-09-30' }), [strategy()], input, f, TODAY, B(0))?.outcome).toBe('missed');
    const stopped = planReview(planGoal({ status: 'dropped' }), [strategy()], input, f, TODAY, B(0));
    expect(stopped?.outcome).toBe('stopped');
    expectRowsWithinLimits([...(stopped?.why.now ?? []), ...(stopped?.why.expected ?? [])]);
  });
});

describe('two-phase plans (spending above income at the start)', () => {
  // $3,000 in; rent + groceries + $500 delivery before the plan → −$100/mo. The plan caps delivery at $380
  // (frees $120) and saves the $20 above the gap.
  const basis: PlanBasis = { startAmount: 0, plannedMonthly: 20 };
  const goal = planGoal({ kind: 'emergency_fund', targetAmount: 1000, targetDate: null });
  const strategies = [
    strategy({ monthlyAmount: 20, title: 'Save $20/month' }),
    strategy({ id: 's2', template: 'category_cap', title: 'Cap food delivery at $380/month', category: 'food_delivery', monthlyAmount: 380, targetAmount: null }),
  ];
  function deficitInput(delivery: [number, number, number]): EngineInput {
    return makeInput({
      accounts: [acct('chequing', 300)],
      transactions: [
        ...everyMonth(SIX_MONTHS, [{ category: 'salary', amount: 3000, day: 1 }, { category: 'rent', amount: 2000 }, { category: 'groceries', amount: 600 }]),
        ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 500, day: 9 }]),
        ...delivery.map((amount, i) => tx(`${PLAN_MONTHS[i]}-09`, amount, 'food_delivery')),
      ],
    });
  }

  it('detects the shortfall at the start and switches to saving once a full month fits inside income', () => {
    const input = deficitInput([470, 370, 380]);
    expect(shortfallAtStart(goal, input, basis)).toBe(100);
    expect(shortfallAtStart(goal, input, null)).toBeNull();
    expect(monthLeftOver(input, '2026-07')).toBe(-70);
    const info = planPhase(goal, strategies, input, computeFeatures(input), basis);
    expect(info.phase).toBe('saving');
    expect(info.phaseOne).toMatchObject({ shortfallAtStart: 100, closed: true });
    expect(info.facts).toMatchObject({ twoPhase: true, shortfall: 100, freesPerMonth: 120, step2Monthly: 20, phase: 'saving' });
  });

  it('stays in free_up while the latest month is still short; basis explains the gap', () => {
    const input = deficitInput([470, 370, 520]);
    const f = computeFeatures(input);
    const info = planPhase(goal, strategies, input, f, basis);
    expect(info.phase).toBe('free_up');
    expect(info.phaseOne?.closed).toBe(false);
    expect(info.phaseOne?.shortfallNow).toBeGreaterThanOrEqual(0);
    const pred = predictPlan(goal, strategies, input, f, [], TODAY, basis);
    expect(pred.basis[0]).toMatchObject({ label: 'Step 1 · gap', value: '$100 → $120/mo', tone: 'caution' });
    expectRowsWithinLimits(pred.basis);
  });

  it('one-phase plans have no phaseOne', () => {
    const input = inputWith([375, 375, 375]);
    const info = planPhase(planGoal(), [strategy()], input, computeFeatures(input), B(0));
    expect(info).toMatchObject({ phase: 'saving', phaseOne: null, facts: { twoPhase: false } });
  });

  it('free_up check-ins judge the caps and the gap, not goal savings; later months are normal', () => {
    const input = deficitInput([470, 370, 380]);
    const f = computeFeatures(input);
    const jul = monthlyCheckIn(goal, strategies, '2026-07', input, f, [], basis);
    expect(jul.status).toBe('behind');                       // cap missed (470 > 380)
    expect(jul.why.now[0]).toMatchObject({ label: 'Gap in Jul', value: '$70/mo' });
    expect(jul.why.now[1]).toMatchObject({ label: 'Gap at start', value: '$100/mo' });
    expect(jul.why.because).toMatch(/over the cap/);
    const aug = monthlyCheckIn(goal, strategies, '2026-08', input, f, [], basis);
    expect(aug).toMatchObject({ status: 'ahead', suggestAdjust: false });
    expect(aug.why.now[0]?.value).toBe('Closed');
    expect(aug.why.because).toMatch(/Step 2/);
    const sep = monthlyCheckIn(goal, strategies, '2026-09', input, f, [], basis);
    expect(sep.why.now[0]?.label).toBe('Saved in Sep');       // Aug fit inside income → Step 2
    for (const c of [jul, aug, sep]) {
      expectRowsWithinLimits([...c.why.now, ...c.why.expected]);
      expect(c.why.because.length).toBeLessThanOrEqual(BECAUSE_MAX);
    }
  });

  it('a gap that is not shrinking suggests an adjustment', () => {
    const input = deficitInput([380, 520, 380]);
    const aug = monthlyCheckIn(goal, strategies, '2026-08', input, computeFeatures(input), [], basis);
    expect(aug).toMatchObject({ status: 'behind', suggestAdjust: true });
  });

  it('the planned series starts Step 2 one month after the start', () => {
    const input = deficitInput([380, 380, 380]);
    const s = planSeries(goal, strategies, input, computeFeatures(input), TODAY, basis);
    expect(s.planned[1]?.value).toBe(s.planned[0]?.value);
    expect((s.planned[2]?.value ?? 0) - (s.planned[1]?.value ?? 0)).toBe(20);
  });
});

describe('money that was already there never completes a plan', () => {
  it('a non-emergency goal ignores a stored start amount (legacy rows) — no instant "reached"', () => {
    const input = inputWith([]);
    const goal = planGoal({ createdAt: '2026-10-20T12:00:00.000Z' });
    const basis: PlanBasis = { startAmount: 27340, plannedMonthly: 375 };
    const progress = goalProgress(goal, [strategy({ startDate: '2026-10-20' })], input, computeFeatures(input), basis);
    expect(progress).toMatchObject({ current: 0, startAmount: 0, pct: 0 });
    expect(planReview(goal, [strategy({ startDate: '2026-10-20' })], input, computeFeatures(input), TODAY, basis)).toBeNull();
  });

  it('a done one-time "Use savings" move linked to the goal counts on its done date', () => {
    const input = inputWith([]);
    const goal = planGoal({ createdAt: '2026-10-20T12:00:00.000Z' });
    const use = strategy({ id: 's-use', template: 'move_idle_cash', title: 'Use $3,000 you already have', monthlyAmount: 3000, startDate: '2026-10-20' });
    const move = (overrides: Partial<AccountMove>): AccountMove => ({
      id: 'm1', userId: 'u1', fromAccountId: 'a-sav', toAccountId: 'a-chq', amount: 3000, date: '2026-10-20', status: 'done',
      repeat: null, recurringItemId: null, source: 'plan', suggestionId: null, strategyId: 's-use', howTo: '', note: null,
      createdAt: '2026-10-20T12:00:00.000Z', doneAt: '2026-10-21T15:00:00.000Z', ...overrides,
    });
    const f = computeFeatures(input);
    const planned = { ...input, moves: [move({ status: 'planned', doneAt: null })] };
    expect(goalProgress(goal, [use], planned, f, B(0)).current).toBe(0);
    const unlinked = { ...input, moves: [move({ strategyId: 'other' })] };
    expect(goalProgress(goal, [use], unlinked, f, B(0)).current).toBe(0);
    const done = { ...input, moves: [move({})] };
    expect(goalProgress(goal, [use], done, f, B(0))).toMatchObject({ current: 3000, pct: 1 });
    const review = planReview(goal, [use], done, f, TODAY, B(0));
    expect(review?.outcome).toBe('reached');
    expect(review?.daysEarlyOrLate).toBe(-252);           // 2026-10-21 vs 2027-06-30
  });

  it('an emergency fund already covered by the cushion is reached, but not "early"', () => {
    const input = inputWith([]);
    const goal = planGoal({ kind: 'emergency_fund', targetAmount: 1000, createdAt: '2026-10-20T12:00:00.000Z' });
    const review = planReview(goal, [], input, computeFeatures(input), TODAY, { startAmount: 5000, plannedMonthly: 0 });
    expect(review?.outcome).toBe('reached');
    expect(review?.daysEarlyOrLate).toBeNull();
  });
});

describe('QA M3: goal status follows the prediction pace', () => {
  const noPlan: PlanBasis = { startAmount: 3000, plannedMonthly: 0 };
  const created = { createdAt: '2026-10-01T12:00:00.000Z' };

  it('no date, $0 plan, no history → not started (was "On track" next to "Not yet")', () => {
    const goal = planGoal({ kind: 'emergency_fund', targetAmount: 5000, targetDate: null, ...created });
    const input = inputWith([]);
    const f = computeFeatures(input);
    const prediction = predictPlan(goal, [], input, f, [], TODAY, noPlan);
    expect(prediction.likelyDate).toBeNull();
    expect(goalProgress(goal, [], input, f, noPlan).status).toBe('not_started');
  });

  it('with a date and no pace → behind', () => {
    const goal = planGoal({ kind: 'emergency_fund', targetAmount: 5000, targetDate: '2027-06-30', ...created });
    const input = inputWith([]);
    expect(goalProgress(goal, [], input, computeFeatures(input), noPlan).status).toBe('behind');
  });

  it('no date, a pace that reaches the target within 36 months → keeps its normal status', () => {
    const goal = planGoal({ targetDate: null, ...created });
    const input = inputWith([], [tx('2026-10-05', 220, 'transfer_savings')]);
    const basis: PlanBasis = { startAmount: 0, plannedMonthly: 300 };
    const status = goalProgress(goal, [strategy({ startDate: '2026-10-01' })], input, computeFeatures(input), basis).status;
    expect(status).toBe('on_track');
    expect(predictPlan(goal, [strategy({ startDate: '2026-10-01' })], input, computeFeatures(input), [], TODAY, basis).likelyDate).not.toBeNull();
  });

  it('no date, a pace too slow for 36 months → not started', () => {
    const goal = planGoal({ targetAmount: 50000, targetDate: null, ...created });
    const input = inputWith([]);
    const basis: PlanBasis = { startAmount: 0, plannedMonthly: 100 };
    expect(goalProgress(goal, [strategy({ startDate: '2026-10-01', monthlyAmount: 100 })], input, computeFeatures(input), basis).status).toBe('not_started');
  });
});

describe('goal horizon follows the target date (Oct 24, 2026: a 4-year goal read "behind" right after accept)', () => {
  const created = { createdAt: `${TODAY}T12:00:00.000Z` };
  const fourYears = addMonths(TODAY, 48);

  it('a 48-month plan that meets its date is not started (never behind) right after accept, with a dated prediction', () => {
    const goal = planGoal({ kind: 'save_for_home', targetAmount: 40000, targetDate: fourYears, ...created });
    const plan = [strategy({ template: 'fhsa_contribution', monthlyAmount: 1050, targetAmount: 40000, startDate: TODAY, endDate: addMonths(TODAY, 39) })];
    const input = inputWith([]);
    const f = computeFeatures(input);
    const basis: PlanBasis = { startAmount: 0, plannedMonthly: 1050 };
    expect(goalProgress(goal, plan, input, f, basis).status).toBe('not_started');
    const prediction = predictPlan(goal, plan, input, f, [], TODAY, basis);
    expect(prediction.likelyDate).not.toBeNull();
    expect((prediction.likelyDate ?? '9999') <= fourYears).toBe(true);
    const series = planSeries(goal, plan, input, f, TODAY, basis);
    expect(series.planned.length - 1).toBe(48);
    expect(series.planned.at(-1)?.value).toBe(40000);
  });

  it('a plan too slow even for 60 months still has no prediction and reads behind', () => {
    const goal = planGoal({ kind: 'save_for_home', targetAmount: 150000, targetDate: addMonths(TODAY, 60), ...created });
    const plan = [strategy({ template: 'fhsa_contribution', monthlyAmount: 1680, startDate: TODAY })];
    const input = inputWith([]);
    const f = computeFeatures(input);
    const basis: PlanBasis = { startAmount: 0, plannedMonthly: 1680 };
    expect(predictPlan(goal, plan, input, f, [], TODAY, basis).likelyDate).toBeNull();
    expect(goalProgress(goal, plan, input, f, basis).status).toBe('behind');
  });
});
