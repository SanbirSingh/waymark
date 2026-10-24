// Weekly "Scout noticed" note: one row per user (the last AI attempt's ISO week + signal key + note).
import { eq } from 'drizzle-orm';
import type { AiText } from '../../shared/api.ts';
import { db, schema } from '../db/client.ts';
import { nowIso } from '../lib.ts';

export interface StoredTrendNote {
  /** ISO week of the last AI attempt, e.g. '2026-W43'. */
  week: string;
  /** Top-3 signal ids in rank order joined with '|'. */
  signalKey: string;
  note: AiText;
  createdAt: string;
}

export function getTrendNote(userId: string): StoredTrendNote | null {
  const row = db.select().from(schema.trendNotes).where(eq(schema.trendNotes.userId, userId)).get();
  return row ? { week: row.week, signalKey: row.signalKey, note: row.note, createdAt: row.createdAt } : null;
}

/** Inserts or replaces the user's single note row. */
export function upsertTrendNote(userId: string, week: string, signalKey: string, note: AiText): void {
  const createdAt = nowIso();
  db.insert(schema.trendNotes).values({ userId, week, signalKey, note, createdAt })
    .onConflictDoUpdate({ target: schema.trendNotes.userId, set: { week, signalKey, note, createdAt } })
    .run();
}
