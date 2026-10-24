// HTTP contract between web/ and server/. All routes are under /api and return JSON.
// Errors: non-2xx with body ApiError.

import type { AccountMove } from './accounts.ts';
import type { CategoryGroup } from './categories.ts';
import type { TrendSignal } from './insights.ts';
import type {
  AccountType, AffordRequest, AffordResult, AgeBenchmark, EconomySnapshot, Features, Goal,
  GoalKind, Housing, LifeStage, NoReason, NudgeStyle, PayPattern, Province, PulseStrategy,
  RiskComfort, RiskTag, Strategy, StrategyProgress, Struggle, SuggestionAction, SuggestionStatus,
  Transaction, TxCategory, TxSource, WidgetSpec, Account, UserProfile, WhyBreakdown,
} from './types.ts';

export interface ApiError {
  error: string;
}

/** Text produced by the AI layer. `source: 'fallback'` means the deterministic template was used. */
export interface AiText {
  text: string;
  source: 'ai' | 'fallback' | 'cache';
}

// GET /api/users
export interface UserListItem {
  id: string;
  displayName: string;
  age: number;
  lifeStage: LifeStage;
  tagline: string | null;
  isDemo: boolean;
}
export type UserListResponse = UserListItem[];

// POST /api/onboarding  (creates a user; returns its id)
export interface OnboardingAnswers {
  displayName: string;
  age: number;
  province: Province;
  housing: Housing;
  dependents?: number;               // not asked; defaults to 0
  monthlyTakeHome: number;
  payPattern?: PayPattern;           // not asked; defaults to biweekly, then detected from paydays
  /** Not asked in onboarding; the server estimates it, then detected bills and logged spending take over. */
  monthlyEssentials?: number | null;
  balances: { type: AccountType; balance: number; interestRate: number | null }[];
  goalKind: GoalKind | null;
  goalText: string;
  struggles?: Struggle[];            // not asked; trends find the real problems
  riskComfort?: RiskComfort;         // not asked; defaults to balanced (editable in Me)
  nudgeStyle?: NudgeStyle;           // not asked; defaults to gentle (editable in Me)
  peerComparisonOptIn: boolean;
}
export interface OnboardingResponse {
  userId: string;
}

// GET /api/users/:id/understanding  ("here's what I understood about you")
export interface UnderstandingResponse {
  lifeStage: LifeStage;
  summary: AiText;                 // 2–3 sentences, warm, no numbers the engine didn't provide
  goal: Goal | null;               // structured goal parsed from goalText (AI parse, engine-validated)
  keyFacts: { label: string; value: string }[]; // deterministic, e.g. "Cushion: 1.4 months"
}

// GET /api/users/:id/dashboard
export interface SuggestionView {
  id: string;
  ruleId: string;
  title: string;
  reason: string;                  // deterministic reason with real numbers (screen readers / AI facts)
  why: WhyBreakdown;               // what the UI shows under "Why?"
  explanation: AiText | null;      // optional AI rewording, short
  riskTag: RiskTag;
  action: SuggestionAction;
  status: SuggestionStatus;
  evidence: TrendSignal | null;    // the trend this suggestion cites, if any
}
export interface DashboardResponse {
  user: UserListItem;
  features: Features;
  summary: AiText;                 // one-paragraph "what matters right now"
  widgets: (WidgetSpec & { aiHeadline: AiText | null })[];
  suggestions: SuggestionView[];   // Home shows ONE ("your one thing"): at most 1; the rest via GET /suggestions
  activeGoal: Goal | null;
  topTrends: TrendSignal[];        // ≤ 3, ranked by severity
  trendNote: AiText | null;        // cached weekly "Scout noticed" note, else the deterministic one (never an AI call here)
}

// GET /api/users/:id/suggestions   (all pending, max 3, for Plan's "More ideas"; no AI wording)
export type SuggestionListResponse = SuggestionView[];

// GET /api/users/:id/transactions?limit=50
export type TransactionListResponse = Transaction[];

// POST /api/users/:id/transactions
export interface CreateTransactionRequest {
  date: string;
  amount: number;
  direction: 'in' | 'out';
  merchant: string;
  category: TxCategory;
  accountId: string | null;        // required for loan_payment when the user has more than one debt
  source: TxSource;
  note: string | null;
  learnCategory?: boolean;         // user changed Scout's category → remember it for this merchant
  time?: string | null;            // local 'HH:MM'; omitted + date is today → server fills in its local time
}
export type CreateTransactionResponse = Transaction;

// PATCH /api/users/:id/transactions/:transactionId   (re-categorise; also teaches the merchant rule)
export interface UpdateTransactionRequest {
  category: TxCategory;
  accountId?: string | null;
}
export type UpdateTransactionResponse = Transaction;

// GET /api/users/:id/spending?months=3   (averages per month over the last N full months, by group)
export interface SpendingResponse {
  months: number;
  from: string;                    // YYYY-MM-DD, first day included
  to: string;                      // YYYY-MM-DD, last day included
  income: number;                  // monthly average
  groups: {
    group: CategoryGroup;
    label: string;
    monthly: number;
    share: number;                 // of total spending, 0–1
    categories: { category: TxCategory; label: string; monthly: number }[];
  }[];
  loans: { accountId: string; name: string; monthly: number; balance: number }[];
}

// DELETE /api/users/:id/transactions/:transactionId   → 204 (undo for quick-add / logged entries)

// POST /api/users/:id/parse-entry   (voice or typed text → draft transaction, user confirms)
export interface ParseEntryRequest {
  text: string;
}
export interface ParseEntryResponse {
  draft: Omit<CreateTransactionRequest, 'source' | 'learnCategory'>;
  confidence: 'high' | 'low';
  question: string | null;         // one-tap clarification, e.g. "Groceries or household?"
  options: TxCategory[];           // chips for the clarification
  source: 'ai' | 'fallback';
}

// GET /api/users/:id/quick-add?at=<ISO datetime from the client>   (contextual: habits at this time/day)
export interface QuickAddButton {
  id: string;
  label: string;
  amount: number;
  category: TxCategory;
  merchant: string;
  hint: string | null;             // ≤ 22 chars, e.g. "Usually around now", "Most Fridays", "Weekday mornings"
  suggestedNow: boolean;           // matches the user's habit at this time of day / day of week
}
export type QuickAddResponse = QuickAddButton[];

// POST /api/users/:id/suggestions/:suggestionId/respond
// Re-sending status 'no' with a noReason on an already-declined suggestion just records the reason.
export interface RespondSuggestionRequest {
  status: Exclude<SuggestionStatus, 'pending'>;
  noReason: NoReason | null;
  snoozeHours?: number | null;     // 'later' only: 24 for "sleep on it"; default 7 days
}

// POST /api/users/:id/suggestions/:suggestionId/undo   (no / later → pending; 409 if a strategy was created)
export interface UndoSuggestionResponse {
  suggestion: SuggestionView;
}
export interface RespondSuggestionResponse {
  suggestion: SuggestionView;
  createdStrategy: Strategy | null;
  createdMove?: AccountMove | null;  // 'yes' on a move_money suggestion → the planned move
}

// POST /api/users/:id/afford
export type AffordApiRequest = AffordRequest;
export interface AffordApiResponse {
  result: AffordResult;
  explanation: AiText;
}

// GET /api/users/:id/strategies
export interface StrategyView {
  strategy: Strategy;
  progress: StrategyProgress;
}
export type StrategyListResponse = StrategyView[];

// GET /api/pulse?userId=...
export type PulseResponse = PulseStrategy[];

// POST /api/users/:id/pulse/:pulseId/try
export interface TryPulseResponse {
  strategy: Strategy;
}

// GET /api/economy
export interface EconomyResponse {
  snapshot: EconomySnapshot;
  benchmarks: AgeBenchmark[];
}

// GET /api/users/:id/profile
export type ProfileResponse = UserProfile;

// GET /api/users/:id/accounts
export type AccountListResponse = Account[];

// POST /api/users/:id/goal   (intent box: plain-language goal → structured active goal)
export interface SetGoalRequest {
  text: string;
}
export interface SetGoalResponse {
  goal: Goal | null;               // null when the text couldn't be turned into a goal
  message: string;                 // short confirmation or a hint to rephrase
}

// POST /api/users/:id/receipt   multipart/form-data, field "image" (jpeg/png/webp/heic, ≤ 8 MB)
export type ReceiptResponse = ParseEntryResponse;

// PATCH /api/users/:id/profile   (Me screen: edit preferences and self-reported numbers; all fields optional)
export interface UpdateProfileRequest {
  nudgeStyle?: NudgeStyle;
  riskComfort?: RiskComfort;
  peerComparisonOptIn?: boolean;
  monthlyTakeHome?: number;
  monthlyEssentials?: number;
  homeValue?: number | null;       // owners; null clears it
}
// → ProfileResponse

// PUT /api/users/:id/accounts/:accountId   (monthly "update your balances"; also writes a balance snapshot)
export interface UpdateAccountRequest {
  balance: number;
  interestRate?: number | null;
}
export type UpdateAccountResponse = Account;

// POST /api/users/:id/accounts   (add an account from Me)
export interface CreateAccountRequest {
  type: AccountType;
  balance: number;
  interestRate: number | null;
}
export type CreateAccountResponse = Account;
