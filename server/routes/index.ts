// All /api routes. Thin: validate → call a service → return JSON. No SQL and no money math here.
import { Hono } from 'hono';
import type {
  AccountListResponse, AffordApiResponse, CreateAccountResponse, CreateTransactionResponse, DashboardResponse,
  EconomyResponse, OnboardingResponse, ParseEntryResponse, ProfileResponse, QuickAddResponse,
  ReceiptResponse, RespondSuggestionResponse, SetGoalResponse, SpendingResponse, StrategyListResponse, SuggestionListResponse,
  TransactionListResponse, TryPulseResponse, UndoSuggestionResponse, UnderstandingResponse, UpdateAccountResponse,
  UpdateTransactionResponse, UserListResponse,
} from '../../shared/api.ts';
import type { PulseDetailResponse, StrategyDetailResponse, TrendsResponse } from '../../shared/insights.ts';
import type { PulseCardListResponse } from '../../shared/pulse.ts';
import type { GoalListResponse, GoalPlanView, PlanDraftResponse } from '../../shared/plans.ts';
import type { AskScoutResponse, ScoutConversationResponse } from '../../shared/scout.ts';
import { askScout, newScoutConversation, scoutConversation } from '../services/scout.ts';
import { acceptDraft, closeGoal, draftTurn, goalPlan, listGoals, replanGoal } from '../services/plans.ts';
import { trendsFor } from '../services/trends.ts';
import { deleteTransaction, listRecentTransactions } from '../repo/transactions.ts';
import { listAccounts } from '../repo/users.ts';
import { logEvent } from '../repo/suggestions.ts';
import {
  afford, onboard, pulseFor, respond, setGoalFromText, strategiesWithProgress, tryPulse, undo,
} from '../services/actions.ts';
import { createEntry, parseReceiptUpload, parseTextEntry, quickAddFor, updateEntry } from '../services/entries.ts';
import {
  createAccountFor, pulseDetail, spendingFor, strategyDetailFor, updateAccountFor, updateProfileFor,
} from '../services/money.ts';
import { economy, requireUser } from '../services/context.ts';
import { buildDashboard, buildUnderstanding, listSuggestions, listUserItems } from '../services/dashboard.ts';
import { HttpError, parseBody, parseOptionalBody } from './http.ts';
import type { AccountDetail, AccountMove, AccountsOverview, MoveResponse } from '../../shared/accounts.ts';
import type { Occurrence, RecurringItem, RecurringListResponse, UpcomingResponse } from '../../shared/recurring.ts';
import { accountDetailFor, overviewFor } from '../services/accounts.ts';
import { cancelMove, createMove, markMoveDone, movesFor } from '../services/moves.ts';
import {
  confirmOccurrence, createRecurring, dismissRecurringCandidate, parseDays, patchRecurring, recurringFor, removeRecurring,
  skipOccurrence, upcomingFor,
} from '../services/recurring.ts';
import {
  acceptPlanSchema, affordSchema, askScoutSchema, closeGoalSchema, replanSchema, createAccountSchema, planDraftSchema, createTransactionSchema, goalSchema, onboardingSchema, parseEntrySchema, parseMonths,
  respondSuggestionSchema, updateAccountSchema, updateProfileSchema, updateTransactionSchema,
  completeMoveSchema, confirmOccurrenceSchema, createMoveSchema, createRecurringSchema, isoDateParam, parseMoveStatus,
  updateRecurringSchema,
} from './validation.ts';

const MAX_TX_LIMIT = 200;

export const api = new Hono();

api.get('/health', (c) => c.json({ ok: true }));

api.get('/users', (c) => c.json<UserListResponse>(listUserItems()));

api.post('/onboarding', async (c) => {
  const answers = await parseBody(c, onboardingSchema);
  return c.json<OnboardingResponse>({ userId: await onboard(answers) }, 201);
});

api.get('/economy', (c) => {
  const { snapshot, benchmarks } = economy();
  if (!snapshot) throw new HttpError(500, 'Economy data missing — run pnpm data:statcan');
  return c.json<EconomyResponse>({ snapshot, benchmarks });
});

api.get('/pulse', (c) => c.json<PulseCardListResponse>(pulseFor(c.req.query('userId') ?? null)));

api.get('/pulse/:pulseId', (c) => {
  const userId = c.req.query('userId') ?? null;
  if (userId) requireUser(userId);
  return c.json<PulseDetailResponse>(pulseDetail(c.req.param('pulseId'), userId));
});

// --- Per-user routes ------------------------------------------------------------------

const user = new Hono();

user.get('/profile', (c) => c.json<ProfileResponse>(requireUser(c.req.param('userId') ?? '')));

user.patch('/profile', async (c) => {
  const body = await parseBody(c, updateProfileSchema);
  return c.json<ProfileResponse>(updateProfileFor(c.req.param('userId') ?? '', body));
});

user.get('/accounts', (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  return c.json<AccountListResponse>(listAccounts(userId));
});

// Static segment first so "overview" is never read as an account id.
user.get('/accounts/overview', (c) => c.json<AccountsOverview>(overviewFor(c.req.param('userId') ?? '')));

user.get('/accounts/:accountId', (c) =>
  c.json<AccountDetail>(accountDetailFor(c.req.param('userId') ?? '', c.req.param('accountId'))));

user.post('/accounts', async (c) => {
  const body = await parseBody(c, createAccountSchema);
  return c.json<CreateAccountResponse>(createAccountFor(c.req.param('userId') ?? '', body), 201);
});

user.put('/accounts/:accountId', async (c) => {
  const body = await parseBody(c, updateAccountSchema);
  return c.json<UpdateAccountResponse>(updateAccountFor(c.req.param('userId') ?? '', c.req.param('accountId'), body));
});

user.get('/spending', (c) => c.json<SpendingResponse>(spendingFor(
  requireUser(c.req.param('userId') ?? '').id, parseMonths(c.req.query('months')),
)));

user.get('/understanding', async (c) => c.json<UnderstandingResponse>(await buildUnderstanding(c.req.param('userId') ?? '')));

user.get('/dashboard', async (c) => c.json<DashboardResponse>(await buildDashboard(c.req.param('userId') ?? '')));

user.get('/suggestions', (c) => c.json<SuggestionListResponse>(listSuggestions(c.req.param('userId') ?? '')));

user.post('/goal', async (c) => {
  const { text } = await parseBody(c, goalSchema);
  return c.json<SetGoalResponse>(await setGoalFromText(c.req.param('userId') ?? '', text));
});

user.get('/transactions', (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  const limit = Math.min(MAX_TX_LIMIT, Math.max(1, Number(c.req.query('limit') ?? 50) || 50));
  return c.json<TransactionListResponse>(listRecentTransactions(userId, limit));
});

user.post('/transactions', async (c) => {
  const body = await parseBody(c, createTransactionSchema);
  return c.json<CreateTransactionResponse>(createEntry(c.req.param('userId') ?? '', body), 201);
});

user.patch('/transactions/:transactionId', async (c) => {
  const body = await parseBody(c, updateTransactionSchema);
  return c.json<UpdateTransactionResponse>(updateEntry(c.req.param('userId') ?? '', c.req.param('transactionId'), body));
});

user.delete('/transactions/:transactionId', (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  if (!deleteTransaction(userId, c.req.param('transactionId'))) throw new HttpError(404, 'Transaction not found');
  logEvent(userId, 'entry_undone', {});
  return c.body(null, 204);
});

user.get('/quick-add', (c) => c.json<QuickAddResponse>(quickAddFor(c.req.param('userId') ?? '', c.req.query('at'))));

user.post('/parse-entry', async (c) => {
  const { text } = await parseBody(c, parseEntrySchema);
  return c.json<ParseEntryResponse>(await parseTextEntry(c.req.param('userId') ?? '', text));
});

user.post('/receipt', async (c) => {
  const body = await c.req.parseBody();
  const image = body['image'];
  if (!(image instanceof File)) throw new HttpError(400, 'Attach a photo in the "image" field');
  return c.json<ReceiptResponse>(await parseReceiptUpload(c.req.param('userId') ?? '', image));
});

user.post('/suggestions/:suggestionId/respond', async (c) => {
  const body = await parseBody(c, respondSuggestionSchema);
  return c.json<RespondSuggestionResponse>(respond(c.req.param('userId') ?? '', c.req.param('suggestionId'), body));
});

user.post('/suggestions/:suggestionId/undo', (c) =>
  c.json<UndoSuggestionResponse>(undo(c.req.param('userId') ?? '', c.req.param('suggestionId'))));

user.post('/afford', async (c) => {
  const body = await parseBody(c, affordSchema);
  return c.json<AffordApiResponse>(await afford(c.req.param('userId') ?? '', body));
});

user.get('/strategies', (c) => c.json<StrategyListResponse>(strategiesWithProgress(c.req.param('userId') ?? '')));

user.get('/strategies/:strategyId', (c) =>
  c.json<StrategyDetailResponse>(strategyDetailFor(c.req.param('userId') ?? '', c.req.param('strategyId'))));

user.post('/pulse/:pulseId/try', (c) =>
  c.json<TryPulseResponse>({ strategy: tryPulse(c.req.param('userId') ?? '', c.req.param('pulseId')) }, 201));

user.get('/scout', (c) => c.json<ScoutConversationResponse>(scoutConversation(c.req.param('userId') ?? '')));

user.post('/scout', async (c) => {
  const body = await parseBody(c, askScoutSchema);
  return c.json<AskScoutResponse>(await askScout(c.req.param('userId') ?? '', body.message, body.conversationId));
});

user.post('/scout/new', (c) => c.json<ScoutConversationResponse>(newScoutConversation(c.req.param('userId') ?? ''), 201));

user.get('/trends', async (c) => c.json<TrendsResponse>(await trendsFor(requireUser(c.req.param('userId') ?? '').id)));

// --- Goal plans ---------------------------------------------------------------------

user.post('/plans/draft', async (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  const body = await parseBody(c, planDraftSchema);
  return c.json<PlanDraftResponse>(await draftTurn(userId, body.message, body.draftId));
});

user.post('/plans/draft/:draftId/accept', async (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  const body = await parseBody(c, acceptPlanSchema);
  return c.json<GoalPlanView>(await acceptDraft(userId, c.req.param('draftId'), body.optionId), 201);
});

user.get('/goals', (c) => c.json<GoalListResponse>(listGoals(requireUser(c.req.param('userId') ?? '').id)));

user.get('/goals/:goalId/plan', async (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  return c.json<GoalPlanView>(await goalPlan(userId, c.req.param('goalId')));
});

user.post('/goals/:goalId/close', async (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  const body = await parseBody(c, closeGoalSchema);
  return c.json<GoalPlanView>(await closeGoal(userId, c.req.param('goalId'), body));
});

// A surprise landed: apply one re-plan option (use buffer / push date / trim / lower target / raise monthly).
user.post('/goals/:goalId/replan', async (c) => {
  const userId = requireUser(c.req.param('userId') ?? '').id;
  const body = await parseBody(c, replanSchema);
  return c.json<GoalPlanView>(await replanGoal(userId, c.req.param('goalId'), body));
});

// --- Recurring money ------------------------------------------------------------------

user.get('/recurring', (c) => c.json<RecurringListResponse>(recurringFor(c.req.param('userId') ?? '')));

user.post('/recurring', async (c) => {
  const body = await parseBody(c, createRecurringSchema);
  return c.json<RecurringItem>(createRecurring(c.req.param('userId') ?? '', body), 201);
});

user.post('/recurring/candidates/:key/dismiss', (c) => {
  const key = c.req.param('key');
  if (!/^[a-z0-9_-]{1,120}$/.test(key)) throw new HttpError(400, 'Invalid candidate key');
  dismissRecurringCandidate(c.req.param('userId') ?? '', key);
  return c.body(null, 204);
});

user.patch('/recurring/:itemId', async (c) => {
  const body = await parseBody(c, updateRecurringSchema);
  return c.json<RecurringItem>(patchRecurring(c.req.param('userId') ?? '', c.req.param('itemId'), body));
});

user.delete('/recurring/:itemId', (c) => {
  removeRecurring(c.req.param('userId') ?? '', c.req.param('itemId'));
  return c.body(null, 204);
});

user.get('/upcoming', (c) => c.json<UpcomingResponse>(upcomingFor(c.req.param('userId') ?? '', parseDays(c.req.query('days')))));

function dueDateParam(raw: string): string {
  if (!isoDateParam.safeParse(raw).success) throw new HttpError(400, 'dueDate: expected YYYY-MM-DD');
  return raw;
}

user.post('/upcoming/:itemId/:dueDate/confirm', async (c) => {
  const body = await parseOptionalBody(c, confirmOccurrenceSchema);
  return c.json<Occurrence>(confirmOccurrence(c.req.param('userId') ?? '', c.req.param('itemId'), dueDateParam(c.req.param('dueDate')), body));
});

user.post('/upcoming/:itemId/:dueDate/skip', (c) =>
  c.json<Occurrence>(skipOccurrence(c.req.param('userId') ?? '', c.req.param('itemId'), dueDateParam(c.req.param('dueDate')))));

// --- Account moves --------------------------------------------------------------------

user.get('/moves', (c) => {
  const raw = c.req.query('status');
  const status = parseMoveStatus(raw);
  if (raw && status === null) throw new HttpError(400, 'status: expected planned, done or cancelled');
  return c.json<AccountMove[]>(movesFor(c.req.param('userId') ?? '', status));
});

user.post('/moves', async (c) => {
  const body = await parseBody(c, createMoveSchema);
  return c.json<MoveResponse>(createMove(c.req.param('userId') ?? '', body), 201);
});

user.post('/moves/:moveId/done', async (c) => {
  const body = await parseOptionalBody(c, completeMoveSchema);
  return c.json<MoveResponse>(markMoveDone(c.req.param('userId') ?? '', c.req.param('moveId'), body));
});

user.post('/moves/:moveId/cancel', (c) =>
  c.json<AccountMove>(cancelMove(c.req.param('userId') ?? '', c.req.param('moveId'))));

api.route('/users/:userId', user);
