// Recurring + account moves end to end on a seeded throwaway DB (AI off).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'waymark-recurring-'));
process.env.WAYMARK_DB_PATH = join(dir, 'test.db');
process.env.WAYMARK_AI = 'off';

const { db, sqlite } = await import('../db/client.ts');
const { runMigrations } = await import('../db/migrator.ts');
runMigrations(sqlite);
const { seed } = await import('../db/seed.ts');
seed(db);
const recurring = await import('./recurring.ts');
const moves = await import('./moves.ts');
const accountsSvc = await import('./accounts.ts');
const actions = await import('./actions.ts');
const dashboard = await import('./dashboard.ts');
const { today } = await import('./context.ts');
const { addDays } = await import('../engine/dates.ts');
const { listAccounts } = await import('../repo/users.ts');

const JORDAN = 'demo-still-broke';
const MEI = 'demo-cash-heavy';
const DANA = 'demo-family';

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const count = (sql: string, ...args: string[]): number => (sqlite.prepare(sql).get(...args) as { c: number }).c;

describe('recurring', () => {
  it('Jordan: candidates from history; accepting rent + paycheque unlocks safe to spend', () => {
    const first = recurring.recurringFor(JORDAN);
    expect(first.items).toEqual([]);
    expect(first.candidates.length).toBeGreaterThan(0);
    expect(first.candidates.length).toBeLessThanOrEqual(5);
    const rent = first.candidates.find((c) => c.category === 'rent');
    const pay = first.candidates.find((c) => c.direction === 'in');
    expect(rent).toBeDefined();
    expect(pay).toBeDefined();
    for (const c of [rent, pay]) {
      if (!c) continue;
      const item = recurring.createRecurring(JORDAN, {
        direction: c.direction, label: c.label, merchant: c.merchant, category: c.category, accountId: null, amount: c.amount,
        amountType: c.amountType, frequency: c.frequency, anchorDate: c.anchorDate, endDate: null, autoLog: false, candidateKey: c.key,
      });
      expect(item.source).toBe('detected');
      expect(() => recurring.createRecurring(JORDAN, {
        direction: c.direction, label: c.label, merchant: c.merchant, category: c.category, accountId: null, amount: c.amount,
        amountType: c.amountType, frequency: c.frequency, anchorDate: c.anchorDate, endDate: null, autoLog: false, candidateKey: c.key,
      })).toThrow(/already tracked/);
    }
    const after = recurring.recurringFor(JORDAN);
    expect(after.items).toHaveLength(2);
    expect(after.candidates.map((c) => c.key)).not.toContain(rent?.key);

    const up = recurring.upcomingFor(JORDAN, 40);
    expect(up.occurrences.length).toBeGreaterThan(0);
    expect(up.safeToSpend).not.toBeNull();
    expect(up.safeToSpend?.isEstimate).toBe(true);
    expect(up.headsUps.length).toBeLessThanOrEqual(2);
  });

  it('dismissing a candidate hides it; PATCH / DELETE are user-scoped', () => {
    const { candidates, items } = recurring.recurringFor(JORDAN);
    const victim = candidates[0];
    if (victim) {
      recurring.dismissRecurringCandidate(JORDAN, victim.key);
      expect(recurring.recurringFor(JORDAN).candidates.map((c) => c.key)).not.toContain(victim.key);
    }
    const item = items[0];
    if (!item) throw new Error('no item');
    expect(recurring.patchRecurring(JORDAN, item.id, { status: 'paused' }).status).toBe('paused');
    expect(() => recurring.patchRecurring(MEI, item.id, { status: 'active' })).toThrow(/not found/);
    expect(() => recurring.removeRecurring(MEI, item.id)).toThrow(/not found/);
    recurring.patchRecurring(JORDAN, item.id, { status: 'active' });
  });

  it('confirm creates the transaction + log (idempotent); skip records a skip; wrong dates 404', () => {
    const day = today();
    const item = recurring.createRecurring(JORDAN, {
      direction: 'out', label: 'Gym', merchant: 'GoodLife', category: 'entertainment', accountId: null, amount: 55,
      amountType: 'fixed', frequency: 'monthly', anchorDate: addDays(day, 2), endDate: null, autoLog: false, candidateKey: null,
    });
    const due = addDays(day, 2);
    const o = recurring.confirmOccurrence(JORDAN, item.id, due, { amount: 60 });
    expect(o).toMatchObject({ state: 'logged', amount: 60, dueDate: due });
    expect(count('SELECT COUNT(*) AS c FROM transactions WHERE id = ? AND amount = 60 AND date = ? AND merchant = ?', o.transactionId ?? '', due, 'GoodLife')).toBe(1);
    expect(recurring.confirmOccurrence(JORDAN, item.id, due, { amount: null }).transactionId).toBe(o.transactionId);
    expect(() => recurring.skipOccurrence(JORDAN, item.id, due)).toThrow(/Already logged/);
    expect(() => recurring.confirmOccurrence(JORDAN, item.id, addDays(due, 1), { amount: null })).toThrow(/No occurrence/);
    const next = addDays(due, 0).slice(0, 8) + due.slice(8);   // same day next month
    const nextMonth = new Date(`${next}T00:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const skipped = recurring.skipOccurrence(JORDAN, item.id, nextMonth.toISOString().slice(0, 10));
    expect(skipped.state).toBe('skipped');
    recurring.removeRecurring(JORDAN, item.id);
    expect(count('SELECT COUNT(*) AS c FROM recurring_logs WHERE item_id = ?', item.id)).toBe(0);
    expect(count('SELECT COUNT(*) AS c FROM transactions WHERE id = ?', o.transactionId ?? '')).toBe(1);   // the ledger keeps it
  });

  it('auto-log: a fixed auto-log item due today is logged once by GET /upcoming', () => {
    const day = today();
    const item = recurring.createRecurring(JORDAN, {
      direction: 'out', label: 'Phone', merchant: 'Fido Test', category: 'phone_internet', accountId: null, amount: 45,
      amountType: 'fixed', frequency: 'monthly', anchorDate: day, endDate: null, autoLog: true, candidateKey: null,
    });
    const a = recurring.upcomingFor(JORDAN, 14);
    const occ = a.occurrences.find((o) => o.itemId === item.id && o.dueDate === day);
    expect(occ?.state).toBe('logged');
    recurring.upcomingFor(JORDAN, 14);
    expect(count('SELECT COUNT(*) AS c FROM recurring_logs WHERE item_id = ?', item.id)).toBe(1);
    expect(count("SELECT COUNT(*) AS c FROM transactions WHERE merchant = 'Fido Test'")).toBe(1);
  });
});

describe('account moves', () => {
  it('Mei: overview, a move_money suggestion naming the accounts, yes → planned move → done updates balances', () => {
    const overview = accountsSvc.overviewFor(MEI);
    expect(overview.groups.length).toBeGreaterThan(0);
    expect(overview.netWorthHistory.length).toBeGreaterThan(1);           // backdated seed snapshots
    expect(overview.netWorthChange30d).not.toBeNull();
    const suggestions = dashboard.listSuggestions(MEI);
    const move = suggestions.find((s) => s.action.kind === 'move_money');
    expect(move).toBeDefined();
    if (!move || move.action.kind !== 'move_money') return;
    expect(move.title).toMatch(/^Move \$[\d,]+ from .+ to your /);
    expect(move.action.howTo).toMatch(/transfer/);
    // Done writes the engine's ESTIMATED balance (last report + flows since) with the move applied.
    const estimated = (id: string): number => accountsSvc.accountDetailFor(MEI, id).view.balance;
    const before = new Map([move.action.fromAccountId, move.action.toAccountId].map((id) => [id, estimated(id)]));
    const res = actions.respond(MEI, move.id, { status: 'yes', noReason: null });
    expect(res.createdMove).toMatchObject({ status: 'planned', source: 'suggestion', suggestionId: move.id, amount: move.action.amount });
    expect(res.createdStrategy).toBeNull();                                // one-time move: no strategy
    const planned = moves.movesFor(MEI, 'planned');
    expect(planned.map((m) => m.id)).toContain(res.createdMove?.id);
    expect(accountsSvc.overviewFor(MEI).plannedMoves.map((m) => m.id)).toContain(res.createdMove?.id);

    const done = moves.markMoveDone(MEI, res.createdMove?.id ?? '', { amount: null });
    expect(done.status).toBe('done');
    expect(done.doneAt).not.toBeNull();
    const after = new Map(listAccounts(MEI).map((a) => [a.id, a.balance]));
    expect(after.get(move.action.fromAccountId)).toBeCloseTo((before.get(move.action.fromAccountId) ?? 0) - move.action.amount, 2);
    expect(after.get(move.action.toAccountId)).toBeCloseTo((before.get(move.action.toAccountId) ?? 0) + move.action.amount, 2);
    expect(count("SELECT COUNT(*) AS c FROM balance_snapshots WHERE account_id IN (?, ?) AND taken_at = ?",
      move.action.fromAccountId, move.action.toAccountId, done.doneAt ?? '')).toBe(2);
    expect(count("SELECT COUNT(*) AS c FROM events WHERE type = 'move_done' AND user_id = ?", MEI)).toBe(1);
    expect(() => moves.markMoveDone(MEI, done.id, { amount: null })).toThrow(/already done/);
    expect(() => moves.cancelMove(MEI, done.id)).toThrow(/already done/);
    // The detail page sees the move; it isn't applied twice.
    const detail = accountsSvc.accountDetailFor(MEI, move.action.toAccountId);
    expect(detail.moves.map((m) => m.id)).toContain(done.id);
    expect(detail.view.balance).toBeCloseTo(after.get(move.action.toAccountId) ?? 0, 2);
  });

  it('validates accounts: other users, same account, into a mortgage', () => {
    const mei = listAccounts(MEI);
    const dana = listAccounts(DANA);
    const chq = mei.find((a) => a.type === 'chequing');
    const base = { amount: 100, date: today(), repeat: null, source: 'manual' as const, suggestionId: null, strategyId: null, note: null };
    expect(() => moves.createMove(MEI, { ...base, fromAccountId: chq?.id ?? '', toAccountId: dana[0]?.id ?? '' })).toThrow(/Account not found/);
    expect(() => moves.createMove(MEI, { ...base, fromAccountId: chq?.id ?? '', toAccountId: chq?.id ?? '' })).toThrow(/different/);
    const danaChq = dana.find((a) => a.type === 'chequing');
    const mortgage = dana.find((a) => a.type === 'mortgage');
    if (danaChq && mortgage) {
      expect(() => moves.createMove(DANA, { ...base, fromAccountId: danaChq.id, toAccountId: mortgage.id })).toThrow(/Mortgage/);
    }
    expect(() => moves.markMoveDone(DANA, 'nope', { amount: null })).toThrow(/not found/);
  });

  it('Dana: a repeating extra card payment is backed by a recurring item; confirming its occurrence marks the move done', () => {
    const accounts = listAccounts(DANA);
    const chq = accounts.find((a) => a.type === 'chequing');
    const card = accounts.find((a) => a.type === 'credit_card');
    if (!chq || !card) throw new Error('Dana needs chequing + a card');
    const day = today();
    const created = moves.createMove(DANA, {
      fromAccountId: chq.id, toAccountId: card.id, amount: 150, date: day, repeat: 'monthly', source: 'manual',
      suggestionId: null, strategyId: null, note: null,
    });
    expect(created.recurringItemId).not.toBeNull();
    expect(created.howTo).toMatch(/recurring payment/);
    const item = recurring.recurringFor(DANA).items.find((i) => i.id === created.recurringItemId);
    expect(item).toMatchObject({ category: 'loan_payment', accountId: card.id, frequency: 'monthly', autoLog: false, amount: 150 });
    // Make the last balance report two days old, so today's payment is clearly "after" it.
    const old = `${addDays(day, -2)}T12:00:00.000Z`;
    sqlite.prepare('UPDATE accounts SET updated_at = ? WHERE user_id = ?').run(old, DANA);
    sqlite.prepare('UPDATE balance_snapshots SET taken_at = ? WHERE taken_at > ? AND account_id IN (SELECT id FROM accounts WHERE user_id = ?)').run(old, old, DANA);
    const cardBefore = accountsSvc.accountDetailFor(DANA, card.id).view.balance;
    // Setting it up moves no money; the first payment is confirmed from Coming up.
    recurring.confirmOccurrence(DANA, created.recurringItemId ?? '', day, { amount: null });
    const after = moves.movesFor(DANA, null).find((m) => m.id === created.id);
    expect(after?.status).toBe('done');
    expect(listAccounts(DANA).find((a) => a.id === card.id)?.balance).toBe(card.balance);  // ledger tx, not a balance write
    expect(recurring.recurringFor(DANA).items.find((i) => i.id === created.recurringItemId)?.autoLog).toBe(true);
    const detail = accountsSvc.accountDetailFor(DANA, card.id);
    expect(detail.view.balance).toBeCloseTo(cardBefore - 150, 2);                       // estimate applies the payment once
    // Cancelling a running repeating move pauses its schedule.
    const cancelled = moves.cancelMove(DANA, created.id);
    expect(cancelled.status).toBe('cancelled');
    expect(recurring.recurringFor(DANA).items.find((i) => i.id === created.recurringItemId)?.status).toBe('paused');
  });

  it('cancelling a planned repeating move deletes its never-started recurring item', () => {
    const accounts = listAccounts(DANA);
    const chq = accounts.find((a) => a.type === 'chequing');
    const sav = accounts.find((a) => a.type === 'savings' || a.type === 'tfsa');
    if (!chq || !sav) return;
    const m = moves.createMove(DANA, {
      fromAccountId: chq.id, toAccountId: sav.id, amount: 50, date: addDays(today(), 3), repeat: 'biweekly', source: 'manual',
      suggestionId: null, strategyId: null, note: null,
    });
    moves.cancelMove(DANA, m.id);
    expect(count('SELECT COUNT(*) AS c FROM recurring_items WHERE id = ?', m.recurringItemId ?? '')).toBe(0);
    expect(moves.movesFor(DANA, 'cancelled').map((x) => x.id)).toContain(m.id);
  });
});
