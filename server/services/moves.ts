// Guided account moves: plan → (user does it in their bank) → Done → balances + snapshots updated.
// Ask Luca never moves real money. The engine (engine/accounts.ts) decides validity and the balances to
// write; this service persists them atomically.
//
// Decisions (see engine/accounts.ts header for the balance rule):
// - A ONE-TIME move's Done writes both accounts' balances (updatedAt = snapshot takenAt = doneAt) and NO
//   ledger transaction, so expense averages stay clean and the move can never be counted twice.
// - A REPEATING move is a schedule backed by a recurring item (out, transfer_savings / loan_payment,
//   accountId = destination). Planning it creates the item (autoLog off, so Coming up already shows it);
//   Done ("I set it up") turns autoLog on. Each occurrence is then a ledger transaction (engine rule 3).
//   Confirming an occurrence of a still-planned repeating move marks it done through the SAME path
//   (finishMoveTx), so there is one way a move becomes done.
// - Moves into a mortgage are refused (prepayment rules vary; update the mortgage balance instead).
//   Moves out of a debt (cash advance / balance transfer) are allowed by the engine and returned with
//   warnings so the UI can confirm first.
import type { AccountMove, CompleteMoveRequest, CreateMoveRequest, MoveResponse, MoveWarning } from '../../shared/accounts.ts';
import type { Account } from '../../shared/types.ts';
import {
  checkMove, completeMove, estimateBalances, isDebtAccount, MoveError, moveHowTo,
  type BalanceInput, type MoveCheck, type MoveCompletion,
} from '../engine/accounts.ts';
import { addDays, localDate } from '../engine/dates.ts';
import { HttpError } from '../errors.ts';
import { nowIso } from '../lib.ts';
import {
  getMove, insertEvent, insertMove, listMoves, listSnapshots, moveTransactionIds, movesForRecurringItem,
  runInTransaction, setMoveStatus, writeBalance,
} from '../repo/moves.ts';
import { deleteRecurringItemTx, insertRecurringItem, updateRecurringItem, type DbTx } from '../repo/recurring.ts';
import { listTransactionsSince } from '../repo/transactions.ts';
import { getUser, listAccounts } from '../repo/users.ts';
import { requireUser, today } from './context.ts';

/** Ledger history loaded for balance estimates (net-worth history needs ~12 months). */
const HISTORY_DAYS = 400;

export type BalanceData = BalanceInput & { today: string };

/** Everything estimateBalances needs, with transactions back to the oldest "latest report". */
export function balanceData(userId: string, day: string = today()): BalanceData {
  const accounts = listAccounts(userId);
  const snapshots = listSnapshots(accounts.map((a) => a.id));
  let since = addDays(day, -HISTORY_DAYS);
  for (const a of accounts) {
    const latest = [a.updatedAt, ...snapshots.filter((s) => s.accountId === a.id).map((s) => s.takenAt)]
      .map(localDate).sort().at(-1) ?? day;
    if (latest < since) since = latest;
  }
  return {
    accounts, snapshots, moves: listMoves(userId), transactions: listTransactionsSince(userId, since),
    today: day, linkedTransactionIds: moveTransactionIds(userId),
  };
}

function currentBalances(data: BalanceData): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, b] of estimateBalances(data)) out.set(id, b.balance);
  return out;
}

function warningsOf(check: MoveCheck): MoveWarning[] {
  return [...check.flags];
}

/** Engine check + API rules (accounts belong to the user, never into a mortgage). Throws HttpError. */
function validate(userId: string, accounts: Account[], req: Pick<CreateMoveRequest, 'fromAccountId' | 'toAccountId' | 'amount'>,
  balances?: ReadonlyMap<string, number>): MoveCheck {
  const check = checkMove(accounts, { fromAccountId: req.fromAccountId, toAccountId: req.toAccountId, amount: req.amount, userId }, balances);
  if (check.errors.includes('unknown_account') || check.errors.includes('different_users')) throw new HttpError(404, 'Account not found');
  if (check.errors.includes('same_account')) throw new HttpError(400, 'Pick two different accounts');
  if (!check.ok) throw new HttpError(400, 'Amount must be more than $0');
  const to = accounts.find((a) => a.id === req.toAccountId);
  if (to?.type === 'mortgage') throw new HttpError(400, "Mortgage payments can't be planned as moves yet — update the mortgage balance instead");
  return check;
}

function recurringLabel(to: Account): string {
  return isDebtAccount(to) ? `${to.name} payment` : `To ${to.name}`;
}

/** Creates the move (and, when repeating, its recurring item) inside the caller's DB transaction. */
export function createMoveTx(tx: DbTx, userId: string, req: CreateMoveRequest, accounts: Account[]): AccountMove {
  const to = accounts.find((a) => a.id === req.toAccountId);
  if (!to) throw new HttpError(404, 'Account not found');
  let recurringItemId: string | null = null;
  if (req.repeat !== null) {
    recurringItemId = insertRecurringItem(userId, {
      direction: 'out', label: recurringLabel(to), merchant: to.name,
      category: isDebtAccount(to) ? 'loan_payment' : 'transfer_savings', accountId: to.id,
      amount: req.amount, amountType: 'fixed', frequency: req.repeat, anchorDate: req.date, endDate: null,
      autoLog: false, source: 'manual', status: 'active', candidateKey: null,
    }, tx).id;
  }
  const onPayday = req.repeat !== null && req.source === 'suggestion';
  const move = insertMove(userId, {
    fromAccountId: req.fromAccountId, toAccountId: req.toAccountId, amount: req.amount, date: req.date, repeat: req.repeat,
    recurringItemId, source: req.source, suggestionId: req.suggestionId, strategyId: req.strategyId,
    howTo: moveHowTo({ ...req }, accounts, { onPayday }), note: req.note,
  }, tx);
  insertEvent(tx, userId, 'move_planned', { moveId: move.id, amount: move.amount, repeat: move.repeat, source: move.source });
  return move;
}

/** Validates (with overdraw/overpay warnings against estimated balances) and plans a move. */
export function createMove(userId: string, req: CreateMoveRequest): MoveResponse {
  requireUser(userId);
  const data = balanceData(userId);
  const check = validate(userId, data.accounts, req, currentBalances(data));
  const move = runInTransaction((tx) => createMoveTx(tx, userId, req, data.accounts));
  return { ...move, warnings: warningsOf(check) };
}

/** Validation only (for callers that write the move inside another transaction). */
export function checkNewMove(userId: string, req: Pick<CreateMoveRequest, 'fromAccountId' | 'toAccountId' | 'amount'>): MoveWarning[] {
  const data = balanceData(userId);
  return warningsOf(validate(userId, data.accounts, req, currentBalances(data)));
}

/**
 * THE single path that marks a move done (Done button, or a confirmed occurrence of its recurring item).
 * Writes the engine's balances + one snapshot per account, marks the move done, (re)activates the
 * recurring item of a repeating move with auto-log on, and logs `move_done`. Runs in the caller's tx.
 */
export function finishMoveTx(tx: DbTx, userId: string, move: AccountMove, completion: MoveCompletion, at: string, via: 'done' | 'occurrence'): void {
  for (const w of completion.writes) writeBalance(tx, userId, w.accountId, w.balance, at);
  let recurringItemId = move.recurringItemId;
  if (completion.repeating && move.repeat !== null) {
    const updated = recurringItemId
      ? updateRecurringItem(userId, recurringItemId, { status: 'active', autoLog: true, amount: completion.amount }, tx)
      : null;
    if (!updated) {
      const to = listAccounts(userId).find((a) => a.id === move.toAccountId);
      if (to) {
        recurringItemId = insertRecurringItem(userId, {
          direction: 'out', label: recurringLabel(to), merchant: to.name,
          category: isDebtAccount(to) ? 'loan_payment' : 'transfer_savings', accountId: to.id, amount: completion.amount,
          amountType: 'fixed', frequency: move.repeat, anchorDate: move.date, endDate: null, autoLog: true,
          source: 'manual', status: 'active', candidateKey: null,
        }, tx).id;
      }
    }
  }
  setMoveStatus(tx, userId, move.id, { status: 'done', amount: completion.amount, doneAt: at, recurringItemId });
  insertEvent(tx, userId, 'move_done', {
    moveId: move.id, amount: completion.amount, repeat: move.repeat, flags: completion.check.flags, via,
    source: move.source, suggestionId: move.suggestionId, strategyId: move.strategyId,
  });
}

function completionFor(data: BalanceData, move: AccountMove, amount: number | null): MoveCompletion {
  try {
    return completeMove({ ...data, move, amount });
  } catch (err) {
    if (err instanceof MoveError) throw new HttpError(400, err.codes.includes('invalid_amount') ? 'Amount must be more than $0' : 'This move is no longer valid');
    throw err;
  }
}

export function markMoveDone(userId: string, moveId: string, req: CompleteMoveRequest): MoveResponse {
  requireUser(userId);
  const move = getMove(userId, moveId);
  if (!move) throw new HttpError(404, 'Move not found');
  if (move.status !== 'planned') throw new HttpError(409, move.status === 'done' ? 'This move is already done' : 'This move was cancelled');
  const data = balanceData(userId);
  const toAccount = data.accounts.find((a) => a.id === move.toAccountId);
  if (toAccount?.type === 'mortgage') throw new HttpError(400, "Mortgage payments can't be completed as moves");
  const completion = completionFor(data, move, req.amount);
  runInTransaction((tx) => finishMoveTx(tx, userId, move, completion, nowIso(), 'done'));
  const done = getMove(userId, moveId);
  if (!done) throw new Error(`move ${moveId} disappeared`);
  return { ...done, warnings: warningsOf(completion.check) };
}

/**
 * A confirmed occurrence of a recurring item that backs a still-planned repeating move: the user is
 * clearly doing it, so the move becomes done (same path as the Done button). Runs in the caller's tx.
 */
export function completeMovesForOccurrenceTx(tx: DbTx, userId: string, itemId: string, amount: number): void {
  const planned = movesForRecurringItem(userId, itemId, tx).filter((m) => m.status === 'planned' && m.repeat !== null);
  if (planned.length === 0) return;
  const data = balanceData(userId);
  for (const move of planned) finishMoveTx(tx, userId, move, completionFor(data, move, amount), nowIso(), 'occurrence');
}

/**
 * Planned → cancelled (a repeating move's not-yet-started recurring item is deleted). A done repeating
 * move can be cancelled too: that stops the schedule (item paused). A done one-time move can't be undone here.
 */
export function cancelMove(userId: string, moveId: string): AccountMove {
  requireUser(userId);
  const move = getMove(userId, moveId);
  if (!move) throw new HttpError(404, 'Move not found');
  if (move.status === 'cancelled') return move;
  if (move.status === 'done' && move.repeat === null) throw new HttpError(409, 'This move is already done — update the balance instead');
  runInTransaction((tx) => {
    if (move.recurringItemId) {
      if (move.status === 'planned') deleteRecurringItemTx(tx, userId, move.recurringItemId);
      else updateRecurringItem(userId, move.recurringItemId, { status: 'paused' }, tx);
    }
    setMoveStatus(tx, userId, move.id, { status: 'cancelled', recurringItemId: move.status === 'planned' ? null : move.recurringItemId });
    insertEvent(tx, userId, 'move_cancelled', { moveId: move.id, wasDone: move.status === 'done' });
  });
  const cancelled = getMove(userId, moveId);
  if (!cancelled) throw new Error(`move ${moveId} disappeared`);
  return cancelled;
}

export function movesFor(userId: string, status: AccountMove['status'] | null): AccountMove[] {
  if (!getUser(userId)) throw new HttpError(404, 'User not found');
  return listMoves(userId, status);
}
