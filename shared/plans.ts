// Goal plans: build a plan with Scout, then track it (progress, habit-based prediction, monthly check-ins, final review).
// The engine builds options and predictions; Scout parses what you say and frames the reply.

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

export interface PlanOption {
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
  goal: PlanGoalDraft | null;         // null = Scout still needs the amount or what it's for
  constraints: PlanConstraints;
  options: PlanOption[];              // 0–4 (0 while the goal is incomplete; a "Use savings" option may lead 3 monthly ones)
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
