import { db } from '../db/client.ts';
import { CachedProvider } from './cache.ts';
import { ClaudeCliProvider } from './claudeCli.ts';
import type { AiProvider } from './provider.ts';

export function createAi(): AiProvider {
  return new CachedProvider(new ClaudeCliProvider(), db);
}

export type { AiProvider, AiRequest, AiResult, AiTask } from './provider.ts';
export { ClaudeCliProvider } from './claudeCli.ts';
export { CachedProvider } from './cache.ts';
export { guardText } from './guard.ts';
export { parseEntry } from './tasks/parseEntry.ts';
export { parseReceipt } from './tasks/parseReceipt.ts';
export { parseGoal } from './tasks/parseGoal.ts';
export type { ParsedGoal } from './tasks/parseGoal.ts';
export { understandUser } from './tasks/understandUser.ts';
export { dashboardSummary } from './tasks/dashboardSummary.ts';
export type { DashboardFeatures } from './tasks/dashboardSummary.ts';
export { widgetHeadlines } from './tasks/widgetHeadlines.ts';
export { explainSuggestions } from './tasks/explainSuggestions.ts';
export { explainAffordability } from './tasks/explainAffordability.ts';
export { routeScout, fallbackRoute } from './tasks/scoutRoute.ts';
export type { ScoutRouteInput, ScoutRouteContext, RoutedScout } from './tasks/scoutRoute.ts';
export { frameScout } from './tasks/scoutFrame.ts';
export type { FrameScoutInput } from './tasks/scoutFrame.ts';
export { parsePlanTurn, fallbackPlanTurn, framePlanReply, checkInNote, reviewNote } from './tasks/planChat.ts';
export type { PlanTurnInput, PlanTurn, PlanPace, PlanIntent, PlanNoteInput } from './tasks/planChat.ts';
export { trendNote } from './tasks/trendNote.ts';
export { classifyPurchase, fallbackClassify } from './tasks/classifyPurchase.ts';
export type { ClassifyPurchaseInput } from './tasks/classifyPurchase.ts';
