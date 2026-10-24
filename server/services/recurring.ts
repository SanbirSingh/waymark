// Recurring money: tracked items, detected candidates, "Coming up", safe to spend, heads-ups.
// The engine (engine/recurring.ts) decides schedules, matching and every number; this service loads,
// auto-logs due fixed items (one DB transaction) and persists confirmations / skips.
import type { Account, Transaction } from '../../shared/types.ts';
import type {
  ConfirmOccurrenceRequest, CreateRecurringRequest, Occurrence, RecurringItem, RecurringListResponse, SafeToSpend,
  UpcomingResponse,
} from '../../shared/recurring.ts';
import { addDays, daysBetween, localDate } from '../engine/dates.ts';
import {
  detectRecurring, headsUps, occurrencesBetween, occurrencesToAutoLog, safeToSpend, upcoming, type OccurrenceLog,
} from '../engine/recurring.ts';
import { HttpError } from '../errors.ts';
import {
  acceptedCandidateKeys, deleteRecurringItem, dismissCandidate, getOccurrenceLog, getRecurringItem, insertRecurringItem,
  latestSnapshotAt, listDismissedKeys, listOccurrenceLogs, listRecurringItems, updateRecurringItem, writeOccurrenceLog,
  type DbTx, type RecurringPatch,
} from '../repo/recurring.ts';
import { runInTransaction } from '../repo/moves.ts';
import { logEvent } from '../repo/suggestions.ts';
import { listTransactionsSince } from '../repo/transactions.ts';
import { listAccounts } from '../repo/users.ts';
import { requireUser, today } from './context.ts';
import { completeMovesForOccurrenceTx } from './moves.ts';

/** Detection looks back far enough for yearly patterns (3 occurrences). */
const DETECTION_DAYS = 1100;
/** Matching / overdue window for Coming up (engine looks back 7 days, ±3 days matching). */
const UPCOMING_LOOKBACK_DAYS = 60;
export const DEFAULT_UPCOMING_DAYS = 14;
const MAX_UPCOMING_DAYS = 90;

// ---------------------------------------------------------------------------
// Items + candidates
// ---------------------------------------------------------------------------

export function recurringFor(userId: string): RecurringListResponse {
  requireUser(userId);
  const day = today();
  const items = listRecurringItems(userId);
  const txs = listTransactionsSince(userId, addDays(day, -DETECTION_DAYS));
  const skip = [...new Set([...listDismissedKeys(userId), ...acceptedCandidateKeys(userId)])];
  return { items, candidates: detectRecurring(txs, day, items, skip) };
}

function requireOwnAccount(userId: string, accountId: string | null): void {
  if (accountId !== null && !listAccounts(userId).some((a) => a.id === accountId)) throw new HttpError(404, 'Account not found');
}

export function createRecurring(userId: string, req: CreateRecurringRequest): RecurringItem {
  requireUser(userId);
  requireOwnAccount(userId, req.accountId);
  if (req.endDate !== null && req.endDate < req.anchorDate) throw new HttpError(400, 'endDate: must be on or after anchorDate');
  if (req.candidateKey !== null && acceptedCandidateKeys(userId).includes(req.candidateKey)) {
    throw new HttpError(409, 'This one is already tracked');
  }
  const { candidateKey, ...rest } = req;
  const item = insertRecurringItem(userId, {
    ...rest, autoLog: rest.amountType === 'fixed' ? rest.autoLog : false,
    source: candidateKey !== null ? 'detected' : 'manual', status: 'active', candidateKey,
  });
  logEvent(userId, candidateKey !== null ? 'recurring_accepted' : 'recurring_created', { itemId: item.id, candidateKey, direction: item.direction });
  return item;
}

export function patchRecurring(userId: string, itemId: string, patch: RecurringPatch): RecurringItem {
  requireUser(userId);
  const current = getRecurringItem(userId, itemId);
  if (!current) throw new HttpError(404, 'Recurring item not found');
  if (patch.accountId !== undefined) requireOwnAccount(userId, patch.accountId);
  const anchor = patch.anchorDate ?? current.anchorDate;
  const end = patch.endDate === undefined ? current.endDate : patch.endDate;
  if (end !== null && end < anchor) throw new HttpError(400, 'endDate: must be on or after anchorDate');
  const amountType = patch.amountType ?? current.amountType;
  const next = amountType === 'estimate' ? { ...patch, autoLog: false } : patch;
  const updated = updateRecurringItem(userId, itemId, next);
  if (!updated) throw new HttpError(404, 'Recurring item not found');
  return updated;
}

export function removeRecurring(userId: string, itemId: string): void {
  requireUser(userId);
  if (!deleteRecurringItem(userId, itemId)) throw new HttpError(404, 'Recurring item not found');
  logEvent(userId, 'recurring_deleted', { itemId });
}

export function dismissRecurringCandidate(userId: string, key: string): void {
  requireUser(userId);
  dismissCandidate(userId, key);
  logEvent(userId, 'recurring_dismissed', { key });
}

// ---------------------------------------------------------------------------
// Coming up + safe to spend
// ---------------------------------------------------------------------------

interface UpcomingData {
  day: string;
  accounts: Account[];
  items: RecurringItem[];
  logs: OccurrenceLog[];
  transactions: Transaction[];
  chequingUpdatedAt: string | null;
}

/** Latest balance_snapshots.taken_at of the chequing account(s), else the account's updatedAt. */
function chequingUpdatedAt(accounts: Account[]): string | null {
  const chequing = accounts.filter((a) => a.type === 'chequing');
  if (chequing.length === 0) return null;
  const snaps = latestSnapshotAt(chequing.map((a) => a.id));
  return chequing.map((a) => {
    const snap = snaps.get(a.id);
    return snap && snap > a.updatedAt ? snap : a.updatedAt;
  }).sort().at(-1) ?? null;
}

function loadUpcoming(userId: string): UpcomingData {
  const day = today();
  const accounts = listAccounts(userId);
  const updatedAt = chequingUpdatedAt(accounts);
  let since = addDays(day, -UPCOMING_LOOKBACK_DAYS);
  if (updatedAt && localDate(updatedAt) < since) since = localDate(updatedAt);
  const items = listRecurringItems(userId);
  return {
    day, accounts, items, logs: listOccurrenceLogs(userId), transactions: listTransactionsSince(userId, since), chequingUpdatedAt: updatedAt,
  };
}

function safeFor(d: UpcomingData): SafeToSpend | null {
  return safeToSpend({
    accounts: d.accounts, transactions: d.transactions, items: d.items, logs: d.logs, today: d.day, chequingUpdatedAt: d.chequingUpdatedAt,
  });
}

/** Read-only: safe to spend and the bills due before the next payday (for account detail / move proposals). */
export function cashOutlook(userId: string): { safeToSpend: SafeToSpend | null; billsBeforePayday: number | null } {
  const d = loadUpcoming(userId);
  const safe = safeFor(d);
  if (!safe?.until) return { safeToSpend: safe, billsBeforePayday: null };
  const horizon = Math.max(0, daysBetween(d.day, safe.until));
  const bills = upcoming(d.items, d.transactions, d.day, horizon, d.logs)
    .filter((o) => o.direction === 'out' && (o.state === 'upcoming' || o.state === 'due') && o.dueDate >= d.day && o.dueDate < (safe.until ?? ''))
    .reduce((s, o) => s + o.amount, 0);
  return { safeToSpend: safe, billsBeforePayday: Math.round(bills * 100) / 100 };
}

/** Builds the ledger transaction for an occurrence of an item. */
function occurrenceTransaction(item: RecurringItem, dueDate: string, amount: number, note: string | null): Parameters<typeof writeOccurrenceLog>[5] {
  return {
    date: dueDate, amount, direction: item.direction, merchant: item.merchant ?? item.label, category: item.category,
    accountId: item.accountId, source: 'manual', note,
  };
}

/**
 * GET /upcoming: occurrences → auto-log due fixed auto-log items (transaction + 'logged' log, one DB
 * transaction) → recompute → safe to spend → heads-ups.
 */
export function upcomingFor(userId: string, days: number): UpcomingResponse {
  requireUser(userId);
  let d = loadUpcoming(userId);
  const first = upcoming(d.items, d.transactions, d.day, days, d.logs);
  const toLog = occurrencesToAutoLog(d.items, first);
  if (toLog.length > 0) {
    const byId = new Map(d.items.map((i) => [i.id, i]));
    runInTransaction((tx) => {
      for (const o of toLog) {
        const item = byId.get(o.itemId);
        if (!item) continue;
        writeOccurrenceLog(tx, userId, item.id, o.dueDate, 'logged', occurrenceTransaction(item, o.dueDate, item.amount, 'Logged automatically'));
      }
    });
    logEvent(userId, 'recurring_auto_logged', { count: toLog.length });
    d = loadUpcoming(userId);
  }
  const occurrences = upcoming(d.items, d.transactions, d.day, days, d.logs);
  const safe = safeFor(d);
  return { occurrences, safeToSpend: safe, headsUps: headsUps(occurrences, safe, d.day) };
}

export function parseDays(raw: string | undefined): number {
  const n = Number(raw ?? DEFAULT_UPCOMING_DAYS);
  return Number.isInteger(n) && n >= 0 && n <= MAX_UPCOMING_DAYS ? n : DEFAULT_UPCOMING_DAYS;
}

function requireOccurrence(userId: string, itemId: string, dueDate: string): RecurringItem {
  const item = getRecurringItem(userId, itemId);
  if (!item) throw new HttpError(404, 'Recurring item not found');
  if (!occurrencesBetween(item, dueDate, dueDate).includes(dueDate)) throw new HttpError(404, 'No occurrence on that date');
  return item;
}

function occurrenceOf(item: RecurringItem, dueDate: string, state: 'logged' | 'skipped', amount: number, transactionId: string | null): Occurrence {
  return {
    itemId: item.id, label: item.label, category: item.category, direction: item.direction, amount, amountType: item.amountType,
    dueDate, daysAway: daysBetween(today(), dueDate), state, transactionId,
  };
}

/**
 * Confirm: creates the transaction from the item (merchant/category/accountId, amount or override,
 * date = due date) + the 'logged' log in one DB transaction. A still-planned repeating move backed by
 * this item is marked done through the moves service's single path. Idempotent when already logged.
 */
export function confirmOccurrence(userId: string, itemId: string, dueDate: string, req: ConfirmOccurrenceRequest): Occurrence {
  requireUser(userId);
  const item = requireOccurrence(userId, itemId, dueDate);
  const existing = getOccurrenceLog(userId, itemId, dueDate);
  if (existing?.state === 'logged') return occurrenceOf(item, dueDate, 'logged', item.amount, existing.transactionId);
  const amount = req.amount ?? item.amount;
  let txId: string | null = null;
  runInTransaction((tx: DbTx) => {
    txId = writeOccurrenceLog(tx, userId, itemId, dueDate, 'logged', occurrenceTransaction(item, dueDate, amount, null))?.id ?? null;
    completeMovesForOccurrenceTx(tx, userId, itemId, amount);
  });
  logEvent(userId, 'recurring_confirmed', { itemId, dueDate, overridden: req.amount !== null });
  return occurrenceOf(item, dueDate, 'logged', Math.round(amount * 100) / 100, txId);
}

/** Skip: records 'skipped' (no transaction). A logged occurrence can't be skipped (undo the entry instead). */
export function skipOccurrence(userId: string, itemId: string, dueDate: string): Occurrence {
  requireUser(userId);
  const item = requireOccurrence(userId, itemId, dueDate);
  const existing = getOccurrenceLog(userId, itemId, dueDate);
  if (existing?.state === 'logged') throw new HttpError(409, 'Already logged — undo the entry instead');
  runInTransaction((tx) => { writeOccurrenceLog(tx, userId, itemId, dueDate, 'skipped', null); });
  logEvent(userId, 'recurring_skipped', { itemId, dueDate });
  return occurrenceOf(item, dueDate, 'skipped', item.amount, null);
}
