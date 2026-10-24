import { describe, expect, it } from 'vitest';
import { affordFollowUps, affordQuestion, pathQuestion } from './affordQuestions.ts';
import type { AffordResult } from './types.ts';

const base: AffordResult = {
  why: { now: [], expected: [], because: '' }, trueCost: null, item: 'New laptop', price: 1500, verdict: 'would_hurt',
  cushionBefore: 1585, cushionAfter: -185, cushionTargetLow: 6000, cushionTargetHigh: 12000, monthsOfEssentialsAfter: 0,
  goalDelayMonths: null, headline: 'It would use all of your cushion.', reasons: [], pathsToYes: [], ruleIds: [],
};

describe('afford questions', () => {
  it('words the hand-off and each way forward so the Luca router can answer it', () => {
    expect(affordQuestion('New laptop', 1500)).toBe('Can I afford a new laptop for $1,500?');
    expect(pathQuestion({ kind: 'cheaper_option', price: 900 }, 'New laptop')).toBe('Can I afford a new laptop for $900?');
    expect(pathQuestion({ kind: 'save_monthly', monthlyAmount: 150, months: 12 }, 'New laptop')).toBe('What if I save $150 a month for the new laptop?');
    expect(pathQuestion({ kind: 'free_up', monthlyAmount: 52, category: null }, 'New laptop')).toBe('How can I free up $52 a month?');
  });

  it('follow-ups: the ways forward, then a cheaper version when none was offered; at most 3', () => {
    const r: AffordResult = { ...base, pathsToYes: [{ kind: 'free_up', monthlyAmount: 52, category: null }] };
    expect(affordFollowUps(r)).toEqual(['How can I free up $52 a month?', 'Can I afford a new laptop for $900?']);
    expect(affordFollowUps({ ...base, verdict: 'comfortable' })).toEqual([]);
  });
});
