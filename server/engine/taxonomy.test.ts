import { describe, expect, it } from 'vitest';
import { computeFeatures, loanPaymentsByAccount, monthlySurplus } from './features.ts';
import { localDate } from './dates.ts';
import { merchantKey, displayMerchant } from './merchants.ts';
import { learnQuickAdd } from './quickAdd.ts';
import { spendingSummary } from './spending.ts';
import { ruleById } from './rules/index.ts';
import type { EngineInput } from './types.ts';
import { acct, everyMonth, LAST_3, makeInput, makeProfile, SIX_MONTHS, steadyTransactions, TODAY, tx } from './testFixtures.ts';

function run(id: string, input: EngineInput): ReturnType<NonNullable<ReturnType<typeof ruleById>>['evaluate']> {
  const rule = ruleById(id);
  if (!rule) throw new Error(id);
  return rule.evaluate({ input, features: computeFeatures(input) });
}

describe('taxonomy in features', () => {
  it('counts gig income and benefits as income but not refunds', () => {
    const txs = everyMonth(LAST_3, [
      { category: 'gig_income', amount: 3000, day: 1 }, { category: 'benefits', amount: 200 }, { category: 'refund', amount: 500 },
      { category: 'rent', amount: 1000 },
    ]);
    const f = computeFeatures(makeInput({ transactions: txs }));
    expect(f.monthlyIncome).toBe(3200);
  });

  it('counts loan payments as essentials and savings/investments as neither spend nor essentials', () => {
    const txs = everyMonth(LAST_3, [
      { category: 'salary', amount: 4000, day: 1 }, { category: 'rent', amount: 1500 }, { category: 'loan_payment', amount: 300 },
      { category: 'investments', amount: 500 }, { category: 'transfer_savings', amount: 200 }, { category: 'shopping', amount: 100 },
    ]);
    const f = computeFeatures(makeInput({ transactions: txs, profile: makeProfile({ monthlyEssentials: 1800 }) }));
    expect(f.monthlyEssentials).toBe(1800);
    expect(f.monthlySpend).toBe(1900);
    expect(monthlySurplus(f)).toBe(2100);
  });

  it('excludes a partial first month from averages (regression)', () => {
    // History starts Jul 20: July has only ~10 days of data and must not count as a full month.
    const txs = [
      tx('2026-07-20', 2000, 'salary'), tx('2026-07-21', 200, 'groceries'),
      ...everyMonth(['2026-08', '2026-09'], [{ category: 'salary', amount: 4000, day: 1 }, { category: 'groceries', amount: 600 }]),
    ];
    const f = computeFeatures(makeInput({ transactions: txs }));
    expect(f.monthlyIncome).toBe(4000);
    expect(f.categoryMonthly.groceries).toBe(600);
  });

  it('keeps the first month when logging started in its first 3 days', () => {
    const txs = everyMonth(LAST_3, [{ category: 'salary', amount: 3000, day: 3 }]);
    expect(computeFeatures(makeInput({ transactions: txs })).monthlyIncome).toBe(3000);
  });
});

describe('per-loan payments', () => {
  it('splits payments by account and attributes unlinked ones only when there is a single debt', () => {
    const car = acct('car_loan', 20000, 7);
    const card = acct('credit_card', 900, 20);
    const linked = everyMonth(LAST_3, [
      { category: 'loan_payment', amount: 500, accountId: car.id }, { category: 'loan_payment', amount: 60, accountId: card.id },
      { category: 'loan_payment', amount: 40 },
    ]);
    const map = loanPaymentsByAccount(makeInput({ accounts: [car, card], transactions: linked }));
    expect(map.get(car.id)).toBe(500);
    expect(map.get(card.id)).toBe(60);
    expect(map.get('unlinked')).toBe(40);
    const single = loanPaymentsByAccount(makeInput({ accounts: [car], transactions: everyMonth(LAST_3, [{ category: 'loan_payment', amount: 450 }]) }));
    expect(single.get(car.id)).toBe(450);
  });
});

describe('honest payoff promises (regression)', () => {
  it('does not promise a payoff date when the extra payment barely covers interest', () => {
    const input = makeInput({ accounts: [acct('savings', 2000), acct('credit_card', 30000, 24)] });
    const d = run('high_interest_debt_avalanche', input);
    expect(d?.reason).not.toMatch(/clears .* in about/);
    expect(d?.reason).toContain('speeds up payoff');
    expect(d?.action.kind === 'create_strategy' ? d.action.targetAmount : 'x').toBeNull();
  });

  it('uses amortization with today\'s payments when it does promise', () => {
    const card = acct('credit_card', 3000, 21.99);
    const input = makeInput({ accounts: [acct('savings', 2000), card], transactions: [
      ...steadyTransactions(), ...everyMonth(SIX_MONTHS, [{ category: 'loan_payment', amount: 100, accountId: card.id }]),
    ] });
    const d = run('high_interest_debt_avalanche', input);
    expect(d?.facts.currentPayments).toBe(100);
    expect(d?.reason).toMatch(/clears \$3,000 in about \d+ months/);
  });

  it('does not promise a savings target that would take more than 5 years', () => {
    // surplus $20 → $10/month; $700 starter gap would take 70 months
    const input = makeInput({ profile: makeProfile({ monthlyTakeHome: 2040, monthlyEssentials: 2000 }), accounts: [acct('savings', 300)] });
    const d = run('starter_buffer', input);
    expect(d?.reason).toContain('as a first step');
    expect(d?.reason).not.toContain('gets you there');
    expect(d?.action).toMatchObject({ months: 12, targetAmount: 120 });
  });
});

describe('localDate', () => {
  it('converts UTC timestamps to the local calendar date and passes plain dates through', () => {
    const ts = '2026-10-24T03:30:00.000Z';
    const d = new Date(ts);
    const expected = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    expect(localDate(ts)).toBe(expected);
    expect(localDate('2026-10-23')).toBe('2026-10-23');
  });
});

describe('merchantKey', () => {
  it('gives the same key for terminal noise around the same brand', () => {
    expect(merchantKey('SQ *TIMS 4432')).toBe('tim hortons');
    expect(merchantKey('Tim Hortons #1234')).toBe('tim hortons');
    expect(merchantKey('TIM HORTONS 0815 TORONTO ON')).toBe('tim hortons');
    expect(merchantKey("McDonald's #401")).toBe(merchantKey('MCDONALDS 1234'));
    expect(merchantKey('TST* Pür & Simple')).toBe('pur & simple');
    expect(merchantKey('AMAZON.CA*AB12C')).toBe('amazon');
    expect(merchantKey('Amazon.ca')).toBe('amazon');
    expect(merchantKey('Petro-Canada 1234 Calgary AB')).toBe('petro canada');
    expect(merchantKey('   ')).toBe('unknown');
  });

  it('cleans display names', () => {
    expect(displayMerchant('SQ *TIM HORTONS #4432')).toBe('Tim Hortons');
    expect(displayMerchant('Starbucks')).toBe('Starbucks');
    expect(displayMerchant('LCBO')).toBe('LCBO');
    expect(displayMerchant('PETRO-CANADA')).toBe('Petro-canada');
  });
});

const NOON = { date: TODAY, time: '12:00' };

describe('learnQuickAdd', () => {
  it('learns frequent small purchases, uses the mode amount, skips bills/transfers/loans', () => {
    const txs = [
      tx('2026-10-15', 2.45, 'restaurants', 'out', 'Tim Hortons #12'), tx('2026-10-17', 2.45, 'restaurants', 'out', 'SQ *TIMS 4432'),
      tx('2026-10-19', 3.1, 'restaurants', 'out', 'Tim Hortons'), tx('2026-10-02', 12, 'transit', 'out', 'Presto'),
      tx('2026-10-09', 14, 'transit', 'out', 'Presto'), tx('2026-10-04', 20, 'subscriptions', 'out', 'Netflix'),
      tx('2026-10-14', 20, 'subscriptions', 'out', 'Netflix'), tx('2026-10-05', 50, 'transfer_savings', 'out', 'Savings'),
      tx('2026-10-06', 50, 'transfer_savings', 'out', 'Savings'), tx('2026-10-07', 300, 'groceries', 'out', 'Costco'),
      tx('2026-10-08', 250, 'groceries', 'out', 'Costco'), tx('2026-06-01', 5, 'restaurants', 'out', 'Old Cafe'), tx('2026-06-02', 5, 'restaurants', 'out', 'Old Cafe'),
    ];
    const buttons = learnQuickAdd(txs, [], NOON);
    expect(buttons[0]).toMatchObject({ amount: 2.45, category: 'restaurants', id: 'learned:tim hortons' });
    expect(buttons[1]).toMatchObject({ label: 'Presto', amount: 13, category: 'transit' });
    const labels = buttons.map((b) => b.label);
    expect(labels).not.toContain('Netflix');
    expect(labels).not.toContain('Savings');
    expect(labels).not.toContain('Costco');
    expect(labels).not.toContain('Old Cafe');
    // only 2 learned → topped up with the 3 generic starters
    expect(buttons).toHaveLength(5);
  });

  it('marks starters as plain buttons, not suggestions', () => {
    for (const b of learnQuickAdd([], [], NOON)) expect(b).toMatchObject({ hint: null, suggestedNow: false });
  });

  it('gives a new user starter buttons, food-first when food is a struggle', () => {
    const b = learnQuickAdd([], ['overspend_food'], NOON);
    expect(b.map((x) => x.label)).toEqual(['Coffee', 'Lunch', 'Delivery', 'Groceries', 'Transit']);
    expect(learnQuickAdd([], [], NOON).map((x) => x.label)).toEqual(['Groceries', 'Transit', 'Coffee']);
  });

  it('caps at 8', () => {
    const txs = Array.from({ length: 10 }, (_, i) => [tx('2026-10-01', 5, 'shopping', 'out', `Shop${String.fromCharCode(65 + i)}`), tx('2026-10-02', 5, 'shopping', 'out', `Shop${String.fromCharCode(65 + i)}`)]).flat();
    expect(learnQuickAdd(txs, [], NOON)).toHaveLength(8);
  });
});

describe('spendingSummary', () => {
  it('groups by taxonomy over full months and splits loans per account', () => {
    const car = acct('car_loan', 21000, 8.9);
    const input = makeInput({
      accounts: [car, acct('savings', 100)],
      transactions: [
        ...steadyTransactions(), ...everyMonth(SIX_MONTHS, [{ category: 'loan_payment', amount: 520, accountId: car.id }, { category: 'gas', amount: 150 }]),
        tx('2026-10-05', 999, 'shopping'),
      ],
    });
    const s = spendingSummary(input, 3);
    expect(s.months).toBe(3);
    expect(s.from).toBe('2026-07-01');
    expect(s.to).toBe('2026-09-30');
    expect(s.income).toBe(4000);
    const housing = s.groups.find((g) => g.group === 'housing');
    expect(housing?.monthly).toBe(1500);
    expect(s.groups.find((g) => g.group === 'lifestyle')?.categories.map((c) => c.category)).toEqual(['shopping', 'entertainment']);
    expect(s.groups.find((g) => g.group === 'debt')?.monthly).toBe(520);
    expect(s.loans).toEqual([{ accountId: car.id, name: 'car_loan', monthly: 520, balance: 21000 }]);
    const shares = s.groups.reduce((a, g) => a + g.share, 0);
    expect(shares).toBeCloseTo(1, 2);
  });

  it('is empty but valid with no history', () => {
    const s = spendingSummary(makeInput(), 3);
    expect(s.groups).toEqual([]);
    expect(s.income).toBe(0);
  });
});
