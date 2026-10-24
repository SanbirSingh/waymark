import { describe, expect, it } from 'vitest';
import type { PlanConstraints, PlanGoalDraft, PlanOption } from '../../shared/plans.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import { buildPlanOptions, capCandidates, PLAN_SHARES, STEP_TWO_DELAY_MONTHS } from './goalPlans.ts';
import { addMonths } from './dates.ts';
import { computeFeatures, monthlySurplus } from './features.ts';
import { BECAUSE_MAX, LABEL_MAX, VALUE_MAX } from './why.ts';
import { acct, everyMonth, LAST_3, makeInput, PRIOR_3, SIX_MONTHS, steadyTransactions, TODAY } from './testFixtures.ts';
import type { EngineInput } from './types.ts';

const NONE: PlanConstraints = { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] };
const TRIP: PlanGoalDraft = { kind: 'big_purchase', label: 'Trip', targetAmount: 3000, targetDate: null };

/** $4,000 in; rent, groceries, shopping steady; food delivery rose from $150 to $320 a month. */
function risingDeliveryInput(): EngineInput {
  return makeInput({
    accounts: [acct('chequing', 1500), acct('savings', 0)],
    transactions: [
      ...everyMonth(SIX_MONTHS, [
        { category: 'salary', amount: 2000, day: 1 }, { category: 'salary', amount: 2000, day: 15 },
        { category: 'rent', amount: 1500 }, { category: 'groceries', amount: 400 }, { category: 'shopping', amount: 150 },
      ]),
      ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 150, day: 10 }]),
      ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 320, day: 10 }]),
    ],
  });
}

function deliverySignal(direction: TrendSignal['direction']): TrendSignal {
  return {
    id: 'category:food_delivery', subject: { kind: 'category', key: 'food_delivery', label: 'Food delivery' },
    points: [], direction, changePct: direction === 'up' ? 113 : 0, streakMonths: direction === 'up' ? 3 : 0, spike: null,
    priceChangePct: null, goodDirection: 'down', severity: 0.6, headline: 'Up 3 months in a row',
  };
}

function build(input: EngineInput, goal: PlanGoalDraft = TRIP, constraints: PlanConstraints = NONE, signals: TrendSignal[] = []): PlanOption[] {
  return buildPlanOptions(goal, constraints, input, computeFeatures(input), signals, TODAY);
}

function expectWellFormed(options: PlanOption[]): void {
  expect(options.length).toBeGreaterThanOrEqual(2);
  expect(options.length).toBeLessThanOrEqual(3);
  expect(options.filter((o) => o.recommended)).toHaveLength(1);
  for (const o of options) {
    expect(o.components.length).toBeGreaterThanOrEqual(1);
    expect(o.components.length).toBeLessThanOrEqual(3);
    expect(Number.isFinite(o.monthlyTotal)).toBe(true);
    for (const r of [...o.why.now, ...o.why.expected]) {
      expect(r.label.length).toBeLessThanOrEqual(LABEL_MAX);
      expect(r.value.length).toBeLessThanOrEqual(VALUE_MAX);
    }
    expect(o.why.because.length).toBeLessThanOrEqual(BECAUSE_MAX);
    expect(o.why.now.length).toBeGreaterThanOrEqual(2);
    for (const p of o.projection.withPlan) expect(Number.isFinite(p.value)).toBe(true);
  }
}

describe('buildPlanOptions', () => {
  it('Balanced transfers at most half the left-over; Faster ≤ 80%; exactly one recommended', () => {
    const input = risingDeliveryInput();
    const f = computeFeatures(input);
    const leftOver = monthlySurplus(f);
    const options = build(input, TRIP, NONE, [deliverySignal('up')]);
    expectWellFormed(options);
    const transfer = (o: PlanOption | undefined): number =>
      o?.components.filter((c) => c.template === 'auto_transfer_payday').reduce((s, c) => s + c.monthlyAmount, 0) ?? 0;
    expect(transfer(options.find((o) => o.label === 'Balanced'))).toBeLessThanOrEqual(leftOver * PLAN_SHARES.Balanced);
    expect(transfer(options.find((o) => o.label === 'Faster'))).toBeLessThanOrEqual(leftOver * PLAN_SHARES.Faster);
    expect(options.find((o) => o.recommended)?.label).toBe('Balanced');
    const balanced = options.find((o) => o.label === 'Balanced');
    const cap = balanced?.components.find((c) => c.template === 'category_cap');
    expect(cap?.category).toBe('food_delivery');
    // Capped near the pre-rise level ($150), never below 60% of today's $320.
    expect(cap?.capAmount).toBeGreaterThanOrEqual(0.6 * 320);
    expect(cap?.capAmount).toBeLessThan(320);
  });

  it('respects avoidCategories', () => {
    const input = risingDeliveryInput();
    const options = build(input, TRIP, { ...NONE, avoidCategories: ['food_delivery'] }, [deliverySignal('up')]);
    expectWellFormed(options);
    for (const o of options) expect(o.components.some((c) => c.category === 'food_delivery')).toBe(false);
  });

  it('respects maxMonthly', () => {
    const options = build(risingDeliveryInput(), TRIP, { ...NONE, maxMonthly: 200 }, [deliverySignal('up')]);
    expectWellFormed(options);
    for (const o of options) expect(o.monthlyTotal).toBeLessThanOrEqual(200);
  });

  it('noCuts gives savings-only options', () => {
    const options = build(risingDeliveryInput(), TRIP, { ...NONE, noCuts: true }, [deliverySignal('up')]);
    expectWellFormed(options);
    for (const o of options) expect(o.components.every((c) => c.template !== 'category_cap')).toBe(true);
  });

  it('does not cap a flat, small want category', () => {
    const input = risingDeliveryInput();
    const f = computeFeatures(input);
    expect(capCandidates(f, [], NONE).map((c) => c.category)).toContain('food_delivery'); // features trend ≥ 10%
    expect(capCandidates(f, [], NONE).map((c) => c.category)).not.toContain('shopping');   // flat, < 8% of income
  });

  it('meets the date with the lightest option that can, and flags an unreachable date', () => {
    const input = risingDeliveryInput();
    const reachable = build(input, { ...TRIP, targetDate: '2027-12-31' });
    expectWellFormed(reachable);
    expect(reachable.find((o) => o.recommended)?.meetsTargetDate).toBe(true);

    const far = build(input, { ...TRIP, targetAmount: 50_000, targetDate: '2027-03-31' });
    expectWellFormed(far);
    expect(far.every((o) => o.meetsTargetDate === false)).toBe(true);
    expect(far.map((o) => o.label)).toEqual(expect.arrayContaining(['Slower', 'Faster']));
    expect(far.find((o) => o.label === 'Faster')?.why.because).toMatch(/80%/);
  });

  it('starts with a cap that frees money when nothing is left over', () => {
    const input = makeInput({
      accounts: [acct('chequing', 200)],
      transactions: [
        ...everyMonth(SIX_MONTHS, [
          { category: 'salary', amount: 3000, day: 1 }, { category: 'rent', amount: 2000 }, { category: 'groceries', amount: 600 },
        ]),
        ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 300, day: 10 }]),
        ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 500, day: 10 }]),
      ],
    });
    expect(monthlySurplus(computeFeatures(input))).toBeLessThanOrEqual(0);
    const options = build(input, { kind: 'emergency_fund', label: 'Emergency fund', targetAmount: 1000, targetDate: null }, NONE, [deliverySignal('up')]);
    expectWellFormed(options);
    expect(options.find((o) => o.recommended)?.monthlyTotal).toBeGreaterThan(0);
    for (const o of options) {
      expect(o.components[0]?.template).toBe('category_cap');
      expect(o.why.because).toMatch(/Step 1 frees money|cap frees money|caps narrow the gap|has to wait/);
    }
  });

  it('two-phase: Step 1 caps close the shortfall, Step 2 saves what is freed beyond it, starting a month later', () => {
    const input = makeInput({
      accounts: [acct('chequing', 200)],
      transactions: [
        ...everyMonth(SIX_MONTHS, [
          { category: 'salary', amount: 3000, day: 1 }, { category: 'rent', amount: 2000 }, { category: 'groceries', amount: 600 },
        ]),
        ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 300, day: 10 }]),
        ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 500, day: 10 }]),
      ],
    });
    const leftOver = monthlySurplus(computeFeatures(input));
    expect(leftOver).toBeLessThan(0);
    const options = build(input, { kind: 'emergency_fund', label: 'Emergency fund', targetAmount: 1000, targetDate: null }, NONE, [deliverySignal('up')]);
    expectWellFormed(options);
    for (const o of options) {
      const one = o.phaseOne;
      expect(one).not.toBeNull();
      if (!one) continue;
      expect(one.shortfall).toBeCloseTo(-leftOver, 2);
      expect(one.freesPerMonth).toBe(one.components.reduce((s, c) => s + c.monthlyAmount, 0));
      expect(one.components.every((c) => c.template === 'category_cap')).toBe(true);
      expect(one.closesGap).toBe(one.freesPerMonth >= one.shortfall);
      expect(o.monthlyTotal).toBe(one.step2Monthly);
      expect(one.step2Monthly).toBe(Math.floor(Math.max(0, one.freesPerMonth - one.shortfall)));
      expect(o.why.now[0]).toMatchObject({ label: 'Shortfall', tone: 'negative' });
      expect(o.why.expected.map((r) => r.label)).toEqual(['Frees up', 'Toward goal after', 'Finish']);
      if (one.closesGap && o.monthlyTotal > 0 && o.finishDate) {
        const remaining = 1000 - 0; // no savings/TFSA → nothing counted yet
        expect(o.finishDate).toBe(addMonths(TODAY, STEP_TWO_DELAY_MONTHS + Math.ceil(remaining / o.monthlyTotal - 1e-9)));
        expect(o.projection.withPlan[1]?.value).toBe(o.projection.withPlan[0]?.value);   // Step 1 month: nothing saved yet
      }
    }
  });

  it('two-phase: caps that cannot close the gap are still offered, with no finish date', () => {
    const input = makeInput({
      accounts: [acct('chequing', 200)],
      transactions: everyMonth(SIX_MONTHS, [
        { category: 'salary', amount: 3000, day: 1 }, { category: 'rent', amount: 2400 }, { category: 'groceries', amount: 700 },
        { category: 'restaurants', amount: 100, day: 12 },
      ]),
    });
    const options = build(input, TRIP);
    expect(options.length).toBeGreaterThanOrEqual(1);
    for (const o of options) {
      expect(o.phaseOne?.closesGap).toBe(false);
      expect(o.finishDate).toBeNull();
      expect(o.why.because).toMatch(/has to wait/);
    }
  });

  it('one-phase options (money left over) have no phaseOne', () => {
    for (const o of build(risingDeliveryInput())) expect(o.phaseOne).toBeNull();
  });

  it('returns no options when nothing is left over and nothing can be capped', () => {
    const input = makeInput({
      transactions: everyMonth(SIX_MONTHS, [
        { category: 'salary', amount: 3000, day: 1 }, { category: 'rent', amount: 2400 }, { category: 'groceries', amount: 700 },
      ]),
    });
    expect(build(input, TRIP)).toEqual([]);
  });

  it('debt goals pay extra on the highest-rate debt and finish from amortization', () => {
    const card = acct('credit_card', 3000, 20.99);
    const input: EngineInput = {
      ...risingDeliveryInput(),
      accounts: [acct('chequing', 1500), card, acct('car_loan', 12000, 6.9)],
    };
    const options = build(input, { kind: 'pay_off_debt', label: 'Pay off my card', targetAmount: null, targetDate: null }, { ...NONE, noCuts: true });
    expectWellFormed(options);
    for (const o of options) {
      expect(o.components[0]?.template).toBe('debt_avalanche');
      expect(o.projection.metric).toBe('debt');
      expect(o.finishDate).not.toBeNull();
    }
    expect(options[0]?.why.now.find((r) => r.label === 'Debt to clear')?.value).toBe('$3,000');
  });

  it('pace moves the recommendation one step', () => {
    const input = risingDeliveryInput();
    const f = computeFeatures(input);
    const slower = buildPlanOptions(TRIP, NONE, input, f, [], TODAY, 'slower');
    const faster = buildPlanOptions(TRIP, NONE, input, f, [], TODAY, 'faster');
    expect(slower.find((o) => o.recommended)?.label).toBe('Steady');
    expect(faster.find((o) => o.recommended)?.label).toBe('Faster');
  });
});

describe('money already set aside (Mei: $27k beyond her cushion)', () => {
  function cashHeavy(extra: ReturnType<typeof acct>[] = []): EngineInput {
    return makeInput({
      accounts: [acct('chequing', 40000), acct('savings', 25000), acct('tfsa', 12000), ...extra],
      transactions: steadyTransactions(),
    });
  }
  const TRIP_JUNE: PlanGoalDraft = { ...TRIP, targetDate: '2027-06-30' };

  it('monthly options start from $0 — nothing "finishes today" from money that was already there', () => {
    const options = build(cashHeavy(), TRIP_JUNE);
    const monthly = options.filter((o) => o.label !== 'Use savings');
    expect(monthly.length).toBeGreaterThanOrEqual(2);
    for (const o of monthly) {
      expect(o.finishDate).not.toBe(TODAY);
      expect(o.projection.withPlan[0]?.value).toBe(0);
      expect(o.why.now.find((r) => r.label === 'Saved so far')?.value).toBe('$0');
      expect(o.useSavings).toBeNull();
    }
  });

  it('offers "Use savings" first: a one-time move from savings to chequing, finishing today, not recommended by default', () => {
    const input = cashHeavy();
    const options = build(input, TRIP_JUNE);
    const use = options[0];
    expect(use?.label).toBe('Use savings');
    expect(use?.recommended).toBe(false);
    expect(options.filter((o) => o.recommended)).toHaveLength(1);
    const from = input.accounts.find((a) => a.type === 'savings');
    const to = input.accounts.find((a) => a.type === 'chequing');
    expect(use?.useSavings).toMatchObject({ fromAccountId: from?.id, toAccountId: to?.id, amount: 3000, repeat: null });
    expect(use).toMatchObject({ finishDate: TODAY, monthlyTotal: 0, meetsTargetDate: true, phaseOne: null });
    expect(use?.components[0]).toMatchObject({ template: 'move_idle_cash', monthlyAmount: 3000 });
    expect(use?.why.now[0]?.label).toBe('Beyond your cushion');
    for (const r of [...(use?.why.now ?? []), ...(use?.why.expected ?? [])]) {
      expect(r.label.length).toBeLessThanOrEqual(LABEL_MAX);
      expect(r.value.length).toBeLessThanOrEqual(VALUE_MAX);
    }
    expect(use?.why.because.length).toBeLessThanOrEqual(BECAUSE_MAX);
  });

  it('is recommended when the user asked to use money they already have', () => {
    const options = build(cashHeavy(), TRIP_JUNE, { ...NONE, preferTemplates: ['move_idle_cash'] });
    expect(options.find((o) => o.recommended)?.label).toBe('Use savings');
    expect(options.filter((o) => o.recommended)).toHaveLength(1);
  });

  it('home goals move into the FHSA; no fitting destination or not enough beyond the cushion → no option', () => {
    const withFhsa = cashHeavy([acct('fhsa', 2000)]);
    const home = build(withFhsa, { kind: 'save_for_home', label: 'Down payment', targetAmount: 8000, targetDate: null })[0];
    expect(home?.useSavings?.toAccountId).toBe(withFhsa.accounts.find((a) => a.type === 'fhsa')?.id);
    expect(build(cashHeavy(), { kind: 'save_for_home', label: 'Down payment', targetAmount: 8000, targetDate: null })
      .some((o) => o.label === 'Use savings')).toBe(false);                      // no FHSA to move into
    expect(build(cashHeavy(), { ...TRIP, targetAmount: 60000 }).some((o) => o.label === 'Use savings')).toBe(false);
    expect(build(cashHeavy(), { kind: 'emergency_fund', label: 'Cushion', targetAmount: 5000, targetDate: null })
      .some((o) => o.label === 'Use savings')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// QA regressions (Oct 24, 2026)
// ---------------------------------------------------------------------------

const LABEL_ORDER = ['Slower', 'Steady', 'Balanced', 'Faster'];

/** Monthly options: strictly more per month AND no later finish as the label goes up; rec never dominated. */
function expectOrdered(options: PlanOption[]): void {
  const monthly = options.filter((o) => o.useSavings === null);
  const labels = monthly.map((o) => LABEL_ORDER.indexOf(o.label));
  expect([...labels].sort((a, b) => a - b)).toEqual(labels);
  expect(new Set(labels).size).toBe(labels.length);
  const at = (o: PlanOption): string => o.finishDate ?? '9999-12-31';
  for (let i = 1; i < monthly.length; i++) {
    const [prev, cur] = [monthly[i - 1] as PlanOption, monthly[i] as PlanOption];
    if (prev.phaseOne === null) expect(cur.monthlyTotal).toBeGreaterThan(prev.monthlyTotal);
    else expect(cur.monthlyTotal).toBeGreaterThanOrEqual(prev.monthlyTotal);
    expect(at(cur) <= at(prev)).toBe(true);
  }
  const rec = monthly.find((o) => o.recommended);
  if (rec) {
    for (const o of monthly) {
      if (o !== rec) expect(o.monthlyTotal <= rec.monthlyTotal && at(o) < at(rec)).toBe(false);
    }
  }
}

describe('QA M4: options stay ordered after "no more than $X a month"', () => {
  /** Marcus-like: ~$900 left over, restaurants big and rising. */
  function marcusLike(): EngineInput {
    return makeInput({
      accounts: [acct('chequing', 2000), acct('savings', 3000)],
      transactions: [
        ...everyMonth(SIX_MONTHS, [
          { category: 'salary', amount: 2500, day: 1 }, { category: 'salary', amount: 2500, day: 15 },
          { category: 'rent', amount: 2100 }, { category: 'groceries', amount: 500 }, { category: 'shopping', amount: 300 },
        ]),
        ...everyMonth(PRIOR_3, [{ category: 'restaurants', amount: 250, day: 10 }]),
        ...everyMonth(LAST_3, [{ category: 'restaurants', amount: 420, day: 10 }]),
      ],
    });
  }
  const JUNE_TRIP: PlanGoalDraft = { ...TRIP, targetDate: '2027-06-01' };

  it('max $200: no "Balanced $195" ranked above "Slower $200"; near-equal options merge; rec not dominated', () => {
    const options = build(marcusLike(), JUNE_TRIP, { ...NONE, maxMonthly: 200 });
    expect(options.filter((o) => o.recommended)).toHaveLength(1);
    expectOrdered(options);
    const monthly = options.filter((o) => o.useSavings === null);
    for (const o of monthly) expect(o.monthlyTotal).toBeLessThanOrEqual(200);
    // nothing within $10 of another
    for (let i = 1; i < monthly.length; i++) {
      expect((monthly[i]?.monthlyTotal ?? 0) - (monthly[i - 1]?.monthlyTotal ?? 0)).toBeGreaterThanOrEqual(10);
    }
    expect(monthly.find((o) => o.recommended)?.monthlyTotal).toBe(200);
  });

  it('stays ordered for a range of caps, with and without a date', () => {
    for (const maxMonthly of [null, 50, 120, 200, 260, 400, 700]) {
      for (const goal of [TRIP, JUNE_TRIP]) expectOrdered(build(marcusLike(), goal, { ...NONE, maxMonthly }));
    }
  });
});

describe('QA M5: two-phase options that cannot close the gap', () => {
  /** Jordan-like: about $355/month short, a $3,200 card. */
  function jordanLike(): EngineInput {
    return makeInput({
      accounts: [acct('chequing', 300), acct('savings', 400), acct('credit_card', 3200, 21.99)],
      transactions: [
        ...everyMonth(SIX_MONTHS, [
          { category: 'salary', amount: 3800, day: 1 }, { category: 'rent', amount: 2300 }, { category: 'groceries', amount: 600 },
          { category: 'loan_payment', amount: 100, day: 20 }, { category: 'shopping', amount: 300, day: 12 },
          { category: 'restaurants', amount: 300, day: 14 },
        ]),
        ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 400, day: 10 }]),
        ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 560, day: 10 }]),
      ],
    });
  }
  const CARD: PlanGoalDraft = { kind: 'pay_off_debt', label: 'Pay off my credit card', targetAmount: null, targetDate: null };

  it('fit is "too much" with a "Doesn\'t close the gap yet" note, flat projection, no finish', () => {
    const input = jordanLike();
    expect(monthlySurplus(computeFeatures(input))).toBeLessThan(0);
    const options = build(input, CARD, NONE, [deliverySignal('up')]);
    expect(options.some((o) => o.phaseOne && !o.phaseOne.closesGap)).toBe(true);
    expect(options.some((o) => o.phaseOne?.closesGap)).toBe(true);
    expectOrdered(options);
    for (const o of options) {
      expect(o.projection.metric).toBe('debt');
      expect(o.projection.label).toBe('Card balance');
      if (o.phaseOne && !o.phaseOne.closesGap) {
        expect(o.fit.verdict).toBe('too_much');
        expect(o.fit.note).toMatch(/^Doesn't close the gap yet/);
        expect(o.finishDate).toBeNull();
        const start = o.projection.withPlan[0]?.value;
        expect(o.projection.withPlan.every((p) => p.value === start)).toBe(true);
        expect(o.projection.milestones).toEqual([]);
      }
    }
  });

  it('a closing option: finish date = the projection\'s payoff month (one computation) and fit names the gap', () => {
    const options = build(jordanLike(), CARD, NONE, [deliverySignal('up')]);
    const closing = options.filter((o) => o.phaseOne?.closesGap && o.finishDate);
    for (const o of closing) {
      const paid = o.projection.milestones.find((m) => m.label === 'Paid off');
      expect(paid).toBeDefined();
      expect(o.finishDate).toBe(addMonths(TODAY, paid?.month ?? -1));
      expect(o.why.expected.find((r) => r.label === 'Finish')?.value).toBe(new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${o.finishDate}T00:00:00Z`)));
      expect(o.fit.verdict).toBe('fits');
      expect(o.fit.note).toMatch(/closing your/);
    }
  });
});

describe('QA m3: "Use savings" copy describes the one-time move', () => {
  it('why and projection talk about the move, not $0 a month', () => {
    const input = makeInput({ accounts: [acct('chequing', 40000), acct('savings', 25000), acct('tfsa', 12000)], transactions: steadyTransactions() });
    const use = build(input, TRIP).find((o) => o.label === 'Use savings');
    expect(use?.why.because).toMatch(/^Uses \$3,000 of your \$[\d,]+ savings beyond your cushion/);
    expect(use?.projection.assumptions.join(' ')).not.toMatch(/\$0\/month/);
    expect(use?.projection.assumptions[0]).toMatch(/^One move of \$3,000/);
  });
});

describe('goal horizon follows the target date (Oct 24, 2026: 4-year goals were cut off at 36 months)', () => {
  /** $4,000 in, $1,900 out → $2,100 left over: Steady $630, Balanced $1,050, Faster $1,680 a month. */
  const steadyInput = (): EngineInput => makeInput({
    accounts: [acct('chequing', 1000), acct('fhsa', 0)],
    transactions: everyMonth(SIX_MONTHS, [
      { category: 'salary', amount: 2000, day: 1 }, { category: 'salary', amount: 2000, day: 15 },
      { category: 'rent', amount: 1500 }, { category: 'groceries', amount: 400 },
    ]),
  });
  const home = (targetAmount: number, months: number): PlanGoalDraft => ({
    kind: 'save_for_home', label: 'Down payment', targetAmount, targetDate: addMonths(TODAY, months),
  });

  it('a 48-month goal reachable at Balanced meets its date with a finish ≤ the date (was "Not in 3 years")', () => {
    const goal = home(40000, 48);
    const options = build(steadyInput(), goal);
    const balanced = options.find((o) => o.label === 'Balanced');
    expect(balanced?.monthlyTotal).toBe(1050);
    // $40,000 / $1,050 = 39 months: past the old 36-month cap, inside the 4-year date.
    expect(balanced?.finishDate).toBe(addMonths(TODAY, 39));
    expect(balanced?.meetsTargetDate).toBe(true);
    expect((balanced?.finishDate ?? '9999') <= (goal.targetDate ?? '')).toBe(true);
    expect(balanced?.projection.horizonMonths).toBe(39);
    expect(balanced?.projection.milestones.at(-1)?.month).toBe(39);
    expect(balanced?.recommended).toBe(true);
    expect(balanced?.why.expected.find((r) => r.label === 'Finish')?.value).toBe('Jan 2030');
    // Steady ($630 → 64 months) is past the 51-month horizon: no finish, worded against the date.
    const steady = options.find((o) => o.label === 'Steady');
    expect(steady?.finishDate).toBeNull();
    expect(steady?.meetsTargetDate).toBe(false);
    expect(steady?.why.expected.find((r) => r.label === 'Finish')?.value).toBe('After Oct 2030');
    expectWellFormed(options);
  });

  it('a goal truly out of reach within 60 months says so honestly (no finish, never meets the date)', () => {
    const options = build(steadyInput(), home(150000, 60));
    expectWellFormed(options);
    // Faster $1,680 → 90 months: beyond the 60-month cap.
    for (const o of options) {
      expect(o.finishDate).toBeNull();
      expect(o.meetsTargetDate).toBe(false);
      expect(o.projection.horizonMonths).toBe(60);
      expect(o.projection.milestones).toHaveLength(0);
      expect(o.why.expected.find((r) => r.label === 'Finish')?.value).toBe('After Oct 2031');
    }
    expect(options.map((o) => o.label)).toEqual(['Slower', 'Balanced', 'Faster']);
  });

  it('without a date the horizon stays 36 months', () => {
    const options = build(steadyInput(), { ...home(40000, 0), targetDate: null });
    const steady = options.find((o) => o.label === 'Steady');
    expect(steady?.finishDate).toBeNull();
    expect(steady?.projection.horizonMonths).toBe(36);
    expect(steady?.why.expected.find((r) => r.label === 'Finish')?.value).toBe('Not in 3 years');
  });
});
