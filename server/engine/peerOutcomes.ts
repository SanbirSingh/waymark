// Peer outcome curves for a Strategy Pulse row. COLD START: these are synthetic example curves
// (isExample: true), generated deterministically from the pulse id and kept consistent with the
// row's own numbers (triedCount, completedCount, durationMonths). Replace with real outcome data
// once enough users have tried each strategy.
//
// Model (reviewable):
// - finishRate = completedCount / triedCount.
// - Finishers finish around durationMonths (D): months D-2..D+3 with most mass at D, so the median is D.
//   Their progress grows linearly to 100% at their finish month.
// - Non-finishers stop early (month 1..D, peaking at month 2) after progressing at 80–95% of plan pace,
//   and their progress then stays flat (money already saved/paid stays), capped below 100%.
// - Curves run over months 0..D+3 and describe EVERYONE who tried, so when fewer than half finished,
//   the median curve honestly plateaus below 1.
import type { PulseStrategy, StrategyTemplateId } from '../../shared/types.ts';
import type { BandPoint, PeerOutcomes, SeriesPoint } from '../../shared/insights.ts';
import { clamp, round, safeDiv } from './format.ts';

/** Months shown after the planned duration, so late finishers are visible. */
export const PEER_TAIL_MONTHS = 3;
const FINISH_OFFSETS = [-2, -1, 0, 1, 2, 3] as const;
const FINISH_WEIGHTS = [0.06, 0.18, 0.4, 0.18, 0.1, 0.08] as const;
const FINISH_JITTER = 0.2;
const DROP_WEIGHTS_EARLY = [0.22, 0.3, 0.22] as const; // months 1, 2, 3
const DROP_TAIL_SHARE = 0.26;                           // months 4..D, halving each month
const DROP_JITTER = 0.25;
const MAX_NON_FINISHER_PROGRESS = 0.95;
const DIGITS = 3;

// ---------------------------------------------------------------------------
// Seeded randomness (local copy: the engine must not import from server/db)
// ---------------------------------------------------------------------------

function hashSeed(key: string): number {
  let h = 1779033703 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** mulberry32: uniform floats in [0, 1). */
function seededRandom(key: string): () => number {
  let state = hashSeed(key);
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jitter(value: number, pct: number, next: () => number): number {
  return value * (1 + (next() * 2 - 1) * pct);
}

// ---------------------------------------------------------------------------
// Distributions
// ---------------------------------------------------------------------------

/** Discrete distribution: month → probability (sums to 1). */
type MonthDist = Map<number, number>;

function normalize(dist: MonthDist): MonthDist {
  const total = [...dist.values()].reduce((a, b) => a + b, 0);
  const out: MonthDist = new Map();
  for (const [m, w] of dist) out.set(m, safeDiv(w, total));
  return out;
}

function finishDistribution(duration: number, next: () => number): MonthDist {
  const dist: MonthDist = new Map();
  FINISH_OFFSETS.forEach((offset, i) => {
    const month = Math.max(1, duration + offset);
    const w = jitter(FINISH_WEIGHTS[i] ?? 0, FINISH_JITTER, next);
    dist.set(month, (dist.get(month) ?? 0) + w);
  });
  return normalize(dist);
}

function dropDistribution(duration: number, next: () => number): MonthDist {
  const last = Math.max(1, duration);
  const dist: MonthDist = new Map();
  let tail = DROP_TAIL_SHARE / 2;
  for (let k = 1; k <= last; k++) {
    const base = k <= DROP_WEIGHTS_EARLY.length ? (DROP_WEIGHTS_EARLY[k - 1] ?? 0) : tail;
    if (k > DROP_WEIGHTS_EARLY.length) tail /= 2;
    dist.set(k, jitter(base, DROP_JITTER, next));
  }
  return normalize(dist);
}

function medianMonth(dist: MonthDist): number | null {
  let cum = 0;
  for (const m of [...dist.keys()].sort((a, b) => a - b)) {
    cum += dist.get(m) ?? 0;
    if (cum >= 0.5 - 1e-9) return m;
  }
  return null;
}

function modeMonth(dist: MonthDist): number | null {
  let best: [number, number] | null = null;
  for (const [m, w] of [...dist.entries()].sort((a, b) => a[0] - b[0])) {
    if (!best || w > best[1]) best = [m, w];
  }
  return best ? best[0] : null;
}

interface Weighted {
  value: number;
  weight: number;
}

/** Lower weighted quantile: smallest value whose cumulative weight reaches q. Monotone in the inputs. */
function weightedQuantile(items: Weighted[], q: number): number {
  const sorted = items.filter((i) => i.weight > 0).sort((a, b) => a.value - b.value);
  const total = sorted.reduce((s, i) => s + i.weight, 0);
  if (total <= 0) return 0;
  let cum = 0;
  for (const item of sorted) {
    cum += item.weight;
    if (cum >= q * total - 1e-12) return item.value;
  }
  return sorted[sorted.length - 1]?.value ?? 0;
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

function monthsPhrase(n: number): string {
  return n === 1 ? '1 month' : `${n} months`;
}

export function whatFinishersDid(template: StrategyTemplateId, durationMonths: number): string[] {
  const d = Math.max(1, Math.round(durationMonths));
  switch (template) {
    case 'auto_transfer_payday':
      return ['Automated it on payday', "Picked an amount they didn't miss", `Left it running for ${monthsPhrase(d)}`];
    case 'category_cap':
      return [d === 1 ? 'Kept the cap for the full month' : `Kept the cap for ${d} months in a row`, 'Checked in weekly', 'Moved what was left to savings'];
    case 'debt_avalanche':
      return ['Put the extra payment on auto-pay', 'Kept minimums on everything else', 'Stopped adding new charges'];
    case 'starter_buffer':
      return ['Used a separate savings account', 'Automated it on payday', "Didn't dip in for small extras"];
    case 'move_idle_cash':
      return ['Kept one month of bills in chequing', 'Moved the rest the same day', 'Checked chequing once a month'];
    case 'fhsa_contribution':
      return ['Automated the monthly contribution', 'Opened the FHSA early to start room', 'Kept it apart from the cushion'];
    case 'round_up':
      return ['Turned round-ups on and left them', 'Added a small top-up on payday', 'Swept round-ups to savings weekly'];
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function peerOutcomes(pulse: PulseStrategy): PeerOutcomes {
  const next = seededRandom(`peers:${pulse.id}`);
  const tried = Number.isFinite(pulse.triedCount) ? Math.max(0, Math.round(pulse.triedCount)) : 0;
  const completed = Number.isFinite(pulse.completedCount) ? Math.max(0, Math.round(pulse.completedCount)) : 0;
  const finishRate = clamp(safeDiv(Math.min(completed, tried), tried), 0, 1);
  const duration = Number.isFinite(pulse.durationMonths) ? Math.max(1, Math.round(pulse.durationMonths)) : 1;
  const horizon = duration + PEER_TAIL_MONTHS;

  const finish = finishDistribution(duration, next);
  const drop = dropDistribution(duration, next);
  const pace = new Map<number, number>([...drop.keys()].map((k) => [k, 0.8 + next() * 0.15]));

  const progressMedian: SeriesPoint[] = [];
  const progressBand: BandPoint[] = [];
  const finishedByMonth: SeriesPoint[] = [];
  for (let m = 0; m <= horizon; m++) {
    const people: Weighted[] = [];
    let finishedShare = 0;
    for (const [t, w] of finish) {
      people.push({ value: Math.min(1, m / t), weight: finishRate * w });
      if (t <= m) finishedShare += w;
    }
    for (const [k, w] of drop) {
      const value = Math.min(MAX_NON_FINISHER_PROGRESS, (Math.min(m, k) * (pace.get(k) ?? 0.8)) / duration);
      people.push({ value, weight: (1 - finishRate) * w });
    }
    progressMedian.push({ month: m, value: round(clamp(weightedQuantile(people, 0.5), 0, 1), DIGITS) });
    progressBand.push({
      month: m,
      low: round(clamp(weightedQuantile(people, 0.25), 0, 1), DIGITS),
      high: round(clamp(weightedQuantile(people, 0.75), 0, 1), DIGITS),
    });
    finishedByMonth.push({ month: m, value: round(clamp(finishRate * finishedShare, 0, finishRate), DIGITS) });
  }
  // The finisher distribution ends inside the horizon, so the last point is exactly the finish rate.
  const lastFinished = finishedByMonth[finishedByMonth.length - 1];
  if (lastFinished) lastFinished.value = round(finishRate, DIGITS);

  return {
    isExample: true,
    sampleSize: tried,
    finishRate: round(finishRate, DIGITS),
    medianMonthsToFinish: finishRate > 0 ? medianMonth(finish) : null,
    typicalDropOffMonth: finishRate < 1 ? modeMonth(drop) : null,
    progressMedian,
    progressBand,
    finishedByMonth,
    whatFinishersDid: whatFinishersDid(pulse.template, duration),
  };
}
