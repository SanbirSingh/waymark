import { describe, expect, it } from 'vitest';
import type { EngineInput } from './types.ts';
import { checkAffordability } from './afford.ts';
import { computeFeatures } from './features.ts';
import { acct, everyMonth, goal, makeInput, makeProfile, SIX_MONTHS } from './testFixtures.ts';
import { estimateTrueCost, inferPurchaseContext } from './trueCost.ts';
import type { TrueCost, TrueCostOverride } from '../../shared/trueCost.ts';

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
    expect(r.headline).toBe('It would leave only $900 for emergencies.');
  });

  it('is comfortable when the cushion stays above target and there is no goal to delay', () => {
    const input = makeInput({ accounts: [acct('savings', 12000), acct('chequing', 900)] });
    const r = check(input, 800);
    expect(r.verdict).toBe('comfortable');
    expect(r.pathsToYes).toEqual([]);
    expect(r.cushionAfter).toBe(11200);
    expect(r.reasons[0]).toContain('at or above the 3-month cushion');
    expect(r.headline).toBe("Yes. You'd still have $11,200 set aside.");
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
    expect(r.headline).toBe('Doable, but your cushion drops to $4,500.');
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
    expect(r.headline).toBe("You'd need to borrow $4,500 to pay for it.");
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

  // --- True cost (Oct 24, 2026) -------------------------------------------------------------
  /** Mei-like: comfortable, money left over every month, a healthy cushion. */
  const meiUser = makeInput({
    profile: makeProfile({ monthlyTakeHome: 5200, monthlyEssentials: 2200 }),
    accounts: [acct('savings', 15000), acct('chequing', 2500)],
  });
  const trueCostFor = (input: EngineInput, item: string, price: number, overrides: TrueCostOverride[] = []): TrueCost =>
    estimateTrueCost(price, inferPurchaseContext(item), {
      province: input.profile.province, features: computeFeatures(input), economy: null, today: '2026-10-24', item,
    }, overrides);
  const checkTrue = (input: EngineInput, item: string, price: number, overrides: TrueCostOverride[] = []): ReturnType<typeof checkAffordability> =>
    checkAffordability(input, computeFeatures(input), { item, price }, trueCostFor(input, item, price, overrides));
  const VOLLEYBALL = 'volleyball drop-in 30 min drive';

  it('volleyball for Mei: comfortable on the ~$26 true cost, no paths, first reason names the true cost', () => {
    const r = checkTrue(meiUser, VOLLEYBALL, 10);
    expect(r.price).toBe(10);
    expect(r.trueCost?.oneTimeTotal).toBe(25.6);
    expect(r.verdict).toBe('comfortable');
    expect(r.pathsToYes).toEqual([]);
    expect(r.reasons[0]).toMatch(/^The \$10 volleyball drop-in really costs about \$26 with gas and wear\. \$26 fits in your usual/);
    expect(r.why.now.slice(0, 2)).toEqual([
      { label: 'Sticker price', value: '$10', tone: null }, { label: 'True cost', value: '$26', tone: 'caution' }]);
  });

  it('volleyball for Jordan (spending above income): flexible-spending stretch, never cushion days, one free-up path at most', () => {
    const r = checkTrue(shortUser, VOLLEYBALL, 10);
    expect(r.verdict).toBe('stretch');
    const text = r.reasons.join(' ');
    expect(text).not.toMatch(/days? of essentials|weeks? of essentials|months? of essentials/);
    expect(r.reasons[0]).toMatch(/really costs about \$26/);
    expect(r.reasons[0]).toMatch(/replace other flexible spending/);
    expect(r.pathsToYes.length).toBeLessThanOrEqual(1);
    expect(r.pathsToYes.every((p) => p.kind === 'free_up')).toBe(true);
    expect(r.why.expected[0]).toMatchObject({ label: 'Paid from', value: 'Flexible spend' });
  });

  it('small purchases never get tiny save paths, wait paths or token cheaper options', () => {
    const tight = makeInput({ profile: makeProfile({ monthlyTakeHome: 2040, monthlyEssentials: 2000 }), accounts: [acct('savings', 300)] });
    for (const input of [shortUser, meiUser, iphoneUser, tight]) {
      for (const [item, price] of [[VOLLEYBALL, 10], ['concert tickets', 30], ['Netflix', 16.99]] as const) {
        const r = checkTrue(input, item, price);
        for (const p of r.pathsToYes) {
          expect(p.kind).not.toBe('wait');
          if (p.kind === 'save_monthly') expect(p.monthlyAmount).toBeGreaterThanOrEqual(10);
          if (p.kind === 'cheaper_option') expect(p.price).toBeGreaterThanOrEqual(Math.max(5, price * 0.5));
        }
        expect(r.reasons.join(' ')).not.toMatch(/of essentials/);
      }
    }
  });

  it('judges the verdict on the true cost: a $1,600 iPhone is $1,888 with ON tax + accessories', () => {
    const r = checkTrue(iphoneUser, 'iPhone', 1600);
    expect(r.verdict).toBe('would_hurt');
    expect(r.cushionAfter).toBe(612);
    expect(r.reasons[0]).toMatch(/^The \$1,600 iPhone really costs about \$1,888 with tax and accessories\./);
    expect(r.reasons[0]).toContain('paying $1,888 would leave $612');
    expect(r.why.now[1]).toMatchObject({ label: 'True cost', value: '$1,888' });
    const save = r.pathsToYes.find((p) => p.kind === 'save_monthly');
    expect(save?.kind === 'save_monthly' ? save.monthlyAmount * save.months : 0).toBeGreaterThanOrEqual(1888 - 2500 + 1000);
  });

  it('a true cost can flip the verdict compared with the sticker price', () => {
    const input = makeInput({ accounts: [acct('savings', 6450)] });     // 3-month target $6,000
    expect(check(input, 400).verdict).toBe('comfortable');
    expect(checkTrue(input, 'iPhone', 400).verdict).toBe('stretch');   // $400 + 13% + $20 = $472 > $450 headroom
  });

  it('monthly costs lower the left-over and show "Adds $X/mo"', () => {
    const r = checkTrue(meiUser, 'Netflix', 16.99);
    expect(r.verdict).toBe('comfortable');
    expect(r.trueCost?.monthlyAdded).toBe(19.2);
    expect(r.reasons[0]).toMatch(/^The \$16\.99 Netflix really costs about \$19\.20 a month with tax, about \$230 a year\./);
    expect(r.why.expected).toContainEqual({ label: 'Monthly cost', value: 'Adds $19/mo', tone: null });
    expect(r.why.now[1]).toMatchObject({ label: 'True cost', value: '$230/yr' });
    const car = checkTrue(meiUser, 'used car', 12000);
    expect(car.trueCost?.monthlyAdded).toBe(300);
    expect(car.reasons[0]).toContain('plus about $300 a month for insurance and upkeep');
    expect(car.why.expected.some((w) => w.value === 'Adds $300/mo')).toBe(true);
  });

  it('a monthly cost that pushes spending above income with nothing flexible to swap would hurt', () => {
    const atIncome = makeInput({ profile: makeProfile({ monthlyTakeHome: 2010, monthlyEssentials: 2000 }), accounts: [acct('savings', 3000)] });
    const r = checkTrue(atIncome, 'gym membership $60 a month', 60);
    expect(r.verdict).toBe('would_hurt');
    expect(r.reasons[0]).toContain('Adding $60 a month would put spending');
  });

  it('extras that do not change the price materially are not called out', () => {
    const r = checkTrue(meiUser, 'iPhone', 1600, [
      { id: 'sales_tax', label: null, timing: null, included: false, amount: null },
      { id: 'accessories', label: null, timing: null, included: true, amount: 15 },
    ]);
    expect(r.trueCost?.oneTimeTotal).toBe(1615);
    expect(r.reasons[0]).not.toMatch(/really costs/);
    expect(r.why.now[0]?.label).toBe('Savings + spare chequing');
  });

  it('overrides change the judged amount (toggle an extra off, add your own)', () => {
    const base = checkTrue(meiUser, VOLLEYBALL, 10);
    const edited = checkTrue(meiUser, VOLLEYBALL, 10, [
      { id: 'wear', label: null, timing: null, included: false, amount: null },
      { id: 'custom-1', label: 'Post-game drinks', timing: 'one_time', included: true, amount: 12 },
    ]);
    expect(edited.trueCost?.oneTimeTotal).toBe(round2(25.6 - 7.2 + 12));
    expect(edited.trueCost?.extras.find((e) => e.id === 'custom-1')?.userEdited).toBe(true);
    expect(base.trueCost?.oneTimeTotal).toBe(25.6);
  });

  it('without a true cost the result keeps trueCost null and the sticker behaviour', () => {
    const r = check(iphoneUser, 1600);
    expect(r.trueCost).toBeNull();
    expect(r.cushionAfter).toBe(900);
  });
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

