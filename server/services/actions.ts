// User actions: onboarding, goals, suggestions, affordability, strategies, Pulse, entries.
import type {
  AffordApiResponse, OnboardingAnswers, RespondSuggestionRequest, RespondSuggestionResponse,
  SetGoalResponse, StrategyView, UndoSuggestionResponse,
} from '../../shared/api.ts';
import type { AccountMove } from '../../shared/accounts.ts';
import type { AffordRequest, GoalKind, SuggestionAction } from '../../shared/types.ts';
import { strategyForMove } from '../engine/moveSuggestions.ts';
import { estimateEssentials } from '../engine/essentials.ts';
import { listAccounts } from '../repo/users.ts';
import { checkNewMove, createMoveTx } from './moves.ts';
import { classifyPurchase, explainAffordability, fallbackClassify, parseGoal, type ParsedGoal } from '../ai/index.ts';
import {
  checkAffordability, completeContext, computeFeatures, estimateTrueCost, strategyFromAction, strategyProgress,
} from '../engine/index.ts';
import {
  getSuggestion, listStrategies, logEvent, respondToSuggestion, setNoReason,
  undoSuggestion,
} from '../repo/suggestions.ts';
import { createUserFromOnboarding, setActiveGoal } from '../repo/users.ts';
import { HttpError } from '../errors.ts';
import { AI_BUDGET_MS, ai, fallbackText, loadEngineInput, requireUser, today, withinBudget } from './context.ts';

const GOAL_LABELS: Record<GoalKind, string> = {
  emergency_fund: 'Build a safety cushion', save_for_home: 'Save for a home', pay_off_debt: 'Pay off debt',
  cut_spending: 'Stop overspending', big_purchase: 'Save for something big', start_investing: 'Start investing',
  get_organized: 'Get organized',
};


// --- Onboarding & goals ------------------------------------------------------

export async function onboard(answers: OnboardingAnswers): Promise<string> {
  // Onboarding is short on purpose: what isn't asked gets a sensible default, learned or edited later.
  const dependents = answers.dependents ?? 0;
  const monthlyEssentials = answers.monthlyEssentials
    ?? estimateEssentials(answers.monthlyTakeHome, answers.housing, dependents);
  const userId = createUserFromOnboarding({
    ...answers,
    dependents,
    payPattern: answers.payPattern ?? 'biweekly', // most common in Canada; detected paydays refine it
    struggles: answers.struggles ?? [],
    riskComfort: answers.riskComfort ?? 'balanced',
    nudgeStyle: answers.nudgeStyle ?? 'gentle',
    monthlyEssentials,
  });
  const parsed = answers.goalText.trim()
    ? await withinBudget<ParsedGoal | null>(
      (signal) => parseGoal(ai, { text: answers.goalText, today: today(), monthlyTakeHome: answers.monthlyTakeHome, signal }), null)
    : null;
  if (parsed) {
    setActiveGoal(userId, { ...parsed, sourceText: answers.goalText.trim() });
  } else if (answers.goalKind) {
    setActiveGoal(userId, {
      kind: answers.goalKind, label: GOAL_LABELS[answers.goalKind], targetAmount: null, targetDate: null,
      sourceText: answers.goalText.trim() || null,
    });
  }
  logEvent(userId, 'onboarded', { goalParsed: parsed !== null, struggles: answers.struggles });
  return userId;
}

export async function setGoalFromText(userId: string, text: string): Promise<SetGoalResponse> {
  const profile = requireUser(userId);
  const parsed = await withinBudget<ParsedGoal | null>(
    (signal) => parseGoal(ai, { text, today: today(), monthlyTakeHome: profile.monthlyTakeHome, signal }), null);
  if (!parsed) return { goal: null, message: 'Try adding an amount or a date.' };
  const goal = setActiveGoal(userId, { ...parsed, sourceText: text });
  logEvent(userId, 'goal_set', { kind: goal.kind, hasAmount: goal.targetAmount !== null });
  return { goal, message: 'Goal set.' };
}

// --- Suggestions ---------------------------------------------------------------

export function respond(userId: string, suggestionId: string, req: RespondSuggestionRequest): RespondSuggestionResponse {
  const current = getSuggestion(userId, suggestionId);
  if (!current) throw new HttpError(404, 'Suggestion not found');

  if (current.status !== 'pending') {
    // The only supported follow-up: adding a reason to a "No".
    if (current.status === 'no' && req.status === 'no' && req.noReason) {
      const updated = setNoReason(userId, suggestionId, req.noReason);
      if (!updated) throw new HttpError(404, 'Suggestion not found');
      return { suggestion: updated, createdStrategy: null };
    }
    throw new HttpError(409, 'Suggestion was already answered');
  }

  const day = today();
  const action = current.action;
  if (req.status === 'yes' && action.kind === 'move_money') return respondMove(userId, suggestionId, current.title, action, day);
  const strategy = req.status === 'yes' && action.kind === 'create_strategy'
    ? strategyFromAction(userId, action, current.title, day)
    : null;
  const result = respondToSuggestion(userId, suggestionId, req.status, req.noReason, strategy, req.snoozeHours ?? null);
  return { suggestion: result.suggestion, createdStrategy: result.strategy, createdMove: null };
}

/**
 * "Yes" on a move_money suggestion → a PLANNED move (the user does it in their bank, then taps Done).
 * A repeating move to a debt / savings account also gets a strategy (debt_avalanche / auto_transfer_payday)
 * so the habit is tracked; its progress counts the recurring item's logged transfers. All in one DB transaction.
 */
function respondMove(
  userId: string, suggestionId: string, title: string, action: Extract<SuggestionAction, { kind: 'move_money' }>, day: string,
): RespondSuggestionResponse {
  checkNewMove(userId, action);   // 404/400 before anything is written (accounts gone, into a mortgage…)
  const accounts = listAccounts(userId);
  const plan = strategyForMove(action, accounts);
  const strategy = plan ? strategyFromAction(userId, { kind: 'create_strategy', ...plan }, title, day) : null;
  let move: AccountMove | null = null;
  const result = respondToSuggestion(userId, suggestionId, 'yes', null, strategy, null, (tx, strategyId) => {
    move = createMoveTx(tx, userId, {
      fromAccountId: action.fromAccountId, toAccountId: action.toAccountId, amount: action.amount, date: day,
      repeat: action.repeat, source: 'suggestion', suggestionId, strategyId, note: null,
    }, accounts);
  });
  return { suggestion: result.suggestion, createdStrategy: result.strategy, createdMove: move };
}

export function undo(userId: string, suggestionId: string): UndoSuggestionResponse {
  const current = getSuggestion(userId, suggestionId);
  if (!current) throw new HttpError(404, 'Suggestion not found');
  if (current.status === 'yes') throw new HttpError(409, 'Accepted suggestions are managed from your plan');
  const suggestion = undoSuggestion(userId, suggestionId);
  if (!suggestion) throw new HttpError(404, 'Suggestion not found');
  return { suggestion };
}

// --- Can I afford it? ------------------------------------------------------------

/** Part of the AI budget the purchase classification may use; the explanation gets the rest (≥ 1.5 s). */
export const CLASSIFY_BUDGET_MS = Math.min(AI_BUDGET_MS, Number(process.env.WAYMARK_CLASSIFY_BUDGET_MS ?? 6000));
const MIN_EXPLAIN_MS = 1500;

/**
 * Can I afford it? Scout classifies the purchase (details only from the user's words; keyword fallback on
 * timeout or with AI off), the engine adds the commonly forgotten extras and judges the verdict on that true
 * cost. When the request carries `context` (details the user confirmed/edited) the AI call is skipped.
 */
export async function afford(userId: string, req: AffordRequest): Promise<AffordApiResponse> {
  const started = Date.now();
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  const guess = fallbackClassify(req.item);
  const context = req.context
    ? completeContext(req.context, guess)
    : await withinBudget(
      (signal) => classifyPurchase(ai, { item: req.item, price: req.price, today: input.today, signal }), guess, CLASSIFY_BUDGET_MS);
  const trueCost = estimateTrueCost(req.price, context, {
    province: input.profile.province, features, economy: input.economy, today: input.today, item: req.item,
  }, req.overrides ?? []);
  const result = checkAffordability(input, features, req, trueCost);
  const fallback = fallbackText(result.reasons[0] ?? '');
  const explainMs = Math.max(MIN_EXPLAIN_MS, AI_BUDGET_MS - (Date.now() - started));
  const explanation = await withinBudget(
    (signal) => explainAffordability(ai, { nudgeStyle: input.profile.nudgeStyle, result, signal }), fallback, explainMs);
  logEvent(userId, 'afford_check', {
    price: req.price, verdict: result.verdict, kind: context.kind, trueCost: trueCost.oneTimeTotal,
    monthlyAdded: trueCost.monthlyAdded, confirmedContext: Boolean(req.context), overrides: req.overrides?.length ?? 0,
    ms: Date.now() - started,
  });
  return { result, explanation };
}

// --- Strategies & Pulse ------------------------------------------------------------

export function strategiesWithProgress(userId: string): StrategyView[] {
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  return listStrategies(userId).map((strategy) => ({ strategy, progress: strategyProgress(strategy, input, features) }));
}

export { pulseFor, tryPulse } from './pulse.ts';
