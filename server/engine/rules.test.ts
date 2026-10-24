import { describe, expect, it } from 'vitest';
import type { SuggestionDraft } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { computeFeatures, monthlySurplus } from './features.ts';
import { evaluateAll } from './recommend.ts';
import { RULE_METAS, RULES, ruleById } from './rules/index.ts';
import {
  acct, everyMonth, goal, LAST_3, makeEconomy, makeInput, makeProfile, PRIOR_3, SIX_MONTHS, steadyTransactions,
} from './testFixtures.ts';

function run(id: string, input: EngineInput): SuggestionDraft | null {
  const rule = ruleById(id);
  if (!rule) throw new Error(`unknown rule ${id}`);
  return rule.evaluate({ input, features: computeFeatures(input) });
}

const deficitTxs = everyMonth(LAST_3, [
  { category: 'salary', amount: 3000 }, { category: 'rent', amount: 2000 }, { category: 'shopping', amount: 1500 },
]);

describe('rules library', () => {
  it('has 15–20 uniquely-identified, versioned rules', () => {
    expect(RULES.length).toBeGreaterThanOrEqual(15);
    expect(RULES.length).toBeLessThanOrEqual(20);
    const ids = RULE_METAS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of RULE_METAS) {
      expect(m.version).toBeGreaterThanOrEqual(1);
      expect(m.internalSource.length).toBeGreaterThan(0);
      expect(m.nextReview > m.reviewedAt).toBe(true);
    }
  });
});

describe('starter_buffer', () => {
  it('fires below $1,000 and sizes from half the surplus', () => {
    const input = makeInput({ accounts: [acct('savings', 300)] });
    const d = run('starter_buffer', input);
    expect(d?.action).toEqual({ kind: 'create_strategy', template: 'starter_buffer', monthlyAmount: 230, months: 4, targetAmount: 700 });
    expect(d?.reason).toContain('$300');
    expect(d?.reason).toContain('$1,000');
  });
  it('does not fire at $1,000+', () => {
    expect(run('starter_buffer', makeInput({ accounts: [acct('savings', 1500)] }))).toBeNull();
  });
  it('suggests a category cap instead when there is no surplus', () => {
    const d = run('starter_buffer', makeInput({ transactions: deficitTxs }));
    expect(d?.action).toMatchObject({ template: 'category_cap', category: 'shopping', monthlyAmount: 1200 });
  });
});

describe('emergency_fund', () => {
  it('fires below the target and closes the gap from the surplus', () => {
    const d = run('emergency_fund', makeInput({ accounts: [acct('savings', 3000)] }));
    expect(d?.action).toEqual({ kind: 'create_strategy', template: 'auto_transfer_payday', monthlyAmount: 250, months: 12, targetAmount: 3000 });
    expect(d?.reason).toContain('1.5 months');
    expect(d?.reason).toContain('$6,000');
  });
  it('does not fire at target', () => {
    expect(run('emergency_fund', makeInput({ accounts: [acct('savings', 7000)] }))).toBeNull();
  });
  it('explains a bigger target for dependents', () => {
    const d = run('emergency_fund', makeInput({ profile: makeProfile({ dependents: 2 }), accounts: [acct('savings', 3000)] }));
    expect(d?.reason).toContain('people who depend on you');
  });
});

describe('negative_cash_flow', () => {
  it('fires when spending exceeds income', () => {
    const d = run('negative_cash_flow', makeInput({ transactions: deficitTxs }));
    expect(d?.facts.monthlyGap).toBe(500);
    expect(d?.reason).toContain('$500');
    expect(d?.action).toMatchObject({ template: 'category_cap', category: 'shopping' });
  });
  it('does not fire with a surplus or a trivial gap', () => {
    expect(run('negative_cash_flow', makeInput({ transactions: steadyTransactions() }))).toBeNull();
    const tiny = everyMonth(LAST_3, [{ category: 'salary', amount: 3000 }, { category: 'rent', amount: 2000 }, { category: 'shopping', amount: 1010 }]);
    expect(run('negative_cash_flow', makeInput({ transactions: tiny }))).toBeNull();
  });
});

describe('unemployment_cushion', () => {
  it('fires when unemployment rose 0.5+ points and the cushion is short', () => {
    const d = run('unemployment_cushion', makeInput({ economy: makeEconomy({ unemploymentRate: 7.2, unemploymentChange12m: 0.8 }), accounts: [acct('savings', 2000)] }));
    expect(d?.reason).toContain('7.2%');
    expect(d?.reason).toContain('0.8 points');
    expect(d?.action).toEqual({ kind: 'learn', topic: 'emergency_fund' });
  });
  it('does not fire when unemployment fell', () => {
    expect(run('unemployment_cushion', makeInput({ economy: makeEconomy(), accounts: [acct('savings', 2000)] }))).toBeNull();
  });
});

describe('irregular_income_buffer', () => {
  it('fires for irregular pay with a percentage-of-pay transfer', () => {
    const d = run('irregular_income_buffer', makeInput({ profile: makeProfile({ payPattern: 'irregular' }), accounts: [acct('savings', 2000)] }));
    expect(d?.action).toMatchObject({ template: 'auto_transfer_payday', monthlyAmount: 400 });
    expect(d?.title).toBe('Save 10% of every payment');
  });
  it('does not fire for steady pay', () => {
    expect(run('irregular_income_buffer', makeInput())).toBeNull();
  });
});

describe('pay_yourself_first', () => {
  const noTransfers = steadyTransactions().filter((t) => t.category !== 'transfer_savings');
  it('fires when surplus is not being saved and sizes per payday', () => {
    const d = run('pay_yourself_first', makeInput({ transactions: noTransfers, accounts: [acct('savings', 2000)] }));
    expect(d?.action).toMatchObject({ monthlyAmount: 800 });
    expect(d?.facts.perPayday).toBe(370);
    expect(d?.reason).toContain('none of it goes to savings');
  });
  it('does not fire when 10%+ already goes to savings', () => {
    const txs = [...steadyTransactions(), ...everyMonth(LAST_3, [{ category: 'transfer_savings', amount: 200, day: 20 }])];
    expect(run('pay_yourself_first', makeInput({ transactions: txs, accounts: [acct('savings', 2000)] }))).toBeNull();
  });
});

describe('high_interest_debt_avalanche', () => {
  it('fires for a credit card and names the rate and interest', () => {
    const input = makeInput({ accounts: [acct('credit_card', 3000, 21.99), acct('student_loan', 9000, 5)] });
    const d = run('high_interest_debt_avalanche', input);
    expect(d?.reason).toContain('21.99%');
    expect(d?.reason).toContain('$55'); // 3000 × 21.99% / 12
    expect(d?.action).toMatchObject({ template: 'debt_avalanche', targetAmount: 3000, monthlyAmount: 250 });
  });
  it('assumes a typical rate for a card with no rate', () => {
    expect(run('high_interest_debt_avalanche', makeInput({ accounts: [acct('credit_card', 1000)] }))?.reason).toContain('typical card rate');
  });
  it('does not fire for low-rate debt', () => {
    expect(run('high_interest_debt_avalanche', makeInput({ accounts: [acct('student_loan', 9000, 5)] }))).toBeNull();
  });
  it('stays a debt suggestion (not another spending cap) when there is no surplus', () => {
    const d = run('high_interest_debt_avalanche', makeInput({ transactions: deficitTxs, accounts: [acct('credit_card', 3200, 21.99)] }));
    expect(d?.action).toEqual({ kind: 'learn', topic: 'debt_avalanche' });
    expect(d?.reason).toContain('$59');
  });
});

describe('car_loan_payoff', () => {
  it('gives car tips and never mentions home or mortgage', () => {
    const d = run('car_loan_payoff', makeInput({ accounts: [acct('car_loan', 15000, 7.5), acct('savings', 2000)] }));
    expect(d).not.toBeNull();
    expect(d?.reason).toContain('$15,000');
    expect(d?.reason).toContain('lower rate');
    expect(`${d?.title} ${d?.reason}`).not.toMatch(/mortgage|home|house|FHSA/i);
  });
  it('a car loan never triggers home or mortgage suggestions', () => {
    const input = makeInput({
      profile: makeProfile({ age: 30, housing: 'with_family' }),
      accounts: [acct('car_loan', 20000, 6.5), acct('savings', 8000), acct('tfsa', 500)],
    });
    const drafts = evaluateAll(input, computeFeatures(input));
    expect(drafts.map((d) => d.ruleId)).toContain('car_loan_payoff');
    expect(drafts.map((d) => d.ruleId)).not.toContain('fhsa_first_home');
    for (const d of drafts) expect(`${d.title} ${d.reason}`).not.toMatch(/mortgage|home|house|FHSA/i);
  });
  it('defers to the avalanche rule for high-rate car loans, and does not fire without one', () => {
    expect(run('car_loan_payoff', makeInput({ accounts: [acct('car_loan', 15000, 12)] }))).toBeNull();
    expect(run('car_loan_payoff', makeInput())).toBeNull();
  });
});

describe('category_cap_food', () => {
  const rising = [
    ...steadyTransactions(),
    ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 200 }]),
    ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 300 }]),
  ];
  it('uses CPI to separate price from volume when delivery is trending up', () => {
    const d = run('category_cap_food', makeInput({ transactions: rising, economy: makeEconomy() }));
    expect(d?.reason).toContain('Restaurant prices rose 3.1% over a year; your food delivery spending rose 50% in three months, far faster than prices.');
    expect(d?.action).toMatchObject({ template: 'category_cap', category: 'food_delivery', monthlyAmount: 220 });
  });
  it('works without economy data', () => {
    expect(run('category_cap_food', makeInput({ transactions: rising }))?.reason).toContain('rose 50%');
  });
  it('fires when eating out is over ~8% of income', () => {
    const txs = [...steadyTransactions(), ...everyMonth(SIX_MONTHS, [{ category: 'restaurants', amount: 400 }])];
    const d = run('category_cap_food', makeInput({ transactions: txs }));
    expect(d?.reason).toContain('10%');
    expect(d?.action).toMatchObject({ category: 'restaurants', monthlyAmount: 320 });
  });
  it('does not fire for modest, steady food spending', () => {
    const txs = [...steadyTransactions(), ...everyMonth(SIX_MONTHS, [{ category: 'restaurants', amount: 100 }])];
    expect(run('category_cap_food', makeInput({ transactions: txs }))).toBeNull();
  });
});

describe('split_50_30_20', () => {
  it('fires when wants exceed 40% of income', () => {
    const txs = everyMonth(LAST_3, [
      { category: 'salary', amount: 4000 }, { category: 'rent', amount: 1500 },
      { category: 'shopping', amount: 1000 }, { category: 'entertainment', amount: 800 },
    ]);
    const d = run('split_50_30_20', makeInput({ transactions: txs }));
    expect(d?.reason).toContain('45%');
    expect(d?.reason).toContain('50/30/20');
    expect(d?.action).toMatchObject({ category: 'shopping', monthlyAmount: 800 });
  });
  it('does not fire for a balanced split', () => {
    expect(run('split_50_30_20', makeInput({ transactions: steadyTransactions() }))).toBeNull();
  });
});

describe('subscriptions_review', () => {
  it('fires with several subscriptions', () => {
    const subs = ['Netflix', 'Spotify', 'Crave', 'iCloud'].map((merchant) => ({ category: 'subscriptions' as const, amount: 15, merchant }));
    const d = run('subscriptions_review', makeInput({ transactions: [...steadyTransactions(), ...everyMonth(LAST_3, subs)] }));
    expect(d?.reason).toContain('4 subscriptions');
    expect(d?.reason).toContain('$60');
    expect(d?.action).toEqual({ kind: 'review', what: 'subscriptions' });
  });
  it('does not fire for one small subscription', () => {
    const txs = [...steadyTransactions(), ...everyMonth(LAST_3, [{ category: 'subscriptions', amount: 10, merchant: 'Netflix' }])];
    expect(run('subscriptions_review', makeInput({ transactions: txs }))).toBeNull();
  });
});

describe('round_up_savings', () => {
  it('fires for a small surplus', () => {
    const txs = everyMonth(LAST_3, [
      { category: 'salary', amount: 4000 }, { category: 'rent', amount: 2000 }, { category: 'groceries', amount: 800 }, { category: 'shopping', amount: 1000 },
    ]);
    const d = run('round_up_savings', makeInput({ transactions: txs }));
    expect(d?.action).toMatchObject({ template: 'round_up', monthlyAmount: 30 });
  });
  it('does not fire with a healthy surplus', () => {
    expect(run('round_up_savings', makeInput({ transactions: steadyTransactions() }))).toBeNull();
  });
});

describe('idle_chequing', () => {
  it('fires with cash above a month of essentials and uses the policy rate', () => {
    const d = run('idle_chequing', makeInput({ accounts: [acct('chequing', 4000)], economy: makeEconomy() }));
    expect(d?.action).toMatchObject({ template: 'move_idle_cash', monthlyAmount: 2000 });
    expect(d?.reason).toContain('2.25%');
  });
  it('does not fire for a small excess', () => {
    expect(run('idle_chequing', makeInput({ accounts: [acct('chequing', 2200)] }))).toBeNull();
  });
});

describe('investing_education', () => {
  it('fires as high risk when cushion exceeds target with no high-interest debt', () => {
    const d = run('investing_education', makeInput({ accounts: [acct('savings', 10000)] }));
    expect(d?.riskTag).toBe('high');
    expect(d?.action).toEqual({ kind: 'learn', topic: 'investing_basics' });
  });
  it('does not fire with credit card debt', () => {
    expect(run('investing_education', makeInput({ accounts: [acct('savings', 10000), acct('credit_card', 500)] }))).toBeNull();
  });
});

describe('fhsa_first_home', () => {
  it('suggests contributions for a steady renter aged 25–40 with a home goal', () => {
    const d = run('fhsa_first_home', makeInput({ accounts: [acct('savings', 2000)], goals: [goal('save_for_home')] }));
    expect(d?.action).toEqual({ kind: 'create_strategy', template: 'fhsa_contribution', monthlyAmount: 500, months: 12, targetAmount: 6000 });
    expect(d?.reason).toContain('$8,000');
  });
  it('falls back to education before the starter buffer is in place', () => {
    expect(run('fhsa_first_home', makeInput({ accounts: [acct('savings', 100)], goals: [goal('save_for_home')] }))?.action).toEqual({ kind: 'learn', topic: 'fhsa' });
  });
  it('without a home signal it is low-priority education only', () => {
    const d = run('fhsa_first_home', makeInput({ accounts: [acct('savings', 2000)] }));
    expect(d?.action).toEqual({ kind: 'learn', topic: 'fhsa' });
    expect(d?.priority).toBe(25);
  });
  it('never appears with high-interest debt or negative cash flow', () => {
    expect(run('fhsa_first_home', makeInput({ accounts: [acct('savings', 2000), acct('credit_card', 900, 20.99)], goals: [goal('save_for_home')] }))).toBeNull();
    expect(run('fhsa_first_home', makeInput({ transactions: deficitTxs, goals: [goal('save_for_home')] }))).toBeNull();
  });
  it('does not fire for owners, older users, irregular pay or existing FHSA', () => {
    expect(run('fhsa_first_home', makeInput({ profile: makeProfile({ housing: 'own_mortgage' }) }))).toBeNull();
    expect(run('fhsa_first_home', makeInput({ profile: makeProfile({ age: 45 }) }))).toBeNull();
    expect(run('fhsa_first_home', makeInput({ profile: makeProfile({ payPattern: 'irregular' }) }))).toBeNull();
    expect(run('fhsa_first_home', makeInput({ accounts: [acct('fhsa', 100)] }))).toBeNull();
  });
});

describe('tfsa_room_education', () => {
  it('estimates room for someone without a TFSA', () => {
    const d = run('tfsa_room_education', makeInput());
    expect(d?.facts.estimatedRoom).toBe(83500);
    expect(d?.reason).toContain('$7,000');
  });
  it('does not fire when a TFSA exists', () => {
    expect(run('tfsa_room_education', makeInput({ accounts: [acct('tfsa', 10)] }))).toBeNull();
  });
});

describe('rrsp_education', () => {
  it('fires for higher incomes without an RRSP', () => {
    const d = run('rrsp_education', makeInput({ profile: makeProfile({ monthlyTakeHome: 6500 }) }));
    expect(d?.riskTag).toBe('medium');
    expect(d?.reason).toContain('$33,810');
  });
  it('does not fire for moderate incomes', () => {
    expect(run('rrsp_education', makeInput())).toBeNull();
  });
});

describe('pre_retirement_drawdown', () => {
  it('fires at 55+', () => {
    const d = run('pre_retirement_drawdown', makeInput({ profile: makeProfile({ age: 60 }), accounts: [acct('rrsp', 200000)] }));
    expect(d?.reason).toContain('71');
    expect(d?.reason).toContain('11 years');
  });
  it('does not fire before 55', () => {
    expect(run('pre_retirement_drawdown', makeInput())).toBeNull();
  });
});

describe('every draft', () => {
  const scenarios: EngineInput[] = [
    makeInput({ accounts: [acct('savings', 300), acct('credit_card', 2500, 20.99), acct('chequing', 4000)], economy: makeEconomy({ unemploymentChange12m: 0.9 }) }),
    makeInput({ transactions: deficitTxs, accounts: [acct('car_loan', 9000, 8)] }),
    makeInput({ profile: makeProfile({ age: 58, payPattern: 'irregular', monthlyTakeHome: 7000 }), accounts: [acct('savings', 40000)] }),
    makeInput({ transactions: steadyTransactions(), accounts: [acct('savings', 2000)], economy: makeEconomy() }),
  ];
  it('has a complete reason, finite facts, no cited sources and respects the 50%-of-surplus cap', () => {
    for (const input of scenarios) {
      const features = computeFeatures(input);
      const cap = Math.max(0, monthlySurplus(features)) * 0.5;
      for (const d of evaluateAll(input, features)) {
        expect(d.reason.trim().endsWith('.')).toBe(true);
        expect(d.reason.split(/(?<=\.)\s+(?=[A-Z])/).length).toBeLessThanOrEqual(2);
        expect(d.reason).not.toMatch(/FCAC|\bCRA\b|Statistics Canada|StatCan|according to|NaN|Infinity|undefined/);
        for (const v of Object.values(d.facts)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
        const a = d.action;
        if (a.kind === 'create_strategy' && a.template !== 'category_cap' && a.template !== 'move_idle_cash') {
          expect(a.monthlyAmount).toBeGreaterThan(0);
          expect(a.monthlyAmount).toBeLessThanOrEqual(cap);
        }
      }
    }
  });
});
