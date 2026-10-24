// Accounts as a first-class part of the app: overview + net worth on Home, account pages,
// and guided money moves (Luca proposes → you do it in your bank → you tap Done → balances update).
// Ask Luca never moves real money in the MVP; a move is a recorded, user-confirmed transfer.

import type { RecurringFrequency } from './recurring.ts';
import type { Account, AccountType, Transaction, WhyBreakdown } from './types.ts';

export type AccountGroup = 'cash' | 'registered' | 'debt';

export const ACCOUNT_GROUP: Record<AccountType, AccountGroup> = {
  chequing: 'cash', savings: 'cash',
  tfsa: 'registered', fhsa: 'registered', rrsp: 'registered',
  credit_card: 'debt', car_loan: 'debt', student_loan: 'debt', line_of_credit: 'debt', mortgage: 'debt',
};

export interface AccountMove {
  id: string;
  userId: string;
  fromAccountId: string;
  toAccountId: string;                // a debt account = a payment toward it
  amount: number;
  date: string;                       // planned date, YYYY-MM-DD
  status: 'planned' | 'done' | 'cancelled';
  repeat: RecurringFrequency | null;  // repeating moves are backed by a recurring item
  recurringItemId: string | null;
  source: 'suggestion' | 'plan' | 'scout' | 'manual';
  suggestionId: string | null;
  strategyId: string | null;
  howTo: string;                      // "In your RBC app, transfer $1,500 from Chequing to your TFSA."
  note: string | null;
  createdAt: string;
  doneAt: string | null;
}

export interface AccountView {
  account: Account;
  group: AccountGroup;
  balance: number;                    // estimated current balance (positive; debts are amounts owed)
  isEstimate: boolean;                // true when moves/flows were applied since the last reported balance
  lastReportedAt: string;             // when the user last confirmed this balance
  changeThisMonth: number | null;     // signed, in the account's own direction (debt going down = negative)
  monthlyInterest: number | null;     // debts: estimated interest cost per month; assets: null unless a rate is known
  roomLeft: number | null;            // TFSA/FHSA: estimated contribution room (education, not tax advice)
}

/** An account type the user doesn't have but that would help, e.g. "Open a TFSA · $7,000 room". */
export interface MissingAccount {
  type: AccountType;
  label: string;                      // ≤ 32 chars
  note: string;                       // ≤ 60 chars
}

// GET /api/users/:id/accounts/overview
export interface AccountsOverview {
  netWorth: number;                   // assets − debts (mortgage included; home value unknown → noted)
  netWorthChange30d: number | null;
  netWorthHistory: { month: string; value: number }[];   // 'YYYY-MM', oldest first, ≤ 12
  groups: { group: AccountGroup; label: string; total: number; accounts: AccountView[] }[];
  missing: MissingAccount[];          // ≤ 2
  plannedMoves: AccountMove[];        // upcoming planned moves (≤ 5), soonest first
  netWorthNote?: string | null;       // "Excludes your home and mortgage" when a mortgage exists and the home value is unknown
}

// GET /api/users/:id/accounts/:accountId
export interface AccountDetail {
  view: AccountView;
  history: { date: string; balance: number }[];          // snapshots + done moves, oldest first
  moves: AccountMove[];               // newest first, ≤ 20
  transactions: Transaction[];        // linked (loan payments, savings transfers), newest first, ≤ 20
  why: WhyBreakdown | null;           // e.g. debt: Balance, Rate, Interest/mo → Paid off by, at current pace
}

// POST /api/users/:id/moves
export interface CreateMoveRequest {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  repeat: RecurringFrequency | null;
  source: AccountMove['source'];
  suggestionId: string | null;
  strategyId: string | null;
  note: string | null;
}
// → AccountMove (status 'planned')

// POST /api/users/:id/moves/:moveId/done     { amount?: number }  → AccountMove (balances + snapshots updated)
export interface CompleteMoveRequest {
  amount: number | null;              // null = the planned amount
}
/** Things to warn about before / when confirming a move (from the engine's move check). */
export type MoveWarning = 'cash_advance' | 'balance_transfer' | 'overpayment' | 'overdraw';
/** Response of POST /moves and POST /moves/:moveId/done: the move plus warnings for the UI. */
export interface MoveResponse extends AccountMove {
  warnings: MoveWarning[];
}
// POST /api/users/:id/moves/:moveId/cancel   → AccountMove
// GET  /api/users/:id/moves?status=planned   → AccountMove[]

/** What a "move money" suggestion asks for (becomes SuggestionAction kind 'move_money'). */
export interface MoveProposal {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  repeat: RecurringFrequency | null;
  why: WhyBreakdown;                  // Now: Chequing, Needed for bills, Rate; Expected: After move, Interest saved/yr
}
