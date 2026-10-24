// Ask Luca: AI routes the question to engine blocks and writes a ≤ 2-sentence framing.
// The engine computes every number; if AI is slow or off, deterministic routing and lines take over.
import { affordFollowUps } from '../../shared/affordQuestions.ts';
import type { AiText } from '../../shared/api.ts';
import type { AskScoutResponse, ScoutBlock, ScoutConversationResponse, ScoutMessage } from '../../shared/scout.ts';
import type { TxCategory } from '../../shared/types.ts';
import { fallbackRoute, frameScout, routeScout, type RoutedScout, type ScoutRouteContext } from '../ai/index.ts';
import { looksLikeInjection } from '../ai/tasks/scoutRoute.ts';
import {
  blockFacts, blockSummary, buildScoutBlock, computeFeatures, detectTrends, primaryActiveGoal, scoutStarters,
} from '../engine/index.ts';
import { isSavingCategory } from '../engine/labels.ts';
import type { EngineInput } from '../engine/types.ts';
import { HttpError } from '../errors.ts';
import { newId, nowIso } from '../lib.ts';
import { appendExchange, createConversation, latestConversationId, listMessages, ownsConversation } from '../repo/scout.ts';
import { logEvent } from '../repo/suggestions.ts';
import { ai, loadEngineInput, withinBudget } from './context.ts';
import { syncSuggestions } from './accounts.ts';
import { withStrategies } from './dashboard.ts';

/** Each AI step (route, frame) gets its own budget; on timeout the deterministic path answers. */
export const SCOUT_BUDGET_MS = Number(process.env.WAYMARK_SCOUT_BUDGET_MS ?? 15000);
const HISTORY_MESSAGES = 6;
const MAX_BLOCKS = 3;
const MAX_FOLLOW_UPS = 3;
/** 13 months of history so 12-month trends have full months. */
const SCOUT_HISTORY_MONTHS = 13;

export const OUT_OF_SCOPE_TEXT = "I can explain your own numbers and common guidelines, but I can't recommend specific investments or give tax or legal advice.";
/** Prompt-injection attempts get their own deterministic line (not the investments/tax/legal one). */
export const INJECTION_TEXT = 'I can only help with questions about your money in Ask Luca.';
export const NO_BLOCKS_TEXT = 'Try asking about your spending, a purchase, or a goal.';

function routeContext(input: EngineInput, features: ReturnType<typeof computeFeatures>): ScoutRouteContext {
  const topCategories = (Object.entries(features.categoryMonthly) as [TxCategory, number][])
    .filter(([c]) => !isSavingCategory(c))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([c]) => c);
  return {
    today: input.today,
    lifeStage: features.lifeStage,
    goalLabel: primaryActiveGoal(input.goals)?.label ?? null,
    debtAccounts: input.accounts
      .filter((a) => ['credit_card', 'car_loan', 'student_loan', 'line_of_credit', 'mortgage'].includes(a.type))
      .map((a) => ({ id: a.id, name: a.name })),
    topCategories,
    cushionMonths: features.cushionMonths,
    emergencyTargetMonths: features.emergencyTargetMonths,
    idleChequing: features.idleChequing,
    hasHighInterestDebt: features.highInterestDebt > 0,
  };
}

function conversationFor(userId: string, conversationId: string | null): string {
  if (conversationId) {
    if (!ownsConversation(userId, conversationId)) throw new HttpError(404, 'Conversation not found');
    return conversationId;
  }
  return latestConversationId(userId) ?? createConversation(userId);
}

function scoutMessage(text: string, blocks: ScoutBlock[], followUps: string[], source: ScoutMessage['source']): ScoutMessage {
  return { id: newId(), role: 'scout', text, blocks, followUps: followUps.slice(0, MAX_FOLLOW_UPS), source, createdAt: nowIso() };
}

export async function askScout(userId: string, message: string, conversationId: string | null): Promise<AskScoutResponse> {
  const started = Date.now();
  // With the user's strategies, so free-up-first blocks never suggest a cap that is already running.
  const input = withStrategies(userId, loadEngineInput(userId, SCOUT_HISTORY_MONTHS));
  const features = computeFeatures(input);
  const convId = conversationFor(userId, conversationId);
  const question: ScoutMessage = {
    id: newId(), role: 'user', text: message.trim(), blocks: [], followUps: [], source: null, createdAt: nowIso(),
  };
  const starters = scoutStarters(features, input.profile, input);
  const history = listMessages(convId, HISTORY_MESSAGES).map((m) => ({ role: m.role, text: m.text }));
  const context = routeContext(input, features);

  // 1) Route (AI, with the deterministic router answering if the budget runs out).
  const timeoutRoute: RoutedScout = { ...fallbackRoute(question.text, context), source: 'fallback' };
  const route = await withinBudget<RoutedScout>(
    (signal) => routeScout(ai, { question: question.text, history, context, signal }), timeoutRoute, SCOUT_BUDGET_MS,
  );
  const routedFollowUps = route.followUps.length > 0 ? route.followUps : starters;

  // 2) Build blocks (engine). The suggestion block uses the user's real pending suggestion (with its id).
  const signals = detectTrends(input, features);
  const needsSuggestion = route.blocks.some((b) => b.type === 'suggestion');
  const suggestion = needsSuggestion
    ? syncSuggestions(userId, input, features, signals)[0] ?? null
    : null;
  const ctx = { now: question.createdAt, suggestion, signals, question: question.text };
  const built = route.blocks.slice(0, MAX_BLOCKS)
    .map((req) => buildScoutBlock(req, input, features, ctx))
    .filter((b): b is ScoutBlock => b !== null);
  // An afford answer always offers its own ways forward (same questions as the afford sheet's chips).
  const affordBlock = built[0]?.type === 'afford' ? built[0] : null;
  const affordNext = affordBlock ? affordFollowUps(affordBlock.result) : [];
  const followUps = affordNext.length > 0 ? affordNext : routedFollowUps;

  // 3) Frame (AI) — or deterministic lines.
  let answer: ScoutMessage;
  let frameSource: AiText['source'] | null = null;
  if (looksLikeInjection(question.text)) {
    answer = scoutMessage(INJECTION_TEXT, [], starters, 'fallback');
  } else if (route.intent === 'out_of_scope') {
    answer = scoutMessage(OUT_OF_SCOPE_TEXT, built.slice(0, 1), followUps, 'fallback');
  } else if (built.length === 0) {
    answer = scoutMessage(NO_BLOCKS_TEXT, [], starters, 'fallback');
  } else if (affordBlock) {
    // Afford answers lead with the engine's one-line headline; the card carries the numbers. No AI call.
    answer = scoutMessage(affordBlock.result.headline, built, followUps, 'fallback');
  } else {
    const first = built[0] as ScoutBlock;
    const fallback = blockSummary(first);
    const facts = Object.assign({}, ...built.map(blockFacts)) as Record<string, number | string | boolean>;
    const framed = await withinBudget<AiText>(
      (signal) => frameScout(ai, {
        question: question.text, nudgeStyle: input.profile.nudgeStyle, facts, blockTypes: built.map((b) => b.type), fallback, signal,
      }),
      { text: fallback, source: 'fallback' }, SCOUT_BUDGET_MS,
    );
    frameSource = framed.source;
    answer = scoutMessage(framed.text, built, followUps, framed.source);
  }

  appendExchange(convId, question, answer);
  logEvent(userId, 'scout_question', {
    intent: route.intent, blockTypes: answer.blocks.map((b) => b.type), requested: route.blocks.map((b) => b.type),
    routeSource: route.source, frameSource, ms: Date.now() - started,
  });
  return { conversationId: convId, question, answer };
}

/** Latest conversation (oldest message first) plus personalised starters. */
export function scoutConversation(userId: string): ScoutConversationResponse {
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  const conversationId = latestConversationId(userId);
  return {
    conversationId,
    messages: conversationId ? listMessages(conversationId) : [],
    starters: scoutStarters(features, input.profile, input),
  };
}

export function newScoutConversation(userId: string): ScoutConversationResponse {
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  return { conversationId: createConversation(userId), messages: [], starters: scoutStarters(features, input.profile, input) };
}
