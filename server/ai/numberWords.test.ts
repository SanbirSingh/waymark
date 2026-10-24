import { describe, expect, it } from 'vitest';
import { scanNumberWords, wordsToNumber } from './numberWords.ts';

describe('wordsToNumber', () => {
  const cases: Array<[string, number]> = [
    ['thirteen', 13], ['fourteen', 14], ['sixteen', 16], ['seventeen', 17], ['eighteen', 18], ['nineteen', 19],
    ['seventy', 70], ['eighty', 80], ['ninety', 90],
    ['twenty-two', 22], ['twenty two', 22], ['ninety-nine', 99],
    ['hundred', 100], ['a hundred', 100], ['one hundred', 100], ['two hundred and fifty', 250], ['three hundred five', 305],
    ['fifteen hundred', 1500], ['twenty-two hundred', 2200],
    ['a thousand', 1000], ['seventy-five thousand', 75_000], ['two thousand twenty-six', 2026],
    ['one hundred twenty-three thousand four hundred fifty-six', 123_456],
    ['a million', 1_000_000], ['two million', 2_000_000],
    ['half', 0.5], ['a half', 0.5], ['one and a half', 1.5], ['two and a half', 2.5], ['a quarter', 0.25],
    ['three quarters', 0.75], ['two point five', 2.5], ['zero', 0],
  ];
  for (const [phrase, value] of cases) {
    it(`"${phrase}" → ${value}`, () => expect(wordsToNumber(phrase)).toBe(value));
  }
  it('rejects ungrammatical sequences', () => {
    for (const bad of ['five six', 'nineteen ninety', 'twenty thirty', 'thousand thousand', 'hundred hundred', 'twelve three', 'zero five']) {
      expect(wordsToNumber(bad), bad).toBeNull();
    }
  });
});

describe('scanNumberWords', () => {
  it('splits separate numbers joined by "and"/"to" and ignores articles', () => {
    expect(scanNumberWords('between two and three months').map((r) => r.value)).toEqual([2, 3]);
    expect(scanNumberWords('three to six months').map((r) => r.value)).toEqual([3, 6]);
    expect(scanNumberWords('a nice day and a walk')).toEqual([]);
  });
  it('flags a lone "one" and skips multipliers that belong to digits', () => {
    expect(scanNumberWords('one thing')[0]?.loneOne).toBe(true);
    expect(scanNumberWords('1.5 million dollars')).toEqual([]);
  });
  it('does not match number words inside other words', () => {
    expect(scanNumberWords('often someone tonight')).toEqual([]);
  });
});
