import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from './client.ts';
import { runMigrations } from './migrator.ts';
import * as schema from './schema.ts';
import { seed } from './seed.ts';
import type { PersonaSummary } from './seed.ts';
import { PERSONAS } from './personas.ts';
import { CATEGORY_KEYS } from '../../shared/categories.ts';

let dir = '';
let sqlite: Database.Database;
let db: Db;
let first: PersonaSummary[] = [];

const counts = (): Record<string, number> => {
  const n = (t: string): number => (sqlite.prepare(`select count(*) as c from ${t}`).get() as { c: number }).c;
  return {
    users: n('users'), accounts: n('accounts'), snaps: n('balance_snapshots'), tx: n('transactions'),
    qa: n('quick_add_buttons'), goals: n('goals'), pulse: n('pulse_strategies'),
  };
};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'waymark-seed-'));
  sqlite = new Database(join(dir, 'test.db'));
  sqlite.pragma('foreign_keys = ON');
  runMigrations(sqlite);
  db = drizzle(sqlite, { schema });
  first = seed(db);
});

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('seed', () => {
  it('is idempotent', () => {
    const before = counts();
    seed(db);
    expect(counts()).toEqual(before);
    expect(before.users).toBe(8);
    expect(before.pulse).toBeGreaterThanOrEqual(38);
  });

  it('gives every persona at least 6 months of transactions', () => {
    for (const p of PERSONAS) {
      const r = sqlite.prepare('select min(date) as lo, max(date) as hi, count(*) as c from transactions where user_id = ?').get(p.id) as { lo: string; hi: string; c: number };
      const months = (Number(r.hi.slice(0, 4)) - Number(r.lo.slice(0, 4))) * 12 + Number(r.hi.slice(5, 7)) - Number(r.lo.slice(5, 7));
      expect(months, p.key).toBeGreaterThanOrEqual(6);
      expect(r.c).toBeGreaterThan(100);
    }
  });

  it("shows Jordan's delivery spend rising at least 30%", () => {
    const j = first.find((s) => s.persona === 'Jordan');
    expect(j).toBeDefined();
    expect((j?.recentMonthlyDelivery ?? 0) / (j?.priorMonthlyDelivery ?? 1)).toBeGreaterThanOrEqual(1.3);
  });

  it('uses only taxonomy categories and links every loan/mortgage payment to an account of the right type', () => {
    const cats = sqlite.prepare('SELECT DISTINCT category AS c FROM transactions').all() as { c: string }[];
    for (const { c } of cats) expect(CATEGORY_KEYS, c).toContain(c);
    const unlinked = sqlite.prepare("SELECT COUNT(*) AS c FROM transactions WHERE category IN ('loan_payment', 'mortgage') AND account_id IS NULL").get() as { c: number };
    expect(unlinked.c).toBe(0);
    const wrongType = sqlite.prepare(`SELECT COUNT(*) AS c FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.category = 'loan_payment' AND a.type NOT IN ('credit_card', 'car_loan', 'student_loan', 'line_of_credit')`).get() as { c: number };
    expect(wrongType.c).toBe(0);
    const alexCar = sqlite.prepare(`SELECT COUNT(*) AS c FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = 'demo-car-loan' AND a.type = 'car_loan'`).get() as { c: number };
    expect(alexCar.c).toBeGreaterThanOrEqual(6);
    const priya = sqlite.prepare(`SELECT DISTINCT a.type AS t FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = 'demo-new-grad' AND t.category = 'loan_payment' ORDER BY a.type`).all() as { t: string }[];
    expect(priya.map((r) => r.t)).toEqual(['credit_card', 'student_loan']);
  });

  it('gives personas realistic categories (gig income, property tax, household, transit vs rideshare)', () => {
    const has = (user: string, category: string): boolean =>
      (sqlite.prepare('SELECT COUNT(*) AS c FROM transactions WHERE user_id = ? AND category = ?').get(user, category) as { c: number }).c > 0;
    expect(has('demo-gig-worker', 'gig_income')).toBe(true);
    expect(has('demo-gig-worker', 'salary')).toBe(false);
    expect(has('demo-pre-retire', 'property_tax')).toBe(true);
    expect(has('demo-family', 'household')).toBe(true);
    expect(has('demo-cash-heavy', 'rideshare')).toBe(true);
    expect(has('demo-cash-heavy', 'transit')).toBe(true);
    expect(has('demo-family', 'investments')).toBe(true);
    expect(counts().qa).toBe(0);
  });

  it('gives purchases realistic local times and leaves automatic payments untimed', () => {
    const q = (sqlText: string): number => (sqlite.prepare(sqlText).get() as { c: number }).c;
    expect(q("SELECT COUNT(*) AS c FROM transactions WHERE category IN ('rent', 'loan_payment', 'transfer_savings', 'subscriptions') AND time IS NOT NULL")).toBe(0);
    expect(q("SELECT COUNT(*) AS c FROM transactions WHERE direction = 'in' AND time IS NOT NULL")).toBe(0);
    const tims = sqlite.prepare("SELECT date, time FROM transactions WHERE user_id = 'demo-still-broke' AND merchant = 'Tim Hortons'").all() as { date: string; time: string }[];
    expect(tims.length).toBeGreaterThan(40);
    const weekdayMorning = tims.filter((t) => {
      const d = new Date(`${t.date}T00:00:00Z`).getUTCDay();
      return d >= 1 && d <= 5 && t.time >= '07:30' && t.time <= '09:30';
    });
    expect(weekdayMorning.length).toBe(tims.length);
    const delivery = sqlite.prepare("SELECT date, time FROM transactions WHERE user_id = 'demo-still-broke' AND category = 'food_delivery'").all() as { date: string; time: string }[];
    for (const t of delivery) {
      expect([0, 5, 6]).toContain(new Date(`${t.date}T00:00:00Z`).getUTCDay());
      expect(t.time >= '18:30' && t.time <= '21:30').toBe(true);
    }
    const presto = q("SELECT COUNT(*) AS c FROM transactions WHERE user_id = 'demo-new-grad' AND merchant = 'Presto' AND (time BETWEEN '08:00' AND '09:00' OR time BETWEEN '17:00' AND '18:30')");
    expect(presto).toBeGreaterThan(100);
  });

  it('keeps pulse completion rates in [0.3, 0.8]', () => {
    const rows = db.select().from(schema.pulseStrategies).all();
    for (const r of rows) {
      const rate = r.completedCount / r.triedCount;
      expect(rate).toBeGreaterThanOrEqual(0.3);
      expect(rate).toBeLessThanOrEqual(0.8);
    }
  });

  it('writes positive amounts, a current snapshot per account and 6 backdated month-end snapshots', () => {
    const bad = db.select({ c: sql<number>`count(*)` }).from(schema.transactions).where(sql`amount <= 0`).get();
    expect(bad?.c).toBe(0);
    const c = counts();
    expect(c.snaps).toBe((c.accounts ?? 0) * 7);
    const rows = sqlite.prepare(`SELECT a.id, a.type, a.balance, a.updated_at AS updatedAt, s.balance AS snap, s.taken_at AS takenAt
      FROM balance_snapshots s JOIN accounts a ON a.id = s.account_id ORDER BY a.id, s.taken_at`).all() as
      { id: string; type: string; balance: number; updatedAt: string; snap: number; takenAt: string }[];
    for (const r of rows) {
      expect(r.snap).toBeGreaterThanOrEqual(0);
      expect(r.takenAt <= r.updatedAt).toBe(true);    // the seeded balance stays the latest report
    }
    // Each account's newest snapshot is its seeded balance.
    const newest = new Map(rows.map((r) => [r.id, r]));
    for (const r of newest.values()) expect(r.snap).toBe(r.balance);
    // A debt with payments was higher 6 months ago; a TFSA/savings fed by transfers was lower.
    const oldest = new Map([...rows].reverse().map((r) => [r.id, r]));
    const linked = sqlite.prepare(`SELECT account_id AS id, category FROM transactions WHERE account_id IS NOT NULL GROUP BY account_id, category`).all() as { id: string; category: string }[];
    for (const l of linked) {
      const o = oldest.get(l.id);
      if (!o) continue;
      if (l.category === 'loan_payment') expect(o.snap).toBeGreaterThanOrEqual(o.balance);
      if (l.category === 'transfer_savings') expect(o.snap).toBeLessThanOrEqual(o.balance);
    }
    const sam = db.select().from(schema.users).where(eq(schema.users.id, 'demo-gig-worker')).get();
    expect(sam?.payPattern).toBe('irregular');
  });
});
