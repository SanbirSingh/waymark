// Guards the migration chain: every migration must apply cleanly on top of existing data
// without losing rows (SQLite table rebuilds can silently cascade-delete children).
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations } from './migrator.ts';
import { CATEGORY_KEYS, LEGACY_CATEGORY_MAP } from '../../shared/categories.ts';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const MIGRATIONS = resolve('server/db/migrations');

interface Journal {
  entries: { idx: number; tag: string }[];
}

/** Copies the migrations folder keeping only the first `count` journal entries. */
function partialMigrations(count: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'waymark-mig-'));
  cpSync(MIGRATIONS, dir, { recursive: true });
  const journalPath = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal;
  journal.entries = journal.entries.slice(0, count);
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

function openDb(): Database.Database {
  const sqlite = new Database(join(mkdtempSync(join(tmpdir(), 'waymark-db-')), 'test.db'));
  sqlite.pragma('foreign_keys = ON');
  return sqlite;
}

function countRows(sqlite: Database.Database, table: string): number {
  const row = sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
  return row.c;
}

describe('migrations', () => {
  it('apply from scratch with integrity and foreign keys intact', () => {
    const sqlite = openDb();
    runMigrations(sqlite, MIGRATIONS);
    expect(sqlite.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('upgrade from the first migration preserves child rows', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(1));

    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO accounts (id, user_id, type, name, balance, interest_rate, updated_at)
      VALUES ('a1', 'u1', 'savings', 'Savings', 100, NULL, '2026-01-01');
      INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, source, note, created_at)
      VALUES ('t1', 'u1', '2026-01-02', 12.5, 'out', 'Tim Hortons', 'restaurants', 'seed', NULL, '2026-01-02');
    `);

    runMigrations(sqlite, MIGRATIONS);

    expect(countRows(sqlite, 'users')).toBe(1);
    expect(countRows(sqlite, 'accounts')).toBe(1);
    expect(countRows(sqlite, 'transactions')).toBe(1);
  });

  it('0002 remaps legacy categories and links unambiguous loan payments to accounts', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(2));
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'One debt', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01'),
             ('u2', 'Two debts', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO accounts (id, user_id, type, name, balance, interest_rate, updated_at) VALUES
        ('car1', 'u1', 'car_loan', 'Car', 20000, 7, '2026-01-01'),
        ('car2', 'u2', 'car_loan', 'Car', 15000, 7, '2026-01-01'),
        ('cc2', 'u2', 'credit_card', 'Visa', 900, 20, '2026-01-01'),
        ('mort2', 'u2', 'mortgage', 'Home', 300000, 5, '2026-01-01');
      INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, source, note, created_at) VALUES
        ('t1', 'u1', '2026-01-02', 3000, 'in', 'Payroll', 'income', 'seed', NULL, '2026-01-02'),
        ('t2', 'u1', '2026-01-03', 3.35, 'out', 'TTC', 'transport', 'seed', NULL, '2026-01-03'),
        ('t3', 'u1', '2026-01-04', 520, 'out', 'Car Loan', 'car_payment', 'seed', NULL, '2026-01-04'),
        ('t4', 'u1', '2026-01-05', 100, 'out', 'Loan', 'debt_payment', 'seed', NULL, '2026-01-05'),
        ('t5', 'u2', '2026-01-04', 400, 'out', 'Car Loan', 'car_payment', 'seed', NULL, '2026-01-04'),
        ('t6', 'u2', '2026-01-05', 60, 'out', 'Visa', 'debt_payment', 'seed', NULL, '2026-01-05'),
        ('t7', 'u2', '2026-01-06', 12, 'out', 'Tim Hortons', 'restaurants', 'seed', NULL, '2026-01-06');
      INSERT INTO strategies (id, user_id, source, template, title, category, monthly_amount, target_amount, start_date, end_date, status, created_at)
      VALUES ('s1', 'u1', 'suggestion', 'category_cap', 'Cap transit', 'transport', 100, NULL, '2026-01-01', '2026-04-01', 'active', '2026-01-01');
    `);

    runMigrations(sqlite, MIGRATIONS);

    const rows = sqlite.prepare('SELECT id, category, account_id AS accountId FROM transactions ORDER BY id').all() as { id: string; category: string; accountId: string | null }[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [legacy, next] of Object.entries(LEGACY_CATEGORY_MAP)) {
      expect(rows.some((r) => r.category === legacy), legacy).toBe(false);
      expect(CATEGORY_KEYS).toContain(next);
    }
    expect(byId.get('t1')).toEqual({ id: 't1', category: 'salary', accountId: null });
    expect(byId.get('t2')?.category).toBe('transit');
    expect(byId.get('t3')).toEqual({ id: 't3', category: 'loan_payment', accountId: 'car1' });   // only car loan
    expect(byId.get('t4')).toEqual({ id: 't4', category: 'loan_payment', accountId: 'car1' });   // single debt account
    expect(byId.get('t5')).toEqual({ id: 't5', category: 'loan_payment', accountId: 'car2' });   // one car loan, even with a card
    expect(byId.get('t6')).toEqual({ id: 't6', category: 'loan_payment', accountId: null });     // ambiguous: car + card
    expect(byId.get('t7')).toEqual({ id: 't7', category: 'restaurants', accountId: null });
    expect((sqlite.prepare("SELECT category FROM strategies WHERE id = 's1'").get() as { category: string }).category).toBe('transit');
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('nulls account / pulse links when the target is deleted', () => {
    const sqlite = openDb();
    runMigrations(sqlite, MIGRATIONS);
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO accounts (id, user_id, type, name, balance, interest_rate, updated_at) VALUES ('car1', 'u1', 'car_loan', 'Car', 1, 7, '2026-01-01');
      INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, account_id, source, note, created_at)
      VALUES ('t1', 'u1', '2026-01-04', 520, 'out', 'Car Loan', 'loan_payment', 'car1', 'manual', NULL, '2026-01-04');
      INSERT INTO merchant_rules (id, user_id, merchant_key, category, account_id, hit_count, updated_at)
      VALUES ('r1', 'u1', 'car loan', 'loan_payment', 'car1', 1, '2026-01-04');
      DELETE FROM accounts WHERE id = 'car1';
    `);
    expect(sqlite.prepare("SELECT account_id AS a FROM transactions WHERE id = 't1'").get()).toEqual({ a: null });
    expect(sqlite.prepare("SELECT account_id AS a FROM merchant_rules WHERE id = 'r1'").get()).toEqual({ a: null });
    sqlite.exec(`
      INSERT INTO pulse_strategies (id, username, age_band, income_band, title, description, template, monthly_amount,
        duration_months, result_text, tried_count, completed_count, is_example)
      VALUES ('p1', 'QuietOtter27', '25-34', '$50–75k', 'Cap', 'Cap delivery', 'category_cap', 200, 3, 'ok', 10, 7, 1);
      INSERT INTO strategies (id, user_id, source, template, title, category, monthly_amount, target_amount, start_date, end_date, status, pulse_id, created_at)
      VALUES ('s1', 'u1', 'pulse', 'category_cap', 'Cap', 'food_delivery', 200, NULL, '2026-01-01', '2026-04-01', 'active', 'p1', '2026-01-01');
      DELETE FROM pulse_strategies WHERE id = 'p1';
    `);
    expect(sqlite.prepare("SELECT pulse_id AS p FROM strategies WHERE id = 's1'").get()).toEqual({ p: null });
    expect(() => sqlite.exec(`INSERT INTO merchant_rules (id, user_id, merchant_key, category, hit_count, updated_at)
      VALUES ('r2', 'u1', 'car loan', 'other', 1, '2026-01-05')`)).toThrow(/UNIQUE/);
  });

  it('0003 scout chat: messages cascade with their conversation and user; role/source are checked', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(3));
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
    `);
    runMigrations(sqlite, MIGRATIONS);
    expect(countRows(sqlite, 'users')).toBe(1);
    sqlite.exec(`
      INSERT INTO scout_conversations (id, user_id, created_at, updated_at) VALUES ('c1', 'u1', '2026-01-01', '2026-01-01');
      INSERT INTO scout_messages (id, conversation_id, role, text, created_at) VALUES ('m1', 'c1', 'user', 'hi', '2026-01-01');
      INSERT INTO scout_messages (id, conversation_id, role, text, blocks, follow_ups, source, created_at)
      VALUES ('m2', 'c1', 'scout', 'hello', '[]', '["Where did my money go?"]', 'fallback', '2026-01-01');
    `);
    expect(() => sqlite.exec(`INSERT INTO scout_messages (id, conversation_id, role, text, created_at) VALUES ('m3', 'c1', 'bot', 'x', '2026-01-01')`)).toThrow(/CHECK/);
    expect(() => sqlite.exec(`INSERT INTO scout_messages (id, conversation_id, role, text, source, created_at) VALUES ('m4', 'c1', 'scout', 'x', 'magic', '2026-01-01')`)).toThrow(/CHECK/);
    sqlite.exec(`DELETE FROM users WHERE id = 'u1'`);
    expect(countRows(sqlite, 'scout_conversations')).toBe(0);
    expect(countRows(sqlite, 'scout_messages')).toBe(0);
  });

  it('0004 gives existing suggestions an empty, valid "why"', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(4));
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO suggestions (id, user_id, rule_id, rule_version, title, reason, risk_tag, action, facts, status, shown_at)
      VALUES ('s1', 'u1', 'starter_buffer', 1, 'Save', 'Because.', 'low', '{"kind":"review","what":"balances"}', '{}', 'pending', '2026-01-01');
    `);
    runMigrations(sqlite, MIGRATIONS);
    const row = sqlite.prepare("SELECT why FROM suggestions WHERE id = 's1'").get() as { why: string };
    expect(JSON.parse(row.why)).toEqual({ now: [], expected: [], because: '' });
    expect(countRows(sqlite, 'suggestions')).toBe(1);
  });

  it('0005–0008 goal plans: existing strategies/goals survive, links null on goal delete, check-ins unique per month', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(5));
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO goals (id, user_id, kind, label, target_amount, target_date, source_text, status, created_at)
      VALUES ('g0', 'u1', 'emergency_fund', 'Cushion', 1000, NULL, NULL, 'active', '2026-01-01');
      INSERT INTO strategies (id, user_id, source, template, title, category, monthly_amount, target_amount, start_date, end_date, status, created_at)
      VALUES ('s0', 'u1', 'suggestion', 'auto_transfer_payday', 'Save', NULL, 100, 1200, '2026-01-01', '2027-01-01', 'active', '2026-01-01');
      INSERT INTO suggestions (id, user_id, rule_id, rule_version, title, reason, risk_tag, action, facts, status, shown_at)
      VALUES ('x1', 'u1', 'starter_buffer', 1, 'Save', 'Because.', 'low', '{"kind":"review","what":"balances"}', '{}', 'pending', '2026-01-01');
    `);
    runMigrations(sqlite, MIGRATIONS);
    expect(countRows(sqlite, 'goals')).toBe(1);
    expect(countRows(sqlite, 'strategies')).toBe(1);
    expect(sqlite.prepare("SELECT goal_id AS g FROM strategies WHERE id = 's0'").get()).toEqual({ g: null });
    expect(sqlite.prepare("SELECT start_amount AS a FROM goals WHERE id = 'g0'").get()).toEqual({ a: null });
    expect(sqlite.prepare("SELECT evidence AS e FROM suggestions WHERE id = 'x1'").get()).toEqual({ e: null });

    sqlite.exec(`
      UPDATE strategies SET goal_id = 'g0' WHERE id = 's0';
      INSERT INTO plan_drafts (id, user_id, goal, constraints, status, goal_id, created_at, updated_at)
      VALUES ('d1', 'u1', NULL, '{}', 'accepted', 'g0', '2026-01-01', '2026-01-01');
      INSERT INTO plan_checkins (id, goal_id, month, status, why, created_at)
      VALUES ('c1', 'g0', '2026-02', 'on_track', '{"now":[],"expected":[],"because":""}', '2026-03-01');
      INSERT INTO plan_reviews (goal_id, review, created_at) VALUES ('g0', '{}', '2026-03-01');
    `);
    expect(() => sqlite.exec(`INSERT INTO plan_checkins (id, goal_id, month, status, why, created_at)
      VALUES ('c2', 'g0', '2026-02', 'behind', '{}', '2026-03-01')`)).toThrow(/UNIQUE/);
    expect(() => sqlite.exec(`INSERT INTO plan_checkins (id, goal_id, month, status, why, created_at)
      VALUES ('c3', 'g0', 'Feb', 'behind', '{}', '2026-03-01')`)).toThrow(/CHECK/);
    expect(() => sqlite.exec(`INSERT INTO plan_drafts (id, user_id, constraints, status, created_at, updated_at)
      VALUES ('d2', 'u1', '{}', 'maybe', '2026-01-01', '2026-01-01')`)).toThrow(/CHECK/);
    sqlite.exec(`DELETE FROM goals WHERE id = 'g0'`);
    expect(sqlite.prepare("SELECT goal_id AS g FROM strategies WHERE id = 's0'").get()).toEqual({ g: null });
    expect(sqlite.prepare("SELECT goal_id AS g FROM plan_drafts WHERE id = 'd1'").get()).toEqual({ g: null });
    expect(countRows(sqlite, 'plan_checkins')).toBe(0);
    expect(countRows(sqlite, 'plan_reviews')).toBe(0);
    sqlite.exec(`DELETE FROM users WHERE id = 'u1'`);
    expect(countRows(sqlite, 'plan_drafts')).toBe(0);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('0010 recurring + moves + home value: existing rows survive, links null / cascade correctly, CHECKs hold', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(10));
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO accounts (id, user_id, type, name, balance, interest_rate, updated_at) VALUES
        ('chq', 'u1', 'chequing', 'RBC Chequing', 3000, NULL, '2026-01-01'),
        ('tfsa', 'u1', 'tfsa', 'TFSA', 100, NULL, '2026-01-01'),
        ('cc', 'u1', 'credit_card', 'Visa', 900, 20, '2026-01-01');
      INSERT INTO balance_snapshots (id, account_id, balance, taken_at) VALUES ('b1', 'chq', 3000, '2026-01-01');
      INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, source, note, created_at)
      VALUES ('t1', 'u1', '2026-01-02', 1500, 'out', 'Landlord', 'rent', 'seed', NULL, '2026-01-02');
      INSERT INTO strategies (id, user_id, source, template, title, category, monthly_amount, target_amount, start_date, end_date, status, created_at)
      VALUES ('s1', 'u1', 'suggestion', 'debt_avalanche', 'Pay', NULL, 100, NULL, '2026-01-01', '2027-01-01', 'active', '2026-01-01');
    `);
    runMigrations(sqlite, MIGRATIONS);
    for (const [table, n] of [['users', 1], ['accounts', 3], ['balance_snapshots', 1], ['transactions', 1], ['strategies', 1]] as const) {
      expect(countRows(sqlite, table), table).toBe(n);
    }
    expect(sqlite.prepare("SELECT home_value AS h FROM users WHERE id = 'u1'").get()).toEqual({ h: null });

    sqlite.exec(`
      INSERT INTO recurring_items (id, user_id, direction, label, merchant, category, account_id, amount, amount_type, frequency,
        anchor_date, end_date, auto_log, source, status, candidate_key, created_at)
      VALUES ('r1', 'u1', 'out', 'Rent', 'Landlord', 'rent', NULL, 1500, 'fixed', 'monthly', '2026-01-02', NULL, 0, 'detected', 'active', 'out_landlord_monthly', '2026-01-03'),
             ('r2', 'u1', 'out', 'Visa extra', NULL, 'loan_payment', 'cc', 100, 'fixed', 'monthly', '2026-02-01', NULL, 1, 'manual', 'active', NULL, '2026-01-03');
      INSERT INTO recurring_logs (user_id, item_id, due_date, state, transaction_id, created_at)
      VALUES ('u1', 'r1', '2026-01-02', 'logged', 't1', '2026-01-03');
      INSERT INTO recurring_dismissed (user_id, key, created_at) VALUES ('u1', 'out_netflix_monthly', '2026-01-03');
      INSERT INTO account_moves (id, user_id, from_account_id, to_account_id, amount, date, status, repeat, recurring_item_id, source,
        suggestion_id, strategy_id, transaction_id, how_to, note, created_at, done_at)
      VALUES ('m1', 'u1', 'chq', 'cc', 100, '2026-02-01', 'planned', 'monthly', 'r2', 'manual', NULL, 's1', 't1', 'Pay it', NULL, '2026-01-03', NULL),
             ('m2', 'u1', 'chq', 'tfsa', 500, '2026-02-01', 'planned', NULL, NULL, 'manual', NULL, NULL, NULL, 'Move it', NULL, '2026-01-03', NULL);
    `);
    const bad = (sql: string): void => expect(() => sqlite.exec(sql)).toThrow(/CHECK|UNIQUE|PRIMARY/);
    bad(`INSERT INTO recurring_logs (user_id, item_id, due_date, state, created_at) VALUES ('u1', 'r1', '2026-01-02', 'skipped', 'x')`);
    bad(`INSERT INTO recurring_logs (user_id, item_id, due_date, state, created_at) VALUES ('u1', 'r1', '2026-02-02', 'maybe', 'x')`);
    bad(`INSERT INTO recurring_items (id, user_id, direction, label, category, amount, amount_type, frequency, anchor_date, source, created_at)
      VALUES ('r9', 'u1', 'out', 'X', 'other', 0, 'fixed', 'monthly', '2026-01-01', 'manual', 'x')`);
    bad(`INSERT INTO recurring_items (id, user_id, direction, label, category, amount, amount_type, frequency, anchor_date, source, created_at)
      VALUES ('r9', 'u1', 'out', 'X', 'other', 5, 'fixed', 'daily', '2026-01-01', 'manual', 'x')`);
    bad(`INSERT INTO recurring_items (id, user_id, direction, label, category, amount, amount_type, frequency, anchor_date, source, created_at)
      VALUES ('r9', 'u1', 'out', 'X', 'other', 5, 'fixed', 'monthly', 'Jan 1', 'manual', 'x')`);
    bad(`INSERT INTO account_moves (id, user_id, from_account_id, to_account_id, amount, date, source, how_to, created_at)
      VALUES ('m9', 'u1', 'chq', 'chq', 5, '2026-01-01', 'manual', 'x', 'x')`);
    bad(`INSERT INTO account_moves (id, user_id, from_account_id, to_account_id, amount, date, source, how_to, created_at)
      VALUES ('m9', 'u1', 'chq', 'tfsa', -5, '2026-01-01', 'manual', 'x', 'x')`);
    bad(`INSERT INTO account_moves (id, user_id, from_account_id, to_account_id, amount, date, status, source, how_to, created_at)
      VALUES ('m9', 'u1', 'chq', 'tfsa', 5, '2026-01-01', 'gone', 'manual', 'x', 'x')`);

    // Deleting the transaction nulls the log/move link; deleting the strategy / recurring item nulls the move link.
    sqlite.exec(`DELETE FROM transactions WHERE id = 't1'; DELETE FROM strategies WHERE id = 's1'; DELETE FROM recurring_items WHERE id = 'r2';`);
    expect(sqlite.prepare("SELECT state, transaction_id AS t FROM recurring_logs WHERE item_id = 'r1'").get()).toEqual({ state: 'logged', t: null });
    expect(sqlite.prepare("SELECT strategy_id AS s, recurring_item_id AS r, transaction_id AS t FROM account_moves WHERE id = 'm1'").get())
      .toEqual({ s: null, r: null, t: null });
    // Deleting an account removes its moves and nulls recurring items pointing at it.
    sqlite.exec(`UPDATE recurring_items SET account_id = 'tfsa' WHERE id = 'r1'; DELETE FROM accounts WHERE id = 'tfsa';`);
    expect(countRows(sqlite, 'account_moves')).toBe(1);
    expect(sqlite.prepare("SELECT account_id AS a FROM recurring_items WHERE id = 'r1'").get()).toEqual({ a: null });
    // Deleting an item drops its logs; deleting the user drops everything.
    sqlite.exec(`DELETE FROM recurring_items WHERE id = 'r1'`);
    expect(countRows(sqlite, 'recurring_logs')).toBe(0);
    sqlite.exec(`DELETE FROM users WHERE id = 'u1'`);
    for (const table of ['recurring_items', 'recurring_dismissed', 'account_moves', 'accounts']) expect(countRows(sqlite, table), table).toBe(0);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('0011 pulse conditions/tags/category: existing pulse rows and their strategy links survive with defaults', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(11));
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO pulse_strategies (id, username, age_band, income_band, title, description, template, monthly_amount,
        duration_months, result_text, tried_count, completed_count, is_example)
      VALUES ('p1', 'QuietOtter27', '25-34', '$50–75k', 'Cap food delivery at $200/month', 'd', 'category_cap', 200, 4, 'r', 100, 60, 1);
      INSERT INTO strategies (id, user_id, source, template, title, category, monthly_amount, target_amount, start_date, end_date, status, pulse_id, created_at)
      VALUES ('s1', 'u1', 'pulse', 'category_cap', 'Cap', 'food_delivery', 200, NULL, '2026-01-01', '2026-04-01', 'active', 'p1', '2026-01-01');
    `);
    runMigrations(sqlite, MIGRATIONS);
    expect(countRows(sqlite, 'pulse_strategies')).toBe(1);
    expect(sqlite.prepare("SELECT conditions, tags, category FROM pulse_strategies WHERE id = 'p1'").get())
      .toEqual({ conditions: '{}', tags: '[]', category: null });
    expect(sqlite.prepare("SELECT pulse_id AS p FROM strategies WHERE id = 's1'").get()).toEqual({ p: 'p1' });
    // The pulse link still nulls on delete (no table rebuild dropped ON DELETE SET NULL).
    sqlite.exec("DELETE FROM pulse_strategies WHERE id = 'p1'");
    expect(sqlite.prepare("SELECT pulse_id AS p FROM strategies WHERE id = 's1'").get()).toEqual({ p: null });
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('0012 plan bends + buffer: existing goals survive (no buffer), bends are unique per surprise, links null / cascade', () => {
    const sqlite = openDb();
    runMigrations(sqlite, partialMigrations(12));
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
      INSERT INTO goals (id, user_id, kind, label, target_amount, target_date, source_text, status, start_amount, plan_monthly, created_at)
      VALUES ('g1', 'u1', 'save_for_home', 'Home', 40000, '2030-01-01', NULL, 'active', 0, 300, '2026-01-01');
      INSERT INTO strategies (id, user_id, source, template, title, category, monthly_amount, target_amount, start_date, end_date, status, goal_id, created_at)
      VALUES ('s1', 'u1', 'intent', 'fhsa_contribution', 'FHSA', NULL, 300, NULL, '2026-01-01', '2030-01-01', 'active', 'g1', '2026-01-01');
      INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, source, note, created_at)
      VALUES ('t1', 'u1', '2026-02-10', 640, 'out', 'Kal Tire', 'car_maintenance', 'manual', NULL, '2026-02-10');
    `);
    runMigrations(sqlite, MIGRATIONS);
    for (const [table, n] of [['goals', 1], ['strategies', 1], ['transactions', 1]] as const) expect(countRows(sqlite, table), table).toBe(n);
    expect(sqlite.prepare("SELECT plan_monthly AS p, buffer_monthly AS b FROM goals WHERE id = 'g1'").get()).toEqual({ p: 300, b: null });
    expect(sqlite.prepare("SELECT goal_id AS g FROM strategies WHERE id = 's1'").get()).toEqual({ g: 'g1' });

    const surprise = JSON.stringify({ transactionId: 't1', date: '2026-02-10', label: 'Kal Tire', category: 'car_maintenance', amount: 640, coveredByBuffer: 0, uncovered: 640 });
    const insertBend = (id: string, key: string, covered: number, txId: string | null = 't1'): void => {
      sqlite.prepare(`INSERT INTO plan_bends (id, goal_id, transaction_id, surprise_key, surprise, option, covered, created_at)
        VALUES (?, 'g1', ?, ?, ?, '{"kind":"push_date"}', ?, '2026-02-11')`).run(id, txId, key, surprise, covered);
    };
    insertBend('b1', 'tx:t1', 0);
    expect(() => insertBend('b2', 'tx:t1', 0)).toThrow(/UNIQUE/);
    expect(() => insertBend('b3', 'cat:health:2026-02', -1, null)).toThrow(/CHECK/);
    insertBend('b4', 'cat:health:2026-02', 120, null);
    // Deleting the transaction keeps the bend (link nulled); deleting the goal removes its bends but keeps strategies.
    sqlite.exec(`DELETE FROM transactions WHERE id = 't1'`);
    expect(sqlite.prepare("SELECT transaction_id AS t, surprise_key AS k FROM plan_bends WHERE id = 'b1'").get()).toEqual({ t: null, k: 'tx:t1' });
    sqlite.exec(`DELETE FROM goals WHERE id = 'g1'`);
    expect(countRows(sqlite, 'plan_bends')).toBe(0);
    expect(sqlite.prepare("SELECT goal_id AS g FROM strategies WHERE id = 's1'").get()).toEqual({ g: null });
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('CHECK constraints reject invalid money and enums', () => {
    const sqlite = openDb();
    runMigrations(sqlite, MIGRATIONS);
    sqlite.exec(`
      INSERT INTO users (id, display_name, age, province, housing, monthly_take_home, pay_pattern,
        monthly_essentials, risk_comfort, nudge_style, created_at)
      VALUES ('u1', 'Test', 30, 'ON', 'rent', 4000, 'monthly', 2000, 'balanced', 'gentle', '2026-01-01');
    `);
    const insertTx = (amount: number, direction: string, date: string): void => {
      sqlite.prepare(`INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, source, created_at)
        VALUES (?, 'u1', ?, ?, ?, 'M', 'other', 'manual', '2026-01-01')`).run(crypto.randomUUID(), date, amount, direction);
    };
    expect(() => insertTx(-5, 'out', '2026-01-01')).toThrow(/CHECK/);
    expect(() => insertTx(5, 'sideways', '2026-01-01')).toThrow(/CHECK/);
    expect(() => insertTx(5, 'out', 'Jan 1')).toThrow(/CHECK/);
    expect(() => insertTx(5, 'out', '2026-01-01')).not.toThrow();
    const insertTimed = (time: string | null): void => {
      sqlite.prepare(`INSERT INTO transactions (id, user_id, date, amount, direction, merchant, category, time, source, created_at)
        VALUES (?, 'u1', '2026-01-01', 5, 'out', 'M', 'other', ?, 'manual', '2026-01-01')`).run(crypto.randomUUID(), time);
    };
    expect(() => insertTimed('8:15')).toThrow(/CHECK/);
    expect(() => insertTimed('08:61')).toThrow(/CHECK/);
    expect(() => insertTimed('08:15')).not.toThrow();
    expect(() => insertTimed(null)).not.toThrow();
  });
});

describe('hasPendingMigrations', () => {
  it('is true for a fresh DB and false once migrated', async () => {
    const { hasPendingMigrations } = await import('./migrator.ts');
    const sqlite = openDb();
    expect(hasPendingMigrations(sqlite, MIGRATIONS)).toBe(true);
    runMigrations(sqlite, MIGRATIONS);
    expect(hasPendingMigrations(sqlite, MIGRATIONS)).toBe(false);
  });
});
