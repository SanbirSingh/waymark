import { describe, expect, it } from 'vitest';
import { estimateEssentials } from './essentials.ts';

describe('estimateEssentials', () => {
  it('starts renters at about 55% of take-home, rounded to $50', () => {
    expect(estimateEssentials(4200, 'rent', 0)).toBe(2300);
  });
  it('is lower for people living with family and higher with dependents (capped)', () => {
    expect(estimateEssentials(4000, 'with_family', 0)).toBe(1600);
    expect(estimateEssentials(4000, 'rent', 2)).toBe(2600);
    expect(estimateEssentials(4000, 'rent', 9)).toBe(2800);
  });
  it('returns 0 for missing or invalid income', () => {
    expect(estimateEssentials(0, 'rent', 0)).toBe(0);
    expect(estimateEssentials(Number.NaN, 'rent', 0)).toBe(0);
  });
});
