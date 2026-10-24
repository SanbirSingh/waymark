import { describe, expect, it } from 'vitest';
import type { Account, Transaction, TxCategory, WhyBreakdown } from '../../shared/types.ts';
import type { RecurringItem } from '../../shared/recurring.ts';
import { CATEGORIES } from '../../shared/categories.ts';
import { addDays } from './dates.ts';
import {
  candidateKey, detectRecurring, headsUps, nextOccurrence, occurrencesBetween, occurrencesToAutoLog,
  recurringMonthlyTotals, safeToSpend, upcoming, type OccurrenceLog,
} from './recurring.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let itemSeq = 0;
function item(overrides: Partial<RecurringItem> = {}): RecurringItem {
  itemSeq += 1;
  return {
    id: `r${itemSeq}`, userId: 'u1', direction: 'out', label: 'Rent', merchant: null, category: 'rent',
    accountId: null, amount: 1650, amountType: 'fixed', frequency: 'monthly', anchorDate: '2026-01-01',
    endDate: null, autoLog: false, source: 'manual', status: 'active', createdAt: '2026-01-01T12:00:00.000Z',
    ...overrides,
  };
}

let txSeq = 0;
function t(
  date: string, amount: number, category: TxCategory, merchant: string = category,
  direction: 'in' | 'out' = CATEGORIES[category].kind === 'income' ? 'in' : 'out',
  extra: Partial<Transaction> = {},
): Transaction {
  txSeq += 1;
  return {
    id: `t${txSeq}`, userId: 'u1', date, amount, direction, merchant, category, accountId: null, time: null,
    source: 'manual', note: null, ...extra,
  };
}

function chequing(balance: number, updatedAt = '2026-10-20T12:00:00.000Z'): Account {
  return { id: 'chq', userId: 'u1', type: 'chequing', name: 'Chequing', balance, interestRate: null, updatedAt };
}

/** Every `step` days from `start` while ≤ `end`. */
function every(start: string, end: string, step: number): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, step)) out.push(d);
  return out;
}

/** Deterministic PRNG so "noise" tests never flake. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function expectWhyWithinLimits(w: WhyBreakdown): void {
  expect(w.now.length).toBeGreaterThanOrEqual(2);
  expect(w.now.length).toBeLessThanOrEqual(4);
  expect(w.expected.length).toBeGreaterThanOrEqual(1);
  expect(w.expected.length).toBeLessThanOrEqual(3);
  expect(w.because.length).toBeLessThanOrEqual(90);
  for (const r of [...w.now, ...w.expected]) {
    expect(r.label.length).toBeLessThanOrEqual(24);
    expect(r.value.length).toBeLessThanOrEqual(16);
    expect(r.value).not.toMatch(/NaN|Infinity/);
  }
}

const TODAY = '2026-10-23';

// ---------------------------------------------------------------------------
// 1. Schedules
// ---------------------------------------------------------------------------

describe('occurrencesBetween', () => {
  it('weekly steps 7 days across both 2026 DST changes', () => {
    const weekly = item({ frequency: 'weekly', anchorDate: '2026-02-28' });
    expect(occurrencesBetween(weekly, '2026-03-01', '2026-03-15')).toEqual(['2026-03-07', '2026-03-14']);
    const fall = item({ frequency: 'weekly', anchorDate: '2026-10-26' });
    expect(occurrencesBetween(fall, '2026-10-20', '2026-11-10')).toEqual(['2026-10-26', '2026-11-02', '2026-11-09']);
  });

  it('biweekly paydays from the anchor, never before it', () => {
    const pay = item({ direction: 'in', category: 'salary', frequency: 'biweekly', anchorDate: '2026-10-16' });
    expect(occurrencesBetween(pay, '2026-10-01', '2026-12-31')).toEqual([
      '2026-10-16', '2026-10-30', '2026-11-13', '2026-11-27', '2026-12-11', '2026-12-25',
    ]);
    expect(occurrencesBetween(pay, '2026-10-17', '2026-10-29')).toEqual([]);
    expect(occurrencesBetween(pay, '2026-12-30', '2027-01-09')).toEqual(['2027-01-08']);
  });

  it('monthly clamps to month end without drifting (Jan 31 → Feb 28/29 → Mar 31)', () => {
    const m = item({ anchorDate: '2026-01-31' });
    expect(occurrencesBetween(m, '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31',
    ]);
    expect(occurrencesBetween(m, '2028-02-01', '2028-03-31')).toEqual(['2028-02-29', '2028-03-31']);
    expect(occurrencesBetween(item({ anchorDate: '2026-11-30' }), '2026-12-01', '2027-03-31'))
      .toEqual(['2026-12-30', '2027-01-30', '2027-02-28', '2027-03-30']);
  });

  it('semimonthly: d and d+15, with a second day of 30+ meaning month end', () => {
    const mid = item({ frequency: 'semimonthly', anchorDate: '2026-01-15' });
    expect(occurrencesBetween(mid, '2026-02-01', '2026-03-31'))
      .toEqual(['2026-02-15', '2026-02-28', '2026-03-15', '2026-03-31']);
    expect(occurrencesBetween(mid, '2028-02-01', '2028-02-29')).toEqual(['2028-02-15', '2028-02-29']);
    const first = item({ frequency: 'semimonthly', anchorDate: '2026-01-01' });
    expect(occurrencesBetween(first, '2026-02-01', '2026-02-28')).toEqual(['2026-02-01', '2026-02-16']);
    const late = item({ frequency: 'semimonthly', anchorDate: '2026-01-20' });
    expect(occurrencesBetween(late, '2026-02-01', '2026-02-28')).toEqual(['2026-02-05', '2026-02-20']);
    // Anchor on the 14th → 14th and 29th, clamped to Feb 28.
    const fourteenth = item({ frequency: 'semimonthly', anchorDate: '2026-01-14' });
    expect(occurrencesBetween(fourteenth, '2026-02-01', '2026-02-28')).toEqual(['2026-02-14', '2026-02-28']);
  });

  it('yearly: Feb 29 falls on Feb 28 in non-leap years', () => {
    const y = item({ frequency: 'yearly', anchorDate: '2024-02-29' });
    expect(occurrencesBetween(y, '2024-01-01', '2028-12-31'))
      .toEqual(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  });

  it('respects endDate and paused status', () => {
    const ending = item({ frequency: 'weekly', anchorDate: '2026-10-02', endDate: '2026-10-20' });
    expect(occurrencesBetween(ending, '2026-10-01', '2026-11-30')).toEqual(['2026-10-02', '2026-10-09', '2026-10-16']);
    expect(occurrencesBetween(item({ status: 'paused' }), '2026-01-01', '2026-12-31')).toEqual([]);
  });

  it('nextOccurrence is strictly after the given date', () => {
    const rent = item({ anchorDate: '2026-01-01' });
    expect(nextOccurrence(rent, '2026-10-23')).toBe('2026-11-01');
    expect(nextOccurrence(rent, '2026-11-01')).toBe('2026-12-01');
    expect(nextOccurrence(item({ status: 'paused' }), TODAY)).toBeNull();
    expect(nextOccurrence(item({ endDate: '2026-10-01' }), TODAY)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. Detection
// ---------------------------------------------------------------------------

const RENT = ['2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01']
  .map((d) => t(d, 1650, 'rent', 'Rent - e-Transfer'));
const PAY = every('2026-04-03', TODAY, 14).map((d) => t(d, 1961.54, 'salary', 'Payroll Deposit'));

describe('detectRecurring', () => {
  it('finds clean monthly rent as a fixed, high-confidence bill', () => {
    const [rent] = detectRecurring(RENT, TODAY, [], []);
    expect(rent).toMatchObject({
      label: 'Rent', category: 'rent', direction: 'out', amount: 1650, amountType: 'fixed',
      frequency: 'monthly', anchorDate: '2026-10-01', nextDate: '2026-11-01', occurrences: 6, confidence: 'high',
    });
    expect(rent?.key).toBe('out_rent-e-transfer_monthly');
  });

  it('finds biweekly paycheques (not semimonthly)', () => {
    const [pay] = detectRecurring(PAY, TODAY, [], []);
    expect(pay).toMatchObject({
      label: 'Paycheque', direction: 'in', frequency: 'biweekly', amount: 1961.54, amountType: 'fixed',
      anchorDate: '2026-10-16', nextDate: '2026-10-30', confidence: 'high',
    });
  });

  it('finds 15th-and-month-end payroll as semimonthly (not biweekly)', () => {
    const dates = ['2026-06-15', '2026-06-30', '2026-07-15', '2026-07-31', '2026-08-15', '2026-08-31',
      '2026-09-15', '2026-09-30', '2026-10-15'];
    const [pay] = detectRecurring(dates.map((d) => t(d, 3700, 'salary', 'Payroll Deposit')), TODAY, [], []);
    expect(pay).toMatchObject({ frequency: 'semimonthly', nextDate: '2026-10-31', amount: 3700 });
  });

  it('treats slightly varying monthly bills as estimates with the median', () => {
    const hydro = [53, 61, 66, 58, 55].map((a, i) => t(`2026-0${5 + i}-19`, a, 'utilities', 'Toronto Hydro'));
    const [c] = detectRecurring(hydro, TODAY, [], []);
    expect(c).toMatchObject({ label: 'Toronto Hydro', amountType: 'estimate', amount: 58, frequency: 'monthly' });
  });

  it('proposes a weekly grocery estimate per category from several stores', () => {
    const r = rng(7);
    const stores = ['No Frills', 'Loblaws', 'Metro', 'FreshCo'];
    const groceries: Transaction[] = [];
    for (let d = '2026-08-01'; d <= TODAY; d = addDays(d, 1)) {
      if (r() < 0.3) groceries.push(t(d, 40 + Math.round(r() * 60), 'groceries', stores[Math.floor(r() * 4)] ?? 'Metro'));
    }
    const out = detectRecurring(groceries, TODAY, [], []);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'out_cat-groceries_weekly', label: 'Groceries', category: 'groceries', amountType: 'estimate', frequency: 'weekly',
    });
    expect((out[0]?.amount ?? 0) % 5).toBe(0);
    expect(out[0]?.nextDate ?? '').toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('falls back to a monthly category estimate for occasional gas fill-ups', () => {
    const gas = ['2026-07-04', '2026-07-25', '2026-08-15', '2026-09-05', '2026-09-28', '2026-10-18']
      .map((d, i) => t(d, 50 + i * 7, 'gas', i % 2 === 0 ? 'Esso' : 'Shell'));
    const out = detectRecurring(gas, TODAY, [], []);
    expect(out[0]).toMatchObject({ label: 'Gas', frequency: 'monthly', amountType: 'estimate' });
  });

  it('a tracked or dismissed transit pass blocks a duplicate Transit estimate', () => {
    const presto = ['2026-06-02', '2026-07-02', '2026-08-02', '2026-09-02', '2026-10-02']
      .map((d) => t(d, 156, 'transit', 'Presto Monthly Pass'));
    expect(detectRecurring(presto, TODAY, [], []).map((c) => c.label)).toEqual(['Presto Monthly Pass']);
    expect(detectRecurring(presto, TODAY, [], ['out_presto-monthly-pass_monthly'])).toEqual([]);
  });

  it('does NOT detect noisy merchants: daily coffee, random takeout, variable shopping', () => {
    const r = rng(42);
    const noise: Transaction[] = [];
    for (let d = '2026-04-01'; d <= TODAY; d = addDays(d, 1)) {
      if (r() < 0.7) noise.push(t(d, 1.5 + Math.round(r() * 250) / 100, 'restaurants', 'Tim Hortons'));
      if (r() < 0.15) noise.push(t(d, 12 + Math.round(r() * 2000) / 100, 'restaurants', 'Starbucks'));
      if (r() < 0.12) noise.push(t(d, 20 + Math.round(r() * 3000) / 100, 'food_delivery', 'Uber Eats'));
    }
    // Monthly-ish but variable Amazon shopping is one-off-looking spend.
    for (const d of ['2026-06-10', '2026-07-10', '2026-08-11', '2026-09-10', '2026-10-10']) {
      noise.push(t(d, 30 + d.charCodeAt(6) * 3, 'shopping', 'Amazon.ca'));
    }
    expect(detectRecurring(noise, TODAY, [], [])).toEqual([]);
  });

  it('does NOT invent a payday from irregular gig income', () => {
    const gig = [
      ['2026-07-03', 662.43, 'Client e-Transfer - Design'], ['2026-07-05', 437.25, 'Fiverr Payout'],
      ['2026-07-07', 462.77, 'Uber Driver Payout'], ['2026-07-23', 502.23, 'DoorDash Dasher Payout'],
      ['2026-07-26', 591.47, 'Client e-Transfer - Design'], ['2026-08-10', 1580.88, 'DoorDash Dasher Payout'],
      ['2026-08-20', 1460.42, 'Fiverr Payout'], ['2026-08-22', 1204.48, 'Client e-Transfer - Design'],
      ['2026-08-28', 854.22, 'Client e-Transfer - Design'], ['2026-09-05', 312.93, 'DoorDash Dasher Payout'],
      ['2026-09-09', 593.1, 'Uber Driver Payout'], ['2026-09-14', 377.58, 'DoorDash Dasher Payout'],
      ['2026-09-22', 525.73, 'Fiverr Payout'], ['2026-09-27', 749.43, 'Client e-Transfer - Design'],
      ['2026-10-16', 306.84, 'Client e-Transfer - Design'], ['2026-10-20', 417.68, 'Fiverr Payout'],
    ] as const;
    const txs = gig.map(([d, a, m]) => t(d, a, 'gig_income', m));
    expect(detectRecurring(txs, TODAY, [], []).filter((c) => c.direction === 'in')).toEqual([]);
  });

  it('accepts two identical monthly charges as medium confidence, but not two varying ones', () => {
    const phone = [t('2026-09-12', 85, 'phone_internet', 'Rogers'), t('2026-10-12', 85, 'phone_internet', 'Rogers')];
    expect(detectRecurring(phone, TODAY, [], [])[0]).toMatchObject({
      label: 'Rogers', amount: 85, frequency: 'monthly', occurrences: 2, confidence: 'medium', nextDate: '2026-11-12',
    });
    const varying = [t('2026-09-12', 85, 'phone_internet', 'Rogers'), t('2026-10-12', 91, 'phone_internet', 'Rogers')];
    expect(detectRecurring(varying, TODAY, [], [])).toEqual([]);
  });

  it('drops patterns that have clearly stopped', () => {
    const old = ['2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01'].map((d) => t(d, 20, 'subscriptions', 'Netflix'));
    expect(detectRecurring(old, TODAY, [], [])).toEqual([]);
  });

  it('a missed month keeps the recent run but lowers confidence', () => {
    const dates = ['2026-04-12', '2026-05-12', '2026-07-12', '2026-08-12', '2026-09-12', '2026-10-12'];
    const [c] = detectRecurring(dates.map((d) => t(d, 70, 'phone_internet', 'Rogers')), TODAY, [], []);
    expect(c).toMatchObject({ occurrences: 4, confidence: 'medium' });
  });

  it('suppresses merchants already covered by an item (merchant key or category+amount+frequency)', () => {
    const byMerchant = item({ merchant: 'RENT - E-TRANSFER', amount: 1500 });
    expect(detectRecurring(RENT, TODAY, [byMerchant], [])).toEqual([]);
    const byAmount = item({ merchant: null, category: 'rent', amount: 1600, frequency: 'monthly' });
    expect(detectRecurring(RENT, TODAY, [byAmount], [])).toEqual([]);
    const otherFreq = item({ merchant: null, category: 'rent', amount: 1650, frequency: 'biweekly' });
    expect(detectRecurring(RENT, TODAY, [otherFreq], [])).toHaveLength(1);
  });

  it('suppresses dismissed keys at any frequency for that merchant', () => {
    expect(detectRecurring(RENT, TODAY, [], ['out_rent-e-transfer_monthly'])).toEqual([]);
    expect(detectRecurring(RENT, TODAY, [], ['out_rent-e-transfer_weekly'])).toEqual([]);
    expect(detectRecurring(RENT, TODAY, [], ['in_rent-e-transfer_monthly'])).toHaveLength(1);
    expect(candidateKey('out', 'cat groceries', 'weekly')).toBe('out_cat-groceries_weekly');
  });

  it('caps at 5, bills first by next date, keeping a slot for the payday', () => {
    const bills = (['Netflix', 'Spotify', 'Crave', 'Disney Plus', 'Rogers', 'Intact'] as const).map((m, i) =>
      [5, 6, 7, 8].map((mo) => t(`2026-${String(mo + 2).padStart(2, '0')}-${String(10 + i).padStart(2, '0')}`, 10 + i, 'subscriptions', m))).flat();
    const out = detectRecurring([...RENT, ...PAY, ...bills], TODAY, [], []);
    expect(out).toHaveLength(5);
    expect(out[4]?.direction).toBe('in');
    expect(out.map((c) => c.label)).toContain('Rent'); // biggest monthly impact always makes the cut
    const billDates = out.slice(0, 4).map((c) => c.nextDate);
    expect(billDates).toEqual([...billDates].sort());
  });
});

// ---------------------------------------------------------------------------
// 3. Occurrence state
// ---------------------------------------------------------------------------

describe('upcoming', () => {
  const rent = item({ id: 'rent', label: 'Rent', merchant: 'Rent - e-Transfer', anchorDate: '2026-09-01' });
  const netflix = item({ id: 'nf', label: 'Netflix', merchant: 'Netflix', category: 'subscriptions', amount: 20.99, anchorDate: '2026-09-04' });
  const crave = item({ id: 'cr', label: 'Crave', merchant: 'Crave', category: 'subscriptions', amount: 19.99, anchorDate: '2026-09-05' });

  it('lists the next 14 days plus unconfirmed ones from the last 7 days as due', () => {
    const occ = upcoming([rent, netflix], [], '2026-10-03', 14, []);
    expect(occ.map((o) => [o.itemId, o.dueDate, o.state, o.daysAway])).toEqual([
      ['rent', '2026-10-01', 'due', -2],
      ['nf', '2026-10-04', 'upcoming', 1],
    ]);
  });

  it('marks logged and skipped from logs', () => {
    const logs: OccurrenceLog[] = [
      { itemId: 'rent', dueDate: '2026-10-01', state: 'skipped', transactionId: null },
      { itemId: 'nf', dueDate: '2026-10-04', state: 'logged', transactionId: 'tx-nf' },
    ];
    const txs = [{ ...t('2026-10-04', 21.49, 'subscriptions', 'Netflix'), id: 'tx-nf' }];
    const occ = upcoming([rent, netflix], txs, '2026-10-05', 14, logs);
    expect(occ.find((o) => o.itemId === 'rent')).toMatchObject({ state: 'skipped', transactionId: null });
    expect(occ.find((o) => o.itemId === 'nf')).toMatchObject({ state: 'logged', transactionId: 'tx-nf', amount: 21.49 });
  });

  it('auto-matches a manually logged payment (category match, ±3 days, ±10%)', () => {
    const paid = t('2026-10-02', 1650, 'rent', 'Landlord');
    const occ = upcoming([rent], [paid], '2026-10-05', 14, []);
    expect(occ[0]).toMatchObject({ state: 'logged', transactionId: paid.id });
    const tooDifferent = t('2026-10-02', 1200, 'rent', 'Landlord');
    expect(upcoming([rent], [tooDifferent], '2026-10-05', 14, [])[0]?.state).toBe('due');
    const tooLate = t('2026-10-05', 1650, 'rent', 'Landlord');
    expect(upcoming([rent], [tooLate], '2026-10-05', 14, [])[0]?.state).toBe('due');
  });

  it('does not let a regular payment to the same loan satisfy an account-linked extra payment', () => {
    const extra = item({
      id: 'extra', label: 'Extra to Visa', merchant: null, category: 'loan_payment', accountId: 'visa',
      amount: 150, anchorDate: '2026-09-24', autoLog: true,
    });
    const regular = t('2026-10-22', 150, 'loan_payment', 'Scotia Visa', 'out', { accountId: 'visa' });
    const occ = upcoming([extra], [regular], '2026-10-24', 7, []);
    expect(occ.find((o) => o.itemId === 'extra')).toMatchObject({ dueDate: '2026-10-24', state: 'due', transactionId: null });
    // Its own merchant on the same account still matches.
    const named = item({ id: 'named', label: 'TD Auto', merchant: 'TD Auto Finance', category: 'loan_payment', accountId: 'car', amount: 520, anchorDate: '2026-09-23' });
    const paid = t('2026-10-23', 520, 'loan_payment', 'TD Auto Finance', 'out', { accountId: 'car' });
    expect(upcoming([named], [paid], '2026-10-24', 7, []).find((o) => o.itemId === 'named')).toMatchObject({ state: 'logged', transactionId: paid.id });
  });

  it('does not let one tracked merchant satisfy another in the same category', () => {
    const craveTx = t('2026-10-05', 19.99, 'subscriptions', 'Crave');
    const occ = upcoming([netflix, crave], [craveTx], '2026-10-06', 7, []);
    expect(occ.find((o) => o.itemId === 'nf')?.state).toBe('due');
    expect(occ.find((o) => o.itemId === 'cr')).toMatchObject({ state: 'logged', transactionId: craveTx.id });
  });

  it('estimate items match any amount; a transaction is used only once', () => {
    const groceries = item({ id: 'g', label: 'Groceries', category: 'groceries', amount: 100, amountType: 'estimate', frequency: 'weekly', anchorDate: '2026-10-03' });
    const shop = t('2026-10-11', 34.5, 'groceries', 'Metro');
    const occ = upcoming([groceries], [shop], '2026-10-12', 7, []);
    expect(occ.map((o) => [o.dueDate, o.state])).toEqual([
      ['2026-10-10', 'logged'], ['2026-10-17', 'upcoming'],
    ]);
  });

  it('skips overdue dates from before the item was created', () => {
    const fresh = { ...rent, createdAt: '2026-10-03T15:00:00.000Z' };
    expect(upcoming([fresh], [], '2026-10-03', 3, [])).toEqual([]);
  });

  it('lists fixed auto-log items that are due', () => {
    const auto = { ...netflix, autoLog: true };
    const occ = upcoming([auto, rent], [], '2026-10-04', 3, []);
    expect(occurrencesToAutoLog([auto, rent], occ).map((o) => o.itemId)).toEqual(['nf']);
  });
});

// ---------------------------------------------------------------------------
// 4. Safe to spend + 5. heads-ups
// ---------------------------------------------------------------------------

describe('safeToSpend', () => {
  const payday = item({ id: 'pay', direction: 'in', label: 'Paycheque', category: 'salary', merchant: 'Payroll Deposit', amount: 1961.54, frequency: 'biweekly', anchorDate: '2026-10-16' });
  const phone = item({ id: 'ph', label: 'Rogers', merchant: 'Rogers', category: 'phone_internet', amount: 70, anchorDate: '2026-09-25' });
  const rent = item({ id: 'rent', label: 'Rent', merchant: 'Rent - e-Transfer', amount: 1650, anchorDate: '2026-09-01' });

  it('estimates chequing from the last update plus logged flows, minus bills before payday and a buffer', () => {
    const txs = [
      t('2026-10-19', 500, 'groceries', 'Metro'), // before the update: already in the balance
      t('2026-10-21', 100, 'groceries', 'Metro'),
      t('2026-10-22', 200, 'transfer_savings', 'Transfer to Savings'),
      t('2026-10-22', 25, 'refund', 'Refund', 'in'),
    ];
    const s = safeToSpend({ accounts: [chequing(2000)], transactions: txs, items: [payday, phone, rent], logs: [], today: TODAY, chequingUpdatedAt: null });
    // 2000 − 100 − 200 + 25 = 1725; phone (Oct 25) before payday Oct 30; rent Nov 1 is after.
    // buffer = max(50, 5% × 1961.54 = 98.08)
    expect(s).not.toBeNull();
    expect(s?.until).toBe('2026-10-30');
    expect(s?.amount).toBe(1556.92);
    expect(s?.isEstimate).toBe(true);
    expect(s?.why.now.map((r) => [r.label, r.value])).toEqual([
      ['Chequing (est.)', '$1,725'], ['Bills before payday', '−$70'], ['Buffer', '−$98'],
    ]);
    expect(s?.why.expected.map((r) => [r.label, r.value])).toEqual([['Safe to spend', '$1,557'], ['Until', 'Oct 30']]);
    expectWhyWithinLimits(s!.why);
  });

  it('counts same-day spending after the update time, and unknown-time spending conservatively', () => {
    const at = '2026-10-20T16:00:00.000Z';
    const local = new Date(Date.parse(at));
    const day = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
    const before = t(day, 10, 'restaurants', 'Cafe', 'out', { time: '00:00' });
    const after = t(day, 20, 'restaurants', 'Cafe', 'out', { time: '23:59' });
    const unknownOut = t(day, 30, 'restaurants', 'Cafe');
    const unknownIn = t(day, 40, 'other_income', 'Gift', 'in');
    const s = safeToSpend({ accounts: [chequing(1000)], transactions: [before, after, unknownOut, unknownIn], items: [payday], logs: [], today: TODAY, chequingUpdatedAt: at });
    expect(s?.why.now[0]?.value).toBe('$950');
  });

  it('floors at 0 when money is tight and raises a negative heads-up', () => {
    const s = safeToSpend({ accounts: [chequing(150)], transactions: [], items: [payday, phone], logs: [], today: TODAY, chequingUpdatedAt: null });
    expect(s?.amount).toBe(0);
    expect(s?.why.expected[0]?.tone).toBe('negative');
    const occ = upcoming([payday, phone], [], TODAY, 14, []);
    const hu = headsUps(occ, s, TODAY);
    expect(hu[0]).toMatchObject({ tone: 'negative', title: 'Money is tight until Oct 30', id: 'tight:2026-10-30' });
  });

  it('logged bills are not counted twice', () => {
    const logs: OccurrenceLog[] = [{ itemId: 'ph', dueDate: '2026-10-25', state: 'skipped', transactionId: null }];
    const s = safeToSpend({ accounts: [chequing(2000)], transactions: [], items: [payday, phone], logs, today: TODAY, chequingUpdatedAt: '2026-10-22' });
    expect(s?.amount).toBe(1901.92);
  });

  it('returns null without a payday item or without a chequing account', () => {
    expect(safeToSpend({ accounts: [chequing(2000)], transactions: [], items: [phone], logs: [], today: TODAY, chequingUpdatedAt: null })).toBeNull();
    expect(safeToSpend({ accounts: [], transactions: [], items: [payday], logs: [], today: TODAY, chequingUpdatedAt: null })).toBeNull();
    const pausedPay = { ...payday, status: 'paused' as const };
    expect(safeToSpend({ accounts: [chequing(2000)], transactions: [], items: [pausedPay], logs: [], today: TODAY, chequingUpdatedAt: null })).toBeNull();
  });
});

describe('headsUps', () => {
  const payday = item({ id: 'pay', direction: 'in', label: 'Paycheque', category: 'salary', amount: 2000, frequency: 'biweekly', anchorDate: '2026-10-30' , createdAt: '2026-01-01T00:00:00Z' });
  const rent = item({ id: 'rent', label: 'Rent', amount: 1650, anchorDate: '2026-09-26' });
  const phone = item({ id: 'ph', label: 'Rogers', merchant: 'Rogers', category: 'phone_internet', amount: 85, anchorDate: '2026-09-20' });

  it('flags a big bill due within 5 days with a deterministic title', () => {
    const occ = upcoming([payday, rent], [], TODAY, 14, []);
    const s = safeToSpend({ accounts: [chequing(3000, '2026-10-23T12:00:00Z')], transactions: [], items: [payday, rent], logs: [], today: TODAY, chequingUpdatedAt: null });
    const hu = headsUps(occ, s, TODAY);
    expect(hu).toHaveLength(1);
    expect(hu[0]).toMatchObject({ id: 'bill:rent:2026-10-26', title: 'Rent is due in 3 days', tone: null });
    expectWhyWithinLimits(hu[0]!.why);
  });

  it('ignores small bills and asks about overdue unconfirmed ones', () => {
    const occ = upcoming([phone], [], TODAY, 14, []);
    const hu = headsUps(occ, null, TODAY);
    expect(hu).toEqual([expect.objectContaining({ id: 'overdue:ph:2026-10-20', tone: 'caution', title: 'Did Rogers go out?' })]);
    const rentLate = item({ id: 'rl', label: 'Rent', amount: 1650, anchorDate: '2026-09-21' });
    expect(headsUps(upcoming([rentLate], [], TODAY, 14, []), null, TODAY)[0]?.title).toBe('Did rent go out?');
  });

  it('keeps at most two, most urgent first, all within limits', () => {
    const items = [payday, rent, phone, item({ id: 'car', label: 'A very long car loan payment label for testing', category: 'loan_payment', amount: 600, anchorDate: '2026-09-24' })];
    const occ = upcoming(items, [], TODAY, 14, []);
    const s = safeToSpend({ accounts: [chequing(100, '2026-10-23T12:00:00Z')], transactions: [], items, logs: [], today: TODAY, chequingUpdatedAt: null });
    const hu = headsUps(occ, s, TODAY);
    expect(hu.map((h) => h.id)).toEqual(['tight:2026-10-30', 'bill:car:2026-10-24']);
    for (const h of hu) {
      expect(h.title.length).toBeLessThanOrEqual(60);
      expectWhyWithinLimits(h.why);
    }
  });

  it('says today / tomorrow for near bills', () => {
    const due = item({ id: 'today', label: 'Rent', amount: 1650, anchorDate: '2026-09-23' });
    expect(headsUps(upcoming([due], [], TODAY, 14, []), null, TODAY)[0]?.title).toBe('Rent is due today');
  });
});

// ---------------------------------------------------------------------------
// 6. Monthly totals
// ---------------------------------------------------------------------------

describe('recurringMonthlyTotals', () => {
  it('normalises every frequency to a month', () => {
    const totals = recurringMonthlyTotals([
      item({ amount: 1200, frequency: 'monthly' }),
      item({ amount: 120, frequency: 'yearly' }),
      item({ amount: 100, frequency: 'weekly', amountType: 'estimate', category: 'groceries' }),
      item({ direction: 'in', category: 'salary', amount: 2000, frequency: 'biweekly' }),
      item({ direction: 'in', category: 'salary', amount: 1000, frequency: 'semimonthly' }),
      item({ amount: 999, status: 'paused' }),
      item({ amount: 50, endDate: '2026-01-31' }),
    ], TODAY);
    expect(totals).toEqual({ fixedOut: 1210, estimateOut: 433.33, in: 6333.33 });
    expect(recurringMonthlyTotals([])).toEqual({ fixedOut: 0, estimateOut: 0, in: 0 });
  });
});
