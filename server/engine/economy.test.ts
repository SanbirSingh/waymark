import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  benchmarkForAge, buildEconomySnapshot, cpiForCategory, loadEconomy, parseBenchmarks, parseHoldings, priceVsVolumeSentence,
} from './economy.ts';
import { makeEconomy } from './testFixtures.ts';

function monthly(key: string, values: number[], start = '2025-01'): unknown {
  const [y, m] = start.split('-').map(Number);
  return {
    key, label: key, source: 'Statistics Canada', tableId: 'x', vectorId: 'v', unit: 'u', frequency: 'monthly',
    observations: values.map((value, i) => {
      const idx = (y ?? 2025) * 12 + ((m ?? 1) - 1) + i;
      return { refPeriod: `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}-01`, value };
    }),
  };
}

// 13 months: Jan 2025 … Jan 2026, so the latest value has a same-month value 12 months earlier.
const thirteen = (first: number, last: number): number[] => [first, ...Array<number>(11).fill(first), last];

describe('buildEconomySnapshot', () => {
  it('computes YoY % from the same month a year earlier, rounded to 1 decimal', () => {
    const snap = buildEconomySnapshot({
      fetchedAt: 'x',
      indicators: [
        monthly('cpi_all', thirteen(160, 165)),
        monthly('cpi_restaurants', thirteen(200, 206.2)),
        monthly('unemployment_rate', thirteen(6.1, 6.8)),
        monthly('avg_weekly_earnings', thirteen(1300, 1352)),
        monthly('boc_policy_rate', [2.5, 2.25]),
        { key: 'household_saving_rate', observations: [{ refPeriod: '2025-04-01', value: 4.3 }, { refPeriod: '2025-07-01', value: 3.9 }] },
      ],
    });
    expect(snap).not.toBeNull();
    expect(snap?.asOf).toBe('2026-01-01');
    expect(snap?.inflationYoY).toBe(3.1);
    expect(snap?.restaurantsYoY).toBe(3.1);
    expect(snap?.unemploymentRate).toBe(6.8);
    expect(snap?.unemploymentChange12m).toBe(0.7);
    expect(snap?.wageGrowthYoY).toBe(4);
    expect(snap?.realWageGrowthYoY).toBe(0.9);
    expect(snap?.policyRate).toBe(2.25);
    expect(snap?.householdSavingRate).toBe(3.9);
    expect(snap?.rentYoY).toBeNull();
    expect(snap?.mortgage5yrRate).toBeNull();
  });

  it('returns null YoY when there is no value 12 months earlier', () => {
    const snap = buildEconomySnapshot({ indicators: [monthly('cpi_all', [160, 161, 162])] });
    expect(snap?.inflationYoY).toBeNull();
  });

  it('handles invalid input without throwing', () => {
    expect(buildEconomySnapshot(null)).toBeNull();
    expect(buildEconomySnapshot('nope')).toBeNull();
    expect(buildEconomySnapshot({ indicators: 'x' })).toBeNull();
    expect(buildEconomySnapshot({ indicators: [] })).toBeNull();
    expect(buildEconomySnapshot({ indicators: [{ key: 'cpi_all', observations: [{ refPeriod: 'bad', value: 'x' }] }] })).toBeNull();
  });

  it('sorts observations that arrive out of order', () => {
    const ind = monthly('cpi_all', thirteen(160, 165)) as { observations: unknown[] };
    ind.observations.reverse();
    expect(buildEconomySnapshot({ indicators: [ind] })?.inflationYoY).toBe(3.1);
  });
});

describe('benchmarks', () => {
  const json = {
    refYear: 2023,
    ageBands: [
      { ageBand: '35 to 44 years', minAge: 35, maxAge: 44, medianNetWorth: 409300, medianAssets: 645000, medianDebts: 190000, pctWithDebt: 84.1 },
      { ageBand: 'Under 35 years', minAge: 15, maxAge: 34, medianNetWorth: 159100, medianAssets: null, medianDebts: 80000, pctWithDebt: 78.3 },
      { ageBand: 'broken' },
    ],
    income: { ageBands: [{ minAge: 15, maxAge: 24, value: 15700 }, { minAge: 25, maxAge: 34, value: 49600 }, { minAge: 35, maxAge: 44, value: 63800 }] },
  };

  it('parses bands, skips invalid ones and maps income by upper age', () => {
    const b = parseBenchmarks(json);
    expect(b).toHaveLength(2);
    expect(b[0]?.ageBand).toBe('Under 35 years');
    expect(b[0]?.medianIncome).toBe(49600);
    expect(b[0]?.medianAssets).toBeNull();
    expect(b[1]?.medianIncome).toBe(63800);
    expect(b[1]?.refYear).toBe(2023);
  });

  it('finds the band for an age', () => {
    const b = parseBenchmarks(json);
    expect(benchmarkForAge(b, 29)?.ageBand).toBe('Under 35 years');
    expect(benchmarkForAge(b, 40)?.ageBand).toBe('35 to 44 years');
    expect(benchmarkForAge(b, 70)).toBeNull();
  });

  it('parses holdings medians from extra', () => {
    const h = parseHoldings({ refYear: 2023, ageBands: [{ ageBand: 'Under 35 years', minAge: 15, maxAge: 34, extra: {
      'Deposits in financial institutions - median value (holders)': 6000, 'TFSA - median value (holders)': 10000,
      'TFSA - % holding': 55.6, 'Credit card and installment debt - % holding': 42.1 } }, { ageBand: 'x', minAge: 35, maxAge: 44 }] });
    expect(h[0]).toEqual({ ageBand: 'Under 35 years', minAge: 15, maxAge: 34, refYear: 2023, depositsMedian: 6000, tfsaMedian: 10000, tfsaPctHolding: 55.6, consumerDebtPctHolding: 42.1 });
    expect(h[1]?.depositsMedian).toBeNull();
    expect(parseHoldings(null)).toEqual([]);
  });

  it('returns [] for invalid input and null income when missing', () => {
    expect(parseBenchmarks(null)).toEqual([]);
    expect(parseBenchmarks({ ageBands: [{ ageBand: 'x', minAge: 1, maxAge: 2 }] })[0]?.medianIncome).toBeNull();
  });
});

describe('loadEconomy', () => {
  it('returns null / [] when files are missing', () => {
    expect(loadEconomy('/nonexistent/dir')).toEqual({ snapshot: null, benchmarks: [], holdings: [] });
  });

  it.runIf(existsSync('data/statcan/indicators.json'))('reads the real StatCan files', () => {
    const { snapshot, benchmarks } = loadEconomy();
    expect(snapshot).not.toBeNull();
    expect(typeof snapshot?.asOf).toBe('string');
    for (const v of [snapshot?.inflationYoY, snapshot?.restaurantsYoY, snapshot?.unemploymentRate]) {
      if (v !== null && v !== undefined) expect(Number.isFinite(v)).toBe(true);
    }
    if (existsSync('data/statcan/benchmarks-by-age.json')) expect(benchmarks.length).toBeGreaterThan(0);
  });
});

describe('CPI helpers', () => {
  it('maps categories to CPI components', () => {
    const e = makeEconomy();
    expect(cpiForCategory(e, 'food_delivery')).toEqual({ pct: 3.1, label: 'restaurant prices' });
    expect(cpiForCategory(e, 'groceries')?.pct).toBe(4.2);
    expect(cpiForCategory(e, 'shopping')).toBeNull();
    expect(cpiForCategory(null, 'groceries')).toBeNull();
  });

  it('explains price vs volume', () => {
    const s = priceVsVolumeSentence({ pct: 3.1, label: 'restaurant prices' }, 'food delivery', 22);
    expect(s).toBe('Restaurant prices rose 3.1% over a year; your food delivery spending rose 22% in three months, far faster than prices.');
    // never claims a share of the change is price when the periods differ
    expect(priceVsVolumeSentence({ pct: 4, label: 'grocery prices' }, 'groceries', 5)).toBe('Grocery prices rose 4% over a year; your groceries spending rose 5% in three months.');
    expect(priceVsVolumeSentence({ pct: 4, label: 'grocery prices' }, 'groceries', -10)).toContain('fell 10% in three months');
  });
});
