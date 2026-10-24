import { describe, expect, it } from 'vitest';
import { guardText } from './guard.ts';

const facts = { price: 1600, cushion: 2500, months: 6, monthly: 270, rate: 0.22, months1: 1.46, note: 'saved $4,200 so far' };
const opts = { maxChars: 300 };

describe('guardText', () => {
  it('accepts formatted numbers that appear in facts', () => {
    expect(guardText('The $1,600 phone leaves you with $2,500 less. Save $270 a month for 6 months.', facts, opts).ok).toBe(true);
    expect(guardText('You have saved $4,200.', facts, opts).ok).toBe(true);
    expect(guardText('Spending is up 22%.', facts, opts).ok).toBe(true);
    expect(guardText('About 1.5 months of essentials.', facts, opts).ok).toBe(true);
    expect(guardText('That is around $1.6k.', facts, opts).ok).toBe(true);
    expect(guardText('Over six months.', facts, opts).ok).toBe(true);
  });
  it('rejects invented numbers', () => {
    expect(guardText('You will save $5,000.', facts, opts).ok).toBe(false);
    expect(guardText('That is 35% more.', facts, opts).ok).toBe(false);
    expect(guardText('Wait nine months.', facts, opts).ok).toBe(false);
    expect(guardText('Save $300 a month.', facts, opts).ok).toBe(false);
  });
  it('rejects citations, products and imperatives', () => {
    expect(guardText('According to experts, save more.', facts, opts).ok).toBe(false);
    expect(guardText('FCAC suggests 6 months.', facts, opts).ok).toBe(false);
    expect(guardText('Try XEQT for growth.', facts, opts).ok).toBe(false);
    expect(guardText("You can't afford this.", facts, opts).ok).toBe(false);
    expect(guardText('Statistics Canada says so.', facts, opts).ok).toBe(false);
  });
  it('enforces caps and allows known acronyms', () => {
    expect(guardText('x'.repeat(301), facts, opts).ok).toBe(false);
    expect(guardText('A TFSA can help.', facts, opts).ok).toBe(true);
    expect(guardText('One. Two. Three.', facts, { maxChars: 100, maxSentences: 2 }).ok).toBe(false);
    expect(guardText('', facts, opts).ok).toBe(false);
  });

  it('rejects number words missing from the facts (reviewer regressions)', () => {
    expect(guardText('Pay it off in eighteen months.', { months: 6 }, opts).ok).toBe(false);
    expect(guardText('That is about ninety dollars a week.', { weekly: 30 }, opts).ok).toBe(false);
    expect(guardText('Spending is up twenty-two percent.', { up: 2 }, opts).ok).toBe(false);
    expect(guardText('Spending is up twenty two percent.', { up: 2 }, opts).ok).toBe(false);
    expect(guardText('Thirteen weeks to go.', { weeks: 3 }, opts).ok).toBe(false);
    expect(guardText('About seventy dollars.', { x: 7 }, opts).ok).toBe(false);
    expect(guardText('About a hundred dollars.', { x: 1 }, opts).ok).toBe(false);
    expect(guardText('Nearly a million dollars.', { x: 1 }, opts).ok).toBe(false);
  });
  it('accepts number words that match the facts', () => {
    expect(guardText('Pay it off in eighteen months.', { months: 18 }, opts).ok).toBe(true);
    expect(guardText('That is about ninety dollars a week.', { weekly: 90 }, opts).ok).toBe(true);
    expect(guardText('Spending is up twenty-two percent.', { rate: 0.22 }, opts).ok).toBe(true);
    expect(guardText('Spending is up 22 percent.', { rate: 0.22 }, opts).ok).toBe(true);
    expect(guardText('About a hundred dollars.', { x: 100 }, opts).ok).toBe(true);
    expect(guardText('Fifteen hundred dollars.', { price: 1500 }, opts).ok).toBe(true);
    expect(guardText('Seventy-five thousand dollars.', { x: 75000 }, opts).ok).toBe(true);
    expect(guardText('About $1.5 million.', { x: 1_500_000 }, opts).ok).toBe(true);
    expect(guardText('About one and a half months.', { months: 1.46 }, opts).ok).toBe(true);
    expect(guardText('Less than half a month.', { months: 0.45 }, opts).ok).toBe(true);
    expect(guardText('Half of your spending.', { share: 50 }, opts).ok).toBe(true);
    expect(guardText('One thing is going well.', {}, opts).ok).toBe(true);
  });
  it('rejects number-word sequences it cannot map', () => {
    expect(guardText('Wait five six months.', { a: 5, b: 6 }, opts).ok).toBe(false);
    expect(guardText('Since nineteen ninety.', { a: 19, b: 90 }, opts).ok).toBe(false);
    expect(guardText('About one and a half months.', { months: 6 }, opts).ok).toBe(false);
  });
});
