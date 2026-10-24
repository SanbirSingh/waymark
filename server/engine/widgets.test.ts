import { describe, expect, it } from 'vitest';
import type { AgeBenchmark, WidgetData, WidgetKind, WidgetSpec } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { computeFeatures } from './features.ts';
import { formatCad, formatMonths, formatPct, formatShare } from './format.ts';
import { keyFacts } from './understanding.ts';
import { selectWidgets } from './widgets.ts';
import { payoffMonths } from './finance.ts';
import {
  acct, everyMonth, goal, LAST_3, makeEconomy, makeInput, makeProfile, PRIOR_3, steadyTransactions,
} from './testFixtures.ts';

const benchmarks: AgeBenchmark[] = [
  { ageBand: 'Under 35 years', minAge: 15, maxAge: 34, medianNetWorth: 159100, medianAssets: 245200, medianDebts: 80000, pctWithDebt: 78.3, medianIncome: 49600, refYear: 2023 },
];

function widgets(input: EngineInput): WidgetSpec[] {
  return selectWidgets(input, computeFeatures(input));
}

function find<K extends WidgetKind>(list: WidgetSpec[], kind: K): Extract<WidgetData, { kind: K }> | undefined {
  const data = list.find((w) => w.kind === kind)?.data;
  return data && data.kind === kind ? (data as Extract<WidgetData, { kind: K }>) : undefined;
}

const deliveryHeavy = makeInput({
  profile: makeProfile({ peerComparisonOptIn: true }),
  accounts: [acct('savings', 2500), acct('chequing', 1500)],
  goals: [goal('emergency_fund', { label: 'safety cushion' })],
  economy: makeEconomy({ rentYoY: 2.8 }),
  benchmarks,
  transactions: [
    ...steadyTransactions(),
    ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 500 }]),
    ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 800 }]),
  ],
});

describe('selectWidgets', () => {
  it('returns 4–5 widgets with unique kinds and headlines', () => {
    const list = widgets(deliveryHeavy);
    expect(list.length).toBeGreaterThanOrEqual(4);
    expect(list.length).toBeLessThanOrEqual(5);
    expect(new Set(list.map((w) => w.kind)).size).toBe(list.length);
    for (const w of list) {
      expect(w.headline.length).toBeGreaterThan(0);
      expect(w.data.kind).toBe(w.kind);
    }
  });

  it('picks restaurant CPI for a heavy delivery spender', () => {
    const econ = find(widgets(deliveryHeavy), 'economy_context');
    expect(econ?.headlineStat.label).toContain('Restaurant');
    expect(econ?.personalLink).toContain('far faster than prices');
  });

  it('picks unemployment for irregular income', () => {
    const input = makeInput({ profile: makeProfile({ payPattern: 'irregular' }), economy: makeEconomy(), accounts: [acct('savings', 3000)] });
    expect(find(widgets(input), 'economy_context')?.headlineStat.label).toBe('Unemployment rate');
  });

  it('picks rent CPI for a renter whose rent is the biggest exposure', () => {
    const input = makeInput({ economy: makeEconomy(), accounts: [acct('savings', 3000)], transactions: steadyTransactions() });
    expect(find(widgets(input), 'economy_context')?.headlineStat.label).toContain('Rent');
  });

  it('picks gas prices for a driver when gas inflation is the biggest exposure', () => {
    const txs = [...steadyTransactions(), ...everyMonth(LAST_3, [{ category: 'gas', amount: 250 }])];
    const input = makeInput({ economy: makeEconomy({ gasolineYoY: 27.8, rentYoY: 2.8 }), accounts: [acct('savings', 3000)], transactions: txs });
    const econ = find(widgets(input), 'economy_context');
    expect(econ?.headlineStat.label).toContain('Gas');
    expect(econ?.personalLink).toContain('$54 more than a year ago');
  });

  it('picks the policy rate for big idle cash', () => {
    const input = makeInput({ economy: makeEconomy(), accounts: [acct('chequing', 40000), acct('savings', 20000)], transactions: steadyTransactions() });
    expect(find(widgets(input), 'economy_context')?.headlineStat.label).toBe('Bank of Canada policy rate');
  });

  it('never compares consumer debt to the (mortgage-heavy) median debt, and omits the widget without a fair strength', () => {
    const broke = makeInput({
      profile: makeProfile({ peerComparisonOptIn: true }), benchmarks, economy: makeEconomy(),
      accounts: [acct('savings', 400), acct('credit_card', 3200, 21.99)],
      transactions: everyMonth(LAST_3, [{ category: 'salary', amount: 3900 }, { category: 'rent', amount: 1650 }, { category: 'shopping', amount: 2600 }]),
    });
    expect(find(widgets(broke), 'peer_comparison')).toBeUndefined();
    const ok = find(widgets(makeInput({ profile: makeProfile({ housing: 'with_family', peerComparisonOptIn: true }), accounts: [acct('savings', 5000)], benchmarks })), 'peer_comparison');
    expect(ok?.peerMedianDebt).toBeNull();
    expect(ok?.strengths.join(' ')).not.toContain('$80,000');
  });

  it('uses like-for-like holdings when available', () => {
    const input = makeInput({
      profile: makeProfile({ housing: 'with_family', peerComparisonOptIn: true }), benchmarks,
      accounts: [acct('savings', 5000), acct('chequing', 2000)],
      holdings: [{ ageBand: 'Under 35 years', minAge: 15, maxAge: 34, refYear: 2023, depositsMedian: 6000, tfsaMedian: 10000, tfsaPctHolding: 55.6, consumerDebtPctHolding: 42.1 }],
    });
    const peer = find(widgets(input), 'peer_comparison');
    expect(peer?.strengths[0]).toBe('Bank savings above the typical $6,000 for your age');
    expect(peer?.strengths).toContain('No card or car debt; 42% of households your age carry some');
  });

  it('shows peer comparison only when opted in and a benchmark exists, leading with strengths', () => {
    const builder = makeInput({
      profile: makeProfile({ housing: 'with_family', peerComparisonOptIn: true }), accounts: [acct('savings', 5000)],
      economy: makeEconomy(), benchmarks,
    });
    const peer = find(widgets(builder), 'peer_comparison');
    expect(peer?.strengths[0]).toBe('No high-interest debt');
    expect(peer?.nextStep).toBe('One step ahead: 3 months of essentials set aside ($1,000 more)');
    expect(find(widgets({ ...builder, profile: makeProfile({ housing: 'with_family', peerComparisonOptIn: false }) }), 'peer_comparison')).toBeUndefined();
    expect(find(widgets({ ...builder, benchmarks: [] }), 'peer_comparison')).toBeUndefined();
  });

  it('builds a savings goal and spending insight from real numbers', () => {
    const list = widgets(deliveryHeavy);
    expect(find(list, 'savings_goal')?.current).toBe(2500);
    const spend = find(list, 'spending_insight');
    expect(spend?.category).toBe('food_delivery');
    expect(spend?.trendPct).toBe(60);
    expect(spend?.monthlyAvg).toBe(800);
    expect(spend?.priceChangePct).toBe(3.1);
  });

  it('shows FHSA only with a home signal; otherwise TFSA, or RRSP for higher incomes', () => {
    expect(find(widgets(makeInput({ accounts: [acct('savings', 3000)] })), 'tfsa_fhsa')?.focus).toBe('tfsa');
    expect(find(widgets(makeInput({ profile: makeProfile({ age: 23 }), accounts: [acct('savings', 300)] })), 'tfsa_fhsa')?.focus).toBe('tfsa');
    const richWithTfsa = makeInput({ profile: makeProfile({ monthlyTakeHome: 6500 }), accounts: [acct('tfsa', 9000)] });
    expect(find(widgets(richWithTfsa), 'tfsa_fhsa')?.focus).toBe('rrsp');
    const tfsaHeadline = widgets(makeInput({ accounts: [acct('savings', 3000)] })).find((w) => w.kind === 'tfsa_fhsa')?.headline;
    expect(tfsaHeadline).toBe('How a TFSA could fit your plans');
  });

  it('chooses FHSA focus for first-home users and RRSP for pre-retirement', () => {
    const firstHome = makeInput({ goals: [goal('save_for_home', { targetAmount: 40000 })], accounts: [acct('savings', 3000)] });
    expect(find(widgets(firstHome), 'tfsa_fhsa')?.focus).toBe('fhsa');
    const older = makeInput({ profile: makeProfile({ age: 60, housing: 'own_outright' }), accounts: [acct('savings', 30000)] });
    expect(find(widgets(older), 'tfsa_fhsa')?.focus).toBe('rrsp');
  });

  it('different people get different widget orders', () => {
    const a = widgets(deliveryHeavy).map((w) => w.kind);
    const b = widgets(makeInput({ profile: makeProfile({ age: 60, housing: 'own_outright' }), accounts: [acct('savings', 30000)], economy: makeEconomy() })).map((w) => w.kind);
    expect(a).not.toEqual(b);
  });
});

describe('savings goal widget', () => {
  it('does not reuse the emergency cushion for a purchase goal', () => {
    const base = { goals: [goal('big_purchase', { label: '$12,000 trip', targetAmount: 12000 })] };
    // essentials $2,000 → 3-month target $6,000; $5,000 saved is all cushion
    const low = find(widgets(makeInput({ ...base, accounts: [acct('savings', 5000)] })), 'savings_goal');
    expect(low?.current).toBe(0);
    expect(low?.status).toBe('not_started');
    const mid = find(widgets(makeInput({ ...base, accounts: [acct('savings', 10000)] })), 'savings_goal');
    expect(mid?.current).toBe(4000);
    const rich = widgets(makeInput({ ...base, accounts: [acct('savings', 30000)] })).find((w) => w.kind === 'savings_goal');
    expect(rich?.headline).toBe('Covered by savings beyond your safety cushion');
  });

  it('counts the FHSA plus money beyond the cushion for a home goal', () => {
    const input = makeInput({ goals: [goal('save_for_home', { targetAmount: 40000, targetDate: '2030-10-23' })], accounts: [acct('fhsa', 3000), acct('savings', 8000)] });
    const g = find(widgets(input), 'savings_goal');
    expect(g?.current).toBe(5000);
    expect(g?.monthlyNeeded).toBe(730);
  });

  it('shows the balance and payoff timeline for a debt goal', () => {
    const car = acct('car_loan', 21000, 8.9);
    const card = acct('credit_card', 900, 20.99);
    const input = makeInput({
      goals: [goal('pay_off_debt', { label: 'Pay off my car faster' })], accounts: [car, card, acct('savings', 2800)],
      transactions: [...steadyTransactions(), ...everyMonth(LAST_3, [
        { category: 'loan_payment', amount: 520, accountId: car.id }, { category: 'loan_payment', amount: 300, accountId: card.id },
      ])],
    });
    const w = widgets(input).find((x) => x.kind === 'savings_goal');
    expect(w?.headline).toBe('$21,000 left; paid off in about 49 months at $520/month');
    expect(find(widgets(input), 'savings_goal')?.monthlyNeeded).toBe(520);
  });

  it('computes payoff months', () => {
    expect(payoffMonths(21000, 8.9, 520)).toBe(49);
    expect(payoffMonths(1000, 0, 100)).toBe(10);
    expect(payoffMonths(10000, 24, 150)).toBeNull();
  });
});

describe('headlines', () => {
  it('stay short', () => {
    for (const w of widgets(deliveryHeavy)) expect(w.headline.length).toBeLessThanOrEqual(60);
  });
});

describe('keyFacts', () => {
  it('returns 5–7 short formatted facts', () => {
    const f = computeFeatures(deliveryHeavy);
    const facts = keyFacts(f, deliveryHeavy.profile);
    expect(facts.length).toBeGreaterThanOrEqual(5);
    expect(facts.length).toBeLessThanOrEqual(7);
    expect(facts.find((x) => x.label === 'Safety cushion')?.value).toBe('1.3 months (target 3 months)');
    expect(facts.find((x) => x.label === 'Biggest flexible cost')?.value).toBe('Food delivery, $800/month');
  });
});

describe('format', () => {
  it('formats CAD, percent and months', () => {
    expect(formatCad(1600)).toBe('$1,600');
    expect(formatCad(1234.5, true)).toBe('$1,234.50');
    expect(formatCad(Number.NaN)).toBe('$0');
    expect(formatPct(3.14, 1)).toBe('3.1%');
    expect(formatPct(22)).toBe('22%');
    expect(formatShare(0.125)).toBe('13%');
    expect(formatMonths(1)).toBe('1 month');
    expect(formatMonths(1.43)).toBe('1.4 months');
  });
});
