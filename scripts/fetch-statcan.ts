// Fetches Canadian economic data (Statistics Canada WDS + Bank of Canada Valet)
// and writes JSON into data/statcan/. Run: node scripts/fetch-statcan.ts
// Zero dependencies; erasable TypeScript syntax only (Node 24+).
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WDS = 'https://www150.statcan.gc.ca/t1/wds/rest/';
const VALET = 'https://www.bankofcanada.ca/valet/observations/';
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'statcan');

type Frequency = 'monthly' | 'quarterly' | 'daily';
type Unit = 'index (2002=100)' | 'percent' | 'dollars';
interface Observation { refPeriod: string; value: number }
interface Indicator {
  key: string;
  label: string;
  source: 'Statistics Canada' | 'Bank of Canada';
  tableId: string;
  vectorId: string | null;
  unit: Unit;
  frequency: Frequency;
  observations: Observation[];
}
interface AgeBandBase { ageBand: string; minAge: number; maxAge: number }
interface BenchmarkBand extends AgeBandBase {
  medianNetWorth: number | null;
  medianAssets: number | null;
  medianDebts: number | null;
  pctWithDebt: number | null;
  extra: Record<string, number>;
}
interface IncomeBand extends AgeBandBase { value: number }

// ---------- helpers ----------
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

async function postWds(endpoint: string, body: unknown): Promise<unknown[]> {
  let res: Response | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) { // retry transient failures / rate limits
    try {
      res = await fetch(WDS + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) break;
    } catch (e) {
      if (attempt === 3) throw e;
    }
    await new Promise((r) => setTimeout(r, 500 * attempt));
  }
  if (!res || !res.ok) throw new Error(`WDS ${endpoint} HTTP ${res?.status ?? 'error'}`);
  const json: unknown = await res.json();
  if (!Array.isArray(json)) throw new Error(`WDS ${endpoint}: unexpected response`);
  return json;
}

async function getValet(series: string, recent: number): Promise<Observation[]> {
  const res = await fetch(`${VALET}${series}/json?recent=${recent}`);
  if (!res.ok) throw new Error(`Valet ${series} HTTP ${res.status}`);
  const json: unknown = await res.json();
  if (!isRecord(json) || !Array.isArray(json.observations)) throw new Error(`Valet ${series}: unexpected response`);
  const out: Observation[] = [];
  for (const o of json.observations) {
    if (!isRecord(o) || typeof o.d !== 'string') continue;
    const cell = o[series];
    const raw = isRecord(cell) ? cell.v : undefined;
    const value = typeof raw === 'string' ? Number(raw) : NaN;
    if (Number.isFinite(value)) out.push({ refPeriod: o.d, value });
  }
  return out.sort((a, b) => a.refPeriod.localeCompare(b.refPeriod));
}

// Resolve table coordinate -> vectorId (verifies the coordinate exists).
async function resolveVector(productId: number, coordinate: string): Promise<number> {
  const r = await postWds('getSeriesInfoFromCubePidCoord', [{ productId, coordinate }]);
  const first = r[0];
  if (isRecord(first) && first.status === 'SUCCESS' && isRecord(first.object) && typeof first.object.vectorId === 'number') {
    return first.object.vectorId;
  }
  throw new Error(`No vector for ${productId} ${coordinate}`);
}

// Latest N periods for a vector; applies the scalar factor (10^code) to values.
async function vectorData(vectorId: number, latestN: number): Promise<Observation[]> {
  // Over-fetch: recent periods can be unpublished (null); we keep the latest N non-null points.
  const r = await postWds('getDataFromVectorsAndLatestNPeriods', [{ vectorId, latestN: latestN + 12 }]);
  const first = r[0];
  if (!isRecord(first) || first.status !== 'SUCCESS' || !isRecord(first.object) || !Array.isArray(first.object.vectorDataPoint)) {
    throw new Error(`No data for v${vectorId}`);
  }
  const out: Observation[] = [];
  for (const p of first.object.vectorDataPoint) {
    if (!isRecord(p) || typeof p.refPer !== 'string' || (typeof p.value !== 'number' && typeof p.value !== 'string') || p.value === '') continue;
    const scalar = typeof p.scalarFactorCode === 'number' ? p.scalarFactorCode : 0;
    const value = Number(p.value) * 10 ** scalar;
    if (Number.isFinite(value)) out.push({ refPeriod: p.refPer, value });
  }
  return out.sort((a, b) => a.refPeriod.localeCompare(b.refPeriod)).slice(-latestN);
}

const pad = (c: string, dims: number): string => {
  const parts = c.split('.');
  while (parts.length < dims) parts.push('0');
  return parts.join('.');
};

// Month key of a date string; keep the last observation per month (for weekly/event series).
function lastPerMonth(obs: Observation[]): Observation[] {
  const m = new Map<string, Observation>();
  for (const o of obs) m.set(o.refPeriod.slice(0, 7), o);
  return [...m.values()];
}

// Step-function series (changes only) -> value in effect on the 1st of each of the last n months.
function monthlyFromChanges(changes: Observation[], n: number, now: Date): Observation[] {
  const out: Observation[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const iso = d.toISOString().slice(0, 10);
    const inEffect = changes.filter((c) => c.refPeriod <= iso).at(-1);
    if (inEffect) out.push({ refPeriod: iso, value: inEffect.value });
  }
  return out;
}

// ---------- indicator definitions ----------
interface WdsSpec {
  key: string; label: string; tableId: string; productId: number; coordinate: string;
  unit: Unit; frequency: Frequency; latestN: number;
}
const CPI = '18-10-0004-01'; // CPI monthly, NSA. Geography member 2 = Canada. Coordinate: geo.product
const WDS_SPECS: WdsSpec[] = [
  { key: 'cpi_all', label: 'CPI all-items, Canada', tableId: CPI, productId: 18100004, coordinate: '2.2', unit: 'index (2002=100)', frequency: 'monthly', latestN: 25 }, // Canada; All-items (v41690973)
  { key: 'cpi_food_stores', label: 'CPI food purchased from stores, Canada', tableId: CPI, productId: 18100004, coordinate: '2.4', unit: 'index (2002=100)', frequency: 'monthly', latestN: 25 }, // v41690975
  { key: 'cpi_restaurants', label: 'CPI food purchased from restaurants, Canada', tableId: CPI, productId: 18100004, coordinate: '2.75', unit: 'index (2002=100)', frequency: 'monthly', latestN: 25 }, // v41691046
  { key: 'cpi_shelter', label: 'CPI shelter, Canada', tableId: CPI, productId: 18100004, coordinate: '2.79', unit: 'index (2002=100)', frequency: 'monthly', latestN: 25 }, // v41691050
  { key: 'cpi_rent', label: 'CPI rent, Canada', tableId: CPI, productId: 18100004, coordinate: '2.81', unit: 'index (2002=100)', frequency: 'monthly', latestN: 25 }, // member "Rent" (v41691052)
  { key: 'cpi_gasoline', label: 'CPI gasoline, Canada', tableId: CPI, productId: 18100004, coordinate: '2.184', unit: 'index (2002=100)', frequency: 'monthly', latestN: 25 }, // v41691136
  { key: 'cpi_transportation', label: 'CPI transportation, Canada', tableId: CPI, productId: 18100004, coordinate: '2.176', unit: 'index (2002=100)', frequency: 'monthly', latestN: 25 }, // v41691128
  // 14-10-0287-01 LFS SA: Canada; Unemployment rate; Total - Gender; 15 years and over; Estimate; Seasonally adjusted (v2062815)
  { key: 'unemployment_rate', label: 'Unemployment rate, Canada, 15+, seasonally adjusted', tableId: '14-10-0287-01', productId: 14100287, coordinate: '1.7.1.1.1.1', unit: 'percent', frequency: 'monthly', latestN: 13 },
  // 36-10-0112-01 Households current/capital accounts: Canada; Seasonally adjusted at annual rates; Household saving rate (v62305984)
  { key: 'household_saving_rate', label: 'Household saving rate, Canada (SAAR)', tableId: '36-10-0112-01', productId: 36100112, coordinate: '1.1.33', unit: 'percent', frequency: 'quarterly', latestN: 8 },
  // 14-10-0223-01 SEPH SA: Canada; Average weekly earnings incl. overtime, all employees; Industrial aggregate excl. unclassified (v79311153; the 'incl.' vector 1544290282 is all-null)
  { key: 'avg_weekly_earnings', label: 'Average weekly earnings incl. overtime, all employees, Canada (SA)', tableId: '14-10-0223-01', productId: 14100223, coordinate: '1.2.2', unit: 'dollars', frequency: 'monthly', latestN: 13 },
];

async function fetchWds(spec: WdsSpec): Promise<Indicator> {
  const vid = await resolveVector(spec.productId, pad(spec.coordinate, 10));
  const observations = await vectorData(vid, spec.latestN);
  return { key: spec.key, label: spec.label, source: 'Statistics Canada', tableId: spec.tableId, vectorId: `v${vid}`, unit: spec.unit, frequency: spec.frequency, observations };
}

async function fetchPolicyRate(): Promise<Indicator> {
  // B114039 = Target for the overnight rate; it only lists dates on which the target changed.
  const changes = await getValet('B114039', 60);
  const observations = monthlyFromChanges(changes, 13, new Date());
  return { key: 'boc_policy_rate', label: 'Bank of Canada target for the overnight rate (value in effect on 1st of month)', source: 'Bank of Canada', tableId: 'B114039', vectorId: null, unit: 'percent', frequency: 'monthly', observations };
}

async function fetchMortgageRate(): Promise<Indicator> {
  // V80691335 = Conventional mortgage, 5-year (chartered banks posted rate), weekly; sampled as last weekly obs per month.
  const weekly = await getValet('V80691335', 80);
  const observations = lastPerMonth(weekly).slice(-13);
  return { key: 'mortgage_5yr_rate', label: '5-year conventional mortgage rate, chartered banks (posted; last weekly obs per month)', source: 'Bank of Canada', tableId: 'V80691335', vectorId: null, unit: 'percent', frequency: 'monthly', observations };
}

// ---------- benchmarks (SFS 11-10-0016-01) ----------
// Dims: geo(1=Canada) . assets/debts item . age . family type(1=families + unattached persons) . statistic . CI(1=estimate)
// Statistics: 4 = % holding, 5 = median for those holding.
const SFS_BANDS: { member: number; ageBand: string; minAge: number; maxAge: number }[] = [
  { member: 3, ageBand: 'Under 35 years', minAge: 15, maxAge: 34 },
  { member: 4, ageBand: '35 to 44 years', minAge: 35, maxAge: 44 },
  { member: 5, ageBand: '45 to 54 years', minAge: 45, maxAge: 54 },
  { member: 6, ageBand: '55 to 64 years', minAge: 55, maxAge: 64 },
  { member: 7, ageBand: '65 years and older', minAge: 65, maxAge: 120 }, // open-ended; 120 is a sentinel
];
const SFS_NET_WORTH = 27, SFS_ASSETS = 1, SFS_DEBT = 18;
const SFS_EXTRA: { label: string; item: number }[] = [
  { label: 'TFSA', item: 10 },
  { label: 'RRSP/RRIF/LIRA and other', item: 3 },
  { label: 'Employer pension plan', item: 4 },
  { label: 'Deposits in financial institutions', item: 6 },
  { label: 'Principal residence', item: 13 },
  { label: 'Mortgage on principal residence', item: 20 },
  { label: 'Line of credit', item: 22 },
  { label: 'Credit card and installment debt', item: 23 },
  { label: 'Student loans', item: 24 },
  { label: 'Vehicle loans', item: 25 },
];

async function sfsValue(item: number, age: number, stat: number): Promise<{ value: number | null; year: number | null }> {
  try {
    const vid = await resolveVector(11100016, `1.${item}.${age}.1.${stat}.1.0.0.0.0`);
    const obs = await vectorData(vid, 1);
    const o = obs[0];
    return o ? { value: o.value, year: Number(o.refPeriod.slice(0, 4)) } : { value: null, year: null };
  } catch {
    return { value: null, year: null }; // suppressed / not published for this cell
  }
}

async function fetchBenchmarks(fetchedAt: string): Promise<unknown> {
  let refYear = 0;
  const ageBands: BenchmarkBand[] = [];
  for (const b of SFS_BANDS) {
    const [nw, assets, debts, pctDebt] = await Promise.all([
      sfsValue(SFS_NET_WORTH, b.member, 5), sfsValue(SFS_ASSETS, b.member, 5),
      sfsValue(SFS_DEBT, b.member, 5), sfsValue(SFS_DEBT, b.member, 4),
    ]);
    const extra: Record<string, number> = {};
    for (const e of SFS_EXTRA) {
      const [med, pct] = await Promise.all([sfsValue(e.item, b.member, 5), sfsValue(e.item, b.member, 4)]);
      if (med.value !== null) extra[`${e.label} - median value (holders)`] = med.value;
      if (pct.value !== null) extra[`${e.label} - % holding`] = pct.value;
    }
    refYear = Math.max(refYear, nw.year ?? 0);
    ageBands.push({ ageBand: b.ageBand, minAge: b.minAge, maxAge: b.maxAge, medianNetWorth: nw.value, medianAssets: assets.value, medianDebts: debts.value, pctWithDebt: pctDebt.value, extra });
  }
  if (ageBands.every((b) => b.medianNetWorth === null)) throw new Error('SFS: no net worth data');

  // Individual income by age (11-10-0239-01): Canada; age; Total - Gender; Total income; Median income (excluding zeros)
  let income: unknown = null;
  try {
    const INC = [
      { member: 2, ageBand: '15 to 24 years', minAge: 15, maxAge: 24 },
      { member: 4, ageBand: '25 to 34 years', minAge: 25, maxAge: 34 },
      { member: 5, ageBand: '35 to 44 years', minAge: 35, maxAge: 44 },
      { member: 6, ageBand: '45 to 54 years', minAge: 45, maxAge: 54 },
      { member: 7, ageBand: '55 to 64 years', minAge: 55, maxAge: 64 },
      { member: 8, ageBand: '65 years and over', minAge: 65, maxAge: 120 },
    ];
    const bands: IncomeBand[] = [];
    let year = 0;
    for (const b of INC) {
      const vid = await resolveVector(11100239, pad(`1.${b.member}.1.1.5`, 10));
      const o = (await vectorData(vid, 1))[0];
      if (!o) continue;
      year = Math.max(year, Number(o.refPeriod.slice(0, 4)));
      bands.push({ ageBand: b.ageBand, minAge: b.minAge, maxAge: b.maxAge, value: o.value });
    }
    if (bands.length > 0) income = { tableId: '11-10-0239-01', refYear: year, measure: 'median total income (individuals, excluding zeros)', ageBands: bands };
  } catch (e) {
    console.error(`income: FAILED ${String(e)}`);
  }
  return { fetchedAt, source: 'Statistics Canada', tableId: '11-10-0016-01', refYear, ageBands, income };
}

// ---------- main ----------
async function main(): Promise<void> {
  const fetchedAt = new Date().toISOString();
  await mkdir(OUT_DIR, { recursive: true });
  const jobs: { key: string; run: () => Promise<Indicator> }[] = [
    ...WDS_SPECS.map((s) => ({ key: s.key, run: () => fetchWds(s) })),
    { key: 'boc_policy_rate', run: fetchPolicyRate },
    { key: 'mortgage_5yr_rate', run: fetchMortgageRate },
  ];
  const indicators: Indicator[] = [];
  let failures = 0;
  for (const j of jobs) {
    try {
      const ind = await j.run();
      const last = ind.observations.at(-1);
      if (!last) throw new Error('no observations');
      indicators.push(ind);
      console.log(`${ind.key.padEnd(22)} n=${String(ind.observations.length).padStart(2)} latest=${last.refPeriod} value=${last.value}`);
    } catch (e) {
      failures++;
      console.error(`${j.key.padEnd(22)} FAILED: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await writeFile(join(OUT_DIR, 'indicators.json'), JSON.stringify({ fetchedAt, indicators }, null, 2) + '\n');

  try {
    const bench = await fetchBenchmarks(fetchedAt);
    await writeFile(join(OUT_DIR, 'benchmarks-by-age.json'), JSON.stringify(bench, null, 2) + '\n');
    console.log('benchmarks-by-age      written');
  } catch (e) {
    failures++;
    console.error(`benchmarks-by-age      FAILED: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (failures > 0) process.exitCode = 1;
}

await main();
