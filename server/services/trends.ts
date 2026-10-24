// Trends and the weekly "Scout noticed" note. The engine detects every trend; AI may only reword the
// top signals, at most once per user per ISO week. Home reads the stored note and never calls AI.
import type { AiText } from '../../shared/api.ts';
import type { TrendSignal, TrendsResponse } from '../../shared/insights.ts';
import type { Features, NudgeStyle } from '../../shared/types.ts';
import { trendNote, type AiProvider } from '../ai/index.ts';
import { computeFeatures, detectTrends, fallbackTrendNote, lastFullMonth, trendNoteFacts } from '../engine/index.ts';
import type { EngineInput } from '../engine/types.ts';
import { getTrendNote, upsertTrendNote, type StoredTrendNote } from '../repo/trends.ts';
import { ai, loadEngineInput, withinBudget } from './context.ts';

/** 13 months of history so 12-month trends have full months (same window as Ask Scout). */
export const TREND_HISTORY_MONTHS = 13;
/** The note covers the top 3 signals; a different top 3 means a different note. */
const NOTE_SIGNALS = 3;
const DAY_MS = 86_400_000;

/** ISO-8601 week of a calendar date: '2026-10-23' → '2026-W43' (weeks start Monday; week 1 holds Jan 4). */
export function isoWeek(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`isoWeek: expected YYYY-MM-DD, got "${date}"`);
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const weekday = (day.getUTCDay() + 6) % 7; // Monday = 0
  // The Thursday of this week decides which year the week belongs to.
  const thursday = new Date(day.getTime() + (3 - weekday) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const dayOfYear = Math.round((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS) + 1;
  const week = Math.ceil(dayOfYear / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Identity of the note's subject: the top-3 signal ids in rank order, joined with '|'. */
export function signalKey(signals: TrendSignal[]): string {
  return signals.slice(0, NOTE_SIGNALS).map((s) => s.id).join('|');
}

export interface TrendContext {
  input: EngineInput;
  features: Features;
  signals: TrendSignal[];
}

/** Engine input with 13 months of history, its features, and the ranked trend signals. */
export function loadTrends(userId: string): TrendContext {
  const input = loadEngineInput(userId, TREND_HISTORY_MONTHS);
  const features = computeFeatures(input);
  return { input, features, signals: detectTrends(input, features) };
}

function fallbackNote(signals: TrendSignal[]): AiText {
  return { text: fallbackTrendNote(signals), source: 'fallback' };
}

/** The stored AI note when it is from this ISO week and about the same top signals; else null. */
function reusable(row: StoredTrendNote | null, week: string, key: string): AiText | null {
  if (!row || row.week !== week || row.signalKey !== key || row.note.source === 'fallback') return null;
  return { text: row.note.text, source: 'cache' };
}

/**
 * Home's note: pure read, zero AI calls. The stored AI note when it matches this week and the current
 * top signals, otherwise the deterministic note. Null when there are no signals.
 */
export function cachedTrendNote(userId: string, signals: TrendSignal[], today: string): AiText | null {
  if (signals.length === 0) return null;
  return reusable(getTrendNote(userId), isoWeek(today), signalKey(signals)) ?? fallbackNote(signals);
}

/**
 * The weekly note, with at most one AI attempt per user per ISO week:
 * - same week, same top signals, stored AI text → that text (source 'cache');
 * - same week otherwise (signals changed, or this week's attempt fell back) → deterministic note, no AI;
 * - no row or an older week → one AI attempt within the time budget.
 *
 * Caching decision: the attempt burns the week even when it falls back (AI off, timeout, guard
 * rejection). The week is claimed (row written with the fallback) BEFORE awaiting the AI, so neither
 * a slow AI nor concurrent requests can trigger a second call; a successful answer then replaces the
 * fallback. A late answer still lands in ai_cache, so next week's identical facts are a cache hit.
 */
export async function weeklyTrendNote(
  userId: string, signals: TrendSignal[], today: string, nudgeStyle: NudgeStyle, provider: AiProvider = ai,
): Promise<AiText | null> {
  if (signals.length === 0) return null;
  const week = isoWeek(today);
  const key = signalKey(signals);
  const fallback = fallbackNote(signals);
  const row = getTrendNote(userId);
  if (row && row.week === week) return reusable(row, week, key) ?? fallback;

  upsertTrendNote(userId, week, key, fallback);
  const note = await withinBudget<AiText>(
    (signal) => trendNote(provider, { nudgeStyle, facts: trendNoteFacts(signals), fallback: fallback.text, signal }),
    fallback,
  );
  if (note.source !== 'fallback') upsertTrendNote(userId, week, key, note);
  return note;
}

/** GET /api/users/:userId/trends */
export async function trendsFor(userId: string, provider: AiProvider = ai): Promise<TrendsResponse> {
  const { input, signals } = loadTrends(userId);
  const note = await weeklyTrendNote(userId, signals, input.today, input.profile.nudgeStyle, provider);
  return { asOf: lastFullMonth(input.today), signals, note };
}
