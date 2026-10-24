import { describe, expect, it } from 'vitest';
import type { EngineInput } from './types.ts';
import { checkAffordability } from './afford.ts';
import { computeFeatures } from './features.ts';
import { acct, everyMonth, goal, makeInput, makeProfile, SIX_MONTHS } from './testFixtures.ts';

function check(input: EngineInput, price: number, item = 'item'): ReturnType<typeof checkAffordability> {
  return checkAffordability(input, computeFeatures(input), { item, price });
}

describe('checkAffordability', () => {
  // Vision doc example: $2,500 savings, $2,000/month essentials, $1,600 iPhone.
  // Take-home $3,200 → $600/month surplus (no transaction history yet), chequing within its 2-week float.
  const iphoneUser = makeInput({
    profile: makeProfile({ monthlyTakeHome: 3200, monthlyEssentials: 2000 }),
    accounts: [acct('savings', 2500), acct('chequing', 800)],
  });

  it('reproduces the iPhone example', () => {
    const r = check(iphoneUser, 1600, 'iPhone');
    expect(r.verdict).toBe('would_hurt');
    expect(r.cushionBefore).toBe(2500);
    expect(r.cushionAfter).toBe(900);
    expect(r.cushionTargetLow).toBe(6000);
    expect(r.cushionTargetHigh).toBe(12000);
    expect(r.monthsOfEssentialsAfter).toBe(0.45);
    expect(r.pathsToYes[0]).toEqual({ kind: 'save_monthly', monthlyAmount: 270, months: 6 });
    expect(r.pathsToYes).toContainEqual({ kind: 'cheaper_option', price: 500 });
    expect(r.reasons[0]).toBe("You're already below a safe cushion of 3–6 months of essentials ($6,000–$12,000), and paying $1,600 would leave $900, less than two weeks of essentials, under the $1,000 starter buffer.");
    expect(r.reasons.join(' ')).toContain('Saving about $270/month gets you there in 6 months without touching your safety net');
    expect(r.ruleIds).toContain('emergency_fund');
  });

  it('is comfortable when the cushion stays above target and there is no goal to delay', () => {
    const input = makeInput({ accounts: [acct('savings', 12000), acct('chequing', 900)] });
    const r = check(input, 800);
    expect(r.verdict).toBe('comfortable');
    expect(r.pathsToYes).toEqual([]);
    expect(r.cushionAfter).toBe(11200);
    expect(r.reasons[0]).toContain('at or above the 3-month cushion');
  });

  it('uses spare chequing first, keeping a 2-week float', () => {
    const input = makeInput({ accounts: [acct('savings', 7000), acct('chequing', 3000)] });
    const r = check(input, 1500);
    // float ≈ $920 of $2,000 essentials → ~$2,080 spare chequing counts toward the cushion and covers the price
    expect(r.cushionBefore).toBeCloseTo(9080, 0);
    expect(r.cushionAfter).toBeCloseTo(7580, 0);
    expect(r.verdict).toBe('comfortable');
    expect(r.reasons[0]).toContain('savings stay untouched');
  });

  it('does not call it "would hurt" when spare chequing covers a user already low on savings', () => {
    const r = check(makeInput({ accounts: [acct('savings', 800), acct('chequing', 4200)] }), 1600);
    expect(r.verdict).toBe('stretch');
    expect(r.cushionAfter).toBeGreaterThan(2000);
  });

  it('is a stretch when the cushion drops below target but above the floor', () => {
    const input = makeInput({ accounts: [acct('savings', 6500)] });
    const r = check(input, 2000);
    expect(r.verdict).toBe('stretch');
    expect(r.cushionAfter).toBe(4500);
    expect(r.pathsToYes.length).toBeGreaterThan(0);
    expect(r.pathsToYes).toContainEqual({ kind: 'cheaper_option', price: 500 });
  });

  it('is a stretch when it pushes the active goal back more than a month', () => {
    const input = makeInput({ accounts: [acct('savings', 20000)], goals: [goal('save_for_home', { label: 'down payment' })] });
    const r = check(input, 3000);
    expect(r.goalDelayMonths).toBe(3);
    expect(r.verdict).toBe('stretch');
    expect(r.reasons.join(' ')).toContain('push your down payment back by about 3 months');
  });

  it('would hurt when it needs borrowing', () => {
    const r = check(makeInput({ accounts: [acct('savings', 500)] }), 5000);
    expect(r.verdict).toBe('would_hurt');
    expect(r.cushionAfter).toBe(0);
    expect(r.reasons[0]).toContain('borrowing');
    expect(r.pathsToYes.length).toBeGreaterThan(0);
  });

  it('handles zero/invalid prices and zero essentials without NaN', () => {
    const zero = makeInput({ profile: makeProfile({ monthlyEssentials: 0, monthlyTakeHome: 0 }) });
    for (const price of [0, -5, Number.NaN]) {
      const r = check(zero, price);
      expect(Number.isFinite(r.monthsOfEssentialsAfter)).toBe(true);
      expect(r.price).toBe(0);
    }
  });

  it('offers no save path it cannot keep: none without a surplus', () => {
    const input = makeInput({ profile: makeProfile({ monthlyTakeHome: 2000, monthlyEssentials: 2000 }), accounts: [acct('savings', 1500)] });
    const r = check(input, 1200);
    expect(r.verdict).toBe('would_hurt');
    expect(r.pathsToYes.find((p) => p.kind === 'save_monthly')).toBeUndefined();
    expect(r.pathsToYes[0]).toEqual({ kind: 'free_up', monthlyAmount: 100, category: null });
    expect(r.reasons.join(' ')).toContain('Free up about $100 a month first');
  });

  it('drops the save path when 36 months at half the surplus is not enough (regression)', () => {
    // surplus $100 (fallback: half of $200 leftover) → $50/month max → $5,000 needs 100 months
    const input = makeInput({ profile: makeProfile({ monthlyTakeHome: 2200, monthlyEssentials: 2000 }), accounts: [acct('savings', 1500)] });
    const r = check(input, 5000);
    expect(r.pathsToYes.find((p) => p.kind === 'save_monthly')).toBeUndefined();
    for (const p of r.pathsToYes) if (p.kind === 'save_monthly') expect(p.monthlyAmount).toBeLessThanOrEqual(50);
  });

  it('never suggests saving more than half the surplus', () => {
    const r = check(iphoneUser, 1600);
    const save = r.pathsToYes.find((p) => p.kind === 'save_monthly');
    expect(save && save.kind === 'save_monthly' ? save.monthlyAmount : 0).toBeLessThanOrEqual(300);
  });

  // --- QA regressions (Oct 24, 2026) ---------------------------------------------------------
  /** Jordan-like: about $300/month above income, $400 saved, lots of delivery. */
  const shortUser = makeInput({
    accounts: [acct('savings', 400), acct('chequing', 300)],
    transactions: everyMonth(SIX_MONTHS, [
      { category: 'salary', amount: 3800, day: 1 }, { category: 'rent', amount: 2300 }, { category: 'groceries', amount: 600 },
      { category: 'food_delivery', amount: 550, day: 10 }, { category: 'restaurants', amount: 300, day: 12 },
      { category: 'shopping', amount: 350, day: 14 },
    ]),
  });

  it('M8c: a small purchase is judged against the month, not a cushion already below the floor', () => {
    const r = check(shortUser, 80);
    expect(r.verdict).toBe('stretch');
    expect(r.reasons[0]).toMatch(/flexible spending this month/);
    expect(r.why.expected[0]).toMatchObject({ label: 'Paid from', value: 'Flexible spend' });
  });

  it('M8c: a small purchase covered by the usual left-over is comfortable', () => {
    expect(check(iphoneUser, 90).verdict).toBe('comfortable');
  });

  it('M8a: would-hurt with spending above income has a "free up first" path naming the cap', () => {
    const r = check(shortUser, 1600);
    expect(r.verdict).toBe('would_hurt');
    expect(r.pathsToYes[0]).toMatchObject({ kind: 'free_up', category: 'food_delivery' });
    const gap = r.pathsToYes[0]?.kind === 'free_up' ? r.pathsToYes[0].monthlyAmount : 0;
    expect(r.why.now.find((w) => w.label === 'Left over')?.value).toBe(`−$${gap}/mo`);
    expect(r.reasons.join(' ')).toContain(`Free up about $${gap} a month first (for example, a cap on food delivery)`);
  });

  it('M8a: every would-hurt verdict has at least one path to yes', () => {
    const inputs = [shortUser, iphoneUser, makeInput({ accounts: [acct('savings', 500)] }),
      makeInput({ profile: makeProfile({ monthlyTakeHome: 2200, monthlyEssentials: 2000 }), accounts: [acct('savings', 1500)] })];
    for (const input of inputs) {
      for (const price of [300, 1600, 5000, 25000]) {
        const r = check(input, price);
        if (r.verdict === 'would_hurt') expect(r.pathsToYes.length).toBeGreaterThan(0);
      }
    }
  });

  it('M8b: needing to borrow leads the first reason and the why', () => {
    const r = check(shortUser, 25000);
    expect(r.reasons[0]).toMatch(/^Would need to borrow \$24,600/);
    expect(r.why.because).toMatch(/^Would need to borrow \$24,600/);
    expect(r.why.expected[0]).toMatchObject({ label: 'Would need to borrow', value: '$24,600' });
  });

  it('M8d: the why labels the pool "Savings + spare chequing"', () => {
    const r = check(makeInput({ accounts: [acct('savings', 7000), acct('chequing', 3000)] }), 1500);
    expect(r.why.now[0]?.label).toBe('Savings + spare chequing');
  });
});
