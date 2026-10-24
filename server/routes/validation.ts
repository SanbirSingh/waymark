// Request-body validation. Every route parses its input here before touching services.
import { z } from 'zod';
import type {
  AffordApiRequest, CreateAccountRequest, CreateTransactionRequest, OnboardingAnswers, ParseEntryRequest,
  RespondSuggestionRequest, UpdateAccountRequest, UpdateProfileRequest, UpdateTransactionRequest,
} from '../../shared/api.ts';
import { CATEGORY_KEYS } from '../../shared/categories.ts';
import type { AskScoutRequest } from '../../shared/scout.ts';
import type { AcceptPlanRequest, CloseGoalRequest, PlanDraftRequest, ReplanRequest } from '../../shared/plans.ts';
import type { CompleteMoveRequest, CreateMoveRequest } from '../../shared/accounts.ts';
import type { ConfirmOccurrenceRequest, CreateRecurringRequest, RecurringFrequency } from '../../shared/recurring.ts';
import type { AccountType, TxCategory } from '../../shared/types.ts';

const category = z.enum(CATEGORY_KEYS as [TxCategory, ...TxCategory[]]);
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM (24h)');
const rate = z.number().min(0).max(100).nullable();

const money = z.number().finite().min(0).max(10_000_000);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

const ACCOUNT_TYPES = [
  'chequing', 'savings', 'tfsa', 'fhsa', 'rrsp', 'credit_card', 'car_loan', 'student_loan', 'line_of_credit', 'mortgage',
] as const satisfies readonly AccountType[];

export const onboardingSchema = z.object({
  displayName: z.string().trim().min(1).max(40),
  age: z.number().int().min(18).max(120),
  province: z.enum(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']),
  housing: z.enum(['rent', 'own_mortgage', 'own_outright', 'with_family']),
  dependents: z.number().int().min(0).max(20).optional(),
  monthlyTakeHome: money,
  payPattern: z.enum(['biweekly', 'semimonthly', 'monthly', 'irregular']).optional(),
  monthlyEssentials: money.nullish(),
  balances: z.array(z.object({
    type: z.enum(ACCOUNT_TYPES),
    balance: money,
    interestRate: z.number().min(0).max(100).nullable(),
  })).max(20),
  goalKind: z.enum(['emergency_fund', 'save_for_home', 'pay_off_debt', 'cut_spending', 'big_purchase', 'start_investing', 'get_organized']).nullable(),
  goalText: z.string().max(300),
  struggles: z.array(z.enum(['dont_know_where_it_goes', 'overspend_food', 'irregular_income', 'debt_stuck', 'dont_know_next_step', 'saving_feels_impossible'])).max(3).optional(),
  riskComfort: z.enum(['safety_first', 'balanced', 'growth']).optional(),
  nudgeStyle: z.enum(['gentle', 'direct']).optional(),
  peerComparisonOptIn: z.boolean(),
}) satisfies z.ZodType<OnboardingAnswers>;

export const createTransactionSchema = z.object({
  date: isoDate,
  amount: z.number().finite().positive().max(1_000_000),
  direction: z.enum(['in', 'out']),
  merchant: z.string().trim().min(1).max(80),
  category,
  accountId: z.string().min(1).max(64).nullable().default(null),
  source: z.enum(['voice', 'photo', 'quick_add', 'manual']),
  note: z.string().max(200).nullable(),
  learnCategory: z.boolean().optional(),
  time: clockTime.nullable().optional(),
}) satisfies z.ZodType<CreateTransactionRequest>;

export const updateTransactionSchema = z.object({
  category,
  accountId: z.string().min(1).max(64).nullable().optional(),
}) satisfies z.ZodType<UpdateTransactionRequest>;

export const updateProfileSchema = z.object({
  nudgeStyle: z.enum(['gentle', 'direct']).optional(),
  riskComfort: z.enum(['safety_first', 'balanced', 'growth']).optional(),
  peerComparisonOptIn: z.boolean().optional(),
  monthlyTakeHome: money.optional(),
  monthlyEssentials: money.optional(),
  homeValue: money.nullable().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'nothing to update') satisfies z.ZodType<UpdateProfileRequest>;

export const updateAccountSchema = z.object({
  balance: money,
  interestRate: rate.optional(),
}) satisfies z.ZodType<UpdateAccountRequest>;

export const createAccountSchema = z.object({
  type: z.enum(ACCOUNT_TYPES),
  balance: money,
  interestRate: rate,
}) satisfies z.ZodType<CreateAccountRequest>;

/** `?months=` for /spending: whole number 1–12, default 3. */
export function parseMonths(raw: string | undefined): number {
  const n = Number(raw ?? 3);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 3;
}

export const parseEntrySchema = z.object({
  text: z.string().trim().min(1).max(300),
}) satisfies z.ZodType<ParseEntryRequest>;

export const respondSuggestionSchema = z.object({
  status: z.enum(['yes', 'no', 'later']),
  noReason: z.enum(['not_relevant', 'cant_afford_now', 'already_did_it']).nullable(),
  snoozeHours: z.number().int().min(1).max(24 * 90).nullish(),
}) satisfies z.ZodType<RespondSuggestionRequest>;

const PURCHASE_KIND_KEYS = ['drive_trip', 'travel', 'subscription', 'device', 'vehicle', 'pet', 'event', 'fitness', 'home', 'other'] as const;
const optCount = (max: number): z.ZodOptional<z.ZodNullable<z.ZodNumber>> => z.number().finite().positive().max(max).nullable().optional();

/** Details the user confirmed or edited on a re-check (all optional; null = "not said"). */
export const purchaseContextSchema = z.object({
  kind: z.enum(PURCHASE_KIND_KEYS).optional(),
  distanceKm: optCount(5000),
  roundTrips: z.number().int().positive().max(365).nullable().optional(),
  nights: z.number().int().positive().max(365).nullable().optional(),
  people: z.number().int().positive().max(50).nullable().optional(),
  international: z.boolean().nullable().optional(),
  monthlyPrice: optCount(100_000),
}).strict();

/** A toggled / edited extra, or the user's own ('custom-<n>', which needs a label and an amount). */
export const trueCostOverrideSchema = z.object({
  id: z.string().regex(/^[a-z_]{1,32}$|^custom-[\w-]{1,20}$/),
  label: z.string().trim().min(1).max(32).nullable(),
  timing: z.enum(['one_time', 'monthly']).nullable(),
  included: z.boolean(),
  amount: z.number().finite().min(0).max(10_000_000).nullable(),
}).refine((o) => !o.id.startsWith('custom-') || (o.label !== null && o.amount !== null), { message: 'Custom extras need a label and an amount' });

export const affordSchema = z.object({
  item: z.string().trim().min(1).max(80),
  price: z.number().finite().positive().max(10_000_000),
  context: purchaseContextSchema.nullish(),
  overrides: z.array(trueCostOverrideSchema).max(12).nullish(),
}) satisfies z.ZodType<AffordApiRequest>;

export const goalSchema = z.object({
  text: z.string().trim().min(1).max(300),
});

export const askScoutSchema = z.object({
  message: z.string().trim().min(1).max(500),
  conversationId: z.string().uuid().nullable(),
}) satisfies z.ZodType<AskScoutRequest>;

export const planDraftSchema = z.object({
  message: z.string().trim().min(1).max(500),
  draftId: z.string().uuid().nullable(),
}) satisfies z.ZodType<PlanDraftRequest>;

export const acceptPlanSchema = z.object({
  optionId: z.string().min(1).max(64),
}) satisfies z.ZodType<AcceptPlanRequest>;

export const closeGoalSchema = z.object({
  action: z.enum(['close', 'extend', 'restart']),
  months: z.number().int().min(1).max(12).optional(),
}).refine((v) => v.action === 'extend' || v.months === undefined, 'months is only for extend') satisfies z.ZodType<CloseGoalRequest>;

export const replanSchema = z.object({
  optionId: z.string().min(1).max(64),
}) satisfies z.ZodType<ReplanRequest>;

// --- Recurring + moves ----------------------------------------------------------------

const frequency = z.enum(['weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly'] as const satisfies readonly RecurringFrequency[]);
const positiveMoney = z.number().finite().positive().max(1_000_000);
const id = z.string().min(1).max(64);

export const createRecurringSchema = z.object({
  direction: z.enum(['in', 'out']),
  label: z.string().trim().min(1).max(40),
  merchant: z.string().trim().min(1).max(80).nullable(),
  category,
  accountId: id.nullable(),
  amount: positiveMoney,
  amountType: z.enum(['fixed', 'estimate']),
  frequency,
  anchorDate: isoDate,
  endDate: isoDate.nullable(),
  autoLog: z.boolean(),
  candidateKey: z.string().min(1).max(120).regex(/^[a-z0-9_-]+$/, 'invalid key').nullable(),
}) satisfies z.ZodType<CreateRecurringRequest>;

export const updateRecurringSchema = createRecurringSchema.omit({ candidateKey: true }).partial()
  .extend({ status: z.enum(['active', 'paused']).optional() }).strict()
  .refine((v) => Object.keys(v).length > 0, 'nothing to update');

export const confirmOccurrenceSchema = z.object({
  amount: positiveMoney.nullable().default(null),
}) satisfies z.ZodType<ConfirmOccurrenceRequest, unknown>;

export const createMoveSchema = z.object({
  fromAccountId: id,
  toAccountId: id,
  amount: positiveMoney,
  date: isoDate,
  repeat: frequency.nullable(),
  source: z.enum(['suggestion', 'plan', 'scout', 'manual']),
  suggestionId: id.nullable(),
  strategyId: id.nullable(),
  note: z.string().max(200).nullable(),
}) satisfies z.ZodType<CreateMoveRequest>;

export const completeMoveSchema = z.object({
  amount: positiveMoney.nullable().default(null),
}) satisfies z.ZodType<CompleteMoveRequest, unknown>;

/** `?status=` for GET /moves: planned | done | cancelled, or all when absent. */
export function parseMoveStatus(raw: string | undefined): 'planned' | 'done' | 'cancelled' | null {
  if (raw === undefined || raw === '') return null;
  if (raw === 'planned' || raw === 'done' || raw === 'cancelled') return raw;
  return null;
}

export const isoDateParam = isoDate;
