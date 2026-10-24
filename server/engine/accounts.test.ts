import { describe, expect, it } from 'vitest';
import type { AccountMove } from '../../shared/accounts.ts';
import type { RecurringItem } from '../../shared/recurring.ts';
import type { Account, AccountType, Transaction, UserProfile, WhyBreakdown } from '../../shared/types.ts';
import {
  accountDetail, accountsOverview, accountViews, amortize, applyMove, checkMove, completeMove, estimateBalances,
  institutionOf, MoveError, moveHowTo, proposeMoves, type BalanceSnapshot, type OverviewInput, type ProposedMove,
} from './accounts.ts';
import { computeFeatures, monthlySurplus } from './features.ts';
import { payoffMonths } from './finance.ts';
import { formatCad } from './format.ts';
import { estimateTfsaRoom } from './limits.ts';
import { safeToSpend } from './recurring.ts';
import { everyMonth, goal, LAST_3, makeInput, makeProfile, TODAY, tx } from './testFixtures.ts';
import { BECAUSE_MAX, LABEL_MAX, VALUE_MAX } from './why.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const REPORTED = '2026-10-10T15:30:00'; // local time (no offset), so tests don't depend on the machine's zone

function account(id: string, type: AccountType, name: string, balance: number, rate: number | null = null, updatedAt = REPORTED, userId = 'u1'): Account {
  return { id, userId, type, name, balance, interestRate: rate, updatedAt };
}

let moveSeq = 0;
function move(from: string, to: string, amount: number, overrides: Partial<AccountMove> = {}): AccountMove {
  moveSeq += 1;
  return {
    id: `m${moveSeq}`, userId: 'u1', fromAccountId: from, toAccountId: to, amount, date: '2026-10-12', status: 'done',
    repeat: null, recurringItemId: null, source: 'suggestion', suggestionId: null, strategyId: null, howTo: '', note: null,
    createdAt: '2026-10-11T09:00:00', doneAt: '2026-10-12T10:00:00', ...overrides,
  };
}

function balancesOf(accounts: Account[]): Map<string, number> {
  return new Map(accounts.map((a) => [a.id, a.balance]));
}

function expectWhyWithinLimits(w: WhyBreakdown): void {
  expect(w.now.length).toBeGreaterThanOrEqual(2);
  expect(w.now.length).toBeLessThanOrEqual(4);
  expect(w.expected.length).toBeGreaterThanOrEqual(1);
  expect(w.expected.length).toBeLessThanOrEqual(3);
  expect(w.because.length).toBeLessThanOrEqual(BECAUSE_MAX);
  for (const r of [...w.now, ...w.expected]) {
    expect(r.label.length).toBeLessThanOrEqual(LABEL_MAX);
    expect(r.value.length).toBeLessThanOrEqual(VALUE_MAX);
    expect(r.value).not.toMatch(/NaN|Infinity/);
  }
}

const chq = account('chq', 'chequing', 'RBC Chequing', 2000);
const sav = account('sav', 'savings', 'RBC Savings', 1000, 2);
const tfsa = account('tfsa', 'tfsa', 'TFSA', 5000);
const visa = account('visa', 'credit_card', 'TD Visa', 800, null);
const loc = account('loc', 'line_of_credit', 'BMO Line of Credit', 3000, 9);
const BASIC: Account[] = [chq, sav, tfsa, visa, loc];

// ---------------------------------------------------------------------------
// 1. applyMove / checkMove
// ---------------------------------------------------------------------------

describe('applyMove', () => {
  it('asset → asset: from goes down, to goes up', () => {
    const out = applyMove(balancesOf(BASIC), BASIC, { fromAccountId: 'chq', toAccountId: 'tfsa', amount: 500 });
    expect(out.get('chq')).toBe(1500);
    expect(out.get('tfsa')).toBe(5500);
    expect(out.get('sav')).toBe(1000);
  });

  it('asset → debt: the amount owed goes down', () => {
    const out = applyMove(balancesOf(BASIC), BASIC, { fromAccountId: 'chq', toAccountId: 'visa', amount: 300.456 });
    expect(out.get('chq')).toBe(1699.54);
    expect(out.get('visa')).toBe(499.54);
    expect(checkMove(BASIC, { fromAccountId: 'chq', toAccountId: 'visa', amount: 300 }).kind).toBe('debt_payment');
  });

  it('overpaying a debt floors it at 0 and reports the overpayment', () => {
    const m = { fromAccountId: 'chq', toAccountId: 'visa', amount: 1000 };
    const out = applyMove(balancesOf(BASIC), BASIC, m);
    expect(out.get('visa')).toBe(0);
    expect(out.get('chq')).toBe(1000); // the money still left chequing
    const check = checkMove(BASIC, m, balancesOf(BASIC));
    expect(check.flags).toContain('overpayment');
    expect(check.overpayment).toBe(200);
  });

  it('debt → asset (cash advance) is allowed but flagged; the debt grows', () => {
    const m = { fromAccountId: 'visa', toAccountId: 'chq', amount: 200 };
    const out = applyMove(balancesOf(BASIC), BASIC, m);
    expect(out.get('visa')).toBe(1000);
    expect(out.get('chq')).toBe(2200);
    expect(checkMove(BASIC, m)).toMatchObject({ ok: true, kind: 'cash_advance', flags: ['cash_advance'] });
  });

  it('debt → debt is a flagged balance transfer', () => {
    const m = { fromAccountId: 'loc', toAccountId: 'visa', amount: 800 };
    const out = applyMove(balancesOf(BASIC), BASIC, m);
    expect(out.get('loc')).toBe(3800);
    expect(out.get('visa')).toBe(0);
    expect(checkMove(BASIC, m).flags).toContain('balance_transfer');
  });

  it('flags moving more than the source balance', () => {
    expect(checkMove(BASIC, { fromAccountId: 'sav', toAccountId: 'tfsa', amount: 1500 }, balancesOf(BASIC)).flags).toContain('overdraw');
  });

  it('rejects invalid moves and leaves the input map untouched', () => {
    const balances = balancesOf(BASIC);
    const other = account('x', 'savings', 'Other', 100, null, REPORTED, 'u2');
    const cases: [Parameters<typeof applyMove>[2], string][] = [
      [{ fromAccountId: 'chq', toAccountId: 'chq', amount: 10 }, 'same_account'],
      [{ fromAccountId: 'chq', toAccountId: 'tfsa', amount: 0 }, 'invalid_amount'],
      [{ fromAccountId: 'chq', toAccountId: 'tfsa', amount: Number.NaN }, 'invalid_amount'],
      [{ fromAccountId: 'chq', toAccountId: 'nope', amount: 10 }, 'unknown_account'],
      [{ fromAccountId: 'chq', toAccountId: 'x', amount: 10 }, 'different_users'],
      [{ fromAccountId: 'chq', toAccountId: 'tfsa', amount: 10, userId: 'u2' }, 'different_users'],
    ];
    for (const [m, code] of cases) {
      expect(() => applyMove(balances, [...BASIC, other], m)).toThrow(MoveError);
      expect(checkMove([...BASIC, other], m).errors).toContain(code);
    }
    expect(balances.get('chq')).toBe(2000);
  });
});

// ---------------------------------------------------------------------------
// 2. estimateBalances
// ---------------------------------------------------------------------------

function flow(date: string, amount: number, category: Transaction['category'], direction: 'in' | 'out', accountId: string | null = null, time: string | null = null): Transaction {
  return tx(date, amount, category, direction, category, accountId, time);
}

describe('estimateBalances', () => {
  it('starts from the latest report (account row or snapshot)', () => {
    const snapshots: BalanceSnapshot[] = [
      { accountId: 'sav', balance: 900, takenAt: '2026-10-01T08:00:00' },       // older than the row: ignored
      { accountId: 'tfsa', balance: 5200, takenAt: '2026-10-15T08:00:00' },     // newer than the row: wins
    ];
    const est = estimateBalances({ accounts: BASIC, snapshots, moves: [], transactions: [], today: TODAY });
    expect(est.get('sav')).toEqual({ balance: 1000, isEstimate: false, lastReportedAt: REPORTED });
    expect(est.get('tfsa')).toEqual({ balance: 5200, isEstimate: false, lastReportedAt: '2026-10-15T08:00:00' });
  });

  it('applies done one-time moves after the report, and nothing else', () => {
    const moves = [
      move('chq', 'tfsa', 500),                                                // applied
      move('chq', 'visa', 100, { status: 'planned', doneAt: null }),           // not done
      move('chq', 'visa', 100, { status: 'cancelled', doneAt: null }),
      move('chq', 'sav', 300, { doneAt: '2026-10-09T10:00:00' }),              // before the report
      move('chq', 'sav', 75, { repeat: 'biweekly' }),                          // a schedule, not a transfer
    ];
    const est = estimateBalances({ accounts: BASIC, snapshots: [], moves, transactions: [], today: TODAY });
    expect(est.get('chq')).toMatchObject({ balance: 1500, isEstimate: true });
    expect(est.get('tfsa')).toMatchObject({ balance: 5500, isEstimate: true });
    expect(est.get('sav')).toMatchObject({ balance: 1000, isEstimate: false });
    expect(est.get('visa')?.balance).toBe(800);
  });

  it('applies logged income and spending to chequing after the update, like safeToSpend', () => {
    const transactions = [
      flow('2026-10-05', 900, 'groceries', 'out'),                   // before the update
      flow('2026-10-16', 2000, 'salary', 'in'),
      flow('2026-10-17', 120.55, 'groceries', 'out'),
      flow('2026-10-30', 50, 'shopping', 'out'),                     // after today
      flow('2026-10-10', 40, 'restaurants', 'out'),                  // same day, unknown time → counted
      flow('2026-10-10', 500, 'other_income', 'in'),                 // same day, unknown time → not counted
      flow('2026-10-10', 10, 'restaurants', 'out', null, '09:00'),   // same day, before the update
      flow('2026-10-10', 15, 'restaurants', 'out', null, '18:00'),   // same day, after the update
      flow('2026-10-18', 300, 'transfer_savings', 'out', 'chq'),     // destination is chequing itself → skipped
    ];
    const est = estimateBalances({ accounts: BASIC, snapshots: [], moves: [], transactions, today: TODAY });
    expect(est.get('chq')).toMatchObject({ balance: 2000 + 2000 - 120.55 - 40 - 15, isEstimate: true });

    // Same number as recurring.safeToSpend's "Chequing (est.)".
    const payday: RecurringItem = {
      id: 'pay', userId: 'u1', direction: 'in', label: 'Pay', merchant: null, category: 'salary', accountId: null, amount: 2000,
      amountType: 'fixed', frequency: 'biweekly', anchorDate: '2026-10-16', endDate: null, autoLog: false, source: 'manual',
      status: 'active', createdAt: '2026-10-01T00:00:00',
    };
    const safe = safeToSpend({ accounts: BASIC, transactions, items: [payday], logs: [], today: TODAY, chequingUpdatedAt: null });
    expect(safe?.why.now[0]?.value).toBe(formatCad(est.get('chq')?.balance ?? -1));
  });

  it('moves money between accounts for linked savings transfers and loan payments', () => {
    const transactions = [
      flow('2026-10-14', 250, 'transfer_savings', 'out', 'sav'),
      flow('2026-10-15', 100, 'investments', 'out', 'tfsa'),
      flow('2026-10-16', 200, 'loan_payment', 'out', 'visa'),
      flow('2026-10-17', 50, 'transfer_savings', 'in', 'sav'),   // withdrawal from savings back to chequing
    ];
    const est = estimateBalances({ accounts: BASIC, snapshots: [], moves: [], transactions, today: TODAY });
    expect(est.get('chq')?.balance).toBe(2000 - 250 - 100 - 200 + 50);
    expect(est.get('sav')?.balance).toBe(1000 + 250 - 50);
    expect(est.get('tfsa')?.balance).toBe(5100);
    expect(est.get('visa')?.balance).toBe(600);
  });

  it('never counts a move twice when the same transfer is also logged', () => {
    const m = move('chq', 'sav', 400, { doneAt: '2026-10-12T10:00:00' });
    const logged = flow('2026-10-13', 400, 'transfer_savings', 'out', 'sav');     // same event, logged a day later
    const separate = flow('2026-10-20', 400, 'transfer_savings', 'out', 'sav');   // 8 days later: a separate transfer
    const est = estimateBalances({ accounts: BASIC, snapshots: [], moves: [m], transactions: [logged, separate], today: TODAY });
    expect(est.get('chq')?.balance).toBe(2000 - 400 - 400);
    expect(est.get('sav')?.balance).toBe(1000 + 400 + 400);

    // An explicit link (e.g. account_moves.transaction_id) wins even when the amounts differ.
    const odd = flow('2026-10-12', 399.99, 'transfer_savings', 'out', 'sav');
    const linked = estimateBalances({
      accounts: BASIC, snapshots: [], moves: [m], transactions: [odd], today: TODAY, linkedTransactionIds: new Set([odd.id]),
    });
    expect(linked.get('chq')?.balance).toBe(1600);
    expect(linked.get('sav')?.balance).toBe(1400);
  });

  it('floors debts at 0 and keeps an overdraft visible', () => {
    const est = estimateBalances({
      accounts: BASIC, snapshots: [], moves: [move('chq', 'visa', 1000), move('chq', 'tfsa', 1500)], transactions: [], today: TODAY,
    });
    expect(est.get('visa')?.balance).toBe(0);
    expect(est.get('chq')?.balance).toBe(-500);
  });
});

// ---------------------------------------------------------------------------
// 3–4. Views and overview
// ---------------------------------------------------------------------------

function overviewInput(overrides: Partial<OverviewInput> = {}): OverviewInput {
  const profile = overrides.profile ?? makeProfile({ age: 30 });
  const accounts = overrides.accounts ?? BASIC;
  const features = overrides.features ?? computeFeatures(makeInput({ profile, accounts }));
  return { accounts, snapshots: [], moves: [], transactions: [], today: TODAY, profile, goals: [], features, ...overrides };
}

describe('accountViews', () => {
  it('groups, orders and prices each account', () => {
    const car = account('car', 'car_loan', 'Car Loan', 12000, null);
    const views = accountViews({ accounts: [visa, car, tfsa, sav, chq], snapshots: [], moves: [], transactions: [], today: TODAY, age: 30 });
    expect(views.map((v) => v.account.id)).toEqual(['chq', 'sav', 'tfsa', 'visa', 'car']);
    expect(views.map((v) => v.group)).toEqual(['cash', 'cash', 'registered', 'debt', 'debt']);
    const byId = new Map(views.map((v) => [v.account.id, v]));
    expect(byId.get('visa')?.monthlyInterest).toBe(13.33);          // 800 × 19.99% / 12 (assumed card rate)
    expect(byId.get('car')?.monthlyInterest).toBeNull();            // non-card debt without a rate
    expect(byId.get('sav')?.monthlyInterest).toBe(1.67);            // 1000 × 2% / 12
    expect(byId.get('chq')?.monthlyInterest).toBeNull();
    expect(byId.get('tfsa')?.roomLeft).toBe(estimateTfsaRoom(30) - 5000);
    expect(byId.get('chq')?.roomLeft).toBeNull();
  });

  it('measures change this month from the balance at month start', () => {
    const snapshots: BalanceSnapshot[] = [
      { accountId: 'sav', balance: 700, takenAt: '2026-09-20T12:00:00' },
      { accountId: 'visa', balance: 1100, takenAt: '2026-09-25T12:00:00' },
    ];
    const views = accountViews({ accounts: BASIC, snapshots, moves: [], transactions: [], today: TODAY, age: 30 });
    const byId = new Map(views.map((v) => [v.account.id, v]));
    expect(byId.get('sav')?.changeThisMonth).toBe(300);
    expect(byId.get('visa')?.changeThisMonth).toBe(-300);           // debt going down is negative
    expect(byId.get('chq')?.changeThisMonth).toBeNull();            // first reported this month
  });

  it('estimates FHSA room from this year’s contributions', () => {
    const fhsa = account('fhsa', 'fhsa', 'FHSA', 3000);
    const moves = [move('chq', 'fhsa', 2000)];
    const transactions = [flow('2026-03-01', 1000, 'transfer_savings', 'out', 'fhsa')];
    const views = accountViews({ accounts: [chq, fhsa], snapshots: [], moves, transactions, today: TODAY, age: 30 });
    expect(views.find((v) => v.account.id === 'fhsa')?.roomLeft).toBe(8000 - 3000);
  });
});

describe('accountsOverview', () => {
  it('groups cash → registered → debt; without a home value the home AND mortgage are left out of net worth', () => {
    const mortgage = account('mtg', 'mortgage', 'Mortgage', 300000, 4.79);
    const visaOwed = account('visa', 'credit_card', 'Visa', 800, 19.99);
    const ov = accountsOverview(overviewInput({ accounts: [mortgage, chq, sav, visaOwed] }));
    expect(ov.groups.map((g) => [g.group, g.label, g.total])).toEqual([['cash', 'Cash', 3000], ['debt', 'Debt', 300800]]);
    expect(ov.netWorth).toBe(3000 - 800);
    expect(ov.netWorthNote).toBe('Excludes your home and mortgage');
    expect(ov.missing[0]).toMatchObject({ type: 'mortgage', label: "Add your home's value" });
    expect(ov.netWorthHistory.at(-1)?.value).toBe(3000 - 800);
  });

  it('with a home value, net worth = assets + home − all debts and the note is gone', () => {
    const mortgage = account('mtg', 'mortgage', 'Mortgage', 300000, 4.79);
    const profile = makeProfile({ age: 30, homeValue: 450000 });
    const ov = accountsOverview(overviewInput({ profile, accounts: [mortgage, chq, sav] }));
    expect(ov.netWorth).toBe(3000 + 450000 - 300000);
    expect(ov.netWorthNote).toBeNull();
    expect(ov.missing.some((m) => m.type === 'mortgage')).toBe(false);
    expect(ov.netWorthHistory.at(-1)?.value).toBe(3000 + 450000 - 300000);
  });

  it('features.netWorth follows the same home/mortgage rule', () => {
    const mortgage = account('mtg', 'mortgage', 'Mortgage', 300000, 4.79);
    expect(computeFeatures(makeInput({ accounts: [mortgage, chq, sav] })).netWorth).toBe(3000);
    expect(computeFeatures(makeInput({ profile: makeProfile({ homeValue: 450000 }), accounts: [mortgage, chq, sav] })).netWorth)
      .toBe(3000 + 450000 - 300000);
  });

  it('builds month-end net worth history from snapshots, moves and flows', () => {
    const accounts = [account('chq', 'chequing', 'Chequing', 2600, null, '2026-10-20T09:00:00'), account('visa', 'credit_card', 'Visa', 500, 19.99, '2026-10-20T09:00:00')];
    const snapshots: BalanceSnapshot[] = [
      { accountId: 'chq', balance: 1000, takenAt: '2026-08-10T09:00:00' },
      { accountId: 'visa', balance: 900, takenAt: '2026-08-10T09:00:00' },
    ];
    const moves = [move('chq', 'visa', 200, { doneAt: '2026-09-05T09:00:00' })];
    const transactions = [flow('2026-08-20', 1500, 'salary', 'in'), flow('2026-09-15', 300, 'groceries', 'out')];
    const ov = accountsOverview(overviewInput({ accounts, snapshots, moves, transactions }));
    expect(ov.netWorthHistory).toEqual([
      { month: '2026-08', value: (1000 + 1500) - 900 },
      { month: '2026-09', value: (2500 - 200 - 300) - 700 },
      { month: '2026-10', value: 2600 - 500 },
    ]);
    expect(ov.netWorthHistory.length).toBeLessThanOrEqual(12);
    expect(ov.netWorthChange30d).toBe(2100 - (2000 - 700));          // vs Sept 23: chequing $2,000, card $700
  });

  it('lists the soonest planned moves (≤ 5)', () => {
    const moves = ['2026-11-05', '2026-10-25', '2026-12-01', '2026-11-01', '2026-10-30', '2026-11-20']
      .map((date) => move('chq', 'sav', 50, { date, status: 'planned', doneAt: null }));
    moves.push(move('chq', 'sav', 50));
    const ov = accountsOverview(overviewInput({ moves }));
    expect(ov.plannedMoves.map((m) => m.date)).toEqual(['2026-10-25', '2026-10-30', '2026-11-01', '2026-11-05', '2026-11-20']);
  });

  it('suggests missing accounts (≤ 2): TFSA, FHSA for renters saving for a home, savings', () => {
    const profile = makeProfile({ age: 28, housing: 'rent', monthlyEssentials: 2000 });
    const accounts = [account('chq', 'chequing', 'Chequing', 9000)];
    const ov = accountsOverview(overviewInput({ profile, accounts, goals: [goal('save_for_home')] }));
    expect(ov.missing.map((m) => m.type)).toEqual(['tfsa', 'fhsa']);
    expect(ov.missing[0]?.note).toContain(formatCad(estimateTfsaRoom(28)));
    for (const m of ov.missing) {
      expect(m.label.length).toBeLessThanOrEqual(32);
      expect(m.note.length).toBeLessThanOrEqual(60);
    }
    const noHome = accountsOverview(overviewInput({ profile, accounts: [...accounts, account('t', 'tfsa', 'TFSA', 100)] }));
    expect(noHome.missing.map((m) => m.type)).toEqual(['savings']);
    const covered = accountsOverview(overviewInput({ profile, accounts: [account('c', 'chequing', 'C', 2100), account('t', 'tfsa', 'TFSA', 100)] }));
    expect(covered.missing).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5. Account detail
// ---------------------------------------------------------------------------

describe('accountDetail', () => {
  it('debt: balance, rate, interest → paid off by at observed payments, interest left', () => {
    const card = account('card', 'credit_card', 'TD Visa', 1800, 19.99);
    const transactions = everyMonth(LAST_3, [{ category: 'salary', amount: 4000 }, { category: 'loan_payment', amount: 150, accountId: 'card' }]);
    const d = accountDetail({ ...overviewInput({ accounts: [chq, card], transactions }), accountId: 'card' });
    expect(d?.why?.now.map((r) => r.label)).toEqual(['Balance', 'Rate', 'Interest/mo', 'Paying now']);
    expect(d?.why?.now[3]?.value).toBe('$150/mo');
    const months = payoffMonths(1800, 19.99, 150) ?? 0;
    expect(amortize(1800, 19.99, 150)?.months).toBe(months);
    expect(d?.why?.expected[0]?.label).toBe('Paid off by');
    expect(d?.why?.expected[1]?.label).toBe('Interest left');
    expect(d?.transactions.length).toBe(3);
    expectWhyWithinLimits(d?.why ?? { now: [], expected: [], because: '' });
  });

  it('debt without payments assumes a 3% minimum; a non-card loan without a rate asks for one', () => {
    const card = account('card', 'credit_card', 'Visa', 1000, null);
    const d = accountDetail({ ...overviewInput({ accounts: [chq, card] }), accountId: 'card' });
    expect(d?.why?.now[1]?.value).toBe('~19.99%');
    expect(d?.why?.now[3]).toMatchObject({ label: 'Minimum (est.)', value: '$30/mo' });
    const loan = account('loan', 'student_loan', 'Student Loan', 9000, null);
    const l = accountDetail({ ...overviewInput({ accounts: [chq, loan] }), accountId: 'loan' });
    expect(l?.view.monthlyInterest).toBeNull();
    expect(l?.why?.expected[0]).toMatchObject({ label: 'Paid off by', value: 'Add a rate' });
  });

  it('cash/registered: balance, change, room left or safe to spend; history from snapshots and moves', () => {
    const snapshots: BalanceSnapshot[] = [{ accountId: 'tfsa', balance: 4000, takenAt: '2026-09-01T12:00:00' }];
    const moves = [move('chq', 'tfsa', 500, { doneAt: '2026-10-15T12:00:00' })];
    const d = accountDetail({ ...overviewInput({ snapshots, moves }), accountId: 'tfsa' });
    expect(d?.history).toEqual([
      { date: '2026-09-01', balance: 4000 }, { date: '2026-10-10', balance: 5000 }, { date: '2026-10-15', balance: 5500 },
      { date: TODAY, balance: 5500 },
    ]);
    expect(d?.moves.map((m) => m.id)).toEqual([moves[0]?.id]);
    expect(d?.why?.now[0]).toMatchObject({ label: 'Balance (est.)', value: '$5,500' });
    expect(d?.why?.now[1]).toMatchObject({ label: 'Change this month', value: '+$1,500' });
    expect(d?.why?.expected[0]?.label).toBe('Room left (est.)');
    const c = accountDetail({ ...overviewInput(), accountId: 'chq', safeToSpend: 640 });
    expect(c?.why?.expected[0]).toMatchObject({ label: 'Safe to spend', value: '$640' });
    for (const w of [d?.why, c?.why]) expectWhyWithinLimits(w ?? { now: [], expected: [], because: '' });
  });

  it('returns null for an unknown account', () => {
    expect(accountDetail({ ...overviewInput(), accountId: 'missing' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 6. proposeMoves — persona-shaped fixtures
// ---------------------------------------------------------------------------

interface Persona {
  profile: UserProfile;
  accounts: Account[];
  transactions: Transaction[];
}

function propose(p: Persona, extra: Partial<Parameters<typeof proposeMoves>[0]> = {}): ProposedMove[] {
  const features = computeFeatures(makeInput({ profile: p.profile, accounts: p.accounts, transactions: p.transactions }));
  const views = accountViews({ accounts: p.accounts, snapshots: [], moves: [], transactions: p.transactions, today: TODAY, age: p.profile.age });
  return proposeMoves({ features, accounts: p.accounts, views, transactions: p.transactions, today: TODAY, payPattern: p.profile.payPattern, ...extra });
}

function checkInvariants(p: Persona, proposals: ProposedMove[]): void {
  expect(proposals.length).toBeLessThanOrEqual(3);
  const byId = new Map(p.accounts.map((a) => [a.id, a]));
  for (const m of proposals) {
    const from = byId.get(m.fromAccountId);
    const to = byId.get(m.toAccountId);
    expect(from?.type).toBe('chequing');                // never from a debt (or anything but chequing)
    expect(to?.type).not.toBe('mortgage');
    expect(m.amount).toBeGreaterThan(0);
    expect(Number.isFinite(m.amount)).toBe(true);
    expect(m.howTo).toMatch(/^In your .+ app, /);
    expectWhyWithinLimits(m.why);
  }
}

const mei: Persona = {
  profile: makeProfile({ displayName: 'Mei', age: 36, monthlyTakeHome: 6800, monthlyEssentials: 3400, payPattern: 'monthly' }),
  accounts: [
    account('m-chq', 'chequing', 'TD Chequing', 40000), account('m-sav', 'savings', 'TD High Interest Savings', 25000, 2),
    account('m-tfsa', 'tfsa', 'TD TFSA', 12000),
  ],
  transactions: [],
};

const jordan: Persona = {
  profile: makeProfile({ displayName: 'Jordan', age: 31, monthlyTakeHome: 4250, monthlyEssentials: 2700 }),
  accounts: [
    account('j-chq', 'chequing', 'Scotiabank Chequing', 600), account('j-sav', 'savings', 'Scotiabank Savings', 400, 1),
    account('j-visa', 'credit_card', 'Scotia Visa', 3200, 21.99),
  ],
  transactions: everyMonth(LAST_3, [
    { category: 'salary', amount: 4250 }, { category: 'rent', amount: 1800 }, { category: 'groceries', amount: 650 },
    { category: 'loan_payment', amount: 260, accountId: 'j-visa' }, { category: 'shopping', amount: 900 }, { category: 'food_delivery', amount: 500 },
  ]),
};

const dana: Persona = {
  profile: makeProfile({ displayName: 'Dana', age: 42, housing: 'own_mortgage', dependents: 2, monthlyTakeHome: 7400, monthlyEssentials: 5200, payPattern: 'semimonthly' }),
  accounts: [
    account('d-chq', 'chequing', 'Scotiabank Chequing', 3500), account('d-sav', 'savings', 'Scotiabank Savings', 8000, 1.5),
    account('d-tfsa', 'tfsa', 'Scotia TFSA', 15000), account('d-rrsp', 'rrsp', 'Scotia RRSP', 62000),
    account('d-mtg', 'mortgage', 'Home Mortgage', 310000, 4.79), account('d-visa', 'credit_card', 'Scotia Visa', 1800, 19.99),
  ],
  transactions: everyMonth(LAST_3, [
    { category: 'salary', amount: 7400 }, { category: 'mortgage', amount: 2100, accountId: 'd-mtg' }, { category: 'groceries', amount: 1200 },
    { category: 'utilities', amount: 400 }, { category: 'childcare', amount: 1000 }, { category: 'insurance', amount: 350 },
    { category: 'loan_payment', amount: 150, accountId: 'd-visa' }, { category: 'shopping', amount: 600 }, { category: 'restaurants', amount: 400 },
    { category: 'transfer_savings', amount: 250, accountId: 'd-sav' },
  ]),
};

const priya: Persona = {
  profile: makeProfile({ displayName: 'Priya', age: 23, monthlyTakeHome: 3350, monthlyEssentials: 2100 }),
  accounts: [
    account('p-chq', 'chequing', 'RBC Chequing', 1400), account('p-sav', 'savings', 'RBC Savings', 1200, 1.5),
    account('p-visa', 'credit_card', 'TD Visa', 900, 20.99), account('p-osap', 'student_loan', 'NSLSC Student Loan', 18500, 6),
  ],
  transactions: everyMonth(LAST_3, [
    { category: 'salary', amount: 3350 }, { category: 'rent', amount: 1300 }, { category: 'groceries', amount: 350 },
    { category: 'phone_internet', amount: 80 }, { category: 'transit', amount: 130 },
    { category: 'loan_payment', amount: 40, accountId: 'p-visa' }, { category: 'loan_payment', amount: 200, accountId: 'p-osap' },
    { category: 'restaurants', amount: 500 }, { category: 'shopping', amount: 550 },
  ]),
};

describe('proposeMoves', () => {
  it('Mei: idle chequing goes to her TFSA, within room, keeping a month of bills + buffer', () => {
    const out = propose(mei);
    checkInvariants(mei, out);
    const idle = out.find((m) => m.kind === 'idle_cash');
    const room = estimateTfsaRoom(36) - 12000;
    expect(idle).toMatchObject({ fromAccountId: 'm-chq', toAccountId: 'm-tfsa', repeat: null, ruleId: 'idle_chequing' });
    expect(idle?.amount).toBe(36250);                                // 40,000 − (3,400 + 5% of 6,800), down to $50
    expect(idle?.amount ?? 0).toBeLessThanOrEqual(room);
    expect((idle?.amount ?? 0) % 50).toBe(0);
    expect(idle?.howTo).toBe('In your TD app, transfer $36,250 from TD Chequing to your TD TFSA.');
    expect(idle?.why.now.map((r) => r.value)).toEqual(['$40,000', '$3,740', formatCad(room)]);
    // Monthly pay → pay-yourself-first repeats monthly, sized ≤ 50% of the surplus.
    const pyf = out.find((m) => m.kind === 'pay_yourself_first');
    expect(pyf?.repeat).toBe('monthly');
    const surplus = monthlySurplus(computeFeatures(makeInput({ profile: mei.profile, accounts: mei.accounts })));
    expect(pyf?.amount ?? 0).toBeLessThanOrEqual(surplus * 0.5);
  });

  it('caps the idle move at TFSA room, then falls back to savings when there is no room', () => {
    const tight = { ...mei, accounts: mei.accounts.map((a) => (a.type === 'tfsa' ? { ...a, balance: estimateTfsaRoom(36) - 5020 } : a)) };
    expect(propose(tight).find((m) => m.kind === 'idle_cash')?.amount).toBe(5000);
    const full = { ...mei, accounts: mei.accounts.map((a) => (a.type === 'tfsa' ? { ...a, balance: estimateTfsaRoom(36) } : a)) };
    expect(propose(full).find((m) => m.kind === 'idle_cash')?.toAccountId).toBe('m-sav');
  });

  it('respects bills before payday and recurring fixed bills', () => {
    const out = propose(mei, { billsBeforePayday: 9000, recurringTotals: { fixedOut: 4000, in: 6800 } });
    expect(out.find((m) => m.kind === 'idle_cash')?.amount).toBe(roundDown50(40000 - 9000 - 340));
  });

  it('Jordan: spending above income with a card → no savings move (and nothing else)', () => {
    const out = propose(jordan);
    checkInvariants(jordan, out);
    expect(out.some((m) => m.kind === 'pay_yourself_first' || m.kind === 'idle_cash')).toBe(false);
    expect(out).toEqual([]);
  });

  it('Dana: card at 19.99% + surplus → extra monthly card payment from chequing, never the mortgage', () => {
    const out = propose(dana);
    checkInvariants(dana, out);
    expect(out[0]).toMatchObject({ kind: 'debt_extra', fromAccountId: 'd-chq', toAccountId: 'd-visa', amount: 150, repeat: 'monthly' });
    expect(out[0]?.howTo).toBe('In your Scotiabank app, set up a recurring payment of $150 every month to your Scotia Visa from Scotiabank Chequing.');
    expect(out[0]?.why.now.find((r) => r.label === 'Card rate')?.value).toBe('19.99%');
    expect(out.some((m) => m.kind === 'pay_yourself_first')).toBe(false);
  });

  it('Priya: small surplus, card 20.99% and student loan 6% → the card first', () => {
    const out = propose(priya);
    checkInvariants(priya, out);
    expect(out[0]).toMatchObject({ kind: 'debt_extra', toAccountId: 'p-visa', repeat: 'monthly' });
    expect(out[0]?.amount).toBe(70);
    expect(out.some((m) => m.toAccountId === 'p-osap')).toBe(false);
  });

  it('pays a debt off in one go from idle cash once the cushion is at target', () => {
    const rich: Persona = { ...mei, accounts: [...mei.accounts, account('m-visa', 'credit_card', 'TD Visa', 1234.56, 20.99)] };
    const out = propose(rich);
    checkInvariants(rich, out);
    expect(out[0]).toMatchObject({ kind: 'debt_lump', toAccountId: 'm-visa', amount: 1234.56, repeat: null });
    expect(out[0]?.howTo).toBe('In your TD app, pay $1,234.56 to your TD Visa from TD Chequing.');
    expect(out.find((m) => m.kind === 'idle_cash')?.amount).toBe(roundDown50(40000 - 3740 - 1234.56));
  });

  it('skips a move that is already planned', () => {
    const planned = move('m-chq', 'm-tfsa', 1000, { status: 'planned', doneAt: null });
    expect(propose(mei, { moves: [planned] }).some((m) => m.kind === 'idle_cash')).toBe(false);
  });

  it('returns nothing without a chequing account', () => {
    expect(propose({ ...mei, accounts: mei.accounts.filter((a) => a.type !== 'chequing') })).toEqual([]);
  });
});

function roundDown50(n: number): number {
  return Math.floor(n / 50) * 50;
}

// ---------------------------------------------------------------------------
// 7. How-to text
// ---------------------------------------------------------------------------

describe('moveHowTo', () => {
  const accounts = [
    account('rbc', 'chequing', 'RBC Chequing', 3000), account('t', 'tfsa', 'TFSA', 0), account('td', 'credit_card', 'TD Visa', 900),
    account('s', 'savings', 'Savings', 0), account('v', 'chequing', 'Vancouver Credit Chequing', 100), account('sc', 'chequing', 'Scotiabank Chequing', 100),
  ];

  it('writes exact bank-app instructions', () => {
    expect(moveHowTo({ fromAccountId: 'rbc', toAccountId: 't', amount: 1500 }, accounts))
      .toBe('In your RBC app, transfer $1,500 from RBC Chequing to your TFSA.');
    expect(moveHowTo({ fromAccountId: 'rbc', toAccountId: 'td', amount: 150 }, accounts))
      .toBe('In your RBC app, pay $150 to your TD Visa from RBC Chequing.');
    expect(moveHowTo({ fromAccountId: 'rbc', toAccountId: 's', amount: 75, repeat: 'biweekly' }, accounts, { onPayday: true }))
      .toBe('In your RBC app, set up a recurring transfer of $75 every payday from RBC Chequing to your Savings.');
    expect(moveHowTo({ fromAccountId: 'rbc', toAccountId: 'td', amount: 150, repeat: 'monthly' }, accounts))
      .toBe('In your RBC app, set up a recurring payment of $150 every month to your TD Visa from RBC Chequing.');
    expect(moveHowTo({ fromAccountId: 'v', toAccountId: 's', amount: 20.5 }, accounts))
      .toBe('In your bank app, transfer $20.50 from Vancouver Credit Chequing to your Savings.');
    expect(moveHowTo({ fromAccountId: 'td', toAccountId: 'rbc', amount: 200 }, accounts)).toContain('Cash advances usually charge interest');
  });

  it('recognises banks by the first word of the name', () => {
    expect(institutionOf('Scotiabank Chequing')).toBe('Scotiabank');
    expect(institutionOf('TD TFSA')).toBe('TD');
    expect(institutionOf('Tangerine Savings')).toBe('Tangerine');
    expect(institutionOf('EQ Bank Savings')).toBe('EQ');
    expect(institutionOf('Tdx Wallet')).toBeNull();
    expect(institutionOf('Chequing')).toBeNull();
    expect(institutionOf('')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 8. Done: write estimated balances once, never double count afterwards
// ---------------------------------------------------------------------------

describe('completeMove', () => {
  it('writes post-move balances (with flows since the report) that estimateBalances will not re-apply', () => {
    const transactions = [flow('2026-10-16', 2000, 'salary', 'in'), flow('2026-10-17', 300, 'groceries', 'out')];
    const planned = move('chq', 'visa', 500, { status: 'planned', doneAt: null });
    const done = completeMove({ accounts: BASIC, snapshots: [], moves: [planned], transactions, today: TODAY, move: planned, amount: null });
    expect(done.repeating).toBe(false);
    expect(done.writes).toEqual([{ accountId: 'chq', balance: 2000 + 2000 - 300 - 500 }, { accountId: 'visa', balance: 300 }]);

    // Persist like the backend would: balance + updatedAt = doneAt on both accounts, move marked done.
    const doneAt = '2026-10-20T08:15:00';
    const written = new Map(done.writes.map((w) => [w.accountId, w.balance]));
    const accounts = BASIC.map((a) => (written.has(a.id) ? { ...a, balance: written.get(a.id) ?? a.balance, updatedAt: doneAt } : a));
    const moves = [{ ...planned, status: 'done' as const, doneAt }];
    const est = estimateBalances({ accounts, snapshots: [], moves, transactions, today: TODAY });
    expect(est.get('chq')).toEqual({ balance: 3200, isEstimate: false, lastReportedAt: doneAt });
    expect(est.get('visa')?.balance).toBe(300);
  });

  it('flags an overpayment, and sets up (not applies) a repeating move', () => {
    const over = completeMove({
      accounts: BASIC, snapshots: [], moves: [], transactions: [], today: TODAY, move: move('chq', 'visa', 1000, { status: 'planned' }), amount: null,
    });
    expect(over.check.overpayment).toBe(200);
    expect(over.writes.find((w) => w.accountId === 'visa')?.balance).toBe(0);
    const repeating = completeMove({
      accounts: BASIC, snapshots: [], moves: [], transactions: [], today: TODAY, move: move('chq', 'sav', 75, { repeat: 'biweekly' }), amount: 80,
    });
    expect(repeating).toMatchObject({ repeating: true, writes: [], amount: 80 });
    expect(() => completeMove({
      accounts: BASIC, snapshots: [], moves: [], transactions: [], today: TODAY, move: move('chq', 'chq', 10), amount: null,
    })).toThrow(MoveError);
  });
});
