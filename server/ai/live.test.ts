// Opt-in smoke test against the real Claude CLI: WAYMARK_LIVE_AI=1 pnpm vitest run server/ai
import { describe, expect, it } from 'vitest';
import { ClaudeCliProvider } from './claudeCli.ts';
import { explainAffordability } from './tasks/explainAffordability.ts';
import { parseEntry } from './tasks/parseEntry.ts';
import { checkInNote, parsePlanTurn } from './tasks/planChat.ts';

describe.skipIf(process.env.WAYMARK_LIVE_AI !== '1')('live Claude CLI', () => {
  const provider = new ClaudeCliProvider();
  it('parseEntry', async () => {
    const t = Date.now();
    const r = await parseEntry(provider, { text: 'costco 120 groceries and household', today: '2026-10-23' });
    console.log('LIVE parseEntry', Date.now() - t, 'ms', JSON.stringify(r));
    expect(r.source).toBe('ai');
  }, 60_000);
  it('explainAffordability', async () => {
    const t = Date.now();
    const r = await explainAffordability(provider, { nudgeStyle: 'gentle', result: {
      trueCost: null, item: 'iPhone', price: 1600, verdict: 'would_hurt', cushionBefore: 2500, cushionAfter: 900,
      cushionTargetLow: 6000, cushionTargetHigh: 12000, monthsOfEssentialsAfter: 0.45, goalDelayMonths: null, headline: 'It would leave only $900 for emergencies.',
      reasons: ['This leaves less than half a month of essentials.'],
      pathsToYes: [{ kind: 'save_monthly', monthlyAmount: 270, months: 6 }, { kind: 'cheaper_option', price: 900 }], why: { now: [], expected: [], because: '' }, ruleIds: ['purchase_impact'],
    } });
    console.log('LIVE explainAffordability', Date.now() - t, 'ms', JSON.stringify(r));
    expect(r.text.length).toBeGreaterThan(0);
  }, 60_000);
  it('parsePlanTurn', async () => {
    const t = Date.now();
    const r = await parsePlanTurn(provider, {
      message: "I can do $200 a month max, but I don't want to cut takeout. July is fine.", history: [],
      current: { goal: { kind: 'big_purchase', label: 'Trip to Japan', targetAmount: 5000, targetDate: null },
        constraints: { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] } },
      today: '2026-10-23', monthlyTakeHome: 4000,
    });
    console.log('LIVE parsePlanTurn', Date.now() - t, 'ms', JSON.stringify(r));
    expect(r.source).toBe('ai');
    expect(r.constraints).toMatchObject({ maxMonthly: 200, targetDate: '2027-07-31', avoidCategories: ['food_delivery'] });
    expect(r.goal?.targetAmount).toBe(5000);
  }, 60_000);
  it('checkInNote', async () => {
    const t = Date.now();
    const r = await checkInNote(provider, { nudgeStyle: 'gentle', fallback: 'FALLBACK', facts: {
      month: 'September 2026', savedThisMonth: 310, planMonthly: 375, deliverySpent: 240, deliveryCap: 200, status: 'behind',
    } });
    console.log('LIVE checkInNote', Date.now() - t, 'ms', JSON.stringify(r));
    expect(r.text.length).toBeGreaterThan(0);
  }, 60_000);
});
