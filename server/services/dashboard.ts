// Home dashboard and "here's what I understood": engine decides, AI words it (within a time budget).
import type { DashboardResponse, SuggestionView, UnderstandingResponse, UserListItem } from '../../shared/api.ts';
import type { Features, UserProfile } from '../../shared/types.ts';
import { understandUser } from '../ai/index.ts';
import { computeFeatures, hasObservedHistory, homeLine, keyFacts, selectWidgets } from '../engine/index.ts';
import { listStrategies } from '../repo/suggestions.ts';
import { activeGoal, listUsers, saveLayout } from '../repo/users.ts';
import type { EngineInput } from '../engine/types.ts';
import { ai, fallbackText, loadEngineInput, withinBudget } from './context.ts';
import { cachedTrendNote, loadTrends } from './trends.ts';
import { syncSuggestions } from './accounts.ts';

/** The engine input plus the user's strategies, so suggestions never duplicate an active strategy. */
export function withStrategies(userId: string, input: EngineInput): EngineInput {
  return { ...input, strategies: listStrategies(userId) };
}

/** Home shows the top 3 trends. */
const HOME_TRENDS = 3;

export function toListItem(profile: UserProfile, features: Pick<Features, 'lifeStage'>): UserListItem {
  return {
    id: profile.id, displayName: profile.displayName, age: profile.age, lifeStage: features.lifeStage,
    tagline: profile.tagline, isDemo: profile.isDemo,
  };
}

export function listUserItems(): UserListItem[] {
  return listUsers().map((profile) => toListItem(profile, computeFeatures(loadEngineInput(profile.id))));
}

/**
 * Home: deterministic only — zero AI calls. Shows the one top suggestion; the rest are on Plan
 * (GET /suggestions). The engine writes the one-line summary; the "Scout noticed" note is the one
 * stored by GET /trends this week (same top signals), else the deterministic note.
 * Loads 13 months of history (features use their own fixed windows) so trends match GET /trends.
 */
export async function buildDashboard(userId: string): Promise<DashboardResponse> {
  const { input, features, signals } = loadTrends(userId);
  const suggestions = syncSuggestions(userId, withStrategies(userId, input), features, signals);
  const widgets = selectWidgets(input, features, signals);
  saveLayout(userId, widgets);
  const top = suggestions[0] ?? null;
  return {
    user: toListItem(input.profile, features),
    features,
    summary: fallbackText(homeLine(input.profile.displayName, features, top?.title ?? null)),
    widgets: widgets.map((w) => ({ ...w, aiHeadline: null })),
    suggestions: top ? [{ ...top, explanation: null }] : [],
    activeGoal: activeGoal(userId),
    topTrends: signals.slice(0, HOME_TRENDS),
    trendNote: cachedTrendNote(userId, signals, input.today),
  };
}

/** All pending suggestions (max 3) for Plan's "More ideas", refreshed from the engine. */
export function listSuggestions(userId: string): SuggestionView[] {
  const { input, features, signals } = loadTrends(userId);
  return syncSuggestions(userId, withStrategies(userId, input), features, signals)
    .map((s) => ({ ...s, explanation: null }));
}

export async function buildUnderstanding(userId: string): Promise<UnderstandingResponse> {
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  const facts = keyFacts(features, input.profile, !hasObservedHistory(input.transactions, input.today));
  const fallback = fallbackText(facts.slice(0, 2).map((f) => `${f.label}: ${f.value}`).join(' · '));
  const summary = await withinBudget(
    (signal) => understandUser(ai, { profile: input.profile, lifeStage: features.lifeStage, keyFacts: facts, signal }),
    fallback,
  );
  return { lifeStage: features.lifeStage, summary, goal: activeGoal(userId), keyFacts: facts };
}
