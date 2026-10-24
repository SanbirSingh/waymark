// Goal plans: build a plan with Luca, then track it (progress, habit-based prediction, monthly check-ins, final review).
// The engine builds options and predictions; Luca parses what you say and frames the reply.

import type { MoveProposal } from './accounts.ts';
import type { StrategyView } from './api.ts';
import type { TxCategory } from './categories.ts';
import type { FitCheck, Projection, SeriesPoint, StrategyStep } from './insights.ts';
import type { Goal, GoalKind, StrategyTemplateId, TrackStatus, WhyBreakdown, WhyRow } from './types.ts';

type ScoutText = { text: string; source: 'ai' | 'fallback' | 'cache' };

/** What the user said they want / don't want, accumulated over the plan chat. */
export interface PlanConstraints {
  maxMonthly: number | null;          // "no more than $200 a month"
  targetDate: string | null;          // "July is fine" → YYYY-MM-DD (overrides the goal's date)
  avoidCategories: TxCategory[];      // "I don't want to cut delivery"
  noCuts: boolean;                    // "I don't want to cut anything" → savings-only options
  preferTemplates: StrategyTemplateId[];
  noDeadline?: boolean;               // answered "No rush" to "When do you need it by?"
}

/** One strategy inside a plan option. */
export interface PlanComponent {
  template: StrategyTemplateId;
  title: string;                      // "Auto-transfer $125 every payday"
  monthlyAmount: number;              // money toward the goal per month (for caps: money freed)
  category: TxCategory | null;
  capAmount: number | null;           // category_cap only: the monthly cap
  steps: StrategyStep[];
}

/**
 * Two-phase plans (decided Oct 23, 2026): when spending is above income, a plan first frees money
 * (Step 1: close the monthly shortfall with caps), then saves toward the goal (Step 2).
 */
export interface PlanPhaseOne {
  shortfall: number;                  // monthly gap today (money out − money in), > 0
  freesPerMonth: number;              // what the Step-1 caps free per month
  components: PlanComponent[];        // the caps that do it
  closesGap: boolean;                 // freesPerMonth ≥ shortfall
  step2Monthly: number;               // toward the goal per month once Step 1 holds (≥ 0)
}

/** Money set aside each month for surprises, sized from the user's own irregular costs. */
export interface SurpriseBuffer {
  monthly: number;
  basis: string;                      // ≤ 60 chars: "Your surprises averaged $180/mo over 6 months"
  balance: number;                    // estimated buffer available now (0 at plan start)
}

/** An unplanned cost that landed after the plan started. */
export interface SurpriseEvent {
  transactionId: string | null;
  date: string;
  label: string;                      // "Car repair"
  category: TxCategory;
  amount: number;
  coveredByBuffer: number;
  uncovered: number;
}

/** One way to bend the plan instead of breaking it. */
export interface ReplanOption {
  id: string;
  kind: 'use_buffer' | 'push_date' | 'trim_category' | 'lower_target' | 'raise_monthly';
  label: string;                      // ≤ 40 chars: "Push goal 3 weeks"
  detail: string;                     // ≤ 60 chars: "New date Jul 12, same $250/mo"
  newTargetDate: string | null;
  newMonthly: number | null;
  category: TxCategory | null;        // trim_category only
  capAmount: number | null;           // trim_category only
  months: number | null;              // how long the trim lasts
  recommended: boolean;
  why: WhyBreakdown;
}

export interface PlanBend {
  surprise: SurpriseEvent;
  impact: { shortfall: number; daysLate: number | null };   // what the surprise does if nothing changes
  options: ReplanOption[];            // 2–4, one recommended
}

export interface PlanOption {
  surpriseBuffer: SurpriseBuffer | null;   // null when the user has no irregular-cost history or no left-over
  id: string;                         // stable within a draft
  phaseOne: PlanPhaseOne | null;      // null = no shortfall; the plan saves from day one
  label: 'Steady' | 'Balanced' | 'Faster' | 'Slower' | 'Custom' | 'Use savings';
  recommended: boolean;               // exactly one per response
  components: PlanComponent[];        // 1–3
  /**
   * 'Use savings' option only: a one-time guided move of the target amount from money already beyond the
   * safety cushion (accepting it creates a PLANNED move; the goal completes when the move is marked done).
   * null on every other option.
   */
  useSavings: MoveProposal | null;
  monthlyTotal: number;
  finishDate: string | null;          // null = not reached within 36 months
  meetsTargetDate: boolean | null;    // null when the goal has no date
  projection: Projection;             // metric 'goal'
  fit: FitCheck;
  why: WhyBreakdown;
}

export interface PlanGoalDraft {
  kind: GoalKind;
  label: string;
  targetAmount: number | null;
  targetDate: string | null;
}

/** Where money for the goal could come from: engine-detected, plain numbers, at most 3 per draft. */
export interface MoneyInsight {
  id: string;                         // 'subscriptions' | 'rising:<category>' | 'big:<category>'
  kind: 'subscriptions' | 'rising' | 'big_spend';
  category: TxCategory;
  title: string;                      // ≤ 40 chars: "Food delivery is up 32%"
  detail: string;                     // ≤ 60 chars: "Back to $180 a month frees $60"
  monthly: number;                    // spent per month now (3-month average)
  frees: number;                      // what acting on it frees per month
  merchants: string[];                // subscriptions only: up to 4 names
}

/** The goal next to what is possible, shown before the "how fast?" question. */
export interface PlanReality {
  target: number | null;
  targetDate: string | null;
  neededMonthly: number | null;       // what the date needs per month (null without a date or a target)
  freeNow: number;                    // monthly left-over today; negative = spending above income
  fastestMonthly: number;             // the fastest option's money to the goal per month
  fastestFinish: string | null;       // null = not within the horizon
  reachableByDate: number | null;     // what the fastest option has by the date (date + target only)
  meetsDate: boolean | null;          // does any option meet the date (null without a date)
}

/** Where the plan chat is: each step asks one thing. */
export type PlanStep = 'goal' | 'amount' | 'date' | 'pace' | 'started';

export interface PlanDraftMessage {
  role: 'user' | 'scout';
  text: string;
  createdAt: string;
}

// POST /api/users/:id/plans/draft
export interface PlanDraftRequest {
  message: string;                    // 1–500 chars
  draftId: string | null;             // null = start a new draft
}
export interface PlanDraftResponse {
  draftId: string;
  goal: PlanGoalDraft | null;         // null = Luca still needs the amount or what it's for
  constraints: PlanConstraints;
  step: PlanStep;
  options: PlanOption[];              // 0–4 (0 until the goal and its date are known; a "Use savings" option may lead 3 monthly ones)
  reality: PlanReality | null;        // set from the 'pace' step on
  insights: MoneyInsight[];           // set from the 'pace' step on, ≤ 3
  reply: ScoutText;                   // ≤ 2 sentences
  followUps: string[];                // ≤ 3, e.g. "Make it slower", "I can't cut delivery"
  messages: PlanDraftMessage[];       // whole draft conversation, oldest first
  acceptedGoalId: string | null;      // set when this turn accepted an option (open GET /goals/:goalId/plan)
}

// POST /api/users/:id/plans/draft/:draftId/accept  → GoalPlanView
export interface AcceptPlanRequest {
  optionId: string;
}

/** Prediction from the user's actual habits since the plan started (not the plan's promise). */
export interface PlanPrediction {
  likelyDate: string | null;          // null = not reachable at the current pace within 36 months
  earlyDate: string | null;
  lateDate: string | null;
  onTimeChance: 'high' | 'medium' | 'low' | null;   // null when the goal has no date
  basis: WhyRow[];                    // 2–4 rows: "Saved per month · $310 (plan $375)", "Delivery under cap · 2 of 3 months"
}

/** Monthly "how did it go" for a plan. */
export interface PlanCheckIn {
  month: string;                      // 'YYYY-MM' (full months only)
  status: TrackStatus;
  why: WhyBreakdown;
  note: ScoutText | null;             // ≤ 2 sentences, from the why facts only
  suggestAdjust: boolean;
}

/** End result when the goal is reached, its date passes, or the user stops. */
export interface PlanReview {
  outcome: 'reached' | 'reached_late' | 'missed' | 'stopped';
  finalAmount: number;
  target: number | null;
  months: number;
  daysEarlyOrLate: number | null;     // negative = early
  contributions: { title: string; amount: number; share: number }[];  // per component, share 0–1
  why: WhyBreakdown;
  note: ScoutText | null;
}

// GET /api/users/:id/goals/:goalId/plan
export interface GoalPlanView {
  buffer: SurpriseBuffer | null;
  surprises: SurpriseEvent[];         // since the plan started, newest first (≤ 5)
  bend: PlanBend | null;              // set when an unhandled surprise puts the plan behind
  goal: Goal;
  phase: 'free_up' | 'saving';        // two-phase plans start in 'free_up' until the monthly gap is closed
  phaseOne: { shortfallNow: number; shortfallAtStart: number; closed: boolean } | null;
  strategies: StrategyView[];
  current: number;
  target: number | null;
  pct: number;                        // 0–1
  status: TrackStatus;
  prediction: PlanPrediction;
  series: {
    planned: SeriesPoint[];           // cumulative $ by month since start
    actual: SeriesPoint[];
    predicted: SeriesPoint[];         // from now, at the habit-based pace
    predictedLow: SeriesPoint[];
    predictedHigh: SeriesPoint[];
  };
  checkIns: PlanCheckIn[];            // newest first
  review: PlanReview | null;
}

// GET /api/users/:id/goals   (Plan tab list)
export interface GoalSummary {
  goal: Goal;
  current: number;
  target: number | null;
  pct: number;
  status: TrackStatus;
  likelyDate: string | null;
}
export type GoalListResponse = GoalSummary[];

// POST /api/users/:id/goals/:goalId/close
export interface CloseGoalRequest {
  action: 'close' | 'extend' | 'restart';
  months?: number;                    // extend only, 1–12
}

// POST /api/users/:id/goals/:goalId/replan  → GoalPlanView (the surprise is marked handled)
export interface ReplanRequest {
  optionId: string;
}
