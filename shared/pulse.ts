// Personalised Strategy Pulse: each example strategy says when it fits, and is resized to the viewer's own numbers.

import type { TxCategory } from './categories.ts';
import type {
  DebtAccountType, GoalKind, Housing, LifeStage, PayPattern, PulseStrategy, Struggle,
} from './types.ts';

/** When a strategy fits someone. Every field is optional; all present fields must hold (AND), lists match any (OR). */
export interface PulseConditions {
  lifeStages?: LifeStage[];
  goalKinds?: GoalKind[];
  struggles?: Struggle[];
  debts?: DebtAccountType[];          // has at least one of these
  categories?: TxCategory[];          // spends meaningfully on one of these (≥ $50/mo or ≥ 3% of income) or it is rising
  minLeftOver?: number;               // monthly income − spending
  maxLeftOver?: number;
  minCushionMonths?: number;
  maxCushionMonths?: number;
  payPatterns?: PayPattern[];
  housing?: Housing[];
  minAge?: number;
  maxAge?: number;
  hasDependents?: boolean;
}

/** The strategy resized to the viewer. */
export interface PulseForYou {
  title: string;                      // "Auto-transfer $40 every payday + cap delivery at $430"
  monthlyAmount: number;
  capAmount: number | null;           // category caps only
  durationMonths: number;
  outcome: string;                    // ≤ 60 chars: "$1,000 buffer by Mar 2027"
}

export interface PulseFit {
  score: number;                      // 0–1, ranking only
  reasons: string[];                  // ≤ 2 lines, ≤ 60 chars each, with the viewer's numbers
  forYou: PulseForYou | null;         // null when it can't be sized (e.g. no left-over and not a cap)
  peer: 'same_band' | 'one_step_ahead' | 'other';   // vs the viewer's age + income band
}

export interface PulseCard extends PulseStrategy {
  tags: string[];                     // 1–3 short tags: "Delivery", "Credit card", "First home"
  category?: TxCategory | null;       // the capped / affected category, if any (always sent by the server)
  conditions: PulseConditions;
  fit: PulseFit | null;               // null without a userId
}

// GET /api/pulse?userId=...   → PulseCard[] ranked by fit (best first); without userId, by completion rate
export type PulseCardListResponse = PulseCard[];
