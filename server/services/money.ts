// Me screen + money views: profile edits, accounts, spending breakdown, and strategy/Pulse detail.
import type {
  CreateAccountRequest, SpendingResponse, UpdateAccountRequest, UpdateProfileRequest,
} from '../../shared/api.ts';
import type { StrategyDetailResponse } from '../../shared/insights.ts';
import type { Account, UserProfile } from '../../shared/types.ts';
import {
  computeFeatures, spendingSummary, strategyDetail, strategyProgress,
} from '../engine/index.ts';
import { HttpError } from '../errors.ts';
import { getPulse, listStrategies, logEvent } from '../repo/suggestions.ts';
import { createAccount, updateAccountBalance, updateProfile } from '../repo/users.ts';
import { loadEngineInput, requireUser, today } from './context.ts';

export function updateProfileFor(userId: string, patch: UpdateProfileRequest): UserProfile {
  requireUser(userId);
  const updated = updateProfile(userId, patch);
  if (!updated) throw new HttpError(404, 'User not found');
  logEvent(userId, 'profile_updated', { fields: Object.keys(patch) });
  return updated;
}

export function createAccountFor(userId: string, req: CreateAccountRequest): Account {
  requireUser(userId);
  const account = createAccount(userId, req);
  logEvent(userId, 'account_added', { type: account.type });
  return account;
}

export function updateAccountFor(userId: string, accountId: string, req: UpdateAccountRequest): Account {
  requireUser(userId);
  const account = updateAccountBalance(userId, accountId, req);
  if (!account) throw new HttpError(404, 'Account not found');
  logEvent(userId, 'balance_updated', { type: account.type });
  return account;
}

export function spendingFor(userId: string, months: number): SpendingResponse {
  // Load one extra month so a partial first month can be detected and skipped.
  const input = loadEngineInput(userId, Math.max(7, months + 1));
  return spendingSummary(input, months);
}

export { pulseDetail } from './pulse.ts';

export function strategyDetailFor(userId: string, strategyId: string): StrategyDetailResponse {
  const input = loadEngineInput(userId);
  const strategy = listStrategies(userId).find((s) => s.id === strategyId);
  if (!strategy) throw new HttpError(404, 'Strategy not found');
  const features = computeFeatures(input);
  const pulse = strategy.pulseId ? getPulse(strategy.pulseId) : null;
  return strategyDetail(strategy, strategyProgress(strategy, input, features), input, features, pulse);
}
