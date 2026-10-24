// Transactions: reads for the engine, writes from quick-add / parsed entries / re-categorisation.
import { and, desc, eq, gte } from 'drizzle-orm';
import type { CreateTransactionRequest } from '../../shared/api.ts';
import type { Transaction, TxCategory } from '../../shared/types.ts';
import { db, schema } from '../db/client.ts';
import { newId, nowIso, round2 } from '../lib.ts';

type TxRow = typeof schema.transactions.$inferSelect;

function toTransaction({ createdAt: _createdAt, ...rest }: TxRow): Transaction {
  return rest;
}

/** All transactions on or after `sinceDate` (YYYY-MM-DD), newest first. */
export function listTransactionsSince(userId: string, sinceDate: string): Transaction[] {
  return db.select().from(schema.transactions)
    .where(and(eq(schema.transactions.userId, userId), gte(schema.transactions.date, sinceDate)))
    .orderBy(desc(schema.transactions.date), desc(schema.transactions.createdAt))
    .all().map(toTransaction);
}

export function listRecentTransactions(userId: string, limit: number): Transaction[] {
  return db.select().from(schema.transactions)
    .where(eq(schema.transactions.userId, userId))
    .orderBy(desc(schema.transactions.date), desc(schema.transactions.createdAt))
    .limit(limit)
    .all().map(toTransaction);
}

export function getTransaction(userId: string, transactionId: string): Transaction | null {
  const row = db.select().from(schema.transactions)
    .where(and(eq(schema.transactions.id, transactionId), eq(schema.transactions.userId, userId))).get();
  return row ? toTransaction(row) : null;
}

/** Inserts a transaction. `accountId` must already be validated by the service. */
export function createTransaction(
  userId: string, req: Omit<CreateTransactionRequest, 'learnCategory' | 'time'> & { time: string | null },
): Transaction {
  const row: TxRow = {
    id: newId(),
    userId,
    date: req.date,
    amount: round2(req.amount),
    direction: req.direction,
    merchant: req.merchant.trim(),
    category: req.category,
    accountId: req.accountId,
    time: req.time,
    source: req.source,
    note: req.note,
    createdAt: nowIso(),
  };
  db.insert(schema.transactions).values(row).run();
  return toTransaction(row);
}

/** Re-categorises one of the user's transactions. Returns null when it doesn't exist (or isn't theirs). */
export function updateTransactionCategory(
  userId: string, transactionId: string, category: TxCategory, accountId: string | null,
): Transaction | null {
  const result = db.update(schema.transactions).set({ category, accountId })
    .where(and(eq(schema.transactions.id, transactionId), eq(schema.transactions.userId, userId))).run();
  return result.changes > 0 ? getTransaction(userId, transactionId) : null;
}

/** Deletes one of the user's transactions. Returns false when it doesn't exist (or isn't theirs). */
export function deleteTransaction(userId: string, transactionId: string): boolean {
  const result = db.delete(schema.transactions)
    .where(and(eq(schema.transactions.id, transactionId), eq(schema.transactions.userId, userId))).run();
  return result.changes > 0;
}
