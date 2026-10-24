// Dev-only mocks for the accounts overview, account pages and guided moves. Canned, plausible numbers.

import { ACCOUNT_GROUP } from '@shared/accounts';
import type { AccountDetail, AccountGroup, AccountMove, AccountView, AccountsOverview, CompleteMoveRequest, CreateMoveRequest, MissingAccount } from '@shared/accounts';
import type { Account, AccountType, WhyRow } from '@shared/types';
import { ApiError } from './client';

const row = (label: string, value: string, tone: WhyRow['tone'] = null): WhyRow => ({ label, value, tone });
const money0 = (n: number): string => `$${Math.round(n).toLocaleString('en-CA')}`;
const iso = (d: Date): string => d.toISOString().slice(0, 10);
const moves = new Map<string, AccountMove[]>();
let seq = 900;
const GROUP_LABEL: Record<AccountGroup, string> = { cash: 'Cash', registered: 'Registered', debt: 'Debt' };
const DEBT = (t: AccountType): boolean => ACCOUNT_GROUP[t] === 'debt';

function movesOf(userId: string): AccountMove[] {
  let list = moves.get(userId);
  if (!list) { list = []; moves.set(userId, list); }
  return list;
}

function viewOf(a: Account, userId: string): AccountView {
  const doneAfter = movesOf(userId).filter((m) => m.status === 'done' && (m.fromAccountId === a.id || m.toAccountId === a.id));
  const interest = DEBT(a.type) && a.interestRate !== null ? Math.round((a.balance * a.interestRate) / 1200) : null;
  return {
    account: a, group: ACCOUNT_GROUP[a.type], balance: a.balance, isEstimate: doneAfter.length > 0, lastReportedAt: a.updatedAt,
    changeThisMonth: DEBT(a.type) ? -Math.round(a.balance * 0.02) : Math.round(a.balance * 0.03), monthlyInterest: interest,
    roomLeft: a.type === 'tfsa' ? 7000 : a.type === 'fhsa' ? 8000 : a.type === 'rrsp' ? 12000 : null,
  };
}

export function mockOverview(userId: string, accounts: Account[]): AccountsOverview {
  const views = accounts.map((a) => viewOf(a, userId));
  const assets = views.filter((v) => v.group !== 'debt').reduce((s, v) => s + v.balance, 0);
  const debts = views.filter((v) => v.group === 'debt').reduce((s, v) => s + v.balance, 0);
  const net = assets - debts;
  const months = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
  const history = months.map((month, i) => ({ month, value: Math.round(net - (5 - i) * (Math.abs(net) * 0.012 + 60)) }));
  const groups = (['cash', 'registered', 'debt'] as AccountGroup[]).map((g) => {
    const list = views.filter((v) => v.group === g);
    return { group: g, label: GROUP_LABEL[g], total: list.reduce((s, v) => s + v.balance, 0), accounts: list };
  }).filter((g) => g.accounts.length > 0);
  const missing: MissingAccount[] = [];
  if (!accounts.some((a) => a.type === 'tfsa')) missing.push({ type: 'tfsa', label: 'Open a TFSA', note: 'About $7,000 room' });
  if (!accounts.some((a) => a.type === 'fhsa') && missing.length < 2) missing.push({ type: 'fhsa', label: 'Open an FHSA', note: 'Up to $8,000 a year' });
  const planned = movesOf(userId).filter((m) => m.status === 'planned').sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
  return { netWorth: net, netWorthChange30d: Math.round(net * 0.014), netWorthHistory: history, groups, missing, plannedMoves: planned };
}

export function mockAccountDetail(userId: string, accounts: Account[], accountId: string): AccountDetail {
  const a = accounts.find((x) => x.id === accountId);
  if (!a) throw new ApiError('Account not found.', 404);
  const view = viewOf(a, userId);
  const history = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (6 - i) * 15); return { date: iso(d), balance: Math.round(a.balance * (DEBT(a.type) ? 1 + (6 - i) * 0.012 : 1 - (6 - i) * 0.025)) }; });
  const mine = movesOf(userId).filter((m) => m.fromAccountId === a.id || m.toAccountId === a.id).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  const payoff = DEBT(a.type) ? Math.ceil(a.balance / Math.max(150, (view.monthlyInterest ?? 0) * 2)) : 0;
  const why = DEBT(a.type) && a.interestRate !== null ? {
    now: [row('Balance', money0(a.balance)), row('Rate', `${a.interestRate}%`, a.interestRate >= 15 ? 'caution' : null), row('Interest', `${money0(view.monthlyInterest ?? 0)}/mo`, 'caution')],
    expected: [row('Paid off by', new Date(Date.now() + payoff * 2.63e9).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' })), row('At', '$150/mo')],
    because: a.interestRate >= 15 ? 'High interest makes this the best place for spare cash.' : 'Steady payments keep this shrinking.',
  } : null;
  return { view, history, moves: mine, transactions: [], why };
}

function nameOf(accounts: Account[], id: string): string {
  return accounts.find((a) => a.id === id)?.name ?? 'your account';
}

export function mockCreateMove(userId: string, accounts: Account[], r: CreateMoveRequest): AccountMove {
  const from = accounts.find((a) => a.id === r.fromAccountId);
  const to = accounts.find((a) => a.id === r.toAccountId);
  if (!from || !to || from.id === to.id) throw new ApiError('Pick two different accounts.', 400);
  const move: AccountMove = {
    id: `move-${++seq}`, userId, fromAccountId: from.id, toAccountId: to.id, amount: r.amount, date: r.date, status: 'planned', repeat: r.repeat,
    recurringItemId: r.repeat ? `rec-${seq}` : null, source: r.source, suggestionId: r.suggestionId, strategyId: r.strategyId,
    howTo: `In your bank app, ${DEBT(to.type) ? 'pay' : 'transfer'} ${money0(r.amount)} ${DEBT(to.type) ? `toward ${to.name} from` : 'from'} ${from.name}${DEBT(to.type) ? '' : ` to ${to.name}`}.`,
    note: r.note, createdAt: new Date().toISOString(), doneAt: null,
  };
  movesOf(userId).unshift(move);
  return move;
}

export function mockCompleteMove(userId: string, accounts: Account[], moveId: string, r: CompleteMoveRequest): AccountMove {
  const m = movesOf(userId).find((x) => x.id === moveId);
  if (!m) throw new ApiError('Move not found.', 404);
  const amount = r.amount ?? m.amount;
  const from = accounts.find((a) => a.id === m.fromAccountId);
  const to = accounts.find((a) => a.id === m.toAccountId);
  if (from) from.balance = Math.max(0, from.balance - amount);
  if (to) to.balance = DEBT(to.type) ? Math.max(0, to.balance - amount) : to.balance + amount;
  m.amount = amount; m.status = 'done'; m.doneAt = new Date().toISOString();
  return { ...m };
}

export function mockCancelMove(userId: string, moveId: string): AccountMove {
  const m = movesOf(userId).find((x) => x.id === moveId);
  if (!m) throw new ApiError('Move not found.', 404);
  m.status = 'cancelled';
  return { ...m };
}

export { nameOf };
