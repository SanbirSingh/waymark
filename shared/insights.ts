// Contract for strategy detail views: peer outcomes (Pulse) and personal projections (Plan).
// Series are by month offset from the start (0 = start month). Money in CAD.

import type { PulseStrategy, Strategy, StrategyProgress } from './types.ts';
import type { PulseCard } from './pulse.ts';

export interface SeriesPoint {
  month: number;
  value: number;
}

export interface BandPoint {
  month: number;
  low: number;
  high: number;
}

export interface StrategyStep {
  title: string;                 // "Auto-transfer $150 every payday"
  cadence: 'once' | 'payday' | 'weekly' | 'monthly';
}

/** How people who tried a strategy did. Synthetic + labelled until real users exist. */
export interface PeerOutcomes {
  isExample: boolean;            // true = generated example data (cold start), shown with an "Example" label
  sampleSize: number;
  finishRate: number;            // 0–1
  medianMonthsToFinish: number | null;
  typicalDropOffMonth: number | null;  // month most people who stopped did so
  // Share of target reached by month among EVERYONE who tried (finishers + those who stopped), 0–1.
  // It plateaus below 1 when finishRate < 1 — that is intentional honesty, not a bug.
  progressMedian: SeriesPoint[];
  progressBand: BandPoint[];     // 25th–75th percentile of the same
  finishedByMonth: SeriesPoint[];// cumulative share who finished, 0–1
  whatFinishersDid: string[];    // ≤ 3 short lines, e.g. "Automated it on payday"
}

/** What the plan does for THIS user, from their own numbers (deterministic engine). */
export interface Projection {
  metric: 'cushion' | 'goal' | 'debt' | 'freed_cash';
  label: string;                 // "Safety cushion", "Car loan balance", "Money freed up"
  startDate: string;             // YYYY-MM-DD
  horizonMonths: number;
  baseline: SeriesPoint[];       // current pace, no change
  withPlan: SeriesPoint[];       // following the plan fully
  withPlanLow: SeriesPoint[];    // sticking to ~70% of it
  target: number | null;
  milestones: { month: number; label: string; value: number }[];
  assumptions: string[];         // ≤ 3 short lines: "Based on your usual $242/month left over"
}

export interface FitCheck {
  verdict: 'fits' | 'stretch' | 'too_much';
  monthlyAmount: number;
  monthlyLeftOver: number;
  shareOfLeftOver: number | null; // null when left-over ≤ 0
  note: string;                  // one short line
}

// GET /api/pulse/:pulseId?userId=...
export interface PulseDetailResponse {
  pulse: PulseStrategy;
  steps: StrategyStep[];
  peers: PeerOutcomes;
  projection: Projection | null; // null without a userId
  fit: FitCheck | null;
  /** The same card the list shows (tags, conditions, personal fit + forYou). With a user, steps/projection/fit use forYou amounts. */
  card: PulseCard;
}

// GET /api/users/:id/strategies/:strategyId
export interface StrategyDetailResponse {
  strategy: Strategy;
  progress: StrategyProgress;
  steps: StrategyStep[];
  planned: SeriesPoint[];        // cumulative $ expected by month since start
  actual: SeriesPoint[];         // cumulative $ achieved (from real transactions), up to this month
  projected: SeriesPoint[];      // from this month to the end at the current pace
  finishEstimate: { date: string | null; monthsLate: number | null }; // null date = won't finish at current pace
  checkpoints: { month: number; label: string; met: boolean | null }[];
  peers: PeerOutcomes | null;    // when the strategy came from Pulse
}

// ---------------------------------------------------------------------------
// Trends: deterministic detection over monthly series. Suggestions cite one as evidence.
// ---------------------------------------------------------------------------

export type TrendSubjectKind = 'category' | 'group' | 'income' | 'spending' | 'left_over' | 'cushion';

export interface TrendSignal {
  id: string;                         // stable, e.g. 'category:food_delivery', 'group:food', 'left_over'
  subject: { kind: TrendSubjectKind; key: string; label: string };
  points: { month: string; value: number }[];   // 'YYYY-MM', oldest first, full months only, ≤ 12
  direction: 'up' | 'down' | 'flat';
  changePct: number | null;           // last 3 full months vs the 3 before
  streakMonths: number;               // consecutive months moving in `direction` (0 when flat)
  spike: { month: string; value: number; typical: number } | null;   // one-off outlier, if any
  priceChangePct: number | null;      // matching CPI year over year (category/group only)
  goodDirection: 'up' | 'down';       // e.g. income/left_over/cushion: up; spending: down
  severity: number;                   // 0–1, for ranking (size × persistence × share of income)
  headline: string;                   // deterministic, ≤ 60 chars: "Up 4 months in a row"
}

// GET /api/users/:id/trends
export interface TrendsResponse {
  asOf: string;                       // last full month, 'YYYY-MM'
  signals: TrendSignal[];             // ranked by severity
  note: { text: string; source: 'ai' | 'fallback' | 'cache' } | null;  // "Scout noticed", ≤ 2 sentences, weekly
}
