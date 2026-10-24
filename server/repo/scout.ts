// Ask Scout conversations and messages.
import { and, asc, desc, eq } from 'drizzle-orm';
import type { ScoutMessage } from '../../shared/scout.ts';
import { db, schema } from '../db/client.ts';
import { newId, nowIso } from '../lib.ts';

type MessageRow = typeof schema.scoutMessages.$inferSelect;

function toMessage(row: MessageRow): ScoutMessage {
  return {
    id: row.id, role: row.role, text: row.text, blocks: row.blocks, followUps: row.followUps,
    source: row.source ?? null, createdAt: row.createdAt,
  };
}

export function latestConversationId(userId: string): string | null {
  const row = db.select({ id: schema.scoutConversations.id }).from(schema.scoutConversations)
    .where(eq(schema.scoutConversations.userId, userId))
    .orderBy(desc(schema.scoutConversations.updatedAt), desc(schema.scoutConversations.createdAt))
    .get();
  return row?.id ?? null;
}

/** True when the conversation exists and belongs to the user. */
export function ownsConversation(userId: string, conversationId: string): boolean {
  const row = db.select({ id: schema.scoutConversations.id }).from(schema.scoutConversations)
    .where(and(eq(schema.scoutConversations.id, conversationId), eq(schema.scoutConversations.userId, userId))).get();
  return row !== undefined;
}

export function createConversation(userId: string): string {
  const id = newId();
  const now = nowIso();
  db.insert(schema.scoutConversations).values({ id, userId, createdAt: now, updatedAt: now }).run();
  return id;
}

/** Messages oldest first; with `lastN`, only the most recent N (still oldest first). */
export function listMessages(conversationId: string, lastN?: number): ScoutMessage[] {
  const query = db.select().from(schema.scoutMessages)
    .where(eq(schema.scoutMessages.conversationId, conversationId))
    .orderBy(desc(schema.scoutMessages.createdAt), asc(schema.scoutMessages.role)); // ties: user before scout once reversed
  const rows = (lastN === undefined ? query.all() : query.limit(lastN).all()).map(toMessage);
  return rows.reverse();
}

/** Saves the user's question and Scout's answer together and bumps the conversation. */
export function appendExchange(conversationId: string, question: ScoutMessage, answer: ScoutMessage): void {
  db.transaction((tx) => {
    for (const m of [question, answer]) {
      tx.insert(schema.scoutMessages).values({
        id: m.id, conversationId, role: m.role, text: m.text, blocks: m.blocks, followUps: m.followUps,
        source: m.source, createdAt: m.createdAt,
      }).run();
    }
    tx.update(schema.scoutConversations).set({ updatedAt: answer.createdAt })
      .where(eq(schema.scoutConversations.id, conversationId)).run();
  });
}

