// Guided account moves and balance snapshots. Maps rows to shared/accounts.ts types.
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { AccountMove } from '../../shared/accounts.ts';
import { db, schema } from '../db/client.ts';
import type { BalanceSnapshot } from '../engine/accounts.ts';
import { newId, nowIso, round2 } from '../lib.ts';
import type { DbTx } from './recurring.ts';

type MoveRow = typeof schema.accountMoves.$inferSelect;

function toMove({ transactionId: _t, ...rest }: MoveRow): AccountMove {
  return rest;
}

export function listMoves(userId: string, status: AccountMove['status'] | null = null): AccountMove[] {
  const where = status
    ? and(eq(schema.accountMoves.userId, userId), eq(schema.accountMoves.status, status))
    : eq(schema.accountMoves.userId, userId);
  return db.select().from(schema.accountMoves).where(where)
    .orderBy(asc(schema.accountMoves.date), asc(schema.accountMoves.createdAt)).all().map(toMove);
}

export function getMove(userId: string, moveId: string, tx: DbTx | typeof db = db): AccountMove | null {
  const row = tx.select().from(schema.accountMoves)
    .where(and(eq(schema.accountMoves.id, moveId), eq(schema.accountMoves.userId, userId))).get();
  return row ? toMove(row) : null;
}

/** Ledger transaction ids recorded on moves (feeds accounts.linkedTransactionIds). */
export function moveTransactionIds(userId: string): Set<string> {
  return new Set(db.select({ id: schema.accountMoves.transactionId }).from(schema.accountMoves)
    .where(eq(schema.accountMoves.userId, userId)).all().map((r) => r.id).filter((id): id is string => id !== null));
}

/** Moves backed by a recurring item (repeating moves). */
export function movesForRecurringItem(userId: string, itemId: string, tx: DbTx | typeof db = db): AccountMove[] {
  return tx.select().from(schema.accountMoves)
    .where(and(eq(schema.accountMoves.userId, userId), eq(schema.accountMoves.recurringItemId, itemId)))
    .orderBy(desc(schema.accountMoves.createdAt)).all().map(toMove);
}

/** Done moves linked to any of these strategies (plan / strategy progress). */
export function doneMovesForStrategies(userId: string, strategyIds: string[]): AccountMove[] {
  if (strategyIds.length === 0) return [];
  return db.select().from(schema.accountMoves).where(and(
    eq(schema.accountMoves.userId, userId), eq(schema.accountMoves.status, 'done'), inArray(schema.accountMoves.strategyId, strategyIds),
  )).all().map(toMove);
}

export type NewMove = Omit<AccountMove, 'id' | 'userId' | 'status' | 'createdAt' | 'doneAt'>;

export function insertMove(userId: string, move: NewMove, tx: DbTx | typeof db = db): AccountMove {
  const row: MoveRow = {
    id: newId(), userId, ...move, amount: round2(move.amount), status: 'planned', transactionId: null,
    createdAt: nowIso(), doneAt: null,
  };
  tx.insert(schema.accountMoves).values(row).run();
  return toMove(row);
}

export function setMoveStatus(
  tx: DbTx | typeof db, userId: string, moveId: string,
  set: { status: AccountMove['status']; amount?: number; doneAt?: string | null; recurringItemId?: string | null; transactionId?: string | null },
): void {
  const values: Partial<MoveRow> = { status: set.status };
  if (set.amount !== undefined) values.amount = round2(set.amount);
  if (set.doneAt !== undefined) values.doneAt = set.doneAt;
  if (set.recurringItemId !== undefined) values.recurringItemId = set.recurringItemId;
  if (set.transactionId !== undefined) values.transactionId = set.transactionId;
  tx.update(schema.accountMoves).set(values)
    .where(and(eq(schema.accountMoves.id, moveId), eq(schema.accountMoves.userId, userId))).run();
}

/** Writes a reported balance: account row (balance + updatedAt) and one snapshot at the same instant. */
export function writeBalance(tx: DbTx, userId: string, accountId: string, balance: number, at: string): void {
  const changed = tx.update(schema.accounts).set({ balance: round2(balance), updatedAt: at })
    .where(and(eq(schema.accounts.id, accountId), eq(schema.accounts.userId, userId))).run().changes;
  if (changed > 0) tx.insert(schema.balanceSnapshots).values({ id: newId(), accountId, balance: round2(balance), takenAt: at }).run();
}

export function listSnapshots(accountIds: string[]): BalanceSnapshot[] {
  if (accountIds.length === 0) return [];
  return db.select({ accountId: schema.balanceSnapshots.accountId, balance: schema.balanceSnapshots.balance, takenAt: schema.balanceSnapshots.takenAt })
    .from(schema.balanceSnapshots).where(inArray(schema.balanceSnapshots.accountId, accountIds))
    .orderBy(asc(schema.balanceSnapshots.takenAt)).all();
}

export function runInTransaction<T>(work: (tx: DbTx) => T): T {
  return db.transaction(work);
}

/** Product event written inside the caller's DB transaction. */
export function insertEvent(tx: DbTx, userId: string, type: string, payload: Record<string, unknown>): void {
  tx.insert(schema.events).values({ id: newId(), userId, type, payload, createdAt: nowIso() }).run();
}
