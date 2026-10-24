// Shared domain types used by the server (engine, AI, routes) and the web app.
// Money is in Canadian dollars as plain numbers, rounded to 2 decimals at the edges.
// Dates are ISO strings: 'YYYY-MM-DD' for calendar dates, full ISO for timestamps.

export type Province =
  | 'AB' | 'BC' | 'MB' | 'NB' | 'NL' | 'NS' | 'NT' | 'NU' | 'ON' | 'PE' | 'QC' | 'SK' | 'YT';

export type Housing = 'rent' | 'own_mortgage' | 'own_outright' | 'with_family';
export type PayPattern = 'biweekly' | 'semimonthly' | 'monthly' | 'irregular';
export type RiskComfort = 'safety_first' | 'balanced' | 'growth';
export type NudgeStyle = 'gentle' | 'direct';

export type LifeStage =
  | 'starting_out'    // early career, small cushion, building basics
  | 'building'        // stable income, growing savings, no home yet
  | 'first_home'      // renting + saving toward a down payment
  | 'family'          // dependents and/or mortgage
  | 'established'     // solid cushion, low debt, investing question
  | 'pre_retirement'; // 55+, drawdown and protection

export type AgeBand = '18-24' | '25-34' | '35-44' | '45-54' | '55-64' | '65+';

export type AssetAccountType = 'chequing' | 'savings' | 'tfsa' | 'fhsa' | 'rrsp';
export type DebtAccountType = 'credit_card' | 'car_loan' | 'student_loan' | 'line_of_credit' | 'mortgage';
export type AccountType = AssetAccountType | DebtAccountType;

// Categories live in ./categories.ts (groups, labels, needs/wants, CPI links, icons).
import { CATEGORIES, CATEGORY_KEYS, type TxCategory } from './categories.ts';
import type { TrendSignal } from './insights.ts';
import type { RecurringFrequency } from './recurring.ts';
export type { TxCategory };

/** Categories that count as "needs" in the 50/30/20 split (derived from the taxonomy). */
export const NEED_CATEGORIES: readonly TxCategory[] = CATEGORY_KEYS.filter((c) => CATEGORIES[c].kind === 'need');

export type TxSource = 'voice' | 'photo' | 'quick_add' | 'manual' | 'seed';

export type GoalKind =
  | 'emergency_fund' | 'save_for_home' | 'pay_off_debt' | 'cut_spending'
  | 'big_purchase' | 'start_investing' | 'get_organized';

export type Struggle =
  | 'dont_know_where_it_goes' | 'overspend_food' | 'irregular_income'
  | 'debt_stuck' | 'dont_know_next_step' | 'saving_feels_impossible';

export type RiskTag = 'low' | 'medium' | 'high';
export type SuggestionStatus = 'pending' | 'yes' | 'no' | 'later';
export type NoReason = 'not_relevant' | 'cant_afford_now' | 'already_did_it';
export type AffordVerdict = 'comfortable' | 'stretch' | 'would_hurt';
export type StrategyStatus = 'active' | 'completed' | 'paused' | 'abandoned';
export type TrackStatus = 'ahead' | 'on_track' | 'behind' | 'not_started';

// ---------------------------------------------------------------------------
// Profile, accounts, transactions, goals (what the engine reads)
// ---------------------------------------------------------------------------

export interface UserProfile {
  id: string;
  displayName: string;
  age: number;
  province: Province;
  housing: Housing;
  dependents: number;
  monthlyTakeHome: number;       // self-reported, after tax
  payPattern: PayPattern;
  monthlyEssentials: number;     // self-reported must-pay bills; engine prefers observed when available
  riskComfort: RiskComfort;
  nudgeStyle: NudgeStyle;
  peerComparisonOptIn: boolean;
  struggles: Struggle[];
  goalText: string;
  isDemo: boolean;
  personaKey: string | null;     // demo persona id, null for real onboarded users
  tagline: string | null;        // one-line demo description
  homeValue?: number | null;     // owners: self-reported home value; null/absent = unknown (net worth leaves out home + mortgage)
}

export interface Account {
  id: string;
  userId: string;
  type: AccountType;
  name: string;
  balance: number;               // always positive; debts are positive amounts owed
  interestRate: number | null;   // annual %, e.g. 19.99
  updatedAt: string;
}

export interface Transaction {
  id: string;
  userId: string;
  date: string;                  // YYYY-MM-DD
  amount: number;                // always positive
  direction: 'in' | 'out';
  merchant: string;
  category: TxCategory;
  accountId: string | null;      // for loan_payment / transfer_savings: which account it went to
  time: string | null;           // local time of day 'HH:MM' (24h) when known
  source: TxSource;
  note: string | null;
}

export interface Goal {
  id: string;
  userId: string;
  kind: GoalKind;
  label: string;
  targetAmount: number | null;
  targetDate: string | null;     // YYYY-MM-DD
  sourceText: string | null;     // what the user typed in the intent box
  status: 'active' | 'done' | 'dropped';
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Canadian economy context (built from data/statcan/*.json)
// ---------------------------------------------------------------------------

export interface EconomySnapshot {
  asOf: string;                       // latest CPI ref period
  inflationYoY: number | null;        // % change all-items CPI vs 12 months earlier
  foodStoresYoY: number | null;
  restaurantsYoY: number | null;
  shelterYoY: number | null;
  rentYoY: number | null;
  gasolineYoY: number | null;
  transportationYoY: number | null;
  unemploymentRate: number | null;    // %
  unemploymentChange12m: number | null; // percentage points
  wageGrowthYoY: number | null;       // %
  realWageGrowthYoY: number | null;   // wage growth minus inflation, pp
  householdSavingRate: number | null; // %
  policyRate: number | null;          // Bank of Canada overnight target, %
  mortgage5yrRate: number | null;     // %
  sources: { key: string; label: string; source: string; tableId: string; refPeriod: string }[];
}

export interface AgeBenchmark {
  ageBand: string;                    // StatCan label, e.g. "Under 35"
  minAge: number;
  maxAge: number;
  medianNetWorth: number | null;
  medianAssets: number | null;
  medianDebts: number | null;
  pctWithDebt: number | null;
  medianIncome: number | null;
  refYear: number;
}

// ---------------------------------------------------------------------------
// Engine outputs (deterministic — the AI never computes these numbers)
// ---------------------------------------------------------------------------

export interface Features {
  ageBand: AgeBand;
  lifeStage: LifeStage;
  monthlyIncome: number;          // observed avg of last 3 full months, else self-reported
  incomeVolatility: number;       // coefficient of variation of monthly income (0 = steady)
  monthlyEssentials: number;      // observed needs avg, else self-reported
  monthlySpend: number;           // avg total outflow excluding transfers to savings
  savingsRate: number;            // (income - spend) / income, can be negative
  liquidAssets: number;           // chequing + savings + tfsa
  cushionBalance: number;         // savings + tfsa (money set aside, not day-to-day chequing)
  cushionMonths: number;          // cushionBalance / monthlyEssentials
  emergencyTargetMonths: number;  // 3–6 depending on income stability, dependents, economy
  idleChequing: number;           // chequing above ~1 month of essentials
  totalDebt: number;              // excluding mortgage
  highInterestDebt: number;       // credit cards + any debt with rate >= 10%
  debtToIncome: number;           // totalDebt / annual income
  netWorth: number;
  rentDetected: boolean;
  hasCarLoan: boolean;
  hasMortgage: boolean;
  categoryMonthly: Partial<Record<TxCategory, number>>;      // avg last 3 months
  categoryTrendPct: Partial<Record<TxCategory, number>>;     // last 3 months vs prior 3 months, %
  split: { needs: number; wants: number; savings: number };  // shares of income, 0–1
}

export type LearnTopic = 'tfsa' | 'fhsa' | 'rrsp' | 'emergency_fund' | 'investing_basics' | 'debt_avalanche';

export type StrategyTemplateId =
  | 'auto_transfer_payday'     // fixed transfer every payday
  | 'category_cap'             // monthly cap on one category
  | 'debt_avalanche'           // extra payment to highest-rate debt
  | 'starter_buffer'           // reach ~$1,000 first
  | 'move_idle_cash'           // move idle chequing to savings/TFSA
  | 'fhsa_contribution'        // regular FHSA contribution
  | 'round_up';                // round-up style micro-savings

export type SuggestionAction =
  | { kind: 'create_strategy'; template: StrategyTemplateId; monthlyAmount: number; months: number; targetAmount: number | null; category?: TxCategory }
  | { kind: 'learn'; topic: LearnTopic }
  | { kind: 'review'; what: 'subscriptions' | 'balances' }
  /** A guided money move between the user's own accounts ("yes" creates a planned AccountMove). */
  | { kind: 'move_money'; fromAccountId: string; toAccountId: string; amount: number; repeat: RecurringFrequency | null; howTo: string };

/** One label/value line in a "Why?" breakdown, e.g. { label: 'Left over', value: '−$52/mo', tone: 'caution' }. */
export interface WhyRow {
  label: string;                      // ≤ 24 chars
  value: string;                      // formatted, ≤ 16 chars ("$3,092/mo", "+$57/mo", "Mar 2027")
  tone: 'positive' | 'caution' | 'negative' | null;
}

/** Structured "Why?" instead of a paragraph: where you are, what changes, one short reason. */
export interface WhyBreakdown {
  now: WhyRow[];                      // 2–4 rows: the current numbers
  expected: WhyRow[];                 // 1–3 rows: what happens with the change / plan / purchase
  because: string;                    // ONE short line, ≤ 90 chars, no numbers already shown above
}

export interface SuggestionDraft {
  why: WhyBreakdown;
  ruleId: string;
  ruleVersion: number;
  title: string;                      // short, e.g. "Cap food delivery at $200/month"
  reason: string;                     // deterministic sentence with the user's real numbers
  riskTag: RiskTag;
  priority: number;                   // higher = show first
  action: SuggestionAction;
  facts: Record<string, number | string | boolean>; // inputs for the AI to explain, never invented
  evidence: TrendSignal | null;       // the trend this suggestion cites ("not out of thin air"), if any
}

export interface RuleMeta {
  id: string;
  version: number;
  title: string;
  usedFor: string;
  internalSource: string;             // never shown in the UI
  phase: 'mvp' | 'later';
  reviewedAt: string;
  nextReview: string;
}

export type PathToYes =
  | { kind: 'save_monthly'; monthlyAmount: number; months: number }
  | { kind: 'cheaper_option'; price: number }
  | { kind: 'wait'; months: number }
  /** Spending is above income: free this much per month first (e.g. with a cap), then saving can start. */
  | { kind: 'free_up'; monthlyAmount: number; category: TxCategory | null };

export interface AffordRequest {
  item: string;
  price: number;
  /** Details the user confirmed or edited (distance, nights…); omitted on the first check. */
  context?: Partial<import('./trueCost.ts').PurchaseContext> | null;
  /** Toggled / edited / custom extras from a previous check. */
  overrides?: import('./trueCost.ts').TrueCostOverride[] | null;
}

export interface AffordResult {
  why: WhyBreakdown;
  /** The purchase with its commonly forgotten extras; the verdict is judged on this, not the sticker price. */
  trueCost: import('./trueCost.ts').TrueCost | null;
  item: string;
  price: number;
  verdict: AffordVerdict;
  cushionBefore: number;
  cushionAfter: number;
  cushionTargetLow: number;           // 3 months (or target months) of essentials
  cushionTargetHigh: number;          // 6 months of essentials
  monthsOfEssentialsAfter: number;
  goalDelayMonths: number | null;     // how much this pushes the active goal back
  /** One short line with the number that matters ("It would leave only $405 for emergencies."); the reasons explain it. */
  headline: string;
  reasons: string[];                  // deterministic, plain language, no sources
  pathsToYes: PathToYes[];            // at least one unless verdict is comfortable
  ruleIds: string[];
}

// ---------------------------------------------------------------------------
// Dashboard widgets
// ---------------------------------------------------------------------------

export type WidgetKind =
  | 'savings_goal' | 'emergency_fund' | 'spending_insight'
  | 'tfsa_fhsa' | 'peer_comparison' | 'economy_context';

export interface SavingsGoalWidget {
  kind: 'savings_goal';
  goalLabel: string;
  current: number;
  target: number;
  targetDate: string | null;
  monthlyNeeded: number | null;
  status: TrackStatus;
}

export interface EmergencyFundWidget {
  kind: 'emergency_fund';
  cushionBalance: number;
  cushionMonths: number;
  targetMonths: number;
  targetAmount: number;
  monthlyEssentials: number;
}

export interface SpendingInsightWidget {
  kind: 'spending_insight';
  category: TxCategory;
  monthlyAvg: number;
  trendPct: number | null;            // user's own change, %
  priceChangePct: number | null;      // matching CPI component YoY, %
  split: { needs: number; wants: number; savings: number };
  topCategories: { category: TxCategory; monthly: number }[];
}

export interface TfsaFhsaWidget {
  kind: 'tfsa_fhsa';
  focus: 'tfsa' | 'fhsa' | 'rrsp';
  hasAccount: boolean;
  balance: number | null;
  annualLimit: number;                // education figure for the current year, from rules library
  note: string;                       // deterministic one-liner
}

export interface PeerComparisonWidget {
  kind: 'peer_comparison';
  ageBand: string;
  refYear: number;
  userNetWorth: number;
  peerMedianNetWorth: number | null;
  userDebt: number;
  peerMedianDebt: number | null;
  strengths: string[];                // lead with what is going well
  nextStep: string | null;            // "one step ahead" framing
}

export interface EconomyContextWidget {
  kind: 'economy_context';
  headlineStat: { label: string; value: number; unit: '%' | 'pp' };
  personalLink: string;               // deterministic link to the user's own numbers
  asOf: string;
}

export type WidgetData =
  | SavingsGoalWidget | EmergencyFundWidget | SpendingInsightWidget
  | TfsaFhsaWidget | PeerComparisonWidget | EconomyContextWidget;

export interface WidgetSpec {
  kind: WidgetKind;
  priority: number;
  data: WidgetData;
  headline: string;                   // deterministic fallback headline; AI may replace it
}

// ---------------------------------------------------------------------------
// Strategies + Strategy Pulse
// ---------------------------------------------------------------------------

export interface Strategy {
  id: string;
  userId: string;
  source: 'suggestion' | 'pulse' | 'intent';
  template: StrategyTemplateId;
  title: string;
  category: TxCategory | null;
  monthlyAmount: number;
  targetAmount: number | null;
  startDate: string;
  endDate: string;
  status: StrategyStatus;
  closeReason: string | null;
  pulseId: string | null;            // Strategy Pulse example it was copied from, if any
  goalId: string | null;             // goal plan this strategy belongs to, if any
  createdAt: string;
}

export interface StrategyProgress {
  why: WhyBreakdown;
  strategyId: string;
  status: TrackStatus;
  pctComplete: number;               // 0–1
  expectedSoFar: number;
  actualSoFar: number;
  drivers: string[];                 // deterministic explanations from real transactions (+ CPI context)
}

export interface PulseStrategy {
  id: string;
  username: string;                  // random, never linked to a profile
  ageBand: AgeBand;
  incomeBand: string;                // e.g. "$50–75k"
  title: string;
  description: string;
  template: StrategyTemplateId;
  monthlyAmount: number;
  durationMonths: number;
  resultText: string;
  triedCount: number;
  completedCount: number;
  isExample: true;                   // MVP: all labelled examples until real users exist
}
