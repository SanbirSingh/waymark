// Ask Scout: chat where every answer is a short line + visual blocks.
// Scout (AI) only picks which blocks to show and writes the framing; the engine computes every number.

import type { SuggestionView } from './api.ts';
import type { CategoryGroup, TxCategory } from './categories.ts';
import type { FitCheck, Projection } from './insights.ts';
import type { AffordResult, Goal, Transaction } from './types.ts';

export interface SpendingBreakdownBlock {
  type: 'spending_breakdown';
  title: string;                       // "Where your money went · Sep 2026"
  from: string;
  to: string;
  months: number;
  total: number;                       // monthly average spending
  // Spending groups only — never 'income' or 'savings' (those appear in the cashflow block).
  groups: { group: CategoryGroup; label: string; monthly: number; share: number; changePct: number | null }[];
  focus: { group: CategoryGroup; categories: { category: TxCategory; label: string; monthly: number }[] } | null;
}

export interface CategoryTrendBlock {
  type: 'category_trend';
  title: string;
  category: TxCategory | null;         // null = a whole group
  group: CategoryGroup | null;
  points: { month: string; amount: number }[];   // month = 'YYYY-MM', oldest first
  changePct: number | null;            // last 3 vs prior 3 months
  priceChangePct: number | null;       // matching CPI, year over year
}

export interface CashflowBlock {
  type: 'cashflow';
  title: string;
  points: { month: string; income: number; spend: number }[];
  avgLeftOver: number;
}

export interface ProjectionBlock {
  type: 'projection';
  title: string;
  projection: Projection;
  fit: FitCheck | null;
}

export interface AffordBlock {
  type: 'afford';
  result: AffordResult;
}

export interface GoalProgressBlock {
  type: 'goal_progress';
  goal: Goal;
  current: number;
  target: number | null;
  monthlyNeeded: number | null;
  onTrack: boolean | null;
}

export interface CompareBlock {
  type: 'compare';
  title: string;                       // "Two ways to get to $1,000"
  options: { label: string; monthlyAmount: number; monthsToTarget: number | null; fit: FitCheck }[];
}

export interface TransactionsBlock {
  type: 'transactions';
  title: string;
  total: number;
  items: Transaction[];                // ≤ 10
}

export interface EconomyBlock {
  type: 'economy';
  label: string;
  value: number;
  unit: '%' | 'pp';
  personalLink: string;
  asOf: string;
}

export interface SuggestionBlock {
  type: 'suggestion';
  suggestion: SuggestionView;          // Yes / No / Later work as on Home
}

export type ScoutBlock =
  | SpendingBreakdownBlock | CategoryTrendBlock | CashflowBlock | ProjectionBlock | AffordBlock
  | GoalProgressBlock | CompareBlock | TransactionsBlock | EconomyBlock | SuggestionBlock;

export type ScoutBlockType = ScoutBlock['type'];

export interface ScoutMessage {
  id: string;
  role: 'user' | 'scout';
  text: string;                        // user's question, or Scout's ≤ 2-sentence framing
  blocks: ScoutBlock[];                // scout only; ≤ 3
  followUps: string[];                 // scout only; ≤ 3 tappable next questions
  source: 'ai' | 'fallback' | 'cache' | null;  // null for user messages
  createdAt: string;
}

// POST /api/users/:id/scout
export interface AskScoutRequest {
  message: string;                     // ≤ 500 chars
  conversationId: string | null;       // null = continue the latest (or start one)
}
export interface AskScoutResponse {
  conversationId: string;
  question: ScoutMessage;
  answer: ScoutMessage;
}

// GET /api/users/:id/scout   (latest conversation, oldest message first)
export interface ScoutConversationResponse {
  conversationId: string | null;
  messages: ScoutMessage[];
  starters: string[];                  // 3–4 personalised starter questions for an empty chat
}

// POST /api/users/:id/scout/new   → ScoutConversationResponse (fresh, empty conversation)

// ---------------------------------------------------------------------------
// Routing: what Scout (AI call 1) may ask the engine to build. Params only — never numbers to show.
// ---------------------------------------------------------------------------

export type ScoutBlockRequest =
  | { type: 'spending_breakdown'; months: 1 | 3 | 6; focusGroup: CategoryGroup | null }
  | { type: 'category_trend'; category: TxCategory | null; group: CategoryGroup | null; months: 3 | 6 | 12 }
  | { type: 'cashflow'; months: 3 | 6 | 12 }
  | { type: 'projection'; template: import('./types.ts').StrategyTemplateId; monthlyAmount: number | null; category: TxCategory | null }
  | { type: 'afford'; item: string; price: number }   // price must come from the user's own words
  | { type: 'goal_progress' }
  | { type: 'compare'; options: { template: import('./types.ts').StrategyTemplateId; monthlyAmount: number | null; category: TxCategory | null }[] }
  | { type: 'transactions'; category: TxCategory | null; group: CategoryGroup | null; merchant: string | null; month: string | null; limit: number }
  | { type: 'economy'; stat: 'inflation' | 'food' | 'restaurants' | 'rent' | 'gas' | 'unemployment' | 'policy_rate' | null }
  | { type: 'suggestion' };

export interface ScoutRoute {
  intent: 'answer' | 'out_of_scope' | 'unclear';
  blocks: ScoutBlockRequest[];       // ≤ 3, most important first
  followUps: string[];               // ≤ 3 short next questions in the user's voice
}
