import { describe, expect, it } from 'vitest';
import type { TrendSignal } from '../../shared/insights.ts';
import type { SuggestionAction, SuggestionDraft } from '../../shared/types.ts';
import type { EngineInput, SuggestionHistoryItem } from './types.ts';
import { computeFeatures } from './features.ts';
import { blockedByHistory, capJustified, evaluateAll, evidenceFor, recommend } from './recommend.ts';
import { acct, everyMonth, goal, LAST_3, makeEconomy, makeInput, makeProfile, PRIOR_3, SIX_MONTHS, TODAY } from './testFixtures.ts';
import { detectTrends } from './trends.ts';

/** recommend() with the input's real detected trends. */
function recWith(input: EngineInput, history: SuggestionHistoryItem[] = []): SuggestionDraft[] {
  const features = computeFeatures(input);
  return recommend(input, features, history, detectTrends(input, features));
}

function rec(input: EngineInput, history: SuggestionHistoryItem[] = []): string[] {
  return recWith(input, history).map((d) => d.ruleId);
}

// Someone with lots to work on: no buffer, card debt, idle chequing, no TFSA.
const busy = makeInput({
  accounts: [acct('savings', 300), acct('credit_card', 2500, 20.99), acct('chequing', 4000)],
  economy: makeEconomy(),
});

// Full cushion, no debt: investing education (high risk) is eligible.
const comfy = (riskComfort: 'safety_first' | 'balanced' | 'growth'): EngineInput => makeInput({
  profile: makeProfile({ riskComfort, housing: 'own_outright', age: 45 }), accounts: [acct('savings', 15000), acct('tfsa', 5000)],
});

describe('recommend', () => {
  it('returns at most 3, ordered by priority', () => {
    const features = computeFeatures(busy);
    expect(evaluateAll(busy, features).length).toBeGreaterThan(3);
    const out = recommend(busy, features, [], detectTrends(busy, features));
    expect(out).toHaveLength(3);
    expect(out.map((d) => d.ruleId)).toEqual(['starter_buffer', 'high_interest_debt_avalanche', 'idle_chequing']);
    for (let i = 1; i < out.length; i += 1) expect((out[i - 1]?.priority ?? 0) >= (out[i]?.priority ?? 0)).toBe(true);
  });

  it('is deterministic', () => {
    expect(rec(busy)).toEqual(rec(busy));
  });

  it('hides high-risk suggestions for safety_first users', () => {
    expect(rec(comfy('balanced'))).toContain('investing_education');
    expect(rec(comfy('safety_first'))).not.toContain('investing_education');
  });

  it('never shows high-risk suggestions with high-interest debt', () => {
    const input = makeInput({ profile: makeProfile({ riskComfort: 'growth' }), accounts: [acct('savings', 20000), acct('credit_card', 100)] });
    expect(rec(input)).not.toContain('investing_education');
  });

  it('skips a "no" for 60 days', () => {
    const no = (respondedAt: string): SuggestionHistoryItem => ({ ruleId: 'starter_buffer', status: 'no', respondedAt, snoozeUntil: null });
    expect(rec(busy, [no('2026-10-01T10:00:00Z')])).not.toContain('starter_buffer');
    expect(rec(busy, [no('2026-08-01T10:00:00Z')])).toContain('starter_buffer');
  });

  it('skips a "yes" for 180 days', () => {
    const yes: SuggestionHistoryItem = { ruleId: 'starter_buffer', status: 'yes', respondedAt: '2026-06-01T00:00:00Z', snoozeUntil: null };
    expect(rec(busy, [yes])).not.toContain('starter_buffer');
    expect(blockedByHistory('starter_buffer', [{ ...yes, respondedAt: '2026-01-01T00:00:00Z' }], TODAY)).toBe(false);
  });

  it('skips "later" until snoozeUntil', () => {
    const later = (snoozeUntil: string | null): SuggestionHistoryItem => ({ ruleId: 'starter_buffer', status: 'later', respondedAt: '2026-10-20T00:00:00Z', snoozeUntil });
    expect(rec(busy, [later('2026-11-01')])).not.toContain('starter_buffer');
    expect(rec(busy, [later('2026-10-22')])).toContain('starter_buffer');
    expect(rec(busy, [later(null)])).not.toContain('starter_buffer'); // default 7-day snooze
  });

  it('does not block on pending items', () => {
    expect(rec(busy, [{ ruleId: 'starter_buffer', status: 'pending', respondedAt: null, snoozeUntil: null }])).toContain('starter_buffer');
  });

  it('boosts by struggle and active goal', () => {
    const noDebt = makeInput({ accounts: [acct('savings', 300), acct('chequing', 4000)], economy: makeEconomy() });
    const boosted = makeInput({ ...noDebt, goals: [goal('start_investing')], profile: makeProfile({ struggles: ['dont_know_next_step'] }) });
    const out = recWith(boosted);
    const tfsa = evaluateAll(boosted, computeFeatures(boosted)).find((d) => d.ruleId === 'tfsa_room_education');
    expect(tfsa).toBeDefined();
    expect(out.map((d) => d.ruleId)).toContain('tfsa_room_education');
    expect(out.find((d) => d.ruleId === 'tfsa_room_education')?.priority).toBe((tfsa?.priority ?? 0) + 35);
  });

  it('puts cash flow and debt before account education (negative cash flow + card debt)', () => {
    const jordan = makeInput({
      profile: makeProfile({ struggles: ['overspend_food'] }), goals: [goal('cut_spending')],
      accounts: [acct('savings', 400), acct('chequing', 600), acct('credit_card', 3200, 21.99)],
      transactions: [
        ...everyMonth(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'], [
          { category: 'salary', amount: 3900 }, { category: 'rent', amount: 1650 }, { category: 'groceries', amount: 400 },
          { category: 'shopping', amount: 300 }, { category: 'loan_payment', amount: 260 },
        ]),
        ...everyMonth(['2026-04', '2026-05', '2026-06'], [{ category: 'food_delivery', amount: 400 }]),
        ...everyMonth(['2026-07', '2026-08', '2026-09'], [{ category: 'food_delivery', amount: 1600 }]),
      ],
    });
    const out = rec(jordan);
    expect(out[0]).toBe('negative_cash_flow');
    expect(out).toContain('high_interest_debt_avalanche');
    expect(out).not.toContain('fhsa_first_home');
    // account education may fill a slot, but only after cash flow and debt
    if (out.includes('tfsa_room_education')) expect(out.indexOf('tfsa_room_education')).toBeGreaterThan(out.indexOf('high_interest_debt_avalanche'));
  });

  it('pushes account education below basics while high-interest debt exists', () => {
    const input = makeInput({ accounts: [acct('savings', 1200), acct('credit_card', 900, 20.99)] });
    const features = computeFeatures(input);
    const tfsa = evaluateAll(input, features).find((d) => d.ruleId === 'tfsa_room_education');
    const ranked = recommend(input, features, [], detectTrends(input, features));
    expect(tfsa).toBeDefined();
    expect(ranked.findIndex((d) => d.ruleId === 'high_interest_debt_avalanche')).toBe(0);
    const tfsaRanked = ranked.find((d) => d.ruleId === 'tfsa_room_education');
    if (tfsaRanked) expect(tfsaRanked.priority).toBe((tfsa?.priority ?? 0) - 40);
  });

  it('drops duplicate actions (same template + category)', () => {
    const input = makeInput({ profile: makeProfile({ payPattern: 'irregular' }), accounts: [acct('savings', 2000)] });
    const all = evaluateAll(input, computeFeatures(input)).filter((d) => d.action.kind === 'create_strategy' && d.action.template === 'auto_transfer_payday');
    expect(all.length).toBeGreaterThan(1);
    const out = recWith(input);
    expect(out.filter((d) => d.action.kind === 'create_strategy' && d.action.template === 'auto_transfer_payday')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Evidence + the "not out of thin air" gate
// ---------------------------------------------------------------------------

function signal(id: string, direction: TrendSignal['direction'], goodDirection: TrendSignal['goodDirection'] = 'down'): TrendSignal {
  const [kind, key] = id.includes(':') ? id.split(':') as [TrendSignal['subject']['kind'], string] : [id as TrendSignal['subject']['kind'], id];
  return {
    id, subject: { kind, key, label: key }, points: SIX_MONTHS.map((month) => ({ month, value: 100 })), direction,
    changePct: direction === 'flat' ? 2 : direction === 'up' ? 40 : -40, streakMonths: direction === 'flat' ? 0 : 3,
    spike: null, priceChangePct: null, goodDirection, severity: 0.5, headline: 'h',
  };
}

const baseMonths = (food: number[]): EngineInput => makeInput({
  profile: makeProfile({ struggles: ['overspend_food'] }),
  accounts: [acct('savings', 30000), acct('tfsa', 5000)],
  transactions: [
    ...everyMonth(SIX_MONTHS, [
      { category: 'salary', amount: 3000, day: 1 }, { category: 'salary', amount: 3000, day: 15 },
      { category: 'rent', amount: 1800 }, { category: 'groceries', amount: 500 }, { category: 'transfer_savings', amount: 900 },
    ]),
    ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: food[0] ?? 0 }]),
    ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: food[1] ?? 0 }]),
  ],
});

// Delivery up 50% (200 → 300/mo) but only ~5% of a $6,000 take-home: below the 8% share trigger.
const risingSmall = baseMonths([200, 300]);
// Delivery flat at $700/mo, ~12% of take-home: above the 8% share trigger.
const steadyLarge = baseMonths([700, 700]);

function foodCap(input: EngineInput, signals: TrendSignal[]): SuggestionDraft | undefined {
  return recommend(input, computeFeatures(input), [], signals).find((d) => d.ruleId === 'category_cap_food');
}

describe('suggestion evidence and the spending-cut gate', () => {
  it('the rule fires on its own (pre-gate) in both fixtures', () => {
    for (const input of [risingSmall, steadyLarge]) {
      const raw = evaluateAll(input, computeFeatures(input)).find((d) => d.ruleId === 'category_cap_food');
      expect(raw?.action).toMatchObject({ kind: 'create_strategy', template: 'category_cap', category: 'food_delivery' });
      expect(raw?.evidence).toBeNull();
    }
    expect(evaluateAll(risingSmall, computeFeatures(risingSmall)).find((d) => d.ruleId === 'category_cap_food')?.facts.incomeShareTrigger).toBe(false);
    expect(evaluateAll(steadyLarge, computeFeatures(steadyLarge)).find((d) => d.ruleId === 'category_cap_food')?.facts.incomeShareTrigger).toBe(true);
  });

  it('drops a cap below the share threshold when the trend is flat, good-direction, or missing', () => {
    expect(foodCap(risingSmall, [signal('category:food_delivery', 'flat')])).toBeUndefined();
    expect(foodCap(risingSmall, [signal('category:food_delivery', 'down')])).toBeUndefined();
    expect(foodCap(risingSmall, [])).toBeUndefined();
    // a flat category trend wins over the group fallback, so a rising group does not rescue it
    expect(foodCap(risingSmall, [signal('category:food_delivery', 'flat'), signal('group:food', 'up')])).toBeUndefined();
  });

  it('keeps a cap backed by a rising trend, citing that signal', () => {
    const rising = signal('category:food_delivery', 'up');
    expect(foodCap(risingSmall, [rising])?.evidence).toEqual(rising);
    // group trend is the fallback when the category has none
    const group = signal('group:food', 'up');
    expect(foodCap(risingSmall, [group])?.evidence).toEqual(group);
    // and with the real detector
    const real = recWith(risingSmall).find((d) => d.ruleId === 'category_cap_food');
    expect(real?.evidence?.id).toBe('category:food_delivery');
    expect(real?.evidence?.direction).toBe('up');
  });

  it('keeps a cap via the share-of-income threshold, with evidence when a signal exists', () => {
    const real = recWith(steadyLarge).find((d) => d.ruleId === 'category_cap_food');
    expect(real).toBeDefined();
    expect(real?.evidence).toBeNull(); // flat delivery → no signal detected
    const falling = signal('category:food_delivery', 'down');
    expect(foodCap(steadyLarge, [falling])?.evidence).toEqual(falling);
    expect(foodCap(steadyLarge, [])?.evidence).toBeNull();
  });

  it('cushion and cash-flow rules cite the cushion / left-over signal', () => {
    const cushion = signal('cushion', 'down', 'up');
    const leftOver = signal('left_over', 'down', 'up');
    const starter = recommend(busy, computeFeatures(busy), [], [leftOver, cushion]).find((d) => d.ruleId === 'starter_buffer');
    expect(starter?.evidence).toEqual(cushion);
    const stub = (ruleId: string, action: SuggestionAction): SuggestionDraft => ({
      ruleId, ruleVersion: 1, title: 't', reason: 'r', why: { now: [], expected: [], because: '' }, riskTag: 'low', priority: 1,
      action, facts: {}, evidence: null,
    });
    const transfer: SuggestionAction = { kind: 'create_strategy', template: 'auto_transfer_payday', monthlyAmount: 100, months: 12, targetAmount: null };
    expect(evidenceFor(stub('pay_yourself_first', transfer), [cushion, leftOver])).toEqual(leftOver);
    expect(evidenceFor(stub('emergency_fund', transfer), [leftOver, cushion])).toEqual(cushion);
    expect(evidenceFor(stub('negative_cash_flow', { kind: 'review', what: 'balances' }), [cushion, leftOver])).toEqual(leftOver);
    // a negative-cash-flow cap cites the capped category first, then falls back to left over
    const cap: SuggestionAction = { kind: 'create_strategy', template: 'category_cap', monthlyAmount: 200, months: 3, targetAmount: null, category: 'shopping' };
    const shopping = signal('category:shopping', 'up');
    expect(evidenceFor(stub('negative_cash_flow', cap), [leftOver, shopping])).toEqual(shopping);
    expect(evidenceFor(stub('negative_cash_flow', cap), [leftOver])).toEqual(leftOver);
    // and the gate lets that cap through on its own income threshold, or on an adverse left-over trend
    expect(capJustified(stub('negative_cash_flow', cap), null)).toBe(false);
    expect(capJustified({ ...stub('negative_cash_flow', cap), facts: { incomeShareTrigger: true } }, null)).toBe(true);
    expect(capJustified(stub('negative_cash_flow', cap), leftOver)).toBe(true);
    expect(capJustified(stub('negative_cash_flow', cap), signal('left_over', 'up', 'up'))).toBe(false);
  });

  it('only gates spending cuts', () => {
    const starter = evaluateAll(busy, computeFeatures(busy)).find((d) => d.ruleId === 'starter_buffer');
    expect(starter).toBeDefined();
    if (starter) expect(capJustified(starter, null)).toBe(true);
  });
});

describe('QA M6: never offer a duplicate of an ACTIVE strategy', () => {
  /** Spending above income with rising delivery: cash-flow and food rules both want to cap delivery. */
  const deliveryHeavy = makeInput({
    accounts: [acct('savings', 400), acct('chequing', 300)],
    transactions: [
      ...everyMonth(SIX_MONTHS, [
        { category: 'salary', amount: 3800, day: 1 }, { category: 'rent', amount: 2300 }, { category: 'groceries', amount: 600 },
        { category: 'restaurants', amount: 300, day: 12 }, { category: 'shopping', amount: 250, day: 14 },
      ]),
      ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 400, day: 10 }]),
      ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 560, day: 10 }]),
    ],
  });
  const strategyRow = (template: 'category_cap' | 'starter_buffer' | 'auto_transfer_payday', category: 'food_delivery' | null, monthlyAmount: number) => ({
    id: `s-${template}`, userId: 'u1', source: 'suggestion' as const, template, title: 't', category, monthlyAmount, targetAmount: null,
    startDate: '2026-10-20', endDate: '2027-01-20', status: 'active' as const, closeReason: null, pulseId: null, goalId: null,
    createdAt: '2026-10-20T00:00:00.000Z',
  });
  const capsOn = (ds: SuggestionDraft[], category: string): SuggestionDraft[] =>
    ds.filter((d) => d.action.kind === 'create_strategy' && d.action.template === 'category_cap' && d.action.category === category);

  it('without an active cap, delivery is suggested; with a $430 delivery cap active, no other delivery cap is', () => {
    expect(capsOn(recWith(deliveryHeavy), 'food_delivery').length).toBeGreaterThan(0);
    const withCap = { ...deliveryHeavy, strategies: [strategyRow('category_cap', 'food_delivery', 430)] };
    const ds = recWith(withCap);
    expect(capsOn(ds, 'food_delivery')).toEqual([]);
    // the cash-flow rule moves on to the next flexible category instead of disappearing
    expect(ds.some((d) => d.ruleId === 'negative_cash_flow')).toBe(true);
  });

  it('an ended (not active) cap does not block the suggestion', () => {
    const ended = { ...deliveryHeavy, strategies: [{ ...strategyRow('category_cap', 'food_delivery', 430), status: 'completed' as const }] };
    expect(capsOn(recWith(ended), 'food_delivery').length).toBeGreaterThan(0);
  });

  it('one cushion strategy is enough: an active starter buffer blocks another cushion transfer', () => {
    const saver = makeInput({ accounts: [acct('savings', 1500)] });
    const withBuffer = { ...saver, strategies: [strategyRow('starter_buffer', null, 100)] };
    const cushion = (ds: SuggestionDraft[]): SuggestionDraft[] => ds.filter((d) => d.action.kind === 'create_strategy'
      && (d.action.template === 'starter_buffer' || d.action.template === 'auto_transfer_payday'));
    expect(cushion(recWith(withBuffer))).toEqual([]);
  });

  it('starter buffer never fires with a cushion ≥ $1,000', () => {
    expect(rec(makeInput({ accounts: [acct('savings', 1000)] }))).not.toContain('starter_buffer');
  });
});

describe('QA m1: food cap cites the trend signal change %', () => {
  it('uses the signal (whole percent), not the features trend', () => {
    const input = makeInput({
      accounts: [acct('savings', 3000)],
      transactions: [
        ...everyMonth(SIX_MONTHS, [{ category: 'salary', amount: 5000, day: 1 }, { category: 'rent', amount: 1800 }]),
        ...everyMonth(PRIOR_3, [{ category: 'food_delivery', amount: 300, day: 10 }]),
        ...everyMonth(LAST_3, [{ category: 'food_delivery', amount: 430, day: 10 }]),
      ],
    });
    const features = computeFeatures(input);
    const signals = detectTrends(input, features).map((s) => (s.id === 'category:food_delivery' ? { ...s, changePct: 42 } : s));
    expect(signals.some((s) => s.id === 'category:food_delivery')).toBe(true);
    const food = recommend(input, features, [], signals).find((d) => d.ruleId === 'category_cap_food');
    expect(food?.reason).toContain('42%');
    expect(food?.why.now.find((r) => r.label === '3-month change')?.value).toBe('+42%');
    expect(food?.facts.trendPct).toBe(42);
  });
});
