import { describe, expect, it } from 'vitest';
import type { PlanConstraints } from '../../shared/plans.ts';
import { computeFeatures } from './features.ts';
import { detectTrends } from './trends.ts';
import { moneyInsights, subscriptionNames } from './planInsights.ts';
import { everyMonth, makeInput, PRIOR_3, LAST_3, SIX_MONTHS, steadyTransactions } from './testFixtures.ts';

const NONE: PlanConstraints = { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] };

function withSubsAndRisingDelivery() {
  const transactions = [
    ...steadyTransactions(),
    ...everyMonth(SIX_MONTHS, [
      { category: 'subscriptions', amount: 18, merchant: 'NETFLIX.COM' },
      { category: 'subscriptions', amount: 12, merchant: 'Spotify' },
      { category: 'subscriptions', amount: 9, merchant: 'Crave' },
    ]),
    ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 150 }]),
    ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 240 }]),
  ];
  const input = makeInput({ transactions });
  const f = computeFeatures(input);
  return { input, f, signals: detectTrends(input, f) };
}

describe('moneyInsights', () => {
  it('names the subscriptions, biggest first, and frees one average subscription (not the whole category)', () => {
    const { input, f, signals } = withSubsAndRisingDelivery();
    expect(subscriptionNames(input)[0]).toMatch(/netflix/i);
    const subs = moneyInsights(input, f, signals, NONE).find((i) => i.kind === 'subscriptions');
    expect(subs?.title).toBe('3 subscriptions · $39/mo');
    expect(subs?.frees).toBe(13);
    expect(subs?.merchants).toHaveLength(3);
  });

  it('a rising want reads "is up N%" with the money a cap frees; at most 3, most freed first', () => {
    const { input, f, signals } = withSubsAndRisingDelivery();
    const list = moneyInsights(input, f, signals, NONE);
    const delivery = list.find((i) => i.category === 'food_delivery');
    expect(delivery?.kind).toBe('rising');
    expect(delivery?.title).toMatch(/^Food delivery is up \d+%$/);
    expect(delivery?.frees).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(3);
    expect(list.map((i) => i.frees)).toEqual([...list.map((i) => i.frees)].sort((a, b) => b - a));
  });

  it('respects "don\'t cut X" and "no cuts"', () => {
    const { input, f, signals } = withSubsAndRisingDelivery();
    const avoid = moneyInsights(input, f, signals, { ...NONE, avoidCategories: ['subscriptions', 'food_delivery'] });
    expect(avoid.some((i) => i.category === 'subscriptions' || i.category === 'food_delivery')).toBe(false);
    expect(moneyInsights(input, f, signals, { ...NONE, noCuts: true })).toEqual([]);
  });
});
