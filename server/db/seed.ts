// Demo-data seeder. Idempotent: replaces all demo users (is_demo = 1) and all pulse strategies.
// Run with `pnpm db:seed` (or `pnpm db:reset`). Exports seed(db) for tests.
import { inArray, eq } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import type { Db } from './client.ts';
import * as schema from './schema.ts';
import { PERSONAS } from './personas.ts';
import type { PersonaSpec, VariableSpec } from './personas.ts';
import { buildPulseStrategies } from './pulse.ts';
import { createRng } from './rng.ts';
import type { Rng } from './rng.ts';
import type { AccountType, TxCategory } from '../../shared/types.ts';

const requireAccount = (ids: Map<AccountType, string>, type: AccountType, persona: string): string => {
  const id = ids.get(type);
  if (!id) throw new Error(`${persona}: payment references a ${type} account the persona doesn't have`);
  return id;
};

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

interface TxRow {
  id: string;
  userId: string;
  date: string;
  amount: number;
  direction: 'in' | 'out';
  merchant: string;
  category: TxCategory;
  accountId: string | null;
  source: 'seed';
  note: string | null;
  createdAt: string;
}

export interface PersonaSummary {
  persona: string;
  txCount: number;
  avgMonthlyIn: number;
  avgMonthlyOut: number;      // all outflow incl. transfers to savings
  savingsRate: number;        // (in - out excluding transfers) / in
  categoryMonthly: Record<string, number>;
  recentMonthlyDelivery: number;
  priorMonthlyDelivery: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const pad = (n: number): string => String(n).padStart(2, '0');
const iso = (y: number, m0: number, d: number): string => `${y}-${pad(m0 + 1)}-${pad(d)}`;
const daysInMonth = (y: number, m0: number): number => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const dow = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();
const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addMonths = (date: string, n: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const localToday = (d: Date): string => iso(d.getFullYear(), d.getMonth(), d.getDate());

interface MonthInfo {
  y: number;
  m0: number;
  dim: number;
  /** Offset from the current month: -6..0 (0 = current, month to date). */
  offset: number;
  /** Last 3 full months and the current month use the "recent" ranges. */
  recent: boolean;
  key: string;
}

const buildMonths = (today: string): MonthInfo[] => {
  const ty = Number(today.slice(0, 4));
  const tm0 = Number(today.slice(5, 7)) - 1;
  const months: MonthInfo[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const idx = ty * 12 + tm0 + offset;
    const y = Math.floor(idx / 12);
    const m0 = idx % 12;
    months.push({ y, m0, dim: daysInMonth(y, m0), offset, recent: offset >= -3, key: `${y}-${pad(m0 + 1)}` });
  }
  return months;
};

/** Split `total` into n positive amounts with random weights; rounded to cents and summing exactly. */
const splitTotal = (total: number, n: number, rng: Rng): number[] => {
  const weights = Array.from({ length: n }, () => rng.between(0.55, 1.45));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => Math.max(0.5, round2((total * w) / wsum)));
  const diff = round2(total - parts.reduce((a, b) => a + b, 0));
  const last = parts.length - 1;
  parts[last] = Math.max(0.5, round2((parts[last] ?? 0) + diff));
  return parts;
};

const pickDays = (m: MonthInfo, n: number, pattern: VariableSpec['pattern'], rng: Rng): number[] => {
  const all = Array.from({ length: m.dim }, (_, i) => i + 1);
  if (pattern === 'weekly') {
    return Array.from({ length: n }, (_, i) => {
      const base = Math.floor(((i + 0.5) * m.dim) / n) + rng.int(-1, 1);
      return Math.min(m.dim, Math.max(1, base));
    });
  }
  if (pattern === 'weekday') {
    const weekdays = all.filter((d) => {
      const w = dow(iso(m.y, m.m0, d));
      return w >= 1 && w <= 5;
    });
    const shuffled = rng.shuffle(weekdays);
    return Array.from({ length: n }, (_, i) => shuffled[i % shuffled.length] ?? 1);
  }
  if (pattern === 'weekend_evening') {
    const weekend = all.filter((d) => {
      const w = dow(iso(m.y, m.m0, d));
      return w === 5 || w === 6 || w === 0;
    });
    const shuffled = rng.shuffle(weekend);
    return Array.from({ length: n }, (_, i) => shuffled[i % shuffled.length] ?? 1);
  }
  const shuffled = rng.shuffle(all);
  return Array.from({ length: n }, (_, i) => shuffled[i % shuffled.length] ?? 1);
};

interface Draft {
  date: string;
  amount: number;
  direction: 'in' | 'out';
  merchant: string;
  category: TxCategory;
  /** Account type this payment/transfer goes to; resolved to the persona's account id at insert. */
  account?: AccountType;
  time?: string | null;
}

const paydays = (spec: PersonaSpec, months: MonthInfo[], today: string, rng: Rng): Draft[] => {
  const income = spec.recipe.income;
  const out: Draft[] = [];
  const first = months[0];
  if (!first) return out;
  if (income.kind === 'irregular') {
    const pattern = rng.shuffle(income.monthlyPattern);
    months.forEach((m, i) => {
      const total = pattern[i % pattern.length] ?? 3000;
      const n = rng.int(income.depositsPerMonth[0], income.depositsPerMonth[1]);
      const amounts = splitTotal(total, n, rng);
      const days = rng.shuffle(Array.from({ length: m.dim }, (_, d) => d + 1)).slice(0, n);
      amounts.forEach((amount, k) => {
        out.push({
          date: iso(m.y, m.m0, days[k] ?? 1), amount, direction: 'in',
          merchant: rng.pick(income.merchants), category: income.category,
        });
      });
    });
    return out;
  }
  if (income.kind === 'biweekly') {
    const perPay = round2((income.monthlyTakeHome * 12) / 26);
    const start = iso(first.y, first.m0, 1);
    const windowEnd = iso(months[5]?.y ?? first.y, months[5]?.m0 ?? 0, months[5]?.dim ?? 28);
    const countFrom = (anchor: string): number => {
      let c = 0;
      for (let d = anchor; d <= windowEnd; d = addDays(d, 14)) c++;
      return c;
    };
    const offFriday = (5 - dow(start) + 7) % 7;
    const a = addDays(start, offFriday);
    const b = addDays(a, 7);
    const anchor = countFrom(a) === 13 ? a : countFrom(b) === 13 ? b : a;
    for (let d = anchor; d <= today; d = addDays(d, 14)) {
      out.push({ date: d, amount: perPay, direction: 'in', merchant: income.merchant, category: 'salary' });
    }
    return out;
  }
  for (const m of months) {
    if (income.kind === 'semimonthly') {
      const half = round2(income.monthlyTakeHome / 2);
      out.push({ date: iso(m.y, m.m0, 15), amount: half, direction: 'in', merchant: income.merchant, category: 'salary' });
      out.push({ date: iso(m.y, m.m0, m.dim), amount: half, direction: 'in', merchant: income.merchant, category: 'salary' });
    } else {
      const day = Math.min(income.day ?? 28, m.dim);
      out.push({ date: iso(m.y, m.m0, day), amount: income.monthlyTakeHome, direction: 'in', merchant: income.merchant, category: 'salary' });
    }
  }
  return out;
};

const generatePersonaTransactions = (spec: PersonaSpec, today: string): Draft[] => {
  const rng = createRng(spec.key);
  const months = buildMonths(today);
  const drafts: Draft[] = paydays(spec, months, today, rng);
  for (const m of months) {
    for (const bill of spec.recipe.bills) {
      const amount = bill.jitterPct ? round2(rng.jitter(bill.amount, bill.jitterPct)) : bill.amount;
      drafts.push({ date: iso(m.y, m.m0, Math.min(bill.day, m.dim)), amount, direction: 'out', merchant: bill.merchant, category: bill.category, account: bill.account });
    }
    for (const t of spec.recipe.transfers) {
      drafts.push({ date: iso(m.y, m.m0, Math.min(t.day, m.dim)), amount: t.amount, direction: 'out', merchant: t.merchant, category: t.category ?? 'transfer_savings', account: t.account });
    }
    for (const v of spec.recipe.variable) {
      const range = m.recent && v.recentMonthly ? v.recentMonthly : v.monthly;
      const total = round2(rng.between(range[0], range[1]));
      const n = Math.max(1, Math.round(total / v.avgTicket));
      const amounts = splitTotal(total, n, rng);
      const days = pickDays(m, n, v.pattern, rng);
      amounts.forEach((amount, k) => {
        drafts.push({ date: iso(m.y, m.m0, days[k] ?? 1), amount, direction: 'out', merchant: rng.pick(v.merchants), category: v.category });
      });
    }
  }
  const clock = createRng(`${spec.key}:time`);
  const timed = drafts.filter((d) => d.date <= today).map((d) => ({ ...d, time: timeOfDay(d, clock) }));
  // One-off surprises come after the random draws (fixed time, no RNG), so every other row stays the same.
  const monthStart = `${today.slice(0, 7)}-01`;
  for (const o of spec.recipe.oneOffs ?? []) {
    const date = addDays(today, -o.daysAgo) < monthStart ? monthStart : addDays(today, -o.daysAgo);
    timed.push({ date, amount: o.amount, direction: 'out', merchant: o.merchant, category: o.category, time: o.time });
  }
  return timed.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
};

// --- Time of day -------------------------------------------------------------------------
// Realistic local times so time-of-day habits (morning coffee, commute, weekend takeout) show up.
// Bills, paydays, transfers and loan payments are automatic, so they have no time.

const COFFEE_RE = /tim hortons|starbucks|second cup|caf[eé]|coffee/i;
const toMinutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const clockBetween = (rng: Rng, from: string, to: string): string => {
  const minute = rng.int(toMinutes(from), toMinutes(to));
  return `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
};
const AUTOMATIC: readonly TxCategory[] = [
  'rent', 'mortgage', 'property_tax', 'utilities', 'phone_internet', 'insurance', 'subscriptions', 'childcare',
  'loan_payment', 'transfer_savings', 'investments',
];

const timeOfDay = (d: Draft, rng: Rng): string | null => {
  if (d.direction === 'in' || AUTOMATIC.includes(d.category)) return null;
  const w = dow(d.date);
  const weekend = w === 0 || w === 6;
  switch (d.category) {
    case 'restaurants':
      if (COFFEE_RE.test(d.merchant)) return weekend ? clockBetween(rng, '09:00', '11:00') : clockBetween(rng, '07:30', '09:30');
      return weekend ? clockBetween(rng, '17:30', '20:30') : clockBetween(rng, '11:45', '13:30');
    case 'food_delivery':
      return clockBetween(rng, '18:30', '21:30');
    case 'transit':
      if (weekend) return clockBetween(rng, '11:00', '16:00');
      return rng.chance(0.5) ? clockBetween(rng, '08:00', '09:00') : clockBetween(rng, '17:00', '18:30');
    case 'rideshare':
      return weekend || w === 5 ? clockBetween(rng, '21:00', '23:30') : clockBetween(rng, '18:00', '20:00');
    case 'groceries':
      return weekend ? clockBetween(rng, '10:00', '12:30') : clockBetween(rng, '17:30', '19:30');
    case 'gas':
      if (weekend) return clockBetween(rng, '10:00', '14:00');
      return rng.chance(0.5) ? clockBetween(rng, '07:00', '08:30') : clockBetween(rng, '17:00', '18:30');
    case 'entertainment':
      return clockBetween(rng, '19:00', '22:30');
    default:
      if (weekend) return clockBetween(rng, '11:00', '17:00');
      return rng.chance(0.4) ? clockBetween(rng, '12:00', '13:00') : clockBetween(rng, '17:30', '20:00');
  }
};

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const summarize = (spec: PersonaSpec, drafts: Draft[], today: string): PersonaSummary => {
  const full = new Set(buildMonths(today).filter((m) => m.offset < 0).map((m) => m.key));
  const recent = new Set(buildMonths(today).filter((m) => m.offset < 0 && m.recent).map((m) => m.key));
  let inSum = 0;
  let outSum = 0;
  let transferSum = 0;
  const cat: Record<string, number> = {};
  let recentDelivery = 0;
  let priorDelivery = 0;
  for (const d of drafts) {
    const key = d.date.slice(0, 7);
    if (!full.has(key)) continue;
    if (d.direction === 'in') { inSum += d.amount; continue; }
    outSum += d.amount;
    if (d.category === 'transfer_savings' || d.category === 'investments') transferSum += d.amount;
    cat[d.category] = (cat[d.category] ?? 0) + d.amount;
    if (d.category === 'food_delivery') {
      if (recent.has(key)) recentDelivery += d.amount; else priorDelivery += d.amount;
    }
  }
  const categoryMonthly: Record<string, number> = {};
  for (const [k, v] of Object.entries(cat)) categoryMonthly[k] = Math.round(v / 6);
  const avgIn = inSum / 6;
  return {
    persona: spec.displayName, txCount: drafts.length,
    avgMonthlyIn: Math.round(avgIn), avgMonthlyOut: Math.round(outSum / 6),
    savingsRate: avgIn > 0 ? (inSum - (outSum - transferSum)) / inSum : 0,
    categoryMonthly, recentMonthlyDelivery: Math.round(recentDelivery / 3), priorMonthlyDelivery: Math.round(priorDelivery / 3),
  };
};

const deleteDemoData = (tx: Tx): void => {
  const demoIds = tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.isDemo, true)).all().map((r) => r.id);
  if (demoIds.length > 0) {
    // Recurring + moves first (they reference transactions, accounts and strategies).
    tx.delete(schema.accountMoves).where(inArray(schema.accountMoves.userId, demoIds)).run();
    tx.delete(schema.recurringLogs).where(inArray(schema.recurringLogs.userId, demoIds)).run();
    tx.delete(schema.recurringItems).where(inArray(schema.recurringItems.userId, demoIds)).run();
    tx.delete(schema.recurringDismissed).where(inArray(schema.recurringDismissed.userId, demoIds)).run();
    const acctIds = tx.select({ id: schema.accounts.id }).from(schema.accounts).where(inArray(schema.accounts.userId, demoIds)).all().map((r) => r.id);
    if (acctIds.length > 0) tx.delete(schema.balanceSnapshots).where(inArray(schema.balanceSnapshots.accountId, acctIds)).run();
    tx.delete(schema.transactions).where(inArray(schema.transactions.userId, demoIds)).run();
    tx.delete(schema.accounts).where(inArray(schema.accounts.userId, demoIds)).run();
    tx.delete(schema.quickAddButtons).where(inArray(schema.quickAddButtons.userId, demoIds)).run();
    tx.delete(schema.merchantRules).where(inArray(schema.merchantRules.userId, demoIds)).run();
    tx.delete(schema.goals).where(inArray(schema.goals.userId, demoIds)).run();
    tx.delete(schema.suggestions).where(inArray(schema.suggestions.userId, demoIds)).run();
    tx.delete(schema.strategies).where(inArray(schema.strategies.userId, demoIds)).run();
    tx.delete(schema.dashboardLayouts).where(inArray(schema.dashboardLayouts.userId, demoIds)).run();
    tx.delete(schema.users).where(inArray(schema.users.id, demoIds)).run();
  }
  tx.delete(schema.pulseStrategies).run();
};

const SNAPSHOT_MONTHS = 6;
const LINKED_SAVING: ReadonlySet<TxCategory> = new Set<TxCategory>(['transfer_savings', 'investments']);

/**
 * Backdated month-end balance snapshots (last 6 full months) so net-worth history and the 30-day change
 * have points. Each is the account's seeded balance with the later ledger rolled back, using the same
 * flow rule as engine/accounts.ts: everyday income/spending moves chequing; transfers to a savings /
 * registered account move both; loan payments lower chequing and the debt (interest not modelled).
 * Taken at 23:59 local on the month's last day; floored at $0.
 */
const backdatedSnapshots = (
  accounts: { id: string; type: AccountType; balance: number }[], rows: TxRow[], today: string,
): { id: string; accountId: string; balance: number; takenAt: string }[] => {
  const out: { id: string; accountId: string; balance: number; takenAt: string }[] = [];
  const chequingIds = new Set(accounts.filter((a) => a.type === 'chequing').map((a) => a.id));
  const primaryChequing = accounts.find((a) => a.type === 'chequing')?.id ?? null;
  const ty = Number(today.slice(0, 4));
  const tm0 = Number(today.slice(5, 7)) - 1;
  for (let back = SNAPSHOT_MONTHS; back >= 1; back--) {
    const idx = ty * 12 + tm0 - back;
    const y = Math.floor(idx / 12);
    const m0 = idx % 12;
    const monthEnd = iso(y, m0, daysInMonth(y, m0));
    const later = rows.filter((r) => r.date > monthEnd);
    for (const a of accounts) {
      let delta = 0;   // change in the account's own direction after month end
      for (const r of later) {
        const signed = r.direction === 'in' ? r.amount : -r.amount;
        if (a.id === primaryChequing && !(r.accountId && chequingIds.has(r.accountId))) delta += signed;
        else if (a.type !== 'chequing' && r.accountId === a.id) {
          if (LINKED_SAVING.has(r.category) && r.direction === 'out') delta += r.amount;
          else if (r.category === 'loan_payment' && r.direction === 'out') delta -= r.amount;
        }
      }
      out.push({
        id: `${a.id}-snap-${monthEnd}`, accountId: a.id, balance: round2(Math.max(0, a.balance - delta)),
        takenAt: new Date(y, m0, daysInMonth(y, m0), 23, 59).toISOString(),
      });
    }
  }
  return out;
};

/** Seed all demo personas and pulse strategies in a single transaction. */
export const seed = (db: Db, now: Date = new Date()): PersonaSummary[] => {
  const today = localToday(now);
  const nowIso = now.toISOString();
  const summaries: PersonaSummary[] = [];
  db.transaction((tx) => {
    deleteDemoData(tx);
    for (const spec of PERSONAS) {
      tx.insert(schema.users).values({
        id: spec.id, displayName: spec.displayName, age: spec.age, province: spec.province, housing: spec.housing,
        dependents: spec.dependents, monthlyTakeHome: spec.monthlyTakeHome, payPattern: spec.payPattern,
        monthlyEssentials: spec.monthlyEssentials, riskComfort: spec.riskComfort, nudgeStyle: spec.nudgeStyle,
        peerComparisonOptIn: spec.peerComparisonOptIn, struggles: spec.struggles, goalText: spec.goal.sourceText,
        isDemo: true, personaKey: spec.key, tagline: spec.tagline, createdAt: nowIso,
      }).run();
      const accountIdByType = new Map<AccountType, string>();
      spec.accounts.forEach((a, i) => {
        const id = `${spec.id}-acct-${i + 1}`;
        if (accountIdByType.has(a.type)) throw new Error(`${spec.key}: duplicate ${a.type} account; payments can't be linked`);
        accountIdByType.set(a.type, id);
        tx.insert(schema.accounts).values({
          id, userId: spec.id, type: a.type, name: a.name, balance: a.balance, interestRate: a.interestRate, updatedAt: nowIso,
        }).run();
        tx.insert(schema.balanceSnapshots).values({ id: `${id}-snap`, accountId: id, balance: a.balance, takenAt: nowIso }).run();
      });
      tx.insert(schema.goals).values({
        id: `${spec.id}-goal`, userId: spec.id, kind: spec.goal.kind, label: spec.goal.label,
        targetAmount: spec.goal.targetAmount,
        targetDate: spec.goal.targetMonthsOut === null ? null : addMonths(today, spec.goal.targetMonthsOut),
        sourceText: spec.goal.sourceText, status: 'active', createdAt: nowIso,
      }).run();
      // Quick-add buttons are learned from transactions at request time; quick_add_buttons is only for
      // user-pinned buttons, so nothing is seeded there.
      const drafts = generatePersonaTransactions(spec, today);
      const rows: TxRow[] = drafts.map((d, i) => ({
        id: `${spec.id}-tx-${String(i + 1).padStart(4, '0')}`, userId: spec.id, date: d.date, amount: round2(d.amount),
        direction: d.direction, merchant: d.merchant, category: d.category,
        accountId: d.account ? requireAccount(accountIdByType, d.account, spec.key) : null, time: d.time ?? null,
        source: 'seed', note: null, createdAt: nowIso,
      }));
      for (const batch of chunk(rows, 500)) tx.insert(schema.transactions).values(batch).run();
      const seeded = spec.accounts.map((a, i) => ({ id: `${spec.id}-acct-${i + 1}`, type: a.type, balance: a.balance }));
      for (const batch of chunk(backdatedSnapshots(seeded, rows, today), 200)) tx.insert(schema.balanceSnapshots).values(batch).run();
      summaries.push(summarize(spec, drafts, today));
    }
    for (const batch of chunk(buildPulseStrategies(), 50)) tx.insert(schema.pulseStrategies).values(batch).run();
  });
  return summaries;
};

const printSummary = (rows: PersonaSummary[]): void => {
  const verbose = process.env.SEED_VERBOSE === '1';
  console.log('persona   #tx   avg in   avg out   savings rate');
  for (const r of rows) {
    console.log(
      `${r.persona.padEnd(8)} ${String(r.txCount).padStart(4)}  ${String(r.avgMonthlyIn).padStart(7)}  ${String(r.avgMonthlyOut).padStart(8)}  ${(r.savingsRate * 100).toFixed(1).padStart(8)}%`,
    );
    if (verbose) {
      console.log(`    delivery prior3=${r.priorMonthlyDelivery} recent3=${r.recentMonthlyDelivery}`);
      console.log(`    ${JSON.stringify(r.categoryMonthly)}`);
    }
  }
};

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { db, DB_PATH } = await import('./client.ts');
  const summaries = seed(db);
  console.log(`seeded demo data → ${DB_PATH}`);
  printSummary(summaries);
}
