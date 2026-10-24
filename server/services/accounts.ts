// Accounts overview / detail and move-money suggestions. Engine: engine/accounts.ts (+ moveSuggestions.ts).
import type { AccountDetail, AccountsOverview } from '../../shared/accounts.ts';
import type { SuggestionView } from '../../shared/api.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { Features, SuggestionDraft } from '../../shared/types.ts';
import { accountDetail, accountsOverview, accountViews, estimateBalances, proposeMoves, type ProposedMove } from '../engine/accounts.ts';
import { computeFeatures, recommend } from '../engine/index.ts';
import { withMoveProposals } from '../engine/moveSuggestions.ts';
import { recurringMonthlyTotals } from '../engine/recurring.ts';
import type { EngineInput } from '../engine/types.ts';
import { HttpError } from '../errors.ts';
import { suggestionHistory, syncPendingSuggestions } from '../repo/suggestions.ts';
import { loadEngineInput, requireUser } from './context.ts';
import { balanceData } from './moves.ts';
import { cashOutlook } from './recurring.ts';

export function overviewFor(userId: string): AccountsOverview {
  requireUser(userId);
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  const data = balanceData(userId, input.today);
  return accountsOverview({ ...data, profile: input.profile, goals: input.goals, features });
}

export function accountDetailFor(userId: string, accountId: string): AccountDetail {
  requireUser(userId);
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  const data = balanceData(userId, input.today);
  const detail = accountDetail({
    ...data, profile: input.profile, goals: input.goals, features, accountId,
    safeToSpend: cashOutlook(userId).safeToSpend?.amount ?? null,
  });
  if (!detail) throw new HttpError(404, 'Account not found');
  return detail;
}

/** proposeMoves on estimated balances, with tracked recurring totals and bills before payday. */
export function proposalsFor(userId: string, input: EngineInput, features: Features): ProposedMove[] {
  const data = balanceData(userId, input.today);
  const estimates = estimateBalances(data);
  const views = accountViews({ ...data, age: input.profile.age, estimates });
  const items = input.recurring ?? [];
  const totals = items.some((i) => i.status === 'active') ? recurringMonthlyTotals(items, input.today) : null;
  return proposeMoves({
    features, accounts: data.accounts, views, transactions: data.transactions, today: input.today,
    payPattern: input.profile.payPattern, recurringTotals: totals,
    billsBeforePayday: items.length > 0 ? cashOutlook(userId).billsBeforePayday : null, moves: data.moves,
  });
}

/** The engine's suggestions with idle-cash / avalanche / pay-yourself-first turned into guided moves. */
export function suggestionDrafts(userId: string, input: EngineInput, features: Features, signals: TrendSignal[]): SuggestionDraft[] {
  const drafts = recommend(input, features, suggestionHistory(userId), signals);
  return withMoveProposals(drafts, proposalsFor(userId, input, features), input.accounts);
}

/** recommend → move proposals → sync pending rows (one place for Home, Plan and Scout). */
export function syncSuggestions(userId: string, input: EngineInput, features: Features, signals: TrendSignal[]): SuggestionView[] {
  return syncPendingSuggestions(userId, suggestionDrafts(userId, input, features, signals));
}
