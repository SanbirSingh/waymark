// Service + repo behaviour on a throwaway SQLite DB (AI off, so parsers use their fallbacks).
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ParseEntryResponse } from '../../shared/api.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { SuggestionDraft } from '../../shared/types.ts';

const dir = mkdtempSync(join(tmpdir(), 'waymark-svc-'));
process.env.WAYMARK_DB_PATH = join(dir, 'test.db');
process.env.WAYMARK_AI = 'off';

const { sqlite } = await import('../db/client.ts');
const { runMigrations } = await import('../db/migrator.ts');
runMigrations(sqlite);
const { createUserFromOnboarding, listAccounts } = await import('../repo/users.ts');
const { syncPendingSuggestions, getSuggestion } = await import('../repo/suggestions.ts');
const entries = await import('./entries.ts');
const money = await import('./money.ts');
const { historyStart, withinBudget, today } = await import('./context.ts');
const { HttpError } = await import('../errors.ts');

let userId = '';
let carId = '';
let cardId = '';

beforeAll(() => {
  userId = createUserFromOnboarding({
    displayName: 'Test', age: 30, province: 'ON', housing: 'rent', dependents: 0, monthlyTakeHome: 4000,
    payPattern: 'biweekly', monthlyEssentials: 2000, goalKind: null, goalText: '', struggles: ['overspend_food'],
    riskComfort: 'balanced', nudgeStyle: 'gentle', peerComparisonOptIn: false,
    balances: [
      { type: 'chequing', balance: 1000, interestRate: null }, { type: 'car_loan', balance: 20000, interestRate: 7 },
      { type: 'credit_card', balance: 900, interestRate: 20 },
    ],
  });
  const accounts = listAccounts(userId);
  carId = accounts.find((a) => a.type === 'car_loan')?.id ?? '';
  cardId = accounts.find((a) => a.type === 'credit_card')?.id ?? '';
});

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const base = { date: '2026-10-01', amount: 20, direction: 'out' as const, merchant: 'Shop', source: 'manual' as const, note: null };

describe('loan payment account links', () => {
  it('requires a loan account when the user has several loans, and validates type and ownership', () => {
    expect(() => entries.createEntry(userId, { ...base, category: 'loan_payment', accountId: null })).toThrow(/pick which loan/);
    const chequing = listAccounts(userId).find((a) => a.type === 'chequing')?.id ?? '';
    expect(() => entries.createEntry(userId, { ...base, category: 'loan_payment', accountId: chequing })).toThrow(/must link/);
    expect(() => entries.createEntry(userId, { ...base, category: 'loan_payment', accountId: 'someone-elses' })).toThrow(/not found/);
    const tx = entries.createEntry(userId, { ...base, category: 'loan_payment', accountId: carId });
    expect(tx.accountId).toBe(carId);
  });

  it('defaults to the only matching account and drops links on non-debt categories without one', () => {
    expect(entries.resolveAccountId('loan_payment', null, listAccounts(userId).filter((a) => a.id !== cardId))).toBe(carId);
    expect(entries.resolveAccountId('groceries', undefined, listAccounts(userId))).toBeNull();
  });
});

describe('merchant rules', () => {
  it('learns from a correction and applies it to the next parsed draft (rule wins, high confidence)', () => {
    entries.createEntry(userId, { ...base, merchant: 'SQ *COSTCO WHOLESALE 552', category: 'household', accountId: null, learnCategory: true });
    const draft: ParseEntryResponse = {
      draft: { date: '2026-10-02', amount: 80, direction: 'out', merchant: 'Costco Wholesale #1234', category: 'groceries', accountId: null, note: null },
      confidence: 'low', question: 'Groceries or household?', options: ['groceries', 'household'], source: 'fallback',
    };
    const applied = entries.applyMerchantRule(userId, draft, listAccounts(userId));
    expect(applied.draft.category).toBe('household');
    expect(applied).toMatchObject({ confidence: 'high', question: null, options: [] });
  });

  it('PATCH re-categorises and teaches the rule, keeping the loan link for debt categories', () => {
    const tx = entries.createEntry(userId, { ...base, merchant: 'Scotia Visa Payment', category: 'other', accountId: null });
    const updated = entries.updateEntry(userId, tx.id, { category: 'loan_payment', accountId: cardId });
    expect(updated).toMatchObject({ category: 'loan_payment', accountId: cardId });
    const next = entries.applyMerchantRule(userId, {
      draft: { date: '2026-10-03', amount: 50, direction: 'out', merchant: 'SCOTIA VISA PAYMENT', category: 'other', accountId: null, note: null },
      confidence: 'low', question: null, options: [], source: 'fallback',
    }, listAccounts(userId));
    expect(next.draft).toMatchObject({ category: 'loan_payment', accountId: cardId });
    expect(() => entries.updateEntry(userId, 'missing', { category: 'other' })).toThrow(HttpError);
  });
});

describe('entry time', () => {
  it('fills in the local time for entries logged today when the client sends none', () => {
    const tx = entries.createEntry(userId, { ...base, date: today(), category: 'restaurants', accountId: null });
    expect(tx.time).toMatch(/^\d{2}:\d{2}$/);
    const past = entries.createEntry(userId, { ...base, date: '2026-01-05', category: 'restaurants', accountId: null });
    expect(past.time).toBeNull();
    const given = entries.createEntry(userId, { ...base, date: today(), category: 'restaurants', accountId: null, time: '07:45' });
    expect(given.time).toBe('07:45');
  });
});

describe('stale pending suggestions (regression)', () => {
  it('refreshes a kept pending row from the current draft and keeps its id', () => {
    const cushion = (streakMonths: number): TrendSignal => ({
      id: 'cushion', subject: { kind: 'cushion', key: 'cushion', label: 'Cushion' },
      points: [{ month: '2026-08', value: 400 }, { month: '2026-09', value: 300 }], direction: 'down', changePct: -25,
      streakMonths, spike: null, priceChangePct: null, goodDirection: 'up', severity: 0.4, headline: `Down ${streakMonths} months in a row`,
    });
    const draft = (amount: number, evidence: TrendSignal | null = null): SuggestionDraft => ({
      ruleId: 'starter_buffer', ruleVersion: 1, title: `Save ${amount}`, reason: `Put ${amount} a month aside.`, riskTag: 'low', priority: 90,
      why: { now: [{ label: 'Cushion', value: '$300', tone: 'caution' }], expected: [{ label: 'Save', value: `$${amount}/mo`, tone: null }], because: 'A small buffer covers surprises.' },
      action: { kind: 'create_strategy', template: 'starter_buffer', monthlyAmount: amount, months: 4, targetAmount: 700 }, facts: { monthlyAmount: amount },
      evidence,
    });
    const [first] = syncPendingSuggestions(userId, [draft(230, cushion(3))]);
    expect(first?.evidence).toEqual(cushion(3));
    const [second] = syncPendingSuggestions(userId, [draft(120, cushion(4))]);
    expect(second?.id).toBe(first?.id);
    expect(second?.evidence?.streakMonths).toBe(4);
    const [third] = syncPendingSuggestions(userId, [draft(120)]);
    expect(third?.evidence).toBeNull();
    const stored = getSuggestion(userId, second?.id ?? '');
    expect(stored?.title).toBe('Save 120');
    expect(stored?.action).toMatchObject({ monthlyAmount: 120 });
    expect(stored?.facts).toEqual({ monthlyAmount: 120 });
    expect(stored?.why.expected[0]?.value).toBe('$120/mo');
  });
});

describe('history window (regression)', () => {
  it('loads back to 3 months before the oldest active strategy when that is earlier than 7 months', () => {
    expect(historyStart('2026-10-23', null)).toBe('2026-03-01');
    expect(historyStart('2026-10-23', '2026-08-15')).toBe('2026-03-01');
    expect(historyStart('2026-10-23', '2025-12-10')).toBe('2025-09-01');
  });
});

describe('withinBudget', () => {
  it('aborts the task when the budget runs out', async () => {
    let aborted = false;
    const result = await withinBudget((signal) => new Promise<string>((resolve) => {
      signal.addEventListener('abort', () => { aborted = true; });
      setTimeout(() => resolve('late'), 200);
    }), 'fallback', 20);
    expect(result).toBe('fallback');
    expect(aborted).toBe(true);
  });
});

describe('receipt uploads', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  it('sniffs real image types from magic bytes', () => {
    expect(entries.sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(entries.sniffImage(png)).toBe('png');
    expect(entries.sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(entries.sniffImage(new TextEncoder().encode('\0\0\0\x18ftypheic\0\0'))).toBe('heic');
    expect(entries.sniffImage(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull();
  });

  it('rejects a non-image even with an image MIME type', async () => {
    const fake = new File([new TextEncoder().encode('not really a jpeg')], 'x.jpg', { type: 'image/jpeg' });
    await expect(entries.parseReceiptUpload(userId, fake)).rejects.toMatchObject({ status: 415 });
  });

  it('parses from a per-upload folder and always deletes it', async () => {
    const before = existsSync(entries.UPLOAD_DIR) ? readdirSync(entries.UPLOAD_DIR).length : 0;
    const res = await entries.parseReceiptUpload(userId, new File([png], 'r.png', { type: 'application/octet-stream' }));
    expect(res.draft.accountId).toBeNull();
    const after = existsSync(entries.UPLOAD_DIR) ? readdirSync(entries.UPLOAD_DIR).length : 0;
    expect(after).toBe(before);
  });
});

describe('accounts, profile, quick-add', () => {
  it('updates a balance and records a snapshot in one go', () => {
    const before = (sqlite.prepare('SELECT COUNT(*) AS c FROM balance_snapshots WHERE account_id = ?').get(carId) as { c: number }).c;
    const updated = money.updateAccountFor(userId, carId, { balance: 19500 });
    expect(updated.balance).toBe(19500);
    expect(updated.interestRate).toBe(7);
    const after = (sqlite.prepare('SELECT COUNT(*) AS c FROM balance_snapshots WHERE account_id = ?').get(carId) as { c: number }).c;
    expect(after).toBe(before + 1);
    expect(() => money.updateAccountFor(userId, 'nope', { balance: 1 })).toThrow(/not found/);
  });

  it('adds accounts and patches the profile', () => {
    expect(money.createAccountFor(userId, { type: 'tfsa', balance: 500, interestRate: null }).name).toBe('TFSA');
    expect(money.updateProfileFor(userId, { nudgeStyle: 'direct', monthlyTakeHome: 4200.555 })).toMatchObject({ nudgeStyle: 'direct', monthlyTakeHome: 4200.56 });
  });

  it('tops up a new user with starter quick-add buttons (food struggle → coffee first)', () => {
    const buttons = entries.quickAddFor(userId, '2026-10-23T08:15:00-06:00');
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    expect(buttons.find((b) => b.id.startsWith('starter:'))).toMatchObject({ label: 'Coffee', suggestedNow: false, hint: null });
  });
});
