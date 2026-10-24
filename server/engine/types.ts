import type {
  Account, AgeBenchmark, EconomySnapshot, Features, Goal, RuleMeta, Strategy, SuggestionDraft, SuggestionStatus,
  Transaction, UserProfile,
} from '../../shared/types.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { AccountMove } from '../../shared/accounts.ts';
import type { RecurringItem } from '../../shared/recurring.ts';

/** Everything the engine needs. Plain data only — no DB handles. */
export interface EngineInput {
  profile: UserProfile;
  accounts: Account[];
  transactions: Transaction[];
  goals: Goal[];
  economy: EconomySnapshot | null;
  benchmarks: AgeBenchmark[];
  today: string; // YYYY-MM-DD
  /**
   * Guided account moves (planned/done/cancelled). Done ONE-TIME moves write balances, not ledger
   * transactions, so progress that counts money moved must add them (linked via strategyId).
   * Repeating moves arrive as ledger transactions (their recurring item's occurrences).
   */
  moves?: AccountMove[];
  /** Tracked recurring items (bills / paydays). Used to floor monthly essentials at known fixed bills. */
  recurring?: RecurringItem[];
  /**
   * The user's strategies (board + plans). When present, suggestions never offer a strategy that duplicates
   * an ACTIVE one (same template + category; cushion savings count as one family). See recommend.ts.
   */
  strategies?: Strategy[];
  /** Optional asset/debt holdings by age (from loadEconomy().holdings) for like-for-like peer comparisons. */
  holdings?: AgeHoldings[];
}

/**
 * StatCan Survey of Financial Security medians among households HOLDING each item, by age of the
 * major income earner (family units). Used only for like-for-like peer comparisons.
 */
export interface AgeHoldings {
  ageBand: string;
  minAge: number;
  maxAge: number;
  refYear: number;
  depositsMedian: number | null;       // bank deposits, among holders
  tfsaMedian: number | null;           // among TFSA holders
  tfsaPctHolding: number | null;
  consumerDebtPctHolding: number | null; // credit card + installment debt, % of households
}

/** A past response to a suggestion, used by recommend() to avoid nagging. */
export interface SuggestionHistoryItem {
  ruleId: string;
  status: SuggestionStatus;
  respondedAt: string | null;
  snoozeUntil: string | null;
}

export interface RuleContext {
  input: EngineInput;
  features: Features;
  /** Detected trends (recommend passes them) so rule text cites the same change % as Trends. */
  signals?: TrendSignal[];
}

export interface Rule {
  meta: RuleMeta;
  evaluate(ctx: RuleContext): SuggestionDraft | null;
}
