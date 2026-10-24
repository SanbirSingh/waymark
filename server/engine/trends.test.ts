import { describe, expect, it } from 'vitest';
import type { TrendSignal } from '../../shared/insights.ts';
import type { Transaction, TxCategory } from '../../shared/types.ts';
import { computeFeatures } from './features.ts';
import { acct, everyMonth, makeEconomy, makeInput, tx, TODAY } from './testFixtures.ts';
import {
  detectTrend, detectTrends, fallbackTrendNote, lastFullMonth, monthlySeries, trendForCategory, trendForGroup,
  trendNoteFacts, type TrendPoint,
} from './trends.ts';
import type { EngineInput } from './types.ts';

const NINE_MONTHS = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
const SIX = NINE_MONTHS.slice(3);

/** Points for consecutive months ending 2026-09. */
function pts(values: number[]): TrendPoint[] {
  const months = NINE_MONTHS.concat(['2026-10', '2026-11', '2026-12']).slice(0, values.length);
  return values.map((value, i) => ({ month: months[i] ?? '2026-01', value }));
}

/** One transaction per month with the given amounts. */
function series(months: string[], category: TxCategory, amounts: number[], day = 10): Transaction[] {
  return months.map((m, i) => tx(`${m}-${String(day).padStart(2, '0')}`, amounts[i] ?? 0, category));
}

function signalsFor(input: EngineInput): TrendSignal[] {
  return detectTrends(input, computeFeatures(input));
}

function sentences(text: string): number {
  return text.split(/(?<=\.)\s+/).filter((s) => s.length > 0).length;
}

describe('monthlySeries', () => {
  it('uses full months only: drops a partial first month and the current month, zero-fills gaps', () => {
    const transactions = [
      tx('2026-03-15', 50, 'food_delivery'),        // partial first month (started mid-March)
      tx('2026-04-05', 100, 'food_delivery'),
      tx('2026-06-05', 120, 'food_delivery'),       // May has none → 0
      tx('2026-09-05', 90, 'food_delivery'),
      tx('2026-10-02', 999, 'food_delivery'),       // current month, excluded
    ];
    const s = monthlySeries(makeInput({ transactions }), { kind: 'category', key: 'food_delivery' });
    expect(s.map((p) => p.month)).toEqual(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09']);
    expect(s.map((p) => p.value)).toEqual([100, 0, 120, 0, 0, 90]);
  });

  it('keeps a first month that started in its first 3 days, and caps at 12 months', () => {
    const early = monthlySeries(makeInput({ transactions: [tx('2026-03-02', 40, 'shopping')] }), { kind: 'spending', key: 'spending' });
    expect(early[0]).toEqual({ month: '2026-03', value: 40 });
    const long = monthlySeries(makeInput({ transactions: [tx('2024-01-01', 40, 'shopping')] }), { kind: 'spending', key: 'spending' });
    expect(long).toHaveLength(12);
    expect(long[0]?.month).toBe('2025-10');
    expect(long[11]?.month).toBe('2026-09');
  });

  it('nets category refunds, leaves refunds out of income, and keeps savings transfers out of spending', () => {
    const transactions = [
      tx('2026-08-01', 4000, 'salary'), tx('2026-08-03', 200, 'refund'),
      tx('2026-08-04', 300, 'shopping'), tx('2026-08-09', 50, 'shopping', 'in'),
      tx('2026-08-10', 500, 'transfer_savings'), tx('2026-08-11', 1500, 'rent'),
    ];
    const input = makeInput({ transactions });
    expect(monthlySeries(input, { kind: 'income', key: 'income' })[0]?.value).toBe(4000);
    expect(monthlySeries(input, { kind: 'category', key: 'shopping' })[0]?.value).toBe(250);
    expect(monthlySeries(input, { kind: 'spending', key: 'spending' })[0]?.value).toBe(1750);
    expect(monthlySeries(input, { kind: 'left_over', key: 'left_over' })[0]?.value).toBe(2250);
    expect(monthlySeries(input, { kind: 'group', key: 'housing' })[0]?.value).toBe(1500);
  });

  it('reconstructs the cushion backwards from linked transfers', () => {
    const savings = acct('savings', 1000);
    const transactions = [
      ...everyMonth(SIX, [{ category: 'salary', amount: 4000, day: 1 }]),
      ...SIX.map((m) => tx(`${m}-16`, 100, 'transfer_savings', 'out', 'Transfer', savings.id)),
      tx('2026-10-16', 100, 'transfer_savings', 'out', 'Transfer', savings.id),
    ];
    const s = monthlySeries(makeInput({ accounts: [savings], transactions }), { kind: 'cushion', key: 'cushion' });
    expect(s.map((p) => p.value)).toEqual([400, 500, 600, 700, 800, 900]);
  });

  it('skips the cushion when a transfer cannot be attributed or the balance would go negative', () => {
    const savings = acct('savings', 1000);
    const tfsa = acct('tfsa', 500);
    const unlinked = [...everyMonth(SIX, [{ category: 'salary', amount: 4000, day: 1 }]), tx('2026-07-16', 100, 'transfer_savings')];
    expect(monthlySeries(makeInput({ accounts: [savings, tfsa], transactions: unlinked }), { kind: 'cushion', key: 'cushion' })).toEqual([]);
    const tooBig = [...everyMonth(SIX, [{ category: 'salary', amount: 4000, day: 1 }]),
      ...SIX.map((m) => tx(`${m}-16`, 400, 'transfer_savings', 'out', 'Transfer', savings.id))];
    expect(monthlySeries(makeInput({ accounts: [savings], transactions: tooBig }), { kind: 'cushion', key: 'cushion' })).toEqual([]);
    expect(monthlySeries(makeInput({ accounts: [], transactions: tooBig }), { kind: 'cushion', key: 'cushion' })).toEqual([]);
  });
});

describe('detectTrend', () => {
  it('needs at least 4 months of points', () => {
    expect(detectTrend(pts([100, 200, 300]))).toBeNull();
    expect(detectTrend(pts([100, 200, 300, 400]))).not.toBeNull();
  });

  it('is flat unless the change beats both 8% and $15/mo', () => {
    expect(detectTrend(pts([100, 100, 100, 107, 107, 107]))?.direction).toBe('flat');   // 7%
    expect(detectTrend(pts([100, 100, 100, 110, 110, 110]))?.direction).toBe('flat');   // 10% but $10
    expect(detectTrend(pts([200, 200, 200, 220, 220, 220]))?.direction).toBe('up');     // 10% and $20
    expect(detectTrend(pts([1000, 1000, 1000, 1070, 1070, 1070]))?.direction).toBe('flat'); // $70 but 7%
    expect(detectTrend(pts([500, 500, 500, 400, 400, 400]))?.direction).toBe('down');
    const t = detectTrend(pts([200, 200, 200, 220, 220, 220]));
    expect(t?.changePct).toBe(10);
    expect(t?.streakMonths).toBe(0);                      // a step 3 months ago, flat since: no live streak
  });

  it('counts the streak ending at the latest month, skipping moves under 3%', () => {
    const t = detectTrend(pts([300, 200, 200, 220, 242, 245, 270]));
    expect(t?.direction).toBe('up');
    expect(t?.streakMonths).toBe(3);                      // 245→270, (242→245 noise), 220→242, 200→220
    const broken = detectTrend(pts([200, 200, 200, 300, 250, 320, 340]));
    expect(broken?.streakMonths).toBe(2);                 // 300→250 is a real drop and ends it
    expect(detectTrend(pts([400, 400, 400, 400, 400, 400]))?.streakMonths).toBe(0);
    expect(detectTrend(pts([300, 300, 300, 302, 300, 340, 380]))?.streakMonths).toBe(2); // 2 noise moves end it
  });

  it('flags the most recent spike only when it is 1.8× typical and $75 above', () => {
    const t = detectTrend(pts([500, 100, 100, 100, 600, 100]));
    expect(t?.spike).toEqual({ month: '2026-05', value: 600, typical: 100 });
    expect(detectTrend(pts([10, 10, 10, 40, 10, 10]))?.spike).toBeNull();      // 4× but only $30
    expect(detectTrend(pts([400, 400, 400, 700, 400, 400]))?.spike).toBeNull(); // $300 but 1.75×
    expect(detectTrend(pts([0, 0, 0, 0, 890, 0]))?.spike).toEqual({ month: '2026-05', value: 890, typical: 0 });
    expect(detectTrend(pts([0, 0, 0, 0, 890, 0]), { spikes: false })?.spike).toBeNull();
    expect(detectTrend(pts([400, 400, 400, 220, 220, 220]))?.spike).toBeNull(); // a step down is not a one-off
  });

  it('never returns NaN or Infinity', () => {
    const t = detectTrend(pts([0, 0, 0, 0, 0, 50]));
    expect(t?.changePct).toBeNull();
    for (const v of [t?.changePct, t?.streakMonths, ...(t?.points.map((p) => p.value) ?? [])]) {
      if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('detectTrends ranking', () => {
  const base = everyMonth(SIX, [
    { category: 'salary', amount: 2000, day: 1 }, { category: 'salary', amount: 2000, day: 15 },
    { category: 'rent', amount: 1500 },
  ]);

  it('ranks a $180/mo bad-direction rise above a $20 rise and above a $180 good-direction drop', () => {
    const transactions = [
      ...base,
      ...series(SIX, 'shopping', [300, 300, 300, 480, 480, 480]),
      ...series(SIX, 'entertainment', [200, 200, 200, 220, 220, 220]),
      ...series(SIX, 'travel', [400, 400, 400, 220, 220, 220]),
    ];
    const signals = signalsFor(makeInput({ transactions }));
    const shopping = trendForCategory(signals, 'shopping');
    const entertainment = trendForCategory(signals, 'entertainment');
    const travel = trendForCategory(signals, 'travel');
    expect(shopping?.direction).toBe('up');
    expect(entertainment?.direction).toBe('up');
    expect(travel?.direction).toBe('down');
    expect(shopping?.severity ?? 0).toBeGreaterThan(entertainment?.severity ?? 1);
    expect(shopping?.severity ?? 0).toBeGreaterThan(travel?.severity ?? 1);
    expect(shopping?.headline).toBe('Up 60% in 3 months');
    expect(travel?.headline).toBe('Down 45% in 3 months');
    for (let i = 1; i < signals.length; i += 1) {
      expect(signals[i - 1]?.severity ?? 0).toBeGreaterThanOrEqual(signals[i]?.severity ?? 0);
    }
  });

  it('caps tiny categories at 0.3 and drops flat ones, but always keeps income and left-over', () => {
    const transactions = [
      ...base,
      ...series(SIX, 'pets', [20, 20, 20, 60, 70, 80]),          // < 2% of $4,000
      ...series(SIX, 'groceries', [400, 400, 400, 400, 400, 400]), // flat → dropped
    ];
    const signals = signalsFor(makeInput({ transactions }));
    expect(trendForCategory(signals, 'pets')?.severity ?? 1).toBeLessThanOrEqual(0.3);
    expect(trendForCategory(signals, 'groceries')).toBeNull();
    expect(trendForCategory(signals, 'rent')).toBeNull();
    const income = signals.find((s) => s.id === 'income');
    expect(income?.direction).toBe('flat');
    expect(income?.headline).toBe('Steady at about $4,000/mo');
    expect(signals.some((s) => s.id === 'left_over')).toBe(true);
  });

  it('ignores a third biweekly paycheque when judging income direction', () => {
    const pay = [3923, 5885, 3923, 3923, 3923, 3923];
    const transactions = [...base.filter((t) => t.category !== 'salary'), ...series(SIX, 'salary', pay, 1)];
    const income = signalsFor(makeInput({ transactions })).find((s) => s.id === 'income');
    expect(income?.direction).toBe('flat');
    expect(income?.severity).toBe(0);
  });

  it('words a left-over change in dollars, never as a percent of a near-zero base', () => {
    const transactions = [...base, ...series(SIX, 'shopping', [2400, 2400, 2400, 2600, 2600, 2600])];
    const leftOver = signalsFor(makeInput({ transactions })).find((s) => s.id === 'left_over');
    expect(leftOver?.direction).toBe('down');
    expect(leftOver?.changePct).toBe(-200);               // $100 → -$100
    expect(leftOver?.headline).toBe('Down about $200/mo in 3 months');
  });

  it('describes a one-off spike', () => {
    const transactions = [...base, ...series(SIX, 'travel', [0, 0, 0, 890, 0, 0])];
    const travel = trendForCategory(signalsFor(makeInput({ transactions })), 'travel');
    expect(travel?.spike?.month).toBe('2026-07');
    expect(travel?.headline).toBe('One-off spike in Jul: $890');
  });

  it('returns nothing with fewer than 4 full months', () => {
    const months = ['2026-07', '2026-08', '2026-09'];
    const transactions = [...everyMonth(months, [{ category: 'salary', amount: 4000, day: 1 }]), ...series(months, 'shopping', [100, 200, 300])];
    const signals = signalsFor(makeInput({ transactions }));
    expect(signals).toEqual([]);
    expect(fallbackTrendNote(signals)).toBe('Not enough full months yet to spot trends.');
  });
});

describe('Jordan-like persona', () => {
  const delivery = [380, 400, 390, 395, 385, 420, 470, 510, 560];
  const restaurants = [300, 295, 305, 300, 298, 302, 300, 297, 303];
  const transactions = [
    ...everyMonth(NINE_MONTHS, [
      { category: 'salary', amount: 2125, day: 1 }, { category: 'salary', amount: 2125, day: 15 },
      { category: 'rent', amount: 1650, day: 1 }, { category: 'transit', amount: 156, day: 2 },
      { category: 'groceries', amount: 380, day: 6 }, { category: 'phone_internet', amount: 70, day: 11 },
      { category: 'loan_payment', amount: 260, day: 20 }, { category: 'subscriptions', amount: 96, day: 4 },
    ]),
    ...series(NINE_MONTHS, 'food_delivery', delivery, 12),
    ...series(NINE_MONTHS, 'restaurants', restaurants, 14),
  ];
  const input = makeInput({
    transactions, economy: makeEconomy(), accounts: [acct('chequing', 600), acct('savings', 400, 1), acct('credit_card', 3200, 21.99)],
  });
  const signals = signalsFor(input);

  it('puts food delivery first among spending signals, rising with a streak', () => {
    const top = signals.find((s) => s.goodDirection === 'down');
    expect(top?.id).toBe('category:food_delivery');
    expect(top?.subject.label).toBe('Food delivery');
    expect(top?.direction).toBe('up');
    expect(top?.streakMonths).toBeGreaterThanOrEqual(3);
    expect(top?.headline).toBe('Up 4 months in a row');
    expect(top?.priceChangePct).toBe(3.1);              // restaurants CPI
    expect(top?.points).toHaveLength(9);
    expect(top?.points[8]).toEqual({ month: '2026-09', value: 560 });
  });

  it('keeps flat restaurants and transit out, income steady, and the food group linked to CPI', () => {
    expect(trendForCategory(signals, 'restaurants')).toBeNull();
    expect(trendForCategory(signals, 'transit')).toBeNull();
    expect(signals.find((s) => s.id === 'income')?.direction).toBe('flat');
    const food = trendForGroup(signals, 'food');
    expect(food?.direction).toBe('up');
    expect(food?.subject.label).toBe('Food');
    expect(food?.priceChangePct).toBe(3.1);             // food delivery dominates the food group → restaurants CPI
    const leftOver = signals.find((s) => s.id === 'left_over');
    expect(leftOver?.direction).toBe('down');
    expect(leftOver?.headline).toBe('Down 4 months in a row');
  });

  it('has stable ids, short headlines, and finite numbers', () => {
    const ids = signals.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['category:food_delivery', 'group:food', 'income', 'left_over']));
    expect(ids).not.toContain('spending');               // +$113/mo is ~3% of total spending: under the 8% floor
    for (const s of signals) {
      expect(s.headline.length).toBeLessThanOrEqual(60);
      expect(s.severity).toBeGreaterThanOrEqual(0);
      expect(s.severity).toBeLessThanOrEqual(1);
      expect(s.points.length).toBeLessThanOrEqual(12);
      for (const p of s.points) expect(Number.isFinite(p.value)).toBe(true);
    }
    expect(lastFullMonth(TODAY)).toBe('2026-09');
  });

  it('writes a short deterministic fallback note and flat facts for the AI', () => {
    const note = fallbackTrendNote(signals);
    expect(note.startsWith('Food delivery is up 4 months in a row.')).toBe(true);
    expect(note.length).toBeLessThanOrEqual(160);
    expect(sentences(note)).toBeLessThanOrEqual(2);
    const facts = trendNoteFacts(signals);
    expect(facts.trend1Label).toBe('Food delivery');
    expect(facts.trend1Headline).toBe('Up 4 months in a row');
    expect(facts.trend1StreakMonths).toBe(4);
    expect(facts.trend1Latest).toBe(560);
    expect(facts.trend1PriceChangePct).toBe(3.1);
    expect(facts.trend1IsGoodNews).toBe(false);
    expect(facts.trendCount).toBe(3);
    for (const v of Object.values(facts)) {
      if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    }
  });
});
