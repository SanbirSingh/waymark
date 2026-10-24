// Shared plumbing for services: today's date, economy data, AI provider, and the engine input loader.
import type { AiText } from '../../shared/api.ts';
import type { AgeBenchmark, EconomySnapshot, UserProfile } from '../../shared/types.ts';
import { createAi, type AiProvider } from '../ai/index.ts';
import { loadEconomy, type EngineInput } from '../engine/index.ts';
import type { AgeHoldings } from '../engine/types.ts';
import { getUser, listAccounts, listGoals } from '../repo/users.ts';
import { listTransactionsSince } from '../repo/transactions.ts';
import { earliestActiveStrategyStart } from '../repo/suggestions.ts';
import { listMoves } from '../repo/moves.ts';
import { listRecurringItems } from '../repo/recurring.ts';
import { HttpError } from '../errors.ts';

/** How long a request waits for AI wording before using the deterministic text. Late answers still get cached. */
export const AI_BUDGET_MS = Number(process.env.WAYMARK_AI_BUDGET_MS ?? 9000);
const HISTORY_MONTHS = 7;

export const ai: AiProvider = createAi();

interface EconomyData {
  snapshot: EconomySnapshot | null;
  benchmarks: AgeBenchmark[];
  holdings: AgeHoldings[];
}

let economyCache: EconomyData | null = null;

export function economy(): EconomyData {
  economyCache ??= loadEconomy('data/statcan');
  return economyCache;
}

/** Local calendar date (the user's day, not UTC). */
export function today(): string {
  return new Date().toLocaleDateString('en-CA');
}

function monthsAgo(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setMonth(d.getMonth() - months, 1);
  return d.toLocaleDateString('en-CA');
}

export function requireUser(userId: string): UserProfile {
  const user = getUser(userId);
  if (!user) throw new HttpError(404, 'User not found');
  return user;
}

/**
 * First date of transaction history the engine needs: 7 months (6 full months + this one), or —
 * when an active strategy started earlier — 3 months before that start (its progress baseline).
 */
export function historyStart(day: string, earliestStrategyStart: string | null, historyMonths: number = HISTORY_MONTHS): string {
  const base = monthsAgo(day, historyMonths);
  if (!earliestStrategyStart) return base;
  const baseline = monthsAgo(earliestStrategyStart, 3);
  return baseline < base ? baseline : base;
}

export function loadEngineInput(userId: string, historyMonths: number = HISTORY_MONTHS): EngineInput {
  const profile = requireUser(userId);
  const day = today();
  const { snapshot, benchmarks, holdings } = economy();
  return {
    profile,
    accounts: listAccounts(userId),
    transactions: listTransactionsSince(userId, historyStart(day, earliestActiveStrategyStart(userId), historyMonths)),
    goals: listGoals(userId),
    economy: snapshot,
    benchmarks,
    holdings,
    today: day,
    moves: listMoves(userId),
    recurring: listRecurringItems(userId),
  };
}

/**
 * Runs an AI task with a time budget. The task gets an AbortSignal; when the budget runs out we
 * resolve to `fallback` and abort, so the Claude CLI child process is killed instead of running on.
 */
export async function withinBudget<T>(work: (signal: AbortSignal) => Promise<T>, fallback: T, ms: number = AI_BUDGET_MS): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      resolve(fallback);
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export const fallbackText = (text: string): AiText => ({ text, source: 'fallback' });
