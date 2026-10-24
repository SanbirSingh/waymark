// Recurring items, occurrence logs and dismissed candidates. Maps rows to shared/recurring.ts types.
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { CreateRecurringRequest, RecurringItem } from '../../shared/recurring.ts';
import type { Transaction } from '../../shared/types.ts';
import { db, schema } from '../db/client.ts';
import type { OccurrenceLog } from '../engine/recurring.ts';
import { newId, nowIso, round2 } from '../lib.ts';

type ItemRow = typeof schema.recurringItems.$inferSelect;
type TxRow = typeof schema.transactions.$inferSelect;
export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function toItem({ candidateKey: _candidateKey, ...rest }: ItemRow): RecurringItem {
  return rest;
}

export function listRecurringItems(userId: string): RecurringItem[] {
  return db.select().from(schema.recurringItems)
    .where(eq(schema.recurringItems.userId, userId))
    .orderBy(asc(schema.recurringItems.createdAt), asc(schema.recurringItems.id))
    .all().map(toItem);
}

export function getRecurringItem(userId: string, itemId: string): RecurringItem | null {
  const row = db.select().from(schema.recurringItems)
    .where(and(eq(schema.recurringItems.id, itemId), eq(schema.recurringItems.userId, userId))).get();
  return row ? toItem(row) : null;
}

export type NewRecurringItem = Omit<CreateRecurringRequest, 'candidateKey'> & {
  source: RecurringItem['source'];
  status: RecurringItem['status'];
  candidateKey: string | null;
};

/** Inserts an item (optionally inside an outer transaction). */
export function insertRecurringItem(userId: string, item: NewRecurringItem, tx: DbTx | typeof db = db): RecurringItem {
  const row: ItemRow = {
    id: newId(), userId, direction: item.direction, label: item.label.trim(), merchant: item.merchant?.trim() || null,
    category: item.category, accountId: item.accountId, amount: round2(item.amount), amountType: item.amountType,
    frequency: item.frequency, anchorDate: item.anchorDate, endDate: item.endDate, autoLog: item.autoLog,
    source: item.source, status: item.status, candidateKey: item.candidateKey, createdAt: nowIso(),
  };
  tx.insert(schema.recurringItems).values(row).run();
  return toItem(row);
}

export type RecurringPatch = Partial<Omit<CreateRecurringRequest, 'candidateKey'>> & { status?: RecurringItem['status'] };

export function updateRecurringItem(userId: string, itemId: string, patch: RecurringPatch, tx: DbTx | typeof db = db): RecurringItem | null {
  const set: Partial<ItemRow> = {};
  for (const [key, value] of Object.entries(patch) as [keyof RecurringPatch, unknown][]) {
    if (value === undefined) continue;
    (set as Record<string, unknown>)[key] = key === 'amount' && typeof value === 'number' ? round2(value) : value;
  }
  if (Object.keys(set).length > 0) {
    tx.update(schema.recurringItems).set(set)
      .where(and(eq(schema.recurringItems.id, itemId), eq(schema.recurringItems.userId, userId))).run();
  }
  const row = tx.select().from(schema.recurringItems)
    .where(and(eq(schema.recurringItems.id, itemId), eq(schema.recurringItems.userId, userId))).get();
  return row ? toItem(row) : null;
}

export function deleteRecurringItem(userId: string, itemId: string): boolean {
  return db.delete(schema.recurringItems)
    .where(and(eq(schema.recurringItems.id, itemId), eq(schema.recurringItems.userId, userId))).run().changes > 0;
}

/** Candidate keys of existing items (not offered again while the item exists). */
export function acceptedCandidateKeys(userId: string): string[] {
  return db.select({ key: schema.recurringItems.candidateKey }).from(schema.recurringItems)
    .where(eq(schema.recurringItems.userId, userId)).all()
    .map((r) => r.key).filter((k): k is string => k !== null);
}

export function listDismissedKeys(userId: string): string[] {
  return db.select({ key: schema.recurringDismissed.key }).from(schema.recurringDismissed)
    .where(eq(schema.recurringDismissed.userId, userId)).orderBy(desc(schema.recurringDismissed.createdAt)).all().map((r) => r.key);
}

export function dismissCandidate(userId: string, key: string): void {
  db.insert(schema.recurringDismissed).values({ userId, key, createdAt: nowIso() }).onConflictDoNothing().run();
}

export function listOccurrenceLogs(userId: string, itemIds?: string[]): OccurrenceLog[] {
  const where = itemIds
    ? and(eq(schema.recurringLogs.userId, userId), inArray(schema.recurringLogs.itemId, itemIds))
    : eq(schema.recurringLogs.userId, userId);
  return db.select({
    itemId: schema.recurringLogs.itemId, dueDate: schema.recurringLogs.dueDate,
    state: schema.recurringLogs.state, transactionId: schema.recurringLogs.transactionId,
  }).from(schema.recurringLogs).where(where).all();
}

export function getOccurrenceLog(userId: string, itemId: string, dueDate: string): OccurrenceLog | null {
  return db.select({
    itemId: schema.recurringLogs.itemId, dueDate: schema.recurringLogs.dueDate,
    state: schema.recurringLogs.state, transactionId: schema.recurringLogs.transactionId,
  }).from(schema.recurringLogs).where(and(
    eq(schema.recurringLogs.userId, userId), eq(schema.recurringLogs.itemId, itemId), eq(schema.recurringLogs.dueDate, dueDate),
  )).get() ?? null;
}

export interface OccurrenceTransaction {
  date: string;
  amount: number;
  direction: 'in' | 'out';
  merchant: string;
  category: Transaction['category'];
  accountId: string | null;
  source: Transaction['source'];
  note: string | null;
}

/**
 * Logs an occurrence: inserts its transaction (when given) and the 'logged' log row, or a 'skipped'
 * row — inside the caller's DB transaction. Replaces an earlier skip for the same occurrence.
 */
export function writeOccurrenceLog(
  tx: DbTx, userId: string, itemId: string, dueDate: string, state: 'logged' | 'skipped', transaction: OccurrenceTransaction | null,
): Transaction | null {
  let created: Transaction | null = null;
  if (transaction) {
    const row: TxRow = {
      id: newId(), userId, date: transaction.date, amount: round2(transaction.amount), direction: transaction.direction,
      merchant: transaction.merchant.trim(), category: transaction.category, accountId: transaction.accountId,
      time: null, source: transaction.source, note: transaction.note, createdAt: nowIso(),
    };
    tx.insert(schema.transactions).values(row).run();
    const { createdAt: _c, ...rest } = row;
    created = rest;
  }
  tx.insert(schema.recurringLogs).values({
    userId, itemId, dueDate, state, transactionId: created?.id ?? null, createdAt: nowIso(),
  }).onConflictDoUpdate({
    target: [schema.recurringLogs.itemId, schema.recurringLogs.dueDate],
    set: { state, transactionId: created?.id ?? null, createdAt: nowIso() },
  }).run();
  return created;
}

/** Latest balance snapshot time per account (ISO), for "when was chequing last reported". */
export function latestSnapshotAt(accountIds: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (accountIds.length === 0) return out;
  const rows = db.select({ accountId: schema.balanceSnapshots.accountId, takenAt: schema.balanceSnapshots.takenAt })
    .from(schema.balanceSnapshots).where(inArray(schema.balanceSnapshots.accountId, accountIds)).all();
  for (const r of rows) {
    const prev = out.get(r.accountId);
    if (!prev || r.takenAt > prev) out.set(r.accountId, r.takenAt);
  }
  return out;
}

export function deleteRecurringItemTx(tx: DbTx, userId: string, itemId: string): void {
  tx.delete(schema.recurringItems)
    .where(and(eq(schema.recurringItems.id, itemId), eq(schema.recurringItems.userId, userId))).run();
}
