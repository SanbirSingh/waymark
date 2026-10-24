// Builds the Canadian economy snapshot and age benchmarks from data/statcan/*.json.
// Inputs are untyped JSON produced by scripts/fetch-statcan.ts; every field is validated here.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgeBenchmark, EconomySnapshot, TxCategory } from '../../shared/types.ts';
import type { AgeHoldings } from './types.ts';
import type { CpiLink } from '../../shared/categories.ts';
import { cpiLinkOf } from './labels.ts';
import { shiftMonth, monthKey } from './dates.ts';
import { capitalize, formatPct, round, safeDiv } from './format.ts';

interface Observation {
  refPeriod: string;
  value: number;
}

interface Indicator {
  key: string;
  label: string;
  source: string;
  tableId: string;
  observations: Observation[]; // ascending by refPeriod
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumberOrNull(value: unknown): number | null {
  return isFiniteNumber(value) ? value : null;
}

function parseObservations(raw: unknown): Observation[] {
  if (!Array.isArray(raw)) return [];
  const out: Observation[] = [];
  for (const item of raw) {
    if (isRecord(item) && isIsoDate(item.refPeriod) && isFiniteNumber(item.value)) {
      out.push({ refPeriod: item.refPeriod, value: item.value });
    }
  }
  return out.sort((a, b) => a.refPeriod.localeCompare(b.refPeriod));
}

function parseIndicator(raw: unknown): Indicator | null {
  if (!isRecord(raw) || typeof raw.key !== 'string') return null;
  const observations = parseObservations(raw.observations);
  if (observations.length === 0) return null;
  return {
    key: raw.key,
    label: asString(raw.label, raw.key),
    source: asString(raw.source, 'Statistics Canada'),
    tableId: asString(raw.tableId),
    observations,
  };
}

function latest(ind: Indicator | undefined): Observation | null {
  return ind?.observations[ind.observations.length - 1] ?? null;
}

/** Observation in the same calendar month 12 months before the latest one, if present. */
function yearEarlier(ind: Indicator | undefined): Observation | null {
  const last = latest(ind);
  if (!ind || !last) return null;
  const target = shiftMonth(monthKey(last.refPeriod), -12);
  return ind.observations.find((o) => monthKey(o.refPeriod) === target) ?? null;
}

/** YoY % = (latest / value 12 months earlier − 1) × 100, rounded to 1 decimal. */
export function yoyPct(ind: Indicator | undefined): number | null {
  const last = latest(ind);
  const prev = yearEarlier(ind);
  if (!last || !prev || prev.value === 0) return null;
  return round((safeDiv(last.value, prev.value) - 1) * 100, 1);
}

function changePoints(ind: Indicator | undefined): number | null {
  const last = latest(ind);
  const prev = yearEarlier(ind);
  if (!last || !prev) return null;
  return round(last.value - prev.value, 1);
}

function latestValue(ind: Indicator | undefined): number | null {
  return latest(ind)?.value ?? null;
}

export function buildEconomySnapshot(indicatorsJson: unknown): EconomySnapshot | null {
  if (!isRecord(indicatorsJson) || !Array.isArray(indicatorsJson.indicators)) return null;
  const byKey = new Map<string, Indicator>();
  for (const raw of indicatorsJson.indicators) {
    const ind = parseIndicator(raw);
    if (ind) byKey.set(ind.key, ind);
  }
  if (byKey.size === 0) return null;

  const get = (key: string): Indicator | undefined => byKey.get(key);
  const inflationYoY = yoyPct(get('cpi_all'));
  const wageGrowthYoY = yoyPct(get('avg_weekly_earnings'));
  const latestPeriods = [...byKey.values()].map((i) => latest(i)?.refPeriod ?? '').sort();
  const asOf = latest(get('cpi_all'))?.refPeriod ?? latestPeriods[latestPeriods.length - 1] ?? '';

  return {
    asOf,
    inflationYoY,
    foodStoresYoY: yoyPct(get('cpi_food_stores')),
    restaurantsYoY: yoyPct(get('cpi_restaurants')),
    shelterYoY: yoyPct(get('cpi_shelter')),
    rentYoY: yoyPct(get('cpi_rent')),
    gasolineYoY: yoyPct(get('cpi_gasoline')),
    transportationYoY: yoyPct(get('cpi_transportation')),
    unemploymentRate: latestValue(get('unemployment_rate')),
    unemploymentChange12m: changePoints(get('unemployment_rate')),
    wageGrowthYoY,
    realWageGrowthYoY: wageGrowthYoY !== null && inflationYoY !== null ? round(wageGrowthYoY - inflationYoY, 1) : null,
    householdSavingRate: latestValue(get('household_saving_rate')),
    policyRate: latestValue(get('boc_policy_rate')),
    mortgage5yrRate: latestValue(get('mortgage_5yr_rate')),
    sources: [...byKey.values()].map((i) => ({
      key: i.key, label: i.label, source: i.source, tableId: i.tableId, refPeriod: latest(i)?.refPeriod ?? '',
    })),
  };
}

// ---------------------------------------------------------------------------
// Age benchmarks
// ---------------------------------------------------------------------------

interface IncomeBand {
  minAge: number;
  maxAge: number;
  value: number;
}

function parseIncomeBands(raw: unknown): IncomeBand[] {
  if (!isRecord(raw) || !Array.isArray(raw.ageBands)) return [];
  const out: IncomeBand[] = [];
  for (const b of raw.ageBands) {
    if (isRecord(b) && isFiniteNumber(b.minAge) && isFiniteNumber(b.maxAge) && isFiniteNumber(b.value)) {
      out.push({ minAge: b.minAge, maxAge: b.maxAge, value: b.value });
    }
  }
  return out;
}

/**
 * Income bands are finer than net-worth bands ("Under 35" spans 15–24 and 25–34). We use the income
 * band that contains the net-worth band's upper age, which picks working-age income for "Under 35".
 */
function incomeForBand(maxAge: number, bands: IncomeBand[]): number | null {
  return bands.find((b) => b.minAge <= maxAge && maxAge <= b.maxAge)?.value ?? null;
}

export function parseBenchmarks(benchmarksJson: unknown): AgeBenchmark[] {
  if (!isRecord(benchmarksJson) || !Array.isArray(benchmarksJson.ageBands)) return [];
  const refYear = isFiniteNumber(benchmarksJson.refYear) ? benchmarksJson.refYear : 0;
  const incomeBands = parseIncomeBands(benchmarksJson.income);
  const out: AgeBenchmark[] = [];
  for (const b of benchmarksJson.ageBands) {
    if (!isRecord(b) || typeof b.ageBand !== 'string' || !isFiniteNumber(b.minAge) || !isFiniteNumber(b.maxAge)) continue;
    out.push({
      ageBand: b.ageBand,
      minAge: b.minAge,
      maxAge: b.maxAge,
      medianNetWorth: asNumberOrNull(b.medianNetWorth),
      medianAssets: asNumberOrNull(b.medianAssets),
      medianDebts: asNumberOrNull(b.medianDebts),
      pctWithDebt: asNumberOrNull(b.pctWithDebt),
      medianIncome: incomeForBand(b.maxAge, incomeBands),
      refYear,
    });
  }
  return out.sort((a, b) => a.minAge - b.minAge);
}

export function benchmarkForAge<T extends { minAge: number; maxAge: number }>(benchmarks: T[], age: number): T | null {
  return benchmarks.find((b) => b.minAge <= age && age <= b.maxAge) ?? null;
}

const EXTRA_KEYS = {
  deposits: 'Deposits in financial institutions - median value (holders)',
  tfsa: 'TFSA - median value (holders)',
  tfsaPct: 'TFSA - % holding',
  consumerDebtPct: 'Credit card and installment debt - % holding',
} as const;

function extraValue(extra: unknown, key: string): number | null {
  return isRecord(extra) ? asNumberOrNull(extra[key]) : null;
}

/** Holdings medians from the `extra` block of benchmarks-by-age.json. */
export function parseHoldings(benchmarksJson: unknown): AgeHoldings[] {
  if (!isRecord(benchmarksJson) || !Array.isArray(benchmarksJson.ageBands)) return [];
  const refYear = isFiniteNumber(benchmarksJson.refYear) ? benchmarksJson.refYear : 0;
  const out: AgeHoldings[] = [];
  for (const b of benchmarksJson.ageBands) {
    if (!isRecord(b) || typeof b.ageBand !== 'string' || !isFiniteNumber(b.minAge) || !isFiniteNumber(b.maxAge)) continue;
    out.push({
      ageBand: b.ageBand, minAge: b.minAge, maxAge: b.maxAge, refYear,
      depositsMedian: extraValue(b.extra, EXTRA_KEYS.deposits),
      tfsaMedian: extraValue(b.extra, EXTRA_KEYS.tfsa),
      tfsaPctHolding: extraValue(b.extra, EXTRA_KEYS.tfsaPct),
      consumerDebtPctHolding: extraValue(b.extra, EXTRA_KEYS.consumerDebtPct),
    });
  }
  return out.sort((a, b) => a.minAge - b.minAge);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

export interface LoadedEconomy {
  snapshot: EconomySnapshot | null;
  benchmarks: AgeBenchmark[];
  holdings: AgeHoldings[];
}

/** Reads data/statcan/*.json. Missing or invalid files give null / [] instead of throwing. */
export function loadEconomy(dir = 'data/statcan'): LoadedEconomy {
  const benchmarksJson = readJson(join(dir, 'benchmarks-by-age.json'));
  return {
    snapshot: buildEconomySnapshot(readJson(join(dir, 'indicators.json'))),
    benchmarks: parseBenchmarks(benchmarksJson),
    holdings: parseHoldings(benchmarksJson),
  };
}

// ---------------------------------------------------------------------------
// CPI ↔ spending category helpers used in sentences
// ---------------------------------------------------------------------------

export interface CategoryPrice {
  pct: number;
  label: string; // e.g. "restaurant prices"
}

export type CpiField = 'foodStoresYoY' | 'restaurantsYoY' | 'rentYoY' | 'gasolineYoY' | 'transportationYoY' | 'shelterYoY';

export type CpiComponent = Exclude<CpiLink, null>;

/** CPI component (from the category taxonomy) → snapshot field + sentence label. */
export const CPI_FIELDS: Record<CpiComponent, { field: CpiField; label: string }> = {
  food_stores: { field: 'foodStoresYoY', label: 'grocery prices' },
  restaurants: { field: 'restaurantsYoY', label: 'restaurant prices' },
  rent: { field: 'rentYoY', label: 'rents' },
  shelter: { field: 'shelterYoY', label: 'shelter costs' },
  gasoline: { field: 'gasolineYoY', label: 'gas prices' },
  transportation: { field: 'transportationYoY', label: 'transportation costs' },
};

export function cpiForCategory(economy: EconomySnapshot | null, category: TxCategory): CategoryPrice | null {
  const link = cpiLinkOf(category);
  if (!economy || link === null) return null;
  const { field, label } = CPI_FIELDS[link];
  const pct = economy[field];
  return pct === null ? null : { pct, label };
}

function rose(pct: number): string {
  return pct >= 0 ? `rose ${formatPct(pct, 1)}` : `fell ${formatPct(Math.abs(pct), 1)}`;
}

/**
 * Puts the user's own 3-month change next to the matching 12-month price change without claiming
 * how much of it is price (the periods differ). Only when spending rose far faster than prices
 * (more than 3× the annual rate, and 10%+) do we say so.
 * e.g. "Restaurant prices rose 3.1% over a year; your food delivery spending rose 43% in three months, far faster than prices."
 */
export function priceVsVolumeSentence(price: CategoryPrice, categoryLabel: string, userTrendPct: number): string {
  const head = `${capitalize(price.label)} ${rose(price.pct)} over a year`;
  const trend = Math.round(userTrendPct);
  if (trend >= 10 && trend > Math.abs(price.pct) * 3) {
    return `${head}; your ${categoryLabel} spending rose ${formatPct(trend)} in three months, far faster than prices.`;
  }
  if (trend > 0) return `${head}; your ${categoryLabel} spending rose ${formatPct(trend)} in three months.`;
  if (trend === 0) return `${head}; your ${categoryLabel} spending held steady over three months.`;
  return `${head}; your ${categoryLabel} spending fell ${formatPct(Math.abs(trend))} in three months.`;
}
