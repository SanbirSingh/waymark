import { describe, expect, it } from 'vitest';
import type { PulseConditions } from '../../shared/pulse.ts';
import type { Account, Strategy, StrategyTemplateId, Transaction, TxCategory } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { computeFeatures, monthlySurplus } from './features.ts';
import { roundDownTo } from './format.ts';
import { capLevel, isRising } from './goalPlans.ts';
import { perPayday } from './steps.ts';
import { detectTrends } from './trends.ts';
import {
  checkConditions, peerRelation, pulseFit, rankPulseCards, REASON_MAX, type PulseFitContext, type PulseSource,
} from './pulseFit.ts';
import { acct, everyMonth, goal, LAST_3, makeInput, makeProfile, PRIOR_3, SIX_MONTHS, steadyTransactions } from './testFixtures.ts';

function ctxFor(input: EngineInput, strategies: Strategy[] = []): PulseFitContext {
  const features = computeFeatures(input);
  return {
    profile: input.profile, features, accounts: input.accounts, goals: input.goals, signals: detectTrends(input, features),
    today: input.today, transactions: input.transactions, strategies,
  };
}

let seq = 0;
function source(template: StrategyTemplateId, overrides: Partial<PulseSource> = {}): PulseSource {
  seq += 1;
  return {
    id: `p${seq}`, username: 'TestOtter10', ageBand: '25-34', incomeBand: '$50–75k', title: 'Example', description: 'd',
    template, monthlyAmount: 300, durationMonths: 6, resultText: 'r', triedCount: 100, completedCount: 60, isExample: true,
    conditions: {}, tags: [], category: null, ...overrides,
  };
}

const fit = (s: PulseSource, ctx: PulseFitContext): ReturnType<typeof pulseFit> => pulseFit(s, s.conditions, ctx);

/** Steady renter ($4,000 in, $2,400 out, $1,600 left over) with optional extra items. */
function steady(extra: Transaction[] = [], accounts: Account[] = [acct('chequing', 1500), acct('savings', 500)]): EngineInput {
  return makeInput({ transactions: [...steadyTransactions(), ...extra], accounts });
}

/** Spending above income: $4,000 in, ~$4,400 out. */
function shortInput(): EngineInput {
  return makeInput({
    accounts: [acct('chequing', 300), acct('credit_card', 3200, 21.99)],
    transactions: [
      ...steadyTransactions(),
      ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 350 }, { category: 'restaurants', amount: 1700 }]),
      ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 550 }, { category: 'restaurants', amount: 1700 }]),
    ],
  });
}

describe('checkConditions', () => {
  const ctx = ctxFor(steady(everyMonth(SIX_MONTHS, [{ category: 'transit', amount: 120 }])));
  const ok = (c: PulseConditions): boolean => checkConditions(c, ctx).ok;

  it('treats empty conditions as a match and counts applied fields', () => {
    expect(checkConditions({}, ctx)).toEqual({ ok: true, applied: 0, failed: [] });
    expect(checkConditions({ categories: ['transit'], minLeftOver: 100 }, ctx).applied).toBe(2);
  });

  it('matches categories by meaningful spend (≥ $50/mo or ≥ 3% of income)', () => {
    expect(ok({ categories: ['transit'] })).toBe(true);
    expect(ok({ categories: ['rideshare'] })).toBe(false);
    expect(ok({ categories: ['rideshare', 'transit'] })).toBe(true); // lists match any
  });

  it('checks debts, left-over, cushion, dependants, housing, age and pay (AND across fields)', () => {
    expect(ok({ debts: ['credit_card'] })).toBe(false);
    expect(ok({ minLeftOver: 1000 })).toBe(true);
    expect(ok({ minLeftOver: 2000 })).toBe(false);
    expect(ok({ maxCushionMonths: 1 })).toBe(true);
    expect(ok({ hasDependents: true })).toBe(false);
    expect(ok({ hasDependents: false, housing: ['rent'], minAge: 25, maxAge: 35 })).toBe(true);
    expect(ok({ payPatterns: ['irregular'] })).toBe(false);
    expect(ok({ minLeftOver: 1000, payPatterns: ['irregular'] })).toBe(false);
  });

  it('turns a failed condition into a short reason and a score ≤ 0.15 with no forYou', () => {
    const f = fit(source('category_cap', { category: 'rideshare', conditions: { categories: ['rideshare'] } }), ctx);
    expect(f.score).toBeLessThanOrEqual(0.15);
    expect(f.forYou).toBeNull();
    expect(f.reasons[0]).toBe('You spend little on rideshare');
  });
});

describe('resizing ("For you")', () => {
  it('savings: min(peer amount × income ratio, 50% of left-over), rounded down to $5, worded per payday', () => {
    const input = steady();
    const ctx = ctxFor(input);
    const f = fit(source('auto_transfer_payday', { monthlyAmount: 300, incomeBand: '$50–75k' }), ctx);
    const ratio = ctx.features.monthlyIncome / ((62500 * 0.75) / 12);
    const expected = roundDownTo(Math.min(300 * ratio, monthlySurplus(ctx.features) * 0.5), 5);
    expect(f.forYou?.monthlyAmount).toBe(expected);
    expect(f.forYou?.title).toBe(`Auto-transfer $${perPayday(expected, 'biweekly')} every payday`);
    // Half the left-over is the ceiling, whatever the peer did.
    const big = fit(source('auto_transfer_payday', { monthlyAmount: 5000, incomeBand: '$50–75k' }), ctx);
    expect(big.forYou?.monthlyAmount).toBe(roundDownTo(monthlySurplus(ctx.features) * 0.5, 5));
  });

  it('savings with nothing left over: no forYou, "Needs money left over first", ranked with the unfit', () => {
    const ctx = ctxFor(shortInput());
    expect(monthlySurplus(ctx.features)).toBeLessThan(0);
    const f = fit(source('auto_transfer_payday'), ctx);
    expect(f.forYou).toBeNull();
    expect(f.reasons[0]).toBe('Needs money left over first');
    expect(f.score).toBeLessThanOrEqual(0.15);
  });

  it('category cap: the goal-plan cap level (pre-rise for a rising category), monthly = money freed', () => {
    const ctx = ctxFor(shortInput());
    const usual = ctx.features.categoryMonthly.food_delivery ?? 0;
    const trend = isRising('food_delivery', ctx.features, ctx.signals);
    expect(trend.rising).toBe(true);
    const cap = capLevel(usual, true, trend.pct);
    const f = fit(source('category_cap', { category: 'food_delivery', conditions: { categories: ['food_delivery'] } }), ctx);
    expect(f.forYou?.capAmount).toBe(cap);
    expect(f.forYou?.monthlyAmount).toBe(roundDownTo(usual - cap, 5));
    expect(f.forYou?.title).toBe(`Keep delivery to $${cap}/mo`);
    expect(f.forYou?.outcome).toMatch(/of your \$[\d,]+\/mo gap|Closes your/);
    expect(f.reasons[0]).toMatch(/^You spend \$[\d,]+\/mo on delivery, up \d+%$/);
  });

  it('category cap on a flat category: a 20% trim', () => {
    const ctx = ctxFor(steady());
    const f = fit(source('category_cap', { category: 'shopping', conditions: { categories: ['shopping'] } }), ctx);
    expect(f.forYou?.capAmount).toBe(capLevel(300, false, null));
    expect(f.forYou?.monthlyAmount).toBe(60);
    expect(f.forYou?.outcome).toBe('Frees $60/mo ($720 a year)');
  });

  it('debt: sized like the avalanche rule on the highest-rate debt, payoff month from amortization', () => {
    const input = steady([], [acct('chequing', 1500), acct('credit_card', 900, 20), acct('student_loan', 15000, 6)]);
    const ctx = ctxFor(input);
    const f = fit(source('debt_avalanche', { conditions: { debts: ['credit_card'] } }), ctx);
    expect(f.forYou?.monthlyAmount).toBe(70); // ideal $900 / 12 = $75 → rounded down to $10
    expect(f.forYou?.title).toBe('Pay $70/mo extra on your 20% card');
    expect(f.forYou?.outcome).toMatch(/^Card paid off by [A-Z][a-z]{2} \d{4}$/);
    expect(f.reasons.some((r) => r.includes('20%'))).toBe(true);
    // Snowball targets the smallest balance, a student-loan strategy the student loan.
    const loan = fit(source('debt_avalanche', { conditions: { debts: ['student_loan'] } }), ctx);
    expect(loan.forYou?.title).toBe('Pay $800/mo extra on your 6% student loan'); // $15,000 / 12, capped at half the $1,600 left over
  });

  it('debt with nothing left over: no forYou but stays above savings strategies', () => {
    const ctx = ctxFor(shortInput());
    const debt = fit(source('debt_avalanche', { conditions: { debts: ['credit_card'] } }), ctx);
    const save = fit(source('auto_transfer_payday'), ctx);
    expect(debt.forYou).toBeNull();
    expect(debt.reasons[0]).toBe('Needs money left over first');
    expect(debt.reasons[1]).toMatch(/is at 21\.99%$/);
    expect(debt.score).toBeGreaterThan(save.score);
  });

  it('idle cash: chequing above one month of essentials, rounded down to $100, one-time', () => {
    const ctx = ctxFor(steady([], [acct('chequing', 10000), acct('savings', 6000)]));
    const f = fit(source('move_idle_cash'), ctx);
    expect(f.forYou?.monthlyAmount).toBe(roundDownTo(ctx.features.idleChequing, 100));
    expect(f.forYou?.durationMonths).toBe(1);
    expect(f.reasons[0]).toMatch(/sits in chequing above your bills$/);
  });

  it('uses the viewer goal for the outcome when the strategy serves it', () => {
    const input = makeInput({
      transactions: steadyTransactions(), accounts: [acct('chequing', 1500), acct('savings', 200)],
      goals: [goal('emergency_fund', { targetAmount: 1000 })],
    });
    const f = fit(source('starter_buffer', { tags: ['Starter buffer'], monthlyAmount: 100 }), ctxFor(input));
    expect(f.forYou?.outcome).toMatch(/^\$1,000 cushion by [A-Z][a-z]{2} \d{4}$/);
    expect(f.reasons).toContain('Fits your goal to build a cushion');
  });

  it('irregular pay: monthly wording and a % of each deposit for tax', () => {
    const input = makeInput({ profile: makeProfile({ payPattern: 'irregular' }), transactions: steadyTransactions(), accounts: [acct('chequing', 1500)] });
    const ctx = ctxFor(input);
    const tax = fit(source('auto_transfer_payday', { tags: ['Gig income', 'Tax set-aside'], conditions: { payPatterns: ['irregular'] }, monthlyAmount: 900 }), ctx);
    expect(tax.forYou?.title).toMatch(/^Set aside \d+% of each deposit for tax$/);
    expect(tax.reasons[0]).toBe('Your pay varies month to month');
  });
});

describe('already met / duplicates', () => {
  it('a $1,000 starter buffer is not offered to someone with $3,000 set aside', () => {
    const ctx = ctxFor(steady([], [acct('chequing', 1500), acct('savings', 3000)]));
    const f = fit(source('starter_buffer', { tags: ['Starter buffer'] }), ctx);
    expect(f.forYou).toBeNull();
    expect(f.score).toBeLessThanOrEqual(0.15);
    expect(f.reasons[0]).toBe('You already have $3,000 set aside');
  });

  it('down-ranks a strategy that duplicates an ACTIVE one (same template + category)', () => {
    const active: Strategy = {
      id: 's1', userId: 'u1', source: 'pulse', template: 'category_cap', title: 'Cap', category: 'shopping', monthlyAmount: 240,
      targetAmount: null, startDate: '2026-10-01', endDate: '2027-01-01', status: 'active', closeReason: null, pulseId: null,
      goalId: null, createdAt: '2026-10-01',
    };
    const s = source('category_cap', { category: 'shopping', conditions: { categories: ['shopping'] } });
    const dup = fit(s, ctxFor(steady(), [active]));
    expect(dup.score).toBeLessThanOrEqual(0.15);
    expect(dup.reasons[0]).toBe('You already have a similar plan');
    expect(fit(s, ctxFor(steady(), [{ ...active, status: 'completed' }])).forYou).not.toBeNull();
    expect(fit(s, ctxFor(steady(), [{ ...active, category: 'restaurants' as TxCategory }])).forYou).not.toBeNull();
  });

  it('a strategy started from the same example is a duplicate, whatever its category', () => {
    const s = source('auto_transfer_payday');
    const active: Strategy = {
      id: 's2', userId: 'u1', source: 'pulse', template: 'auto_transfer_payday', title: 'Auto-transfer $70 every payday',
      category: null, monthlyAmount: 150, targetAmount: 900, startDate: '2026-10-01', endDate: '2027-04-01', status: 'active',
      closeReason: null, pulseId: s.id, goalId: null, createdAt: '2026-10-01',
    };
    const f = fit(s, ctxFor(steady(), [active]));
    expect(f.score).toBeLessThanOrEqual(0.15);
    expect(f.forYou).toBeNull();
    expect(f.reasons[0]).toBe('You already have a similar plan');
  });

  it('a category-less example with the same template as another active plan: mild down-rank, not buried', () => {
    const s = source('auto_transfer_payday');
    const other: Strategy = {
      id: 's3', userId: 'u1', source: 'suggestion', template: 'auto_transfer_payday',
      title: 'Auto-transfer $540 every payday toward a very long named goal', category: null, monthlyAmount: 540,
      targetAmount: null, startDate: '2026-10-01', endDate: '2027-04-01', status: 'active', closeReason: null, pulseId: null,
      goalId: null, createdAt: '2026-10-01',
    };
    const plain = fit(s, ctxFor(steady()));
    const f = fit(s, ctxFor(steady(), [other]));
    expect(f.forYou).toEqual(plain.forYou);
    expect(f.score).toBeCloseTo(Math.max(0, plain.score - 0.15), 3);
    expect(f.reasons[0]).toMatch(/^Similar to your Auto-transfer \$540 .*plan$/);
    expect(f.reasons[0]?.length).toBeLessThanOrEqual(60);
  });
});

describe('peers and ranking', () => {
  it('classifies peers as one step ahead, same band or other', () => {
    // $4,000/mo take-home ≈ $64k gross → '$50–75k'; age 30 → '25-34'.
    expect(peerRelation('25-34', '$75–100k', 30, 4000)).toBe('one_step_ahead');
    expect(peerRelation('35-44', '$50–75k', 30, 4000)).toBe('one_step_ahead');
    expect(peerRelation('25-34', '$50–75k', 30, 4000)).toBe('same_band');
    expect(peerRelation('55-64', '$150k+', 30, 4000)).toBe('other');
  });

  it('ranks by fit, keeps every reason ≤ 60 chars and ≤ 2; without a viewer by completion rate with fit null', () => {
    const ctx = ctxFor(shortInput());
    const sources = [
      source('auto_transfer_payday', { completedCount: 75 }),
      source('category_cap', { category: 'food_delivery', conditions: { categories: ['food_delivery'] }, completedCount: 40 }),
      source('debt_avalanche', { conditions: { debts: ['credit_card'] }, completedCount: 50 }),
      source('category_cap', { category: 'rideshare', conditions: { categories: ['rideshare'] }, completedCount: 70 }),
    ];
    const ranked = rankPulseCards(sources, ctx);
    expect(ranked.slice(0, 2).map((c) => c.template)).toEqual(['category_cap', 'debt_avalanche']);
    expect(ranked.slice(2).every((c) => (c.fit?.score ?? 1) <= 0.15)).toBe(true);
    for (const c of ranked) {
      expect(c.fit?.reasons.length).toBeLessThanOrEqual(2);
      for (const r of c.fit?.reasons ?? []) expect(r.length).toBeLessThanOrEqual(REASON_MAX);
      if (c.fit?.forYou) expect(c.fit.forYou.outcome.length).toBeLessThanOrEqual(60);
    }
    const anon = rankPulseCards(sources, null);
    expect(anon.map((c) => c.completedCount)).toEqual([75, 70, 50, 40]);
    expect(anon.every((c) => c.fit === null)).toBe(true);
  });

  it('sizes everything anyway when no strategy fits at all', () => {
    const ctx = ctxFor(steady());
    const ranked = rankPulseCards([source('category_cap', { category: 'shopping', conditions: { hasDependents: true } })], ctx);
    expect(ranked[0]?.fit?.forYou).not.toBeNull();
    expect(ranked[0]?.fit?.score).toBeLessThanOrEqual(0.15);
  });
});
