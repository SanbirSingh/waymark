// Recurring money: bills, paydays and regular estimates (groceries, gas, transit).
// Powers "Coming up", "Safe to spend until payday", heads-ups, and sharper forecasts.

import type { TxCategory } from './categories.ts';
import type { WhyBreakdown } from './types.ts';

export type RecurringFrequency = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'yearly';

export interface RecurringItem {
  id: string;
  userId: string;
  direction: 'in' | 'out';            // payday vs bill
  label: string;                      // "Rent", "Rogers", "Groceries"
  merchant: string | null;
  category: TxCategory;
  accountId: string | null;           // loan payments / savings transfers
  amount: number;
  amountType: 'fixed' | 'estimate';   // estimate = budget-like (groceries ~$100/week)
  frequency: RecurringFrequency;
  anchorDate: string;                 // YYYY-MM-DD of one real occurrence; the schedule is derived from it
  endDate: string | null;
  autoLog: boolean;                   // fixed items only: log automatically on the due date
  source: 'manual' | 'detected';
  status: 'active' | 'paused';
  createdAt: string;
}

export interface Occurrence {
  itemId: string;
  label: string;
  category: TxCategory;
  direction: 'in' | 'out';
  amount: number;
  amountType: 'fixed' | 'estimate';
  dueDate: string;                    // YYYY-MM-DD
  daysAway: number;                   // 0 = today, negative = overdue
  state: 'upcoming' | 'due' | 'logged' | 'skipped';
  transactionId: string | null;       // when logged
}

/** A pattern the engine spotted in history, offered once as "Track it?". */
export interface RecurringCandidate {
  key: string;                        // stable: merchant key + frequency
  label: string;
  merchant: string;
  category: TxCategory;
  direction: 'in' | 'out';
  amount: number;                     // typical amount
  amountType: 'fixed' | 'estimate';   // fixed when amounts are (nearly) identical
  frequency: RecurringFrequency;
  anchorDate: string;                 // last seen occurrence
  nextDate: string;
  occurrences: number;                // how many times seen
  confidence: 'high' | 'medium';
}

export interface SafeToSpend {
  amount: number;                     // estimated chequing − bills due before next payday − buffer (≥ 0)
  until: string | null;               // next payday YYYY-MM-DD, null if unknown
  isEstimate: true;                   // manual MVP: chequing balance is estimated from last update + logged flows
  why: WhyBreakdown;                  // Now: Chequing (est.), Bills before payday, Buffer; Expected: Safe to spend
}

export interface HeadsUp {
  id: string;                         // stable per occurrence
  tone: 'caution' | 'negative' | null;
  title: string;                      // ≤ 60 chars: "Rent is due in 3 days"
  why: WhyBreakdown;
}

// GET /api/users/:id/recurring
export interface RecurringListResponse {
  items: RecurringItem[];
  candidates: RecurringCandidate[];   // not yet accepted or dismissed, max 5
}

// POST /api/users/:id/recurring            (also used to accept a candidate)
export interface CreateRecurringRequest {
  direction: 'in' | 'out';
  label: string;
  merchant: string | null;
  category: TxCategory;
  accountId: string | null;
  amount: number;
  amountType: 'fixed' | 'estimate';
  frequency: RecurringFrequency;
  anchorDate: string;
  endDate: string | null;
  autoLog: boolean;
  candidateKey: string | null;        // set when accepting a detected candidate
}
// PATCH /api/users/:id/recurring/:itemId   Partial<CreateRecurringRequest> & { status?: 'active' | 'paused' }
// DELETE /api/users/:id/recurring/:itemId  → 204
// POST /api/users/:id/recurring/candidates/:key/dismiss → 204

// GET /api/users/:id/upcoming?days=14
export interface UpcomingResponse {
  occurrences: Occurrence[];          // sorted by date, includes overdue unconfirmed (state 'due')
  safeToSpend: SafeToSpend | null;    // null without a chequing account or payday
  headsUps: HeadsUp[];                // max 2
}

// POST /api/users/:id/upcoming/:itemId/:dueDate/confirm  { amount?: number } → Transaction-backed Occurrence
// POST /api/users/:id/upcoming/:itemId/:dueDate/skip     → Occurrence
export interface ConfirmOccurrenceRequest {
  amount: number | null;              // null = use the item's amount
}
