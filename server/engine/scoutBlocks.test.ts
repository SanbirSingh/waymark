import { describe, expect, it } from 'vitest';
import type { SuggestionView } from '../../shared/api.ts';
import { CATEGORIES, CATEGORY_KEYS } from '../../shared/categories.ts';
import type { ScoutBlock, ScoutBlockRequest } from '../../shared/scout.ts';
import { computeFeatures } from './features.ts';
import { blockFacts, blockSummary, buildScoutBlock, scoutStarters, type ScoutBlockContext } from './scoutBlocks.ts';
import type { EngineInput } from './types.ts';
import { projectPlan } from './projection.ts';
import {
  acct, everyMonth, goal, LAST_3, makeEconomy, makeInput, makeProfile, PRIOR_3, SIX_MONTHS, steadyTransactions, tx,
} from './testFixtures.ts';

const card = acct('credit_card', 3200, 21.99);
const jordan: EngineInput = makeInput({
  profile: makeProfile({ struggles: ['overspend_food'] }),
  accounts: [acct('savings', 400), acct('chequing', 600), card],
  goals: [goal('emergency_fund', { label: 'safety cushion', targetAmount: 3000 })],
  economy: makeEconomy({ restaurantsYoY: 3.1 }),
  transactions: [
    ...steadyTransactions(),
    ...everyMonth(SIX_MONTHS, [{ category: 'loan_payment', amount: 260, accountId: card.id }]),
    ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 400, merchant: 'Uber Eats' }]),
    ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 580, merchant: 'Uber Eats' }]),
    tx('2026-09-12', 42, 'food_delivery', 'out', 'DoorDash', null, '19:40'),
  ],
});
const features = computeFeatures(jordan);
const CTX: ScoutBlockContext = { now: '2026-10-23T19:00:00.000Z' };

function build(req: ScoutBlockRequest, ctx = CTX): ScoutBlock | null {
  return buildScoutBlock(req, jordan, features, ctx);
}

function factsOk(block: ScoutBlock): void {
  const facts = blockFacts(block);
  expect(Object.keys(facts).length).toBeGreaterThan(0);
  for (const v of Object.values(facts)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  const line = blockSummary(block);
  expect(line.length).toBeGreaterThan(10);
  expect(line).not.toMatch(/NaN|undefined|Infinity/);
}

describe('spending_breakdown', () => {
  it('shows last month by spending group (never income or savings) with change vs the month before', () => {
    const b = build({ type: 'spending_breakdown', months: 1, focusGroup: 'food' });
    expect(b?.type).toBe('spending_breakdown');
    if (b?.type !== 'spending_breakdown') return;
    expect(b.title).toBe('Where your money went · Sep 2026');
    expect(b.from).toBe('2026-09-01');
    expect(b.groups.map((g) => g.group)).not.toContain('income');
    expect(b.groups.map((g) => g.group)).not.toContain('savings');
    const food = b.groups.find((g) => g.group === 'food');
    expect(food?.monthly).toBe(1022);
    expect(b.focus?.categories[0]).toMatchObject({ category: 'food_delivery', monthly: 622 });
    expect(b.groups.reduce((s, g) => s + g.share, 0)).toBeCloseTo(1, 2);
    factsOk(b);
  });

  it('rejects unknown focus groups and bad month counts', () => {
    expect(build({ type: 'spending_breakdown', months: 1, focusGroup: 'nope' as never })).toBeNull();
    expect(build({ type: 'spending_breakdown', months: 2 as never, focusGroup: null })).toBeNull();
  });
});

describe('category_trend', () => {
  it('shows monthly points, the 3-vs-3 change and the matching CPI', () => {
    const b = build({ type: 'category_trend', category: 'food_delivery', group: null, months: 6 });
    if (b?.type !== 'category_trend') throw new Error('expected trend');
    expect(b.points.map((p) => p.month)).toEqual(SIX_MONTHS);
    expect(b.changePct).toBe(49); // whole percent (one rounding everywhere)
    expect(b.priceChangePct).toBe(3.1);
    factsOk(b);
    expect(blockSummary(b)).toContain('up 49%');
  });

  it('works for a whole group, and is null for unknown categories or nothing spent', () => {
    expect(build({ type: 'category_trend', category: null, group: 'food', months: 3 })?.type).toBe('category_trend');
    expect(build({ type: 'category_trend', category: 'bogus' as never, group: null, months: 3 })).toBeNull();
    expect(build({ type: 'category_trend', category: 'pets', group: null, months: 3 })).toBeNull();
    expect(build({ type: 'category_trend', category: null, group: null, months: 3 })).toBeNull();
  });
});

describe('cashflow', () => {
  it('shows income vs spending per month (savings are not spending)', () => {
    const b = build({ type: 'cashflow', months: 3 });
    if (b?.type !== 'cashflow') throw new Error('expected cashflow');
    expect(b.points).toHaveLength(3);
    expect(b.points[0]).toMatchObject({ income: 4000 });
    expect(b.avgLeftOver).toBe(4000 - b.points.reduce((s, p) => s + p.spend, 0) / 3);
    factsOk(b);
  });
});

describe('projection and compare', () => {
  it('projects a plan with a fit check, defaulting the amount from the surplus', () => {
    const b = build({ type: 'projection', template: 'auto_transfer_payday', monthlyAmount: null, category: null });
    if (b?.type !== 'projection') throw new Error('expected projection');
    expect(b.fit?.monthlyAmount).toBeGreaterThan(0);
    expect(b.projection.withPlan.length).toBeGreaterThan(1);
    factsOk(b);
  });

  it('needs a category for a cap', () => {
    expect(build({ type: 'projection', template: 'category_cap', monthlyAmount: null, category: null })).toBeNull();
    expect(build({ type: 'projection', template: 'category_cap', monthlyAmount: null, category: 'food_delivery' })?.type).toBe('projection');
  });

  it('compares two plans side by side', () => {
    const b = build({ type: 'compare', options: [
      { template: 'auto_transfer_payday', monthlyAmount: 100, category: null },
      { template: 'auto_transfer_payday', monthlyAmount: 250, category: null },
    ] });
    if (b?.type !== 'compare') throw new Error('expected compare');
    expect(b.title).toBe('Two ways compared');
    expect(b.options[0]?.monthsToTarget).toBeGreaterThan(b.options[1]?.monthsToTarget ?? 0);
    factsOk(b);
    expect(build({ type: 'compare', options: [{ template: 'auto_transfer_payday', monthlyAmount: 100, category: null }] })).toBeNull();
  });
});

describe('afford', () => {
  it('runs the affordability check and rejects non-positive prices', () => {
    const b = build({ type: 'afford', item: 'iPhone', price: 1600 });
    if (b?.type !== 'afford') throw new Error('expected afford');
    expect(b.result.verdict).toBe('would_hurt');
    factsOk(b);
    expect(blockFacts(b).afford_price).toBe(1600);
    expect(build({ type: 'afford', item: 'x', price: 0 })).toBeNull();
    expect(build({ type: 'afford', item: 'x', price: -5 })).toBeNull();
    expect(build({ type: 'afford', item: 'x', price: Number.NaN })).toBeNull();
  });

  it('carries the true cost; details come only from the user\'s question, never from the AI-written item', () => {
    const question = 'Can I afford a $10 volleyball drop-in? It is a 30 min drive';
    const b = build({ type: 'afford', item: 'volleyball drop-in', price: 10 }, { ...CTX, question });
    if (b?.type !== 'afford') throw new Error('expected afford');
    expect(b.result.trueCost).toMatchObject({ basePrice: 10, oneTimeTotal: 25.6 });
    expect(b.result.trueCost?.context).toMatchObject({ kind: 'drive_trip', distanceKm: 30 });
    const facts = blockFacts(b);
    expect(facts).toMatchObject({ afford_stickerPrice: 10, afford_trueCost: 25.6, afford_trueCostExtras: 'gas and wear' });
    factsOk(b);
    // An AI-written item with a number the user never said: kind is used, the number is not.
    const invented = build({ type: 'afford', item: 'drop-in 80 km away', price: 10 }, { ...CTX, question: 'can I afford a $10 drop-in?' });
    if (invented?.type !== 'afford') throw new Error('expected afford');
    expect(invented.result.trueCost?.context.distanceKm).toBeNull();
  });
});

describe('goal_progress', () => {
  it('shows the active goal, and null without one', () => {
    const b = build({ type: 'goal_progress' });
    if (b?.type !== 'goal_progress') throw new Error('expected goal');
    expect(b).toMatchObject({ current: 400, target: 3000 });
    factsOk(b);
    expect(buildScoutBlock({ type: 'goal_progress' }, { ...jordan, goals: [] }, features, CTX)).toBeNull();
  });
});

describe('transactions', () => {
  it('lists matching purchases (max 10), newest first, with the total of all matches', () => {
    const b = build({ type: 'transactions', category: 'food_delivery', group: null, merchant: null, month: '2026-09', limit: 50 });
    if (b?.type !== 'transactions') throw new Error('expected transactions');
    expect(b.items.length).toBe(2);
    expect(b.items[0]?.merchant).toBe('DoorDash');
    expect(b.total).toBe(622);
    expect(b.title).toBe('Food delivery · Sep 2026');
    factsOk(b);
    const byMerchant = build({ type: 'transactions', category: null, group: null, merchant: 'UBER EATS', month: '2026-09', limit: 1 });
    expect(byMerchant?.type === 'transactions' ? byMerchant.items : []).toHaveLength(1);
    expect(build({ type: 'transactions', category: null, group: null, merchant: null, month: 'Sept', limit: 5 })).toBeNull();
  });
});

describe('economy and suggestion', () => {
  it('builds a specific stat or the most relevant one', () => {
    const b = build({ type: 'economy', stat: 'restaurants' });
    if (b?.type !== 'economy') throw new Error('expected economy');
    expect(b.value).toBe(3.1);
    factsOk(b);
    expect(build({ type: 'economy', stat: null })?.type).toBe('economy');
    expect(buildScoutBlock({ type: 'economy', stat: 'gas' }, { ...jordan, economy: null }, features, CTX)).toBeNull();
  });

  it('shows the pending suggestion only when the service provides one', () => {
    expect(build({ type: 'suggestion' })).toBeNull();
    const suggestion: SuggestionView = {
      id: 's1', ruleId: 'negative_cash_flow', title: 'Cap food delivery at $460/month', reason: 'r.', explanation: null,
      why: { now: [{ label: 'Left over', value: '−$52/mo', tone: 'caution' }], expected: [{ label: 'Frees up', value: '+$57/mo', tone: 'positive' }], because: 'Spending is above income.' },
      riskTag: 'low', action: { kind: 'review', what: 'balances' }, status: 'pending', evidence: null,
    };
    const b = build({ type: 'suggestion' }, { ...CTX, suggestion });
    expect(b).toEqual({ type: 'suggestion', suggestion });
    if (b) expect(blockSummary(b)).toBe('Your one thing right now: cap food delivery at $460/month.');
  });
});

describe('scoutStarters', () => {
  it('gives 3–4 personalised questions', () => {
    const s = scoutStarters(features, jordan.profile, jordan);
    expect(s.length).toBeGreaterThanOrEqual(3);
    expect(s.length).toBeLessThanOrEqual(4);
    expect(s[0]).toBe('Where did my money go last month?');
    expect(s).toContain('Why is food delivery up?');
    expect(s).toContain("What's the fastest way to clear my credit card?");
    for (const q of s) expect(q.endsWith('?')).toBe(true);
    const empty = makeInput();
    expect(scoutStarters(computeFeatures(empty), empty.profile, empty).length).toBeGreaterThanOrEqual(3);
  });
});

describe('QA M7: spending above income — no savings growth', () => {
  const short: EngineInput = { ...jordan, transactions: [...jordan.transactions, ...everyMonth(SIX_MONTHS, [{ category: 'shopping', amount: 1300, day: 18 }])] };
  const f = computeFeatures(short);
  const ask = (req: ScoutBlockRequest): ScoutBlock | null => buildScoutBlock(req, short, f, CTX);

  it('the fixture is short every month', () => {
    expect(f.monthlyIncome - f.monthlySpend).toBeLessThan(0);
  });

  it('a savings projection switches to the cap that frees money first', () => {
    const b = ask({ type: 'projection', template: 'auto_transfer_payday', monthlyAmount: 25, category: null });
    if (b?.type !== 'projection') throw new Error('expected projection');
    expect(b.projection.metric).toBe('freed_cash');
    expect(b.title).toMatch(/^Free up first: cap /);
    expect(blockSummary(b)).toMatch(/^Spending is above income, so savings can't grow yet\./);
    expect(blockFacts(b)).toMatchObject({ spendingAboveIncome: true, savingsCanGrow: false });
  });

  it('the free-up cap skips a category that already has an active cap', () => {
    const top = ask({ type: 'projection', template: 'auto_transfer_payday', monthlyAmount: 25, category: null });
    if (top?.type !== 'projection') throw new Error('expected projection');
    const cappedCategory = top.title.replace(/^Free up first: cap (.+) at .*$/, '$1');
    const capped = CATEGORY_KEYS.find((c) => CATEGORIES[c].label.toLowerCase() === cappedCategory);
    expect(capped).toBeDefined();
    const withCap: EngineInput = { ...short, strategies: [{
      id: 's1', userId: 'u1', source: 'suggestion', template: 'category_cap', title: 'cap', category: capped ?? null, monthlyAmount: 400,
      targetAmount: null, startDate: '2026-10-20', endDate: '2027-01-20', status: 'active', closeReason: null, pulseId: null, goalId: null,
      createdAt: '2026-10-20T00:00:00.000Z',
    }] };
    const next = buildScoutBlock({ type: 'projection', template: 'auto_transfer_payday', monthlyAmount: 25, category: null }, withCap, f, CTX);
    expect(next?.type === 'projection' ? next.title : '').not.toContain(cappedCategory);
  });

  it('compare: a cap comes first and savings options promise no months to target', () => {
    const b = ask({ type: 'compare', options: [
      { template: 'starter_buffer', monthlyAmount: 25, category: null }, { template: 'auto_transfer_payday', monthlyAmount: 25, category: null },
    ] });
    if (b?.type !== 'compare') throw new Error('expected compare');
    expect(b.title).toBe('Free up money first');
    expect(b.options[0]?.label).toMatch(/cap /);
    for (const o of b.options.slice(1)) expect(o.monthsToTarget).toBeNull();
    expect(blockSummary(b)).toMatch(/can't grow yet/);
    const facts = blockFacts(b);
    expect(Object.keys(facts).some((k) => /monthsToTarget/.test(k))).toBe(false);
  });

  it('projectPlan stays flat for a recurring savings template', () => {
    const p = projectPlan({ template: 'auto_transfer_payday', monthlyAmount: 25, targetAmount: 1000, startDate: short.today }, { features: f, accounts: short.accounts });
    const start = p.withPlan[0]?.value;
    expect([...p.baseline, ...p.withPlan, ...p.withPlanLow].every((pt) => pt.value === start)).toBe(true);
    expect(p.milestones).toEqual([]);
    expect(p.assumptions[1]).toBe("Spending is above income, so savings can't grow yet");
  });
});

describe('QA m1: one change % from the trend signal, whole percent', () => {
  it('category_trend cites the signal changePct and facts are whole percents', () => {
    const signal = {
      id: 'category:food_delivery', subject: { kind: 'category' as const, key: 'food_delivery', label: 'Food delivery' }, points: [],
      direction: 'up' as const, changePct: 42, streakMonths: 3, spike: null, priceChangePct: null, goodDirection: 'down' as const, severity: 0.5,
      headline: 'Up 3 months in a row',
    };
    const b = build({ type: 'category_trend', category: 'food_delivery', group: null, months: 6 }, { ...CTX, signals: [signal] });
    if (b?.type !== 'category_trend') throw new Error('expected trend');
    expect(b.changePct).toBe(42);
    expect(blockFacts(b).trend_changePct).toBe(42);
    expect(blockSummary(b)).toContain('up 42%');
  });
});
