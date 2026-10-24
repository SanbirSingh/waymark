// Accounts engine: estimated balances, account views, net worth, and guided money moves.
// Pure and deterministic (no I/O). Ask Luca never moves real money: a move is something Luca proposes,
// the user does in their bank app, and confirms with "Done".
//
// BALANCE ESTIMATION RULE (shared by every function here)
//   1. Each account starts from its latest REPORTED balance: account.balance @ account.updatedAt or the
//      newest balance snapshot, whichever is later (ties → the account row).
//   2. One-time DONE moves (repeat === null) whose doneAt is after that report are applied to both legs.
//      Repeating moves are schedules: setting one up moves no money. Their occurrences arrive as ledger
//      transactions (recurring items with an accountId) and are handled by rule 3.
//   3. Logged transactions after the report are applied the same way recurring.safeToSpend does:
//      everyday income/spending hits the primary chequing account; a transaction whose accountId is a
//      chequing account is skipped; on the report's own day a transaction counts only if its time is
//      later, or — when either time is unknown — only if it lowers the balance (the safer estimate).
//      transfer_savings / investments / loan_payment transactions that carry an accountId also land on
//      that account (savings +, debt −). Debt payments reduce the debt by the full amount (interest is
//      not modelled — the user refreshes balances from statements).
//   4. MOVES ARE THE SOURCE OF TRUTH: a transaction that records the same event as a done move (listed
//      in `linkedTransactionIds`, or same destination, same amount, within 3 days) is ignored, so a move
//      is never counted twice.
//   Debts never go below 0. Chequing may go negative (an overdraft is real information).
//
// Dates are local calendar strings (YYYY-MM-DD); timestamps are ISO-8601 and converted to the local
// date/time before comparing with transaction dates (no UTC drift). Money is rounded to cents.

import { ACCOUNT_GROUP } from '../../shared/accounts.ts';
import type {
  AccountDetail, AccountGroup, AccountMove, AccountsOverview, AccountView, MissingAccount, MoveProposal,
} from '../../shared/accounts.ts';
import type { RecurringFrequency } from '../../shared/recurring.ts';
import type {
  Account, AccountType, Features, Goal, PayPattern, Transaction, TxCategory, UserProfile, WhyBreakdown, WhyRow,
} from '../../shared/types.ts';
import {
  addDays, addMonths, daysBetween, fullMonthsBefore, localDate, monthBounds, monthKey, shiftMonth,
} from './dates.ts';
import { activeMonths, hasHomeIntent, isHighInterest, monthlySurplus, paymentAccountId, STARTER_BUFFER } from './features.ts';
import { monthlyInterestOn, payoffMonths, rateForPayoff } from './finance.ts';
import { formatCad, formatMonths, round, roundDownTo, safeDiv } from './format.ts';
import { isDebtCategory } from './labels.ts';
import { estimateTfsaRoom, FHSA_ANNUAL_LIMIT, FHSA_LIFETIME_LIMIT, LIMITS_YEAR } from './limits.ts';
import { savingTransfers } from './rules/foundation.ts';
import { sizeMonthly } from './rules/helpers.ts';
import { cad, monthYear, pct, perMo, row, shortDate, signedCad, signedPerMo, why } from './why.ts';

// ---------------------------------------------------------------------------
// Thresholds (kept together for review)
// ---------------------------------------------------------------------------

const DEBT_TYPES: ReadonlySet<AccountType> = new Set<AccountType>([
  'credit_card', 'car_loan', 'student_loan', 'line_of_credit', 'mortgage',
]);
/** Ledger categories that move money between the user's own accounts when they carry an accountId. */
const LINKED_CATEGORIES: ReadonlySet<TxCategory> = new Set<TxCategory>(['transfer_savings', 'investments', 'loan_payment']);
/** A logged transfer within this many days of a done move, same destination and amount, is the same event. */
const MOVE_MATCH_DAYS = 3;
/** Typical Canadian card minimum when no payments are observed: ~3% of the balance (at least $10). */
const MIN_PAYMENT_PCT = 0.03;
const MIN_PAYMENT_FLOOR = 10;
const MAX_AMORTIZE_MONTHS = 600;
/** Same trigger as the idle_chequing rule. */
const IDLE_TRIGGER = 500;
/** Same buffer as recurring.safeToSpend: max($50, 5% of a payday). */
const BUFFER_MIN = 50;
const BUFFER_PCT_OF_PAYDAY = 0.05;
const MIN_SURPLUS_FOR_SAVING = 50;
const MIN_REPEAT_AMOUNT = 10;
const LUMP_STEP = 50;
const PAYDAY_STEP = 5;
const MAX_PROPOSALS = 3;
const MAX_PLANNED = 5;
const MAX_MISSING = 2;
const MAX_HISTORY_MONTHS = 12;
const MAX_DETAIL_ITEMS = 20;
const MAX_DETAIL_HISTORY = 60;
const FHSA_MIN_AGE = 18;
const FHSA_MAX_AGE = 71;

const GROUP_ORDER: readonly AccountGroup[] = ['cash', 'registered', 'debt'];
const GROUP_LABEL: Record<AccountGroup, string> = { cash: 'Cash', registered: 'Registered', debt: 'Debt' };
const TYPE_ORDER: readonly AccountType[] = [
  'chequing', 'savings', 'tfsa', 'fhsa', 'rrsp', 'credit_card', 'line_of_credit', 'car_loan', 'student_loan', 'mortgage',
];

export const PAYDAYS_PER_MONTH: Record<PayPattern, number> = { biweekly: 26 / 12, semimonthly: 2, monthly: 1, irregular: 1 };
const PAY_FREQUENCY: Record<PayPattern, RecurringFrequency> = {
  biweekly: 'biweekly', semimonthly: 'semimonthly', monthly: 'monthly', irregular: 'monthly',
};
const PER_YEAR: Record<RecurringFrequency, number> = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12, yearly: 1 };

// ---------------------------------------------------------------------------
// Public input / output types
// ---------------------------------------------------------------------------

/** A row of balance_snapshots. */
export interface BalanceSnapshot {
  accountId: string;
  balance: number;
  takenAt: string;                    // ISO timestamp (or YYYY-MM-DD)
}

export interface EstimatedBalance {
  balance: number;
  isEstimate: boolean;                // moves or flows were applied since the last report
  lastReportedAt: string;             // the report the estimate starts from
}

export interface BalanceInput {
  accounts: Account[];
  snapshots: BalanceSnapshot[];
  moves: AccountMove[];
  transactions: Transaction[];
  /** Local YYYY-MM-DD; transactions dated after it are ignored (as in safeToSpend). */
  today?: string;
  /** Transactions known to record a done move (e.g. account_moves.transaction_id); never counted twice. */
  linkedTransactionIds?: ReadonlySet<string>;
}

export interface MoveInput {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  userId?: string;                    // when given, both accounts must belong to this user
}

export type MoveErrorCode = 'unknown_account' | 'different_users' | 'same_account' | 'invalid_amount';
export type MoveFlag =
  | 'cash_advance'                    // debt → asset: borrowing, usually charged interest right away
  | 'balance_transfer'                // debt → debt
  | 'overpayment'                     // pays more than is owed; the debt stops at 0
  | 'overdraw';                       // more than the (estimated) source balance

export type MoveKind = 'transfer' | 'debt_payment' | 'cash_advance' | 'balance_transfer';

export interface MoveCheck {
  ok: boolean;
  kind: MoveKind | null;
  errors: MoveErrorCode[];
  flags: MoveFlag[];
  overpayment: number;                // amount above what was owed (0 if none)
}

export class MoveError extends Error {
  readonly codes: MoveErrorCode[];
  constructor(codes: MoveErrorCode[]) {
    super(`Invalid move: ${codes.join(', ')}`);
    this.name = 'MoveError';
    this.codes = codes;
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

export function isDebtAccount(account: Account): boolean {
  return DEBT_TYPES.has(account.type);
}

function finite(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

interface Stamp {
  ms: number;
  date: string;                       // local YYYY-MM-DD
  time: string | null;                // local HH:MM, null for a plain date
}

/** Local date + time for a stored value. A plain date is treated as the start of that local day. */
function stampOf(value: string): Stamp {
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (plain) {
    const [y, m, d] = value.split('-').map(Number);
    return { ms: new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).getTime(), date: value, time: null };
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return stampOf(value.slice(0, 10));
  const d = new Date(ms);
  return { ms, date: localDate(value), time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
}

function moveStamp(move: AccountMove): Stamp {
  return stampOf(move.doneAt ?? move.date);
}

function isOneTimeDone(move: AccountMove): boolean {
  return move.status === 'done' && move.repeat === null && Number.isFinite(move.amount) && move.amount > 0;
}

/** Everyday flows land here: the chequing account with the largest reported balance (ties → id). */
export function primaryChequingId(accounts: Account[]): string | null {
  const chequing = accounts.filter((a) => a.type === 'chequing')
    .sort((a, b) => finite(b.balance) - finite(a.balance) || a.id.localeCompare(b.id));
  return chequing[0]?.id ?? null;
}

/** Signed change per account for a move, in each account's own direction (debt owed: + more owed). */
function moveDeltas(byId: ReadonlyMap<string, Account>, move: MoveInput): [string, number][] {
  const from = byId.get(move.fromAccountId);
  const to = byId.get(move.toAccountId);
  if (!from || !to) return [];
  const amount = round(move.amount);
  return [
    [from.id, isDebtAccount(from) ? amount : -amount],
    [to.id, isDebtAccount(to) ? -amount : amount],
  ];
}

// ---------------------------------------------------------------------------
// 1. Moves
// ---------------------------------------------------------------------------

/** Validates a move and describes its effect. `balances` (estimated, optional) enables overpay/overdraw flags. */
export function checkMove(accounts: Account[], move: MoveInput, balances?: ReadonlyMap<string, number>): MoveCheck {
  const errors: MoveErrorCode[] = [];
  const from = accounts.find((a) => a.id === move.fromAccountId);
  const to = accounts.find((a) => a.id === move.toAccountId);
  if (!from || !to) errors.push('unknown_account');
  if (move.fromAccountId === move.toAccountId) errors.push('same_account');
  if (from && to && (from.userId !== to.userId || (move.userId !== undefined && from.userId !== move.userId))) {
    errors.push('different_users');
  }
  if (!Number.isFinite(move.amount) || move.amount <= 0) errors.push('invalid_amount');
  if (errors.length > 0 || !from || !to) return { ok: false, kind: null, errors, flags: [], overpayment: 0 };

  const fromDebt = isDebtAccount(from);
  const toDebt = isDebtAccount(to);
  const kind: MoveKind = fromDebt ? (toDebt ? 'balance_transfer' : 'cash_advance') : (toDebt ? 'debt_payment' : 'transfer');
  const flags: MoveFlag[] = [];
  if (kind === 'cash_advance') flags.push('cash_advance');
  if (kind === 'balance_transfer') flags.push('balance_transfer');
  const amount = round(move.amount);
  const owed = balances?.get(to.id) ?? to.balance;
  const overpayment = toDebt ? round(Math.max(0, amount - Math.max(0, finite(owed)))) : 0;
  if (overpayment > 0) flags.push('overpayment');
  const available = balances?.get(from.id) ?? from.balance;
  if (!fromDebt && amount > finite(available)) flags.push('overdraw');
  return { ok: true, kind, errors: [], flags, overpayment };
}

/**
 * New balances after a move (input map is not changed). Asset → asset: from −, to +. Asset → debt: the
 * debt goes down, floored at 0 (the overpayment is reported by checkMove). Debt → asset (cash advance)
 * and debt → debt are allowed but flagged by checkMove. Throws MoveError on an invalid move.
 */
export function applyMove(
  balances: ReadonlyMap<string, number>, accounts: Account[], move: MoveInput,
): Map<string, number> {
  const check = checkMove(accounts, move, balances);
  if (!check.ok) throw new MoveError(check.errors);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const out = new Map(balances);
  for (const [id, delta] of moveDeltas(byId, move)) {
    const account = byId.get(id);
    if (!account) continue;
    const next = finite(balances.get(id) ?? account.balance) + delta;
    out.set(id, round(isDebtAccount(account) ? Math.max(0, next) : next));
  }
  return out;
}

/**
 * Transactions that record the same event as a done one-time move: logged to the move's destination
 * (accountId, or the only debt for unlinked loan payments), same amount to the cent, within 3 days.
 * Each transaction matches at most one move, nearest date first.
 */
export function linkedMoveTransactionIds(moves: AccountMove[], transactions: Transaction[], accounts: Account[]): Set<string> {
  const used = new Set<string>();
  const done = moves.filter(isOneTimeDone)
    .sort((a, b) => moveStamp(a).ms - moveStamp(b).ms || a.id.localeCompare(b.id));
  for (const move of done) {
    const day = moveStamp(move).date;
    let best: Transaction | null = null;
    let bestGap = Infinity;
    for (const tx of transactions) {
      if (used.has(tx.id) || tx.direction !== 'out' || !LINKED_CATEGORIES.has(tx.category)) continue;
      const dest = isDebtCategory(tx.category) ? paymentAccountId(tx, accounts) : tx.accountId;
      if (dest !== move.toAccountId || Math.abs(tx.amount - move.amount) >= 0.005) continue;
      const gap = Math.abs(daysBetween(day, tx.date));
      if (gap > MOVE_MATCH_DAYS) continue;
      if (gap < bestGap || (gap === bestGap && best !== null && tx.id < best.id)) {
        best = tx;
        bestGap = gap;
      }
    }
    if (best) used.add(best.id);
  }
  return used;
}

// ---------------------------------------------------------------------------
// 2. Balance estimation
// ---------------------------------------------------------------------------

interface Report {
  balance: number;
  at: string;
  stamp: Stamp;
}

function latestReport(account: Account, snapshots: BalanceSnapshot[], cutoff: string | null): Report | null {
  const reports: Report[] = [
    { balance: finite(account.balance), at: account.updatedAt, stamp: stampOf(account.updatedAt) },
    ...snapshots.map((s) => ({ balance: finite(s.balance), at: s.takenAt, stamp: stampOf(s.takenAt) })),
  ];
  let best: Report | null = null;
  for (const r of reports) {
    if (cutoff !== null && r.stamp.date > cutoff) continue;
    if (!best || r.stamp.ms > best.stamp.ms) best = r;
  }
  return best;
}

/** Same-day rule from recurring.safeToSpend: later time counts; unknown time counts only if it lowers. */
function countsAfter(tx: Transaction, base: Stamp, lowers: boolean): boolean {
  if (tx.date !== base.date) return tx.date > base.date;
  if (tx.time && base.time) return tx.time > base.time;
  return lowers;
}

/** Balance effects of one logged transaction (see rule 3 in the header). */
function flowEffects(
  tx: Transaction, accounts: Account[], byId: ReadonlyMap<string, Account>, primaryId: string | null,
): [string, number][] {
  if (!primaryId || !Number.isFinite(tx.amount) || tx.amount <= 0) return [];
  if (tx.accountId && byId.get(tx.accountId)?.type === 'chequing') return [];
  const sign = tx.direction === 'in' ? 1 : -1;
  const effects: [string, number][] = [[primaryId, sign * tx.amount]];
  if (LINKED_CATEGORIES.has(tx.category)) {
    const destId = isDebtCategory(tx.category) ? paymentAccountId(tx, accounts) : tx.accountId;
    const dest = destId ? byId.get(destId) : undefined;
    if (dest && dest.type !== 'chequing') {
      // Money leaving chequing ('out') arrives at the destination: savings up, debt owed down.
      effects.push([dest.id, isDebtAccount(dest) ? sign * tx.amount : -sign * tx.amount]);
    }
  }
  return effects;
}

/** Estimated balances as of the end of local day `cutoff` (null = now: every report, every move). */
function estimateAt(input: BalanceInput, cutoff: string | null): Map<string, EstimatedBalance> {
  const { accounts } = input;
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const snapsByAccount = new Map<string, BalanceSnapshot[]>();
  for (const s of input.snapshots) snapsByAccount.set(s.accountId, [...(snapsByAccount.get(s.accountId) ?? []), s]);

  const bases = new Map<string, Report>();
  for (const a of accounts) {
    const r = latestReport(a, snapsByAccount.get(a.id) ?? [], cutoff);
    if (r) bases.set(a.id, r);
  }
  const delta = new Map<string, number>();
  const add = (id: string, d: number): void => { delta.set(id, (delta.get(id) ?? 0) + d); };

  for (const move of input.moves) {
    if (!isOneTimeDone(move)) continue;
    const at = moveStamp(move);
    if (cutoff !== null && at.date > cutoff) continue;
    for (const [id, d] of moveDeltas(byId, move)) {
      const base = bases.get(id);
      if (base && at.ms > base.stamp.ms) add(id, d);
    }
  }

  const linked = linkedMoveTransactionIds(input.moves, input.transactions, accounts);
  for (const id of input.linkedTransactionIds ?? []) linked.add(id);
  const primaryId = primaryChequingId(accounts);
  const limit = [cutoff, input.today].filter((d): d is string => typeof d === 'string').sort()[0] ?? null;
  for (const tx of input.transactions) {
    if (linked.has(tx.id) || (limit !== null && tx.date > limit)) continue;
    for (const [id, d] of flowEffects(tx, accounts, byId, primaryId)) {
      const account = byId.get(id);
      const base = bases.get(id);
      if (!account || !base) continue;
      const lowers = isDebtAccount(account) ? d > 0 : d < 0;
      if (countsAfter(tx, base.stamp, lowers)) add(id, d);
    }
  }

  const out = new Map<string, EstimatedBalance>();
  for (const [id, base] of bases) {
    const account = byId.get(id);
    if (!account) continue;
    const d = delta.get(id);
    const raw = base.balance + (d ?? 0);
    out.set(id, {
      balance: round(isDebtAccount(account) ? Math.max(0, raw) : raw),
      isEstimate: d !== undefined,
      lastReportedAt: base.at,
    });
  }
  return out;
}

/** Current estimated balance per account (see the estimation rule at the top of this file). */
export function estimateBalances(input: BalanceInput): Map<string, EstimatedBalance> {
  return estimateAt(input, null);
}

/** Estimated balances at the end of a past local day; accounts with no report by then are absent. */
export function estimateBalancesOn(input: BalanceInput, date: string): Map<string, EstimatedBalance> {
  return estimateAt(input, date);
}

// ---------------------------------------------------------------------------
// 3. Account views
// ---------------------------------------------------------------------------

export interface ViewsInput extends BalanceInput {
  today: string;
  age: number;
  /** Precomputed estimateBalances(...) result, to avoid recomputing. */
  estimates?: Map<string, EstimatedBalance>;
}

/** Contributions into an account this calendar year: done one-time moves + linked logged transfers. */
function contributionsThisYear(input: BalanceInput, accountIds: ReadonlySet<string>, year: string): number {
  let total = 0;
  for (const m of input.moves) {
    if (isOneTimeDone(m) && accountIds.has(m.toAccountId) && moveStamp(m).date.startsWith(year)) total += m.amount;
  }
  const linked = linkedMoveTransactionIds(input.moves, input.transactions, input.accounts);
  for (const tx of input.transactions) {
    if (linked.has(tx.id) || !tx.accountId || !accountIds.has(tx.accountId) || !tx.date.startsWith(year)) continue;
    if (!LINKED_CATEGORIES.has(tx.category) || !Number.isFinite(tx.amount)) continue;
    total += tx.direction === 'out' ? tx.amount : -tx.amount;
  }
  return Math.max(0, total);
}

/**
 * ROUGH contribution-room estimates (education, not tax advice).
 * TFSA: cumulative room since 18 (limits.estimateTfsaRoom, assumes resident since 18 and no
 * withdrawals) minus today's TFSA balances — balance is a proxy for contributions, so growth makes this
 * conservative. FHSA: this year's $8,000 minus contributions logged this year, never above the $40,000
 * lifetime limit minus the balance (carry-forward is ignored).
 */
function registeredRoom(input: BalanceInput, age: number, today: string, balances: ReadonlyMap<string, number>): { tfsa: number; fhsa: number } {
  const sumOf = (type: AccountType): number =>
    input.accounts.filter((a) => a.type === type).reduce((s, a) => s + Math.max(0, balances.get(a.id) ?? a.balance), 0);
  const year = Math.min(Number(today.slice(0, 4)) || LIMITS_YEAR, LIMITS_YEAR);
  const tfsa = Math.max(0, estimateTfsaRoom(age, year) - sumOf('tfsa'));
  const fhsaIds = new Set(input.accounts.filter((a) => a.type === 'fhsa').map((a) => a.id));
  const annualLeft = FHSA_ANNUAL_LIMIT.amount - contributionsThisYear(input, fhsaIds, today.slice(0, 4));
  const fhsa = Math.max(0, Math.min(annualLeft, FHSA_LIFETIME_LIMIT.amount - sumOf('fhsa')));
  return { tfsa: round(tfsa), fhsa: round(fhsa) };
}

function compareViews(a: AccountView, b: AccountView): number {
  return GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)
    || TYPE_ORDER.indexOf(a.account.type) - TYPE_ORDER.indexOf(b.account.type)
    || b.balance - a.balance
    || a.account.name.localeCompare(b.account.name)
    || a.account.id.localeCompare(b.account.id);
}

/** One view per account, ordered cash → registered → debt. */
export function accountViews(input: ViewsInput): AccountView[] {
  const now = input.estimates ?? estimateBalances(input);
  const monthStart = estimateAt(input, addDays(`${monthKey(input.today)}-01`, -1));
  const balances = new Map<string, number>();
  for (const a of input.accounts) balances.set(a.id, now.get(a.id)?.balance ?? round(finite(a.balance)));
  const room = registeredRoom(input, input.age, input.today, balances);

  const views = input.accounts.map((account): AccountView => {
    const est = now.get(account.id);
    const balance = balances.get(account.id) ?? 0;
    const start = monthStart.get(account.id);
    const debt = isDebtAccount(account);
    const rate = debt ? rateForPayoff(account) : account.interestRate;
    return {
      account,
      group: ACCOUNT_GROUP[account.type],
      balance,
      isEstimate: est?.isEstimate ?? false,
      lastReportedAt: est?.lastReportedAt ?? account.updatedAt,
      changeThisMonth: start ? round(balance - start.balance) : null,
      monthlyInterest: rate !== null ? round(monthlyInterestOn(Math.max(0, balance), rate)) : null,
      roomLeft: account.type === 'tfsa' ? room.tfsa : account.type === 'fhsa' ? room.fhsa : null,
    };
  });
  return views.sort(compareViews);
}

// ---------------------------------------------------------------------------
// 4. Overview (Home)
// ---------------------------------------------------------------------------

export interface OverviewInput extends BalanceInput {
  today: string;
  profile: UserProfile;
  goals: Goal[];
  features: Features;
}

/**
 * NET WORTH RULE (shared with features.netWorth): with no known home value, the home AND the mortgage are
 * left out (financial net worth, see netWorthNote); with a home value, net worth = assets + home − all debts.
 */
function countsInNetWorth(account: Account, homeValue: number | null): boolean {
  return account.type !== 'mortgage' || homeValue !== null;
}

function homeValueOf(input: OverviewInput): number | null {
  const v = input.profile.homeValue ?? null;
  return v !== null && Number.isFinite(v) && v >= 0 ? v : null;
}

function netWorthOf(accounts: Account[], balances: ReadonlyMap<string, EstimatedBalance>, homeValue: number | null): number | null {
  let total = homeValue ?? 0;
  let known = 0;
  for (const a of accounts) {
    const b = balances.get(a.id);
    if (!b || !countsInNetWorth(a, homeValue)) continue;
    known += 1;
    total += isDebtAccount(a) ? -b.balance : b.balance;
  }
  return known > 0 ? round(total) : null;
}

/**
 * Month-end net worth, oldest first, ≤ 12 points: full months from the month of the first report,
 * and the current month (as of today) last. A month counts only the accounts reported by then.
 */
function netWorthHistory(input: OverviewInput, now: ReadonlyMap<string, EstimatedBalance>): { month: string; value: number }[] {
  const firstDates = input.accounts.flatMap((a) => [
    stampOf(a.updatedAt).date, ...input.snapshots.filter((s) => s.accountId === a.id).map((s) => stampOf(s.takenAt).date),
  ]).sort();
  const current = monthKey(input.today);
  const first = firstDates[0] ? monthKey(firstDates[0]) : current;
  const out: { month: string; value: number }[] = [];
  for (let i = MAX_HISTORY_MONTHS - 1; i >= 1; i -= 1) {
    const month = shiftMonth(current, -i);
    if (month < first) continue;
    const value = netWorthOf(input.accounts, estimateAt(input, monthBounds(month)[1]), homeValueOf(input));
    if (value !== null) out.push({ month, value });
  }
  const today = netWorthOf(input.accounts, now, homeValueOf(input));
  if (today !== null) out.push({ month: current, value: today });
  return out;
}

/** Change over 30 days, counting only accounts that were already reported 30 days ago. */
function netWorthChange30d(input: OverviewInput, now: ReadonlyMap<string, EstimatedBalance>): number | null {
  const then = estimateAt(input, addDays(input.today, -30));
  let change = 0;
  let known = 0;
  const homeValue = homeValueOf(input);
  for (const a of input.accounts) {
    const before = then.get(a.id);
    const after = now.get(a.id);
    if (!before || !after || !countsInNetWorth(a, homeValue)) continue;
    known += 1;
    change += (isDebtAccount(a) ? -1 : 1) * (after.balance - before.balance);
  }
  return known > 0 ? round(change) : null;
}

function missingAccounts(input: OverviewInput, views: AccountView[]): MissingAccount[] {
  const { profile, accounts, features } = input;
  const has = (type: AccountType): boolean => accounts.some((a) => a.type === type);
  const out: MissingAccount[] = [];
  if (has('mortgage') && homeValueOf(input) === null) {
    out.push({ type: 'mortgage', label: "Add your home's value", note: 'So net worth can include your home and mortgage' });
  }
  if (!has('tfsa') && profile.age >= 18) {
    const room = estimateTfsaRoom(profile.age, Math.min(Number(input.today.slice(0, 4)) || LIMITS_YEAR, LIMITS_YEAR));
    out.push({ type: 'tfsa', label: 'Open a TFSA', note: `Up to ${formatCad(room)} of room if you never contributed` });
  }
  const renting = profile.housing === 'rent' || features.rentDetected;
  if (!has('fhsa') && renting && profile.age >= FHSA_MIN_AGE && profile.age <= FHSA_MAX_AGE
    && hasHomeIntent(profile, input.goals, accounts)) {
    out.push({ type: 'fhsa', label: 'Open an FHSA', note: `${formatCad(FHSA_ANNUAL_LIMIT.amount)}/yr toward a first home, tax-deductible` });
  }
  const chequing = views.filter((v) => v.account.type === 'chequing').reduce((s, v) => s + v.balance, 0);
  if (!has('savings') && chequing - features.monthlyEssentials >= IDLE_TRIGGER) {
    out.push({ type: 'savings', label: 'Open a savings account', note: 'Earns interest and keeps your cushion apart' });
  }
  return out.slice(0, MAX_MISSING);
}

function plannedSoonest(moves: AccountMove[]): AccountMove[] {
  return moves.filter((m) => m.status === 'planned')
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .slice(0, MAX_PLANNED);
}

export function accountsOverview(input: OverviewInput): AccountsOverview {
  const now = estimateBalances(input);
  const views = accountViews({ ...input, age: input.profile.age, estimates: now });
  const groups = GROUP_ORDER.map((group) => {
    const accounts = views.filter((v) => v.group === group);
    return { group, label: GROUP_LABEL[group], total: round(accounts.reduce((s, v) => s + v.balance, 0)), accounts };
  }).filter((g) => g.accounts.length > 0);
  const homeValue = homeValueOf(input);
  const assets = views.filter((v) => v.group !== 'debt').reduce((s, v) => s + v.balance, 0);
  const debts = views.filter((v) => v.group === 'debt' && countsInNetWorth(v.account, homeValue)).reduce((s, v) => s + v.balance, 0);
  const hasMortgage = input.accounts.some((a) => a.type === 'mortgage');
  return {
    netWorth: round(assets + (homeValue ?? 0) - debts),
    netWorthNote: hasMortgage && homeValue === null ? 'Excludes your home and mortgage' : null,
    netWorthChange30d: netWorthChange30d(input, now),
    netWorthHistory: netWorthHistory(input, now),
    groups,
    missing: missingAccounts(input, views),
    plannedMoves: plannedSoonest(input.moves),
  };
}

// ---------------------------------------------------------------------------
// 5. Account detail
// ---------------------------------------------------------------------------

export interface DetailInput extends OverviewInput {
  accountId: string;
  /** recurring.safeToSpend(...).amount when known; used in the chequing "why". */
  safeToSpend?: number | null;
}

interface Amortization {
  months: number;
  interest: number;
}

/** Month-by-month payoff at a fixed payment; null when it never clears within 50 years. */
export function amortize(balance: number, ratePct: number, payment: number): Amortization | null {
  if (!(balance > 0)) return { months: 0, interest: 0 };
  if (!Number.isFinite(payment) || payment <= 0 || !Number.isFinite(ratePct)) return null;
  const r = ratePct / 1200;
  let b = balance;
  let interest = 0;
  for (let m = 1; m <= MAX_AMORTIZE_MONTHS; m += 1) {
    const i = b * r;
    if (m === 1 && payment <= i) return null;
    interest += i;
    b = b + i - payment;
    if (b <= 0.005) return { months: m, interest: round(interest) };
  }
  return null;
}

/** Average monthly payment observed into a debt over the last 3 full months with history (+ done moves). */
export function observedMonthlyPayment(input: BalanceInput & { today: string }, account: Account): number {
  const months = activeMonths(input.transactions, fullMonthsBefore(input.today, 3));
  if (months.length === 0) return 0;
  const window = new Set(months);
  const linked = linkedMoveTransactionIds(input.moves, input.transactions, input.accounts);
  let total = 0;
  for (const tx of input.transactions) {
    if (linked.has(tx.id) || !window.has(monthKey(tx.date)) || !Number.isFinite(tx.amount)) continue;
    const dest = isDebtCategory(tx.category) ? paymentAccountId(tx, input.accounts)
      : tx.category === 'mortgage' ? tx.accountId : null;
    if (dest !== account.id) continue;
    total += tx.direction === 'out' ? tx.amount : -tx.amount;
  }
  for (const m of input.moves) {
    if (isOneTimeDone(m) && m.toAccountId === account.id && window.has(monthKey(moveStamp(m).date))) total += m.amount;
  }
  return round(Math.max(0, total) / months.length);
}

function rateRow(account: Account): WhyRow {
  const rate = rateForPayoff(account);
  if (rate === null) return row('Rate', 'Unknown', 'caution');
  return row('Rate', account.interestRate === null ? `~${pct(rate, 2)}` : pct(rate, 2));
}

function debtWhy(input: DetailInput, view: AccountView): WhyBreakdown {
  const { account, balance } = view;
  const rate = rateForPayoff(account);
  const interestRow = row('Interest/mo', view.monthlyInterest !== null ? perMo(view.monthlyInterest) : 'Unknown',
    view.monthlyInterest !== null && view.monthlyInterest > 0 ? 'negative' : null);
  const now = [row('Balance', cad(balance)), rateRow(account), interestRow];
  if (balance <= 0) return why(now.slice(0, 2), [row('Status', 'Paid off', 'positive')], 'Nothing owed here right now.');
  if (rate === null) {
    return why(now, [row('Paid off by', 'Add a rate')], 'Add the interest rate to see a payoff date and the interest left.');
  }
  const observed = observedMonthlyPayment(input, account);
  if (observed <= 0 && account.type === 'mortgage') {
    return why(now, [row('Interest/yr', cad(balance * rate / 100), 'caution')],
      'Log your mortgage payments to see a payoff date.');
  }
  const payment = observed > 0 ? observed : round(Math.max(MIN_PAYMENT_FLOOR, balance * MIN_PAYMENT_PCT));
  const plan = amortize(balance, rate, payment);
  const paying = row(observed > 0 ? 'Paying now' : 'Minimum (est.)', perMo(payment));
  if (!plan) {
    return why([...now, paying], [row('Paid off by', 'Not at this pace', 'negative')],
      'Payments barely cover the interest; even a small extra amount helps.');
  }
  return why(
    [...now, paying],
    [row('Paid off by', monthYear(addMonths(input.today, plan.months)), 'positive'), row('Interest left', cad(plan.interest), 'caution')],
    observed > 0 ? 'At what you paid over the last few months; extra payments cut the interest.'
      : 'Assumes a typical 3% minimum; paying more cuts the interest.',
  );
}

const ASSET_BECAUSE: Record<string, string> = {
  chequing: 'Chequing is for bills and spending; extra cash can earn more elsewhere.',
  savings: 'Your safety cushion, kept apart from everyday spending.',
  tfsa: "Growth in a TFSA isn't taxed; room left is a rough estimate.",
  fhsa: 'Deductible going in, tax-free out for a first home; room is an estimate.',
  rrsp: 'Contributions are tax-deductible; growth is taxed only when withdrawn.',
};

function assetWhy(input: DetailInput, view: AccountView, views: AccountView[]): WhyBreakdown {
  const { account, balance } = view;
  const now: WhyRow[] = [
    row(view.isEstimate ? 'Balance (est.)' : 'Balance', cad(balance), balance < 0 ? 'negative' : null),
    view.changeThisMonth !== null
      ? row('Change this month', signedCad(view.changeThisMonth), view.changeThisMonth < 0 ? 'caution' : view.changeThisMonth > 0 ? 'positive' : null)
      : row('Last updated', shortDate(localDate(view.lastReportedAt))),
  ];
  if (account.interestRate !== null) now.push(row('Rate', pct(account.interestRate, 2)));
  const expected: WhyRow[] = [];
  if (account.type === 'tfsa' || account.type === 'fhsa') {
    expected.push(row('Room left (est.)', cad(view.roomLeft ?? 0), (view.roomLeft ?? 0) > 0 ? 'positive' : null));
  } else if (account.type === 'chequing') {
    expected.push(typeof input.safeToSpend === 'number'
      ? row('Safe to spend', cad(input.safeToSpend), input.safeToSpend > 0 ? 'positive' : 'caution')
      : row('Above a month of bills', cad(Math.max(0, balance - input.features.monthlyEssentials))));
  } else if (account.type === 'savings') {
    const cushion = views.filter((v) => v.account.type === 'savings' || v.account.type === 'tfsa').reduce((s, v) => s + v.balance, 0);
    const monthsCovered = round(safeDiv(cushion, input.features.monthlyEssentials), 1);
    expected.push(row('Cushion covers', formatMonths(monthsCovered),
      monthsCovered >= input.features.emergencyTargetMonths ? 'positive' : 'caution'));
  } else {
    expected.push(row('Grows', 'Tax-deferred'));
  }
  if (view.monthlyInterest !== null && view.monthlyInterest > 0) expected.push(row('Earns about', perMo(view.monthlyInterest), 'positive'));
  return why(now, expected, ASSET_BECAUSE[account.type] ?? 'Kept up to date from your balance updates and moves.');
}

function involves(move: AccountMove, accountId: string): boolean {
  return move.fromAccountId === accountId || move.toAccountId === accountId;
}

export function accountDetail(input: DetailInput): AccountDetail | null {
  const account = input.accounts.find((a) => a.id === input.accountId);
  if (!account) return null;
  const now = estimateBalances(input);
  const views = accountViews({ ...input, age: input.profile.age, estimates: now });
  const view = views.find((v) => v.account.id === account.id);
  if (!view) return null;

  // History: every reported balance and every done move touching this account, plus today.
  const dates = new Set<string>([
    stampOf(account.updatedAt).date,
    ...input.snapshots.filter((s) => s.accountId === account.id).map((s) => stampOf(s.takenAt).date),
    ...input.moves.filter((m) => isOneTimeDone(m) && involves(m, account.id)).map((m) => moveStamp(m).date),
  ]);
  const history: { date: string; balance: number }[] = [];
  for (const date of [...dates].filter((d) => d < input.today).sort()) {
    const b = estimateAt(input, date).get(account.id);
    if (b) history.push({ date, balance: b.balance });
  }
  history.push({ date: input.today, balance: view.balance });

  const moves = input.moves.filter((m) => m.status !== 'cancelled' && involves(m, account.id))
    .sort((a, b) => (b.doneAt ?? b.date).localeCompare(a.doneAt ?? a.date) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, MAX_DETAIL_ITEMS);
  const transactions = input.transactions
    .filter((tx) => (isDebtCategory(tx.category) ? paymentAccountId(tx, input.accounts) : tx.accountId) === account.id)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '') || b.id.localeCompare(a.id))
    .slice(0, MAX_DETAIL_ITEMS);

  return {
    view,
    history: history.slice(-MAX_DETAIL_HISTORY),
    moves,
    transactions,
    why: isDebtAccount(account) ? debtWhy(input, view) : assetWhy(input, view, views),
  };
}

// ---------------------------------------------------------------------------
// 6. Move proposals
// ---------------------------------------------------------------------------

export interface ProposeMovesInput {
  features: Features;
  accounts: Account[];
  views: AccountView[];
  transactions: Transaction[];
  /** recurring.recurringMonthlyTotals(...) when the user tracks recurring items. */
  recurringTotals?: { fixedOut: number; in: number } | null;
  today: string;
  payPattern: PayPattern;
  /** Bills due before the next payday (from recurring.upcoming), when known. */
  billsBeforePayday?: number | null;
  /** Existing moves: a proposal is skipped when the same kind of move is already planned/scheduled. */
  moves?: AccountMove[];
}

export type ProposalKind = 'debt_lump' | 'debt_extra' | 'idle_cash' | 'pay_yourself_first';

/** A MoveProposal plus what the backend needs to word it and link it to the rule it replaces. */
export interface ProposedMove extends MoveProposal {
  kind: ProposalKind;
  ruleId: string;                     // the rule whose action becomes move_money
  title: string;
  howTo: string;
}

/** Rule each proposal replaces (SuggestionDraft.ruleId). */
export const PROPOSAL_RULE: Record<ProposalKind, string> = {
  debt_lump: 'high_interest_debt_avalanche',
  debt_extra: 'high_interest_debt_avalanche',
  idle_cash: 'idle_chequing',
  pay_yourself_first: 'pay_yourself_first',
};

export function payFrequency(pattern: PayPattern): RecurringFrequency {
  return PAY_FREQUENCY[pattern];
}

/** What chequing must keep: a month of bills (or bills before payday, if larger) + the payday buffer. */
export function chequingKeep(input: ProposeMovesInput): { bills: number; buffer: number; keep: number } {
  const f = input.features;
  const bills = round(Math.max(f.monthlyEssentials, input.recurringTotals?.fixedOut ?? 0, input.billsBeforePayday ?? 0));
  const buffer = round(Math.max(BUFFER_MIN, BUFFER_PCT_OF_PAYDAY * safeDiv(f.monthlyIncome, PAYDAYS_PER_MONTH[input.payPattern])));
  return { bills, buffer, keep: round(bills + buffer) };
}

/** Monthly surplus, limited by recurring income − fixed bills when recurring items are tracked. */
function usableSurplus(input: ProposeMovesInput): number {
  const s = monthlySurplus(input.features);
  const r = input.recurringTotals;
  return r && r.in > 0 ? round(Math.min(s, r.in - r.fixedOut)) : s;
}

function alreadyScheduled(input: ProposeMovesInput, toId: string, repeating: boolean): boolean {
  return (input.moves ?? []).some((m) => m.toAccountId === toId && (repeating ? m.repeat !== null : m.repeat === null)
    && (m.status === 'planned' || (repeating && m.status === 'done')));
}

function debtRate(account: Account): number {
  return rateForPayoff(account) ?? 0;
}

function shortName(view: AccountView): string {
  return view.account.name;
}

export function proposeMoves(input: ProposeMovesInput): ProposedMove[] {
  const { features: f, views, accounts } = input;
  const byId = new Map(views.map((v) => [v.account.id, v]));
  const chequingId = primaryChequingId(accounts);
  const chequing = chequingId ? byId.get(chequingId) : undefined;
  if (!chequing) return [];
  const keep = chequingKeep(input);
  const surplus = usableSurplus(input);
  const out: ProposedMove[] = [];
  let idle = Math.max(0, round(chequing.balance - keep.keep));

  const cushion = views.filter((v) => v.account.type === 'savings' || v.account.type === 'tfsa').reduce((s, v) => s + v.balance, 0);
  const cushionMonths = safeDiv(cushion, f.monthlyEssentials, cushion > 0 ? 99 : 0);
  const highDebts = views.filter((v) => v.balance > 0 && v.account.type !== 'mortgage' && isHighInterest({ ...v.account, balance: v.balance }))
    .sort((a, b) => debtRate(b.account) - debtRate(a.account) || a.account.id.localeCompare(b.account.id));
  const top = highDebts[0];

  const chequingRow = row('Chequing', cad(chequing.balance));
  const keptRow = row('Kept for bills', cad(keep.keep));

  // b. Highest-rate debt, once the starter buffer is in place.
  if (top && cushion >= STARTER_BUFFER) {
    const rate = debtRate(top.account);
    const rateLabel = top.account.type === 'credit_card' ? 'Card rate' : 'Rate';
    const rateValue = top.account.interestRate === null ? `~${pct(rate, 2)}` : pct(rate, 2);
    let owed = top.balance;
    // One-time lump from idle cash when the cushion is already at target.
    if (cushionMonths >= f.emergencyTargetMonths && idle >= IDLE_TRIGGER && !alreadyScheduled(input, top.account.id, false)) {
      const lump = idle >= owed ? round(owed) : roundDownTo(idle, LUMP_STEP);
      if (lump > 0) {
        idle = round(idle - lump);
        owed = round(owed - lump);
        const move = { fromAccountId: chequing.account.id, toAccountId: top.account.id, amount: lump, repeat: null };
        out.push({
          ...move, kind: 'debt_lump', ruleId: PROPOSAL_RULE.debt_lump,
          title: owed <= 0 ? `Pay off ${shortName(top)} with ${formatCad(lump, lump % 1 !== 0)}` : `Pay ${formatCad(lump)} to ${shortName(top)}`,
          howTo: moveHowTo(move, accounts),
          why: why(
            [chequingRow, keptRow, row(rateLabel, rateValue, 'negative')],
            [row('Debt after move', cad(owed), owed <= 0 ? 'positive' : null), row('Interest saved', `~${cad(lump * rate / 100)}/yr`, 'positive')],
            'Cash in chequing earns almost nothing while this debt charges interest.',
          ),
        });
      }
    }
    // Extra monthly payment sized from the surplus (same sizing as the avalanche rule).
    const ruleMonthly = sizeMonthly(f, f.highInterestDebt / 12);
    const cap = roundDownTo(Math.max(0, surplus) * 0.5, 10);
    const monthly = Math.min(ruleMonthly, cap, Math.ceil(owed / 10) * 10);
    if (owed > 0 && monthly >= MIN_REPEAT_AMOUNT && !alreadyScheduled(input, top.account.id, true)) {
      const observed = observedMonthlyPayment({ accounts, snapshots: [], moves: input.moves ?? [], transactions: input.transactions, today: input.today }, top.account);
      const base = observed > 0 ? observed : round(Math.max(MIN_PAYMENT_FLOOR, owed * MIN_PAYMENT_PCT));
      const before = amortize(owed, rate, base);
      const after = amortize(owed, rate, base + monthly);
      const expected: WhyRow[] = [row('Extra payment', signedPerMo(monthly))];
      if (after) expected.push(row('Paid off by', monthYear(addMonths(input.today, after.months)), 'positive'));
      if (before && after && before.interest > after.interest) expected.push(row('Interest saved', `~${cad(before.interest - after.interest)}`, 'positive'));
      else if (!before) expected.push(row('Interest', 'Goes down', 'positive'));
      const move = { fromAccountId: chequing.account.id, toAccountId: top.account.id, amount: monthly, repeat: 'monthly' as const };
      out.push({
        ...move, kind: 'debt_extra', ruleId: PROPOSAL_RULE.debt_extra,
        title: `Pay ${formatCad(monthly)}/mo extra to ${shortName(top)}`,
        howTo: moveHowTo(move, accounts),
        why: why(
          [row('Balance', cad(owed)), row(rateLabel, rateValue, 'negative'), row('Interest/mo', perMo(monthlyInterestOn(owed, rate)), 'negative'),
            row('Left over', signedPerMo(surplus), surplus < 0 ? 'caution' : null)],
          expected,
          'Paying the highest-rate debt first saves the most interest.',
        ),
      });
    }
  }

  // a. Idle cash → TFSA (with room) → savings.
  if (idle >= IDLE_TRIGGER) {
    const tfsa = views.filter((v) => v.account.type === 'tfsa' && (v.roomLeft ?? 0) > 0)
      .sort((a, b) => b.balance - a.balance || a.account.id.localeCompare(b.account.id))[0];
    const savings = views.filter((v) => v.account.type === 'savings')
      .sort((a, b) => (b.account.interestRate ?? 0) - (a.account.interestRate ?? 0) || b.balance - a.balance || a.account.id.localeCompare(b.account.id))[0];
    const dest = tfsa ?? savings;
    const amount = dest ? roundDownTo(dest === tfsa ? Math.min(idle, tfsa.roomLeft ?? 0) : idle, LUMP_STEP) : 0;
    if (dest && amount >= LUMP_STEP && !alreadyScheduled(input, dest.account.id, false)) {
      const move = { fromAccountId: chequing.account.id, toAccountId: dest.account.id, amount, repeat: null };
      const destRate = dest.account.interestRate;
      const expected: WhyRow[] = [
        row('Chequing after', cad(chequing.balance - amount - out.filter((p) => p.repeat === null).reduce((s, p) => s + p.amount, 0))),
        row(`${dest.account.type === 'tfsa' ? 'TFSA' : 'Savings'} after`, cad(dest.balance + amount), 'positive'),
      ];
      if (destRate !== null && destRate > 0) expected.push(row('Earns about', `${cad(amount * destRate / 100)}/yr`, 'positive'));
      const now: WhyRow[] = [chequingRow, keptRow];
      if (dest === tfsa) now.push(row('TFSA room (est.)', cad(tfsa.roomLeft ?? 0)));
      out.push({
        ...move, kind: 'idle_cash', ruleId: PROPOSAL_RULE.idle_cash,
        title: `Move ${formatCad(amount)} to ${shortName(dest)}`,
        howTo: moveHowTo(move, accounts),
        why: why(now, expected, dest === tfsa
          ? "Chequing pays close to nothing; growth inside a TFSA isn't taxed."
          : 'Chequing pays close to nothing; a savings account earns interest.'),
      });
    }
  }

  // c. Pay yourself first, on the user's pay cadence. Never while high-interest debt is waiting.
  const transfers = savingTransfers(f);
  const available = round(surplus - transfers);
  if (!top && available > MIN_SURPLUS_FOR_SAVING) {
    // ≤ 50% of what is left after the saving the user already does (never double-saves the surplus).
    const monthly = roundDownTo(available * 0.5, 10);
    const frequency = payFrequency(input.payPattern);
    const perPay = roundDownTo(safeDiv(monthly, PAYDAYS_PER_MONTH[input.payPattern]), PAYDAY_STEP);
    const savings = views.find((v) => v.account.type === 'savings');
    const tfsa = views.find((v) => v.account.type === 'tfsa' && (v.roomLeft ?? 0) > 0);
    const dest = cushionMonths < f.emergencyTargetMonths ? (savings ?? tfsa) : (tfsa ?? savings);
    const bufferOk = chequing.balance - perPay >= (input.billsBeforePayday ?? 0) + keep.buffer;
    if (dest && Number.isFinite(perPay) && perPay >= MIN_REPEAT_AMOUNT && bufferOk && !alreadyScheduled(input, dest.account.id, true)) {
      const move = { fromAccountId: chequing.account.id, toAccountId: dest.account.id, amount: perPay, repeat: frequency };
      const yearly = perPay * PER_YEAR[frequency];
      const pendingLumps = out.filter((p) => p.repeat === null && p.toAccountId === dest.account.id).reduce((s, p) => s + p.amount, 0);
      out.push({
        ...move, kind: 'pay_yourself_first', ruleId: PROPOSAL_RULE.pay_yourself_first,
        title: `Auto-move ${formatCad(perPay)} every payday to ${shortName(dest)}`,
        howTo: moveHowTo(move, accounts, { onPayday: true }),
        why: why(
          [row('Left over', signedPerMo(surplus)), row('Saving now', perMo(transfers)), chequingRow],
          [row('Every payday', cad(perPay)), row('In a year', signedCad(yearly), 'positive'),
            row(`${dest.account.type === 'tfsa' ? 'TFSA' : 'Savings'} in a year`, cad(dest.balance + pendingLumps + yearly))],
          'Moving it on payday saves it before it gets spent.',
        ),
      });
    }
  }

  return out.slice(0, MAX_PROPOSALS);
}

// ---------------------------------------------------------------------------
// 7. How-to text
// ---------------------------------------------------------------------------

/** Short codes match exactly; longer names match as a prefix ("Scotiabank" ← "Scotia"). */
const BANKS: readonly string[] = [
  'RBC', 'TD', 'BMO', 'Scotia', 'CIBC', 'Tangerine', 'EQ', 'Simplii', 'Wealthsimple', 'Desjardins', 'National', 'Koho', 'Neo',
  'ATB', 'Vancity', 'HSBC', 'Questrade',
];

/** Institution from an account name's first word ("RBC Chequing" → "RBC"), or null if it isn't a known bank. */
export function institutionOf(name: string): string | null {
  const first = (name.trim().split(/\s+/)[0] ?? '').replace(/[^A-Za-z]/g, '');
  if (!first) return null;
  const lower = first.toLowerCase();
  const hit = BANKS.some((b) => (b.length <= 3 ? lower === b.toLowerCase() : lower.startsWith(b.toLowerCase())));
  return hit ? first : null;
}

const FREQUENCY_PHRASE: Record<RecurringFrequency, string> = {
  weekly: 'every week', biweekly: 'every two weeks', semimonthly: 'twice a month', monthly: 'every month', yearly: 'every year',
};

export interface HowToMove {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  repeat?: RecurringFrequency | null;
}

function money(amount: number): string {
  const r = round(amount);
  return formatCad(r, Math.round(r) !== r);
}

/**
 * Exact instructions for doing the move in the user's bank app, e.g.
 * "In your RBC app, transfer $1,500 from RBC Chequing to your TFSA."
 */
export function moveHowTo(move: HowToMove, accounts: Account[], options: { onPayday?: boolean } = {}): string {
  const from = accounts.find((a) => a.id === move.fromAccountId);
  const to = accounts.find((a) => a.id === move.toAccountId);
  const amount = money(move.amount);
  if (!from || !to) return `In your bank app, transfer ${amount} between your accounts.`;
  const bank = institutionOf(from.name);
  const app = bank ? `your ${bank} app` : 'your bank app';
  const when = move.repeat ? (options.onPayday ? 'every payday' : FREQUENCY_PHRASE[move.repeat]) : null;
  const fromDebt = isDebtAccount(from);
  const toDebt = isDebtAccount(to);
  if (fromDebt && !toDebt) {
    return `In ${app}, move ${amount} from your ${from.name} to ${to.name}. Cash advances usually charge interest right away.`;
  }
  if (fromDebt && toDebt) {
    return `In ${app}, transfer ${amount} from your ${from.name} to your ${to.name}. Check the balance-transfer fee first.`;
  }
  if (toDebt) {
    return when
      ? `In ${app}, set up a recurring payment of ${amount} ${when} to your ${to.name} from ${from.name}.`
      : `In ${app}, pay ${amount} to your ${to.name} from ${from.name}.`;
  }
  return when
    ? `In ${app}, set up a recurring transfer of ${amount} ${when} from ${from.name} to your ${to.name}.`
    : `In ${app}, transfer ${amount} from ${from.name} to your ${to.name}.`;
}

// ---------------------------------------------------------------------------
// 8. Completing a move (for POST /moves/:id/done)
// ---------------------------------------------------------------------------

export interface MoveCompletion {
  /** Balances to write to accounts (+ one balance_snapshot each), already floored at 0 and rounded. */
  writes: { accountId: string; balance: number }[];
  check: MoveCheck;
  amount: number;
  /** Repeating moves move no money when set up: activate their recurring item instead. */
  repeating: boolean;
}

/**
 * What "Done" should write: estimated balances of both accounts right now, with the move applied.
 * Writing them (with updatedAt = snapshot takenAt = doneAt) makes the move part of the latest report,
 * so estimateBalances never applies it twice. Throws MoveError on an invalid move.
 */
export function completeMove(input: BalanceInput & { move: AccountMove; amount: number | null }): MoveCompletion {
  const amount = round(input.amount ?? input.move.amount);
  const leg: MoveInput = { fromAccountId: input.move.fromAccountId, toAccountId: input.move.toAccountId, amount, userId: input.move.userId };
  const others = input.moves.filter((m) => m.id !== input.move.id);
  const current = estimateBalances({ ...input, moves: others });
  const balances = new Map<string, number>();
  for (const [id, b] of current) balances.set(id, b.balance);
  const check = checkMove(input.accounts, leg, balances);
  if (!check.ok) throw new MoveError(check.errors);
  if (input.move.repeat !== null) return { writes: [], check, amount, repeating: true };
  const after = applyMove(balances, input.accounts, leg);
  const writes = [leg.fromAccountId, leg.toAccountId].map((accountId) => ({
    accountId, balance: round(Math.max(0, after.get(accountId) ?? 0)),
  }));
  return { writes, check, amount, repeating: false };
}
