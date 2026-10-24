// Logging money: create / re-categorise entries, learn merchant rules, parse text and receipts,
// and learned quick-add buttons.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type {
  CreateTransactionRequest, ParseEntryResponse, QuickAddButton, UpdateTransactionRequest,
} from '../../shared/api.ts';
import type { Account, AccountType, Transaction, TxCategory } from '../../shared/types.ts';
import { parseEntry, parseReceipt } from '../ai/index.ts';
import { learnQuickAdd, MAX_QUICK_ADD, merchantKey, quickAddContext } from '../engine/index.ts';
import { HttpError } from '../errors.ts';
import { newId } from '../lib.ts';
import { getMerchantRule, upsertMerchantRule } from '../repo/merchantRules.ts';
import { logEvent } from '../repo/suggestions.ts';
import { createTransaction, getTransaction, listTransactionsSince, updateTransactionCategory } from '../repo/transactions.ts';
import { listAccounts, listPinnedQuickAdd } from '../repo/users.ts';
import { ai, requireUser, today } from './context.ts';

const LOAN_ACCOUNT_TYPES: readonly AccountType[] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit'];
const QUICK_ADD_LOOKBACK_DAYS = 60;

// --- Account links -------------------------------------------------------------------

function allowedTypes(category: TxCategory): readonly AccountType[] | null {
  if (category === 'loan_payment') return LOAN_ACCOUNT_TYPES;
  if (category === 'mortgage') return ['mortgage'];
  return null;
}

/**
 * Validates / defaults the account a transaction links to:
 * - a given accountId must be one of the user's accounts; loan payments must point at a credit card,
 *   car loan, student loan or line of credit, and mortgage payments at a mortgage;
 * - with no accountId, a loan/mortgage payment defaults to the user's only matching account. A loan
 *   payment with several loans to choose from is rejected so it is never attributed to the wrong loan.
 */
export function resolveAccountId(category: TxCategory, accountId: string | null | undefined, accounts: Account[]): string | null {
  const allowed = allowedTypes(category);
  if (accountId) {
    const account = accounts.find((a) => a.id === accountId);
    if (!account) throw new HttpError(400, 'accountId: account not found');
    if (allowed && !allowed.includes(account.type)) {
      throw new HttpError(400, category === 'mortgage'
        ? 'accountId: mortgage payments must link to a mortgage'
        : 'accountId: loan payments must link to a credit card, car loan, student loan or line of credit');
    }
    return account.id;
  }
  if (!allowed) return null;
  const candidates = accounts.filter((a) => allowed.includes(a.type));
  if (candidates.length === 1) return candidates[0]?.id ?? null;
  if (candidates.length > 1 && category === 'loan_payment') throw new HttpError(400, 'accountId: pick which loan this payment is for');
  return null;
}

/** Only debt payments keep their loan in a merchant rule; other categories don't need an account. */
function ruleAccount(category: TxCategory, accountId: string | null): string | null {
  return allowedTypes(category) ? accountId : null;
}

// --- Create / update -------------------------------------------------------------------

/** When the client sends no time and the entry is for today, it's being logged now: use the local clock. */
export function defaultTime(date: string, now: Date = new Date()): string | null {
  if (date !== today()) return null;
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function createEntry(userId: string, req: CreateTransactionRequest): Transaction {
  requireUser(userId);
  const accountId = resolveAccountId(req.category, req.accountId, listAccounts(userId));
  const { learnCategory, time, ...fields } = req;
  const tx = createTransaction(userId, { ...fields, accountId, time: time === undefined ? defaultTime(req.date) : time });
  if (learnCategory) upsertMerchantRule(userId, merchantKey(tx.merchant), tx.category, ruleAccount(tx.category, accountId));
  logEvent(userId, 'entry_logged', { source: tx.source, category: tx.category, learned: learnCategory === true });
  return tx;
}

/** Re-categorises a transaction and teaches the merchant rule (the user's correction wins next time). */
export function updateEntry(userId: string, transactionId: string, req: UpdateTransactionRequest): Transaction {
  requireUser(userId);
  const existing = getTransaction(userId, transactionId);
  if (!existing) throw new HttpError(404, 'Transaction not found');
  const keepAccount = req.accountId === undefined && allowedTypes(req.category) ? existing.accountId : null;
  const accountId = resolveAccountId(req.category, req.accountId ?? keepAccount, listAccounts(userId));
  const updated = updateTransactionCategory(userId, transactionId, req.category, accountId);
  if (!updated) throw new HttpError(404, 'Transaction not found');
  upsertMerchantRule(userId, merchantKey(updated.merchant), updated.category, ruleAccount(updated.category, accountId));
  logEvent(userId, 'entry_recategorised', { from: existing.category, to: updated.category });
  return updated;
}

// --- Parsing (AI or fallback) + merchant rules -------------------------------------------------

/**
 * Applies the user's merchant rule to a parsed draft (rule wins: high confidence, no question), and
 * fills in the loan account when it's unambiguous. Never throws: an ambiguous loan stays unlinked
 * for the user to pick.
 */
export function applyMerchantRule(userId: string, res: ParseEntryResponse, accounts: Account[]): ParseEntryResponse {
  const draft = { ...res.draft, accountId: res.draft.accountId ?? null };
  const rule = getMerchantRule(userId, merchantKey(draft.merchant));
  if (rule && rule.category !== draft.category || (rule && rule.accountId !== draft.accountId)) {
    draft.category = rule.category;
    draft.accountId = rule.accountId && accounts.some((a) => a.id === rule.accountId) ? rule.accountId : null;
  }
  if (draft.accountId === null && allowedTypes(draft.category)) {
    const candidates = accounts.filter((a) => (allowedTypes(draft.category) ?? []).includes(a.type));
    if (candidates.length === 1) draft.accountId = candidates[0]?.id ?? null;
  }
  return rule
    ? { ...res, draft, confidence: 'high', question: null, options: [] }
    : { ...res, draft };
}

export async function parseTextEntry(userId: string, text: string): Promise<ParseEntryResponse> {
  requireUser(userId);
  const parsed = await parseEntry(ai, { text, today: today() });
  return applyMerchantRule(userId, parsed, listAccounts(userId));
}

// --- Receipts --------------------------------------------------------------------------------

export const UPLOAD_DIR = resolve('data/uploads');
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'heif']);

/** Image type from magic bytes (never the client's MIME type): jpg, png, webp, heic, or null. */
export function sniffImage(bytes: Uint8Array): 'jpg' | 'png' | 'webp' | 'heic' | null {
  const ascii = (from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return 'png';
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(8, 12))) return 'heic';
  return null;
}

/**
 * Saves the photo to its own folder (data/uploads/<uuid>/receipt.<ext>) so the AI can only ever see
 * that one image, parses it, and always deletes the folder afterwards.
 */
export async function parseReceiptUpload(userId: string, file: File): Promise<ParseEntryResponse> {
  requireUser(userId);
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, 'Photo is over 8 MB');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new HttpError(413, 'Photo is over 8 MB');
  const ext = sniffImage(bytes);
  if (!ext) throw new HttpError(415, 'Use a JPEG, PNG, WebP or HEIC photo');
  const dir = join(UPLOAD_DIR, newId());
  try {
    mkdirSync(dir, { recursive: true });
    const imagePath = join(dir, `receipt.${ext}`);
    writeFileSync(imagePath, bytes);
    const parsed = await parseReceipt(ai, { imagePath, today: today() });
    return applyMerchantRule(userId, parsed, listAccounts(userId));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- Quick-add ---------------------------------------------------------------------------------

/**
 * Pinned buttons first (if any), then buttons learned from the last 60 days, ranked for the moment
 * `at` (the client's local ISO datetime; defaults to the server's clock); at most 8.
 */
export function quickAddFor(userId: string, at?: string): QuickAddButton[] {
  const profile = requireUser(userId);
  const ctx = quickAddContext(at, new Date());
  const since = new Date(`${ctx.date}T00:00:00`);
  since.setDate(since.getDate() - QUICK_ADD_LOOKBACK_DAYS);
  const txs = listTransactionsSince(userId, since.toLocaleDateString('en-CA'));
  const pinned = listPinnedQuickAdd(userId);
  const learned = learnQuickAdd(txs, profile.struggles, ctx)
    .filter((b) => !pinned.some((p) => p.category === b.category && merchantKey(p.merchant) === merchantKey(b.merchant)));
  return [...pinned, ...learned].slice(0, MAX_QUICK_ADD);
}
