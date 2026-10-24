import { describe, expect, it } from 'vitest';
import type { PlanConstraints, SurpriseBuffer, SurpriseEvent } from '../../shared/plans.ts';
import type { RecurringItem } from '../../shared/recurring.ts';
import type { Goal, Strategy, Transaction } from '../../shared/types.ts';
import { addDays, addMonths } from './dates.ts';
import { computeFeatures, monthlySurplus } from './features.ts';
import { buildPlanOptions, type CapCandidate } from './goalPlans.ts';
import { bufferBetween, goalProgress, monthlyCheckIn, planSurprises, surprisesSince, type HandledSurprise, type PlanBasis } from './planTracking.ts';
import {
  bendPlan, bufferSize, delayDays, detectSurprises, irregularHistory, loweredTarget, surpriseKey, typicalIrregular, type BendContext,
} from './surprises.ts';
import { acct, everyMonth, goal, makeInput, SIX_MONTHS, steadyTransactions, TODAY, tx } from './testFixtures.ts';
import { BECAUSE_MAX, LABEL_MAX, VALUE_MAX } from './why.ts';

const NONE: PlanConstraints = { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] };

/** Irregular costs that vary month to month (Apr → Sep): health, gifts, car upkeep. */
const IRREGULAR: Record<string, number[]> = {
  health: [80, 120, 60, 140, 100, 90],
  gifts: [0, 50, 0, 120, 0, 40],
  car_maintenance: [0, 0, 210, 0, 60, 0],
};
// Monthly totals: 80, 170, 270, 260, 160, 130 → median 165, p75 237.5 → typical 201.25 → $200.

function irregularTxs(): Transaction[] {
  const out: Transaction[] = [];
  SIX_MONTHS.forEach((m, i) => {
    for (const [category, amounts] of Object.entries(IRREGULAR)) {
      const amount = amounts[i] ?? 0;
      if (amount > 0) out.push(tx(`${m}-${String(5 + i).padStart(2, '0')}`, amount, category as Transaction['category'], 'out', `${category} shop ${i % 2 === 0 ? 'A' : 'B'}`));
    }
  });
  return out;
}

function withIrregular(extra: Transaction[] = []): ReturnType<typeof makeInput> {
  return makeInput({ accounts: [acct('chequing', 3000), acct('savings', 2000)], transactions: [...steadyTransactions(), ...irregularTxs(), ...extra] });
}

function vetItem(overrides: Partial<RecurringItem> = {}): RecurringItem {
  return {
    id: 'r1', userId: 'u1', direction: 'out', label: 'Pet insurance', merchant: 'Trupanion', category: 'pets', accountId: null,
    amount: 640, amountType: 'fixed', frequency: 'monthly', anchorDate: '2026-04-20', endDate: null, autoLog: true,
    source: 'manual', status: 'active', createdAt: '2026-04-01', ...overrides,
  };
}

describe('irregularHistory', () => {
  it('sums surprise-type outflows per full month; fixed bills, transfers and loan payments never count', () => {
    const input = withIrregular(everyMonth(SIX_MONTHS, [{ category: 'loan_payment', amount: 300 }, { category: 'phone_internet', amount: 80 }]));
    const h = irregularHistory(input);
    expect(h?.months).toEqual(SIX_MONTHS);
    expect(h?.monthly).toEqual([80, 170, 270, 260, 160, 130]);
    expect(Object.keys(h?.byCategory ?? {}).sort()).toEqual(['car_maintenance', 'gifts', 'health']);
    expect(typicalIrregular(h!)).toBeCloseTo(201.25, 2);
  });

  it('leaves out known bills: a bill-like merchant (same amount monthly) and a tracked recurring item', () => {
    const gym = everyMonth(SIX_MONTHS, [{ category: 'health', amount: 60, merchant: 'GoodLife Fitness', day: 9 }]);
    const vet = everyMonth(SIX_MONTHS, [{ category: 'pets', amount: 45, merchant: 'Trupanion', day: 20 }]);
    const input = { ...withIrregular([...gym, ...vet]), recurring: [vetItem({ amount: 45 })] };
    expect(irregularHistory(input)?.monthly).toEqual([80, 170, 270, 260, 160, 130]);
  });

  it('is null with fewer than 3 full months of history', () => {
    const input = makeInput({ transactions: everyMonth(['2026-08', '2026-09'], [{ category: 'salary', amount: 4000, day: 1 }, { category: 'health', amount: 90 }]) });
    expect(irregularHistory(input)).toBeNull();
  });
});

describe('bufferSize', () => {
  const input = withIrregular();
  const f = computeFeatures(input);
  const h = irregularHistory(input);

  it('blends the median with the 75th percentile, rounded to $5, with a basis line of real numbers', () => {
    const b = bufferSize(h, f);
    expect(monthlySurplus(f)).toBe(1416.67);   // $1,600 minus the irregular costs of the last 3 months
    expect(b).toEqual({ monthly: 200, basis: 'Your surprises ran about $200/mo over 6 months', balance: 0 });
  });

  it('never exceeds 25% of the money available or 40% of the plan monthly amount', () => {
    expect(bufferSize(h, f, { monthly: 300, available: 1600 })?.monthly).toBe(120);       // 40% of 300
    expect(bufferSize(h, f, { monthly: 1000, available: 600 })?.monthly).toBe(150);       // 25% of 600
    const capped = bufferSize(h, f, { monthly: 300, available: 1600 });
    expect(capped?.basis).toBe('Your surprises ran ~$200/mo over 6 mo; capped to fit');
    expect(capped?.basis.length).toBeLessThanOrEqual(60);
  });

  it('is null with no history, no irregular costs, or nothing available', () => {
    expect(bufferSize(null, f)).toBeNull();
    expect(bufferSize({ months: SIX_MONTHS, monthly: [0, 0, 0, 0, 0, 0], byCategory: {} }, f)).toBeNull();
    expect(bufferSize(h, f, { monthly: 300, available: 0 })).toBeNull();
    expect(bufferSize(h, f, { monthly: 10, available: 1600 })).toBeNull();                 // 40% of $10 < $5
  });
});

describe('detectSurprises', () => {
  const G = goal('big_purchase');

  it('flags a single unplanned cost ≥ max($150, 25% of left-over) since the plan start; bills and transfers never', () => {
    const extra = [
      tx('2026-10-15', 640, 'car_maintenance', 'out', 'Kal Tire'),          // surprise
      tx('2026-10-02', 900, 'car_maintenance', 'out', 'Midas'),             // before `since`
      tx('2026-10-12', 340, 'health', 'out', 'Dentist'),                    // under the $354 threshold (25% of $1,416.67)
      tx('2026-10-16', 700, 'transfer_savings', 'out', 'To savings'),       // transfer
      tx('2026-10-17', 500, 'loan_payment', 'out', 'Car loan'),             // loan payment
      tx('2026-10-20', 640, 'pets', 'out', 'Trupanion'),                    // tracked bill
    ];
    const input = { ...withIrregular(extra), recurring: [vetItem()] };
    const found = detectSurprises(G, [], input, '2026-10-05', computeFeatures(input));
    const singles = found.filter((e) => e.transactionId !== null);
    expect(singles).toHaveLength(1);
    expect(singles[0]).toMatchObject({ date: '2026-10-15', label: 'Kal Tire', category: 'car_maintenance', amount: 640, coveredByBuffer: 0, uncovered: 640 });
    expect(surpriseKey(singles[0]!)).toMatch(/^tx:/);
    // The $340 dentist is under the single threshold, but it makes October's health month 3.6× typical ($95):
    // that is a category-month surprise for the excess only.
    expect(found.filter((e) => e.transactionId === null)).toEqual([expect.objectContaining({ category: 'health', amount: 245 })]);
  });

  it('flags a category month ≥ 1.8× its typical month (excess only), when no single cost explains it', () => {
    const input = withIrregular([
      tx('2026-10-06', 70, 'health', 'out', 'Pharmacy'), tx('2026-10-11', 90, 'health', 'out', 'Physio'), tx('2026-10-19', 85, 'health', 'out', 'Optometrist'),
    ]);
    const found = detectSurprises(G, [], input, '2026-10-01', computeFeatures(input));
    // Health months: 80, 120, 60, 140, 100, 90 → typical (median) 95; October so far 245 ≥ 1.8 × 95 → excess 150.
    expect(found).toEqual([{
      transactionId: null, date: '2026-10-19', label: 'More health & pharmacy than usual', category: 'health',
      amount: 150, coveredByBuffer: 0, uncovered: 150,
    }]);
    expect(surpriseKey(found[0]!)).toBe('cat:health:2026-10');
  });
});

describe('bendPlan', () => {
  const G: Goal = goal('save_for_home', { targetAmount: 20000, targetDate: '2028-10-23' });
  const surprise: SurpriseEvent = {
    transactionId: 't-x', date: '2026-10-15', label: 'Kal Tire', category: 'car_maintenance', amount: 640, coveredByBuffer: 0, uncovered: 640,
  };
  const input = withIrregular();
  const f = computeFeatures(input);
  const buf = (balance: number): SurpriseBuffer => ({ monthly: 150, basis: 'x', balance });
  const bend = (b: SurpriseBuffer | null, ctx: BendContext, s: SurpriseEvent = surprise) => bendPlan(G, [], s, b, input, f, [], TODAY, ctx);
  const rec = (p: ReturnType<typeof bend>) => p.options.filter((o) => o.recommended);

  function wellFormed(p: ReturnType<typeof bend>): void {
    expect(p.options.length).toBeGreaterThanOrEqual(2);
    expect(p.options.length).toBeLessThanOrEqual(4);
    expect(rec(p)).toHaveLength(1);
    expect(new Set(p.options.map((o) => o.id)).size).toBe(p.options.length);
    for (const o of p.options) {
      expect(o.label.length).toBeLessThanOrEqual(40);
      expect(o.detail.length).toBeLessThanOrEqual(60);
      expect(o.why.now.map((r) => r.label)).toEqual(['Surprise', 'Buffer', 'Behind by']);
      for (const r of [...o.why.now, ...o.why.expected]) {
        expect(r.label.length).toBeLessThanOrEqual(LABEL_MAX);
        expect(r.value.length).toBeLessThanOrEqual(VALUE_MAX);
      }
      expect(o.why.because.length).toBeLessThanOrEqual(BECAUSE_MAX);
    }
  }

  it('push_date = shortfall ÷ plan monthly, in days; not recommended past 6 weeks', () => {
    const p = bend(null, { plannedMonthly: 280 });
    wellFormed(p);
    expect(delayDays(640, 280)).toBe(70);                   // ceil(640 / 280 × 30.4375) = ceil(69.57)
    expect(p.impact).toEqual({ shortfall: 640, daysLate: 70 });
    const push = p.options.find((o) => o.kind === 'push_date');
    expect(push).toMatchObject({ newTargetDate: addDays('2028-10-23', 70), label: 'Push goal 2 months', recommended: false });
    expect(push?.detail).toBe('New date Jan 1, 2029, same $280/mo');
  });

  it('recommends the buffer when it covers ≥ 80% of what the surprise puts the plan behind by', () => {
    const p = bend(buf(600), { plannedMonthly: 280 });
    wellFormed(p);
    const use = rec(p)[0];
    expect(use).toMatchObject({ kind: 'use_buffer', label: 'Use $600 of the buffer', detail: 'Covers $600 of $640' });
    expect(use?.why.expected).toEqual([{ label: 'Buffer after', value: '$0', tone: null }, { label: 'Still behind', value: '$40', tone: 'caution' }]);
    const full = rec(bend(buf(900), { plannedMonthly: 280 }))[0];
    expect(full).toMatchObject({ kind: 'use_buffer', label: 'Use the surprise buffer', detail: 'Covers it; $260 left in the buffer', newTargetDate: '2028-10-23' });
    // Under 80%: the buffer is still offered, but not recommended.
    const small = bend(buf(300), { plannedMonthly: 280 });
    expect(small.options.find((o) => o.kind === 'use_buffer')?.recommended).toBe(false);
  });

  it('recommends pushing the date when the delay is ≤ 6 weeks', () => {
    const p = bend(null, { plannedMonthly: 600 });
    wellFormed(p);
    expect(rec(p)[0]).toMatchObject({ kind: 'push_date', newTargetDate: addDays('2028-10-23', 33) });   // ceil(640/600 × 30.4375)
  });

  it('else trims a rising want category (never an already-capped one) for ≤ 6 months', () => {
    const cands: CapCandidate[] = [
      { category: 'shopping', monthly: 300, cap: 240, freed: 60, rising: false },
      { category: 'food_delivery', monthly: 320, cap: 200, freed: 120, rising: true },
    ];
    const p = bend(null, { plannedMonthly: 280, trimCandidates: cands });
    wellFormed(p);
    expect(rec(p)[0]).toMatchObject({ kind: 'trim_category', category: 'food_delivery', capAmount: 200, months: 6, label: 'Trim food delivery for 6 mo' });
    const noDelivery = bend(null, { plannedMonthly: 280, trimCandidates: cands, cappedCategories: ['food_delivery'] });
    expect(noDelivery.options.find((o) => o.kind === 'trim_category')).toBeUndefined();     // shopping needs 11 months
  });

  it('raise_monthly catches up over the months left, only when it still fits the left-over; lower_target math', () => {
    const p = bend(null, { plannedMonthly: 280, current: 1000 });
    wellFormed(p);
    const raise = p.options.find((o) => o.kind === 'raise_monthly');
    // 24 months to the date: 640 / 24 rounded up to $5 = $30 → $310/mo (with a $0 buffer: $310 ≤ 80% of $1,416.67).
    expect(raise).toMatchObject({ newMonthly: 310, months: 24, recommended: true, label: 'Add $30/mo to catch up' });
    expect(p.options.find((o) => o.kind === 'lower_target')).toMatchObject({ label: 'Lower goal to $19,360' });
    expect(loweredTarget(20000, 640)).toBe(19360);
    // Not realistic: plan + buffer already near 80% of the left-over.
    const tight = bend(null, { plannedMonthly: 280, monthlyTotal: 1270 });
    expect(tight.options.find((o) => o.kind === 'raise_monthly')).toBeUndefined();
    expect(rec(tight)[0]?.kind).toBe('lower_target');
    // Debt goals never lower the target.
    const debt = bendPlan(goal('pay_off_debt', { targetAmount: 5000 }), [], surprise, null, input, f, [], TODAY, { plannedMonthly: 280, monthlyTotal: 1270 });
    expect(debt.options.map((o) => o.kind)).toEqual(['push_date']);
    expect(debt.options[0]?.recommended).toBe(true);
  });

  it('money already ahead of the plan absorbs part of the surprise first', () => {
    const p = bend(null, { plannedMonthly: 280, slack: 500 });
    expect(p.impact).toEqual({ shortfall: 140, daysLate: 16 });
    expect(rec(p)[0]?.kind).toBe('push_date');
  });
});

describe('plan options reserve a surprise buffer', () => {
  const TRIP = { kind: 'big_purchase' as const, label: 'Trip', targetAmount: 6000, targetDate: null };

  it('each monthly option carries a buffer ≤ 40% of monthlyTotal and ≤ 25% of left-over; the finish uses the goal portion', () => {
    const input = withIrregular();
    const f = computeFeatures(input);
    const options = buildPlanOptions(TRIP, NONE, input, f, [], TODAY);
    expect(options.length).toBeGreaterThanOrEqual(2);
    for (const o of options) {
      const b = o.surpriseBuffer;
      expect(b).not.toBeNull();
      expect(b!.monthly).toBeLessThanOrEqual(o.monthlyTotal * 0.4);
      expect(b!.monthly).toBeLessThanOrEqual(monthlySurplus(f) * 0.25);
      expect(b!.monthly % 5).toBe(0);
      const goalPortion = o.monthlyTotal - b!.monthly;
      expect(o.finishDate).toBe(addMonths(TODAY, Math.ceil(6000 / goalPortion - 1e-9)));
      expect(o.why.expected[0]).toEqual({ label: 'Goal + surprise buffer', value: `$${goalPortion} + $${b!.monthly}/mo`, tone: null });
      expect(o.projection.assumptions[1]).toMatch(/\(\+ \$\d+ surprise buffer\)$/);
    }
  });

  it('two-phase plans: the buffer only starts in Step 2, sized from the Step 2 money', () => {
    const input = makeInput({
      accounts: [acct('chequing', 200)],
      transactions: [
        ...everyMonth(SIX_MONTHS, [
          { category: 'salary', amount: 3000, day: 1 }, { category: 'rent', amount: 1700 }, { category: 'groceries', amount: 600 },
        ]),
        ...everyMonth(SIX_MONTHS.slice(0, 3), [{ category: 'food_delivery', amount: 300, day: 10 }]),
        ...everyMonth(SIX_MONTHS.slice(3), [{ category: 'food_delivery', amount: 700, day: 10 }]),
        ...irregularTxs(),
      ],
    });
    const f = computeFeatures(input);
    expect(monthlySurplus(f)).toBeLessThan(0);
    const options = buildPlanOptions({ ...TRIP, targetAmount: 1500 }, NONE, input, f, [], TODAY);
    const closing = options.filter((o) => o.phaseOne?.closesGap && o.monthlyTotal > 0);
    expect(closing.length).toBeGreaterThan(0);
    expect(closing.some((o) => o.surpriseBuffer !== null)).toBe(true);
    for (const o of options) {
      if (!o.phaseOne?.closesGap) { expect(o.surpriseBuffer).toBeNull(); continue; }
      const b = o.surpriseBuffer;
      if (!b) continue;
      expect(b.monthly).toBeLessThanOrEqual(o.phaseOne.step2Monthly * 0.25);
      const months = 1 + Math.ceil(1500 / (o.monthlyTotal - b.monthly) - 1e-9);   // Step 1 month first
      expect(o.finishDate).toBe(months <= 36 ? addMonths(TODAY, months) : null);
      expect(o.why.expected[1]?.label).toBe('Then goal + buffer');
    }
  });

  it('no buffer for debt goals, emergency funds, or without irregular-cost history', () => {
    const input = withIrregular();
    const f = computeFeatures(input);
    const cushion = buildPlanOptions({ kind: 'emergency_fund', label: 'Cushion', targetAmount: 8000, targetDate: null }, NONE, input, f, [], TODAY);
    expect(cushion.every((o) => o.surpriseBuffer === null)).toBe(true);
    const debtInput = { ...input, accounts: [...input.accounts, acct('credit_card', 3000, 20)] };
    const debt = buildPlanOptions({ kind: 'pay_off_debt', label: 'Card', targetAmount: null, targetDate: null }, NONE, debtInput, computeFeatures(debtInput), [], TODAY);
    expect(debt.length).toBeGreaterThan(0);
    expect(debt.every((o) => o.surpriseBuffer === null)).toBe(true);
    const plain = makeInput({ transactions: steadyTransactions() });
    const noHistory = buildPlanOptions(TRIP, NONE, plain, computeFeatures(plain), [], TODAY);
    expect(noHistory.every((o) => o.surpriseBuffer === null && o.why.expected[0]?.label === 'Per month')).toBe(true);
  });
});

describe('tracking: buffer, surprises, bend, check-ins', () => {
  const START = '2026-08-01';
  const planGoal = (overrides: Partial<Goal> = {}): Goal => goal('save_for_home', {
    id: 'g-home', targetAmount: 8000, targetDate: '2028-08-01', createdAt: `${START}T12:00:00.000Z`, ...overrides,
  });
  const strategy: Strategy = {
    id: 's1', userId: 'u1', source: 'intent', template: 'auto_transfer_payday', title: 'Save', category: null, monthlyAmount: 380,
    targetAmount: null, startDate: START, endDate: '2028-08-01', status: 'active', closeReason: null, pulseId: null, goalId: 'g-home', createdAt: START,
  };
  const BASIS: PlanBasis = { startAmount: 0, plannedMonthly: 280, bufferMonthly: 100 };
  // Steady history (to Sep) + the plan's $380 transfer on the 16th of Aug, Sep and Oct (the steady $300 is replaced).
  function planInput(extra: Transaction[] = []): ReturnType<typeof makeInput> {
    const base = steadyTransactions().filter((t) => !(t.category === 'transfer_savings' && t.date >= START));
    const plan = ['2026-08', '2026-09', '2026-10'].map((m) => tx(`${m}-16`, 380, 'transfer_savings', 'out', 'To savings'));
    const october = [tx('2026-10-01', 2000, 'salary'), tx('2026-10-02', 1500, 'rent')];
    return makeInput({ accounts: [acct('savings', 2000)], transactions: [...base, ...irregularTxs(), ...plan, ...october, ...extra] });
  }

  it('progress counts transfers minus the buffer inside them, so following the plan reads on track', () => {
    const input = planInput();
    const p = goalProgress(planGoal(), [strategy], input, computeFeatures(input), BASIS);
    const buffer = bufferBetween({ monthly: 100, start: START }, START, TODAY);   // Aug + Sep + 23/31 of Oct
    expect(buffer).toBeCloseTo(274.19, 2);
    expect(p.current).toBeCloseTo(1140 - buffer, 2);
    expect(p.status).not.toBe('behind');
    // A full plan month: $380 transferred − $100 buffer = the $280 plan → on track.
    const aug = monthlyCheckIn(planGoal(), [strategy], '2026-08', input, computeFeatures(input), [], BASIS);
    expect(aug.why.now.slice(0, 2).map((r) => r.value)).toEqual(['$280', '$280']);
    expect(aug.status).toBe('on_track');
  });

  it('an unhandled surprise opens a bend; the buffer balance is what was set aside; once handled it never re-prompts', () => {
    const repair = tx('2026-10-15', 640, 'car_maintenance', 'out', 'Kal Tire');
    const input = planInput([repair]);
    const f = computeFeatures(input);
    const view = planSurprises(planGoal(), [strategy], input, f, [], TODAY, BASIS);
    expect(view.buffer?.balance).toBeCloseTo(274.19, 2);
    expect(view.buffer?.monthly).toBe(100);
    expect(view.surprises.map((s) => s.label)).toEqual(['Kal Tire']);
    expect(view.bend?.surprise.transactionId).toBe(repair.id);
    expect(view.bend?.options.filter((o) => o.recommended)).toHaveLength(1);
    expect(view.bend?.options.find((o) => o.kind === 'use_buffer')?.label).toBe('Use $274 of the buffer');

    const handled: HandledSurprise[] = [{ key: surpriseKey(view.surprises[0]!), surprise: view.surprises[0]!, kind: 'use_buffer', covered: 274.19 }];
    const after = planSurprises(planGoal(), [strategy], input, f, [], TODAY, BASIS, handled);
    expect(after.bend).toBeNull();
    expect(after.surprises[0]).toMatchObject({ coveredByBuffer: 274.19, uncovered: 365.81 });
    expect(after.buffer?.balance).toBe(0);
    // Not a plan goal (no basis): surprises are listed but there is nothing to bend.
    expect(planSurprises(planGoal(), [strategy], input, f, [], TODAY, null).bend).toBeNull();
  });

  it('a small surprise the plan is already ahead of, using under half the buffer, does not prompt', () => {
    // Plan $80 + buffer $300 a month: the buffer holds ~$823 and the $1,000 bonus puts the plan well ahead.
    const ahead = planInput([tx('2026-10-20', 1000, 'transfer_savings', 'out', 'Bonus to savings'), tx('2026-10-21', 380, 'health', 'out', 'Dentist')]);
    const view = planSurprises(planGoal(), [strategy], ahead, computeFeatures(ahead), [], TODAY, { startAmount: 0, plannedMonthly: 80, bufferMonthly: 300 });
    expect(view.buffer?.balance).toBeGreaterThan(760);
    expect(view.surprises).toHaveLength(1);
    expect(view.bend).toBeNull();
  });

  it('surprises count from the plan start or up to 14 days before it, same month only', () => {
    expect(surprisesSince('2026-10-24')).toBe('2026-10-10');
    expect(surprisesSince('2026-10-05')).toBe('2026-10-01');
  });

  it('a check-in month with a handled surprise reads neutral and never suggests adjusting', () => {
    const repair = tx('2026-09-10', 640, 'car_maintenance', 'out', 'Kal Tire');
    // September: the user only managed $100 of the plan because of the repair.
    const input = planInput([repair]);
    input.transactions = input.transactions.map((t) => (t.date === '2026-09-16' && t.category === 'transfer_savings' ? { ...t, amount: 100 } : t));
    const f = computeFeatures(input);
    const event: SurpriseEvent = { transactionId: repair.id, date: '2026-09-10', label: 'Kal Tire', category: 'car_maintenance', amount: 640, coveredByBuffer: 0, uncovered: 640 };
    const plain = monthlyCheckIn(planGoal(), [strategy], '2026-09', input, f, [], BASIS);
    expect(plain.status).toBe('behind');
    const pushed = monthlyCheckIn(planGoal(), [strategy], '2026-09', input, f, [], BASIS, [{ key: `tx:${repair.id}`, surprise: event, kind: 'push_date', covered: 0 }]);
    expect(pushed.suggestAdjust).toBe(false);
    expect(pushed.status).toBe('ahead');                          // $0 saved after the buffer + $640 absorbed vs $280 plan
    expect(pushed.why.because).toBe('A $640 car repair came up; you moved the date a little — still on track.');
    expect(pushed.why.now.find((r) => r.label === 'Surprise handled')?.value).toBe('$640');
    const used = monthlyCheckIn(planGoal(), [strategy], '2026-09', input, f, [], BASIS, [{ key: `tx:${repair.id}`, surprise: event, kind: 'use_buffer', covered: 200 }]);
    expect(used.why.because).toBe('A $640 car repair came up; you used the buffer — still on track.');
  });
});
