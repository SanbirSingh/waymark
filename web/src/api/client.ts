import type {
  AccountListResponse, AffordApiRequest, AffordApiResponse, CreateTransactionRequest,
  CreateTransactionResponse, DashboardResponse, EconomyResponse, OnboardingAnswers,
  OnboardingResponse, ProfileResponse, UpdateProfileRequest, UpdateAccountRequest, UpdateAccountResponse, CreateAccountRequest, CreateAccountResponse, UpdateTransactionRequest, UpdateTransactionResponse, SpendingResponse, UndoSuggestionResponse, ParseEntryRequest, ParseEntryResponse, QuickAddResponse,
  ReceiptResponse, RespondSuggestionRequest, RespondSuggestionResponse, SetGoalRequest,
  SetGoalResponse, StrategyListResponse, TransactionListResponse, TryPulseResponse,
  UnderstandingResponse, UserListResponse, SuggestionView, ApiError as ApiErrorBody,
} from '@shared/api';
import type { PulseCardListResponse } from '@shared/pulse';
import type { PulseDetailResponse, StrategyDetailResponse, TrendsResponse } from '@shared/insights';
import type { AccountDetail, AccountMove, AccountsOverview, CompleteMoveRequest, CreateMoveRequest } from '@shared/accounts';
import type { AcceptPlanRequest, CloseGoalRequest, GoalListResponse, GoalPlanView, PlanDraftRequest, PlanDraftResponse } from '@shared/plans';

/** TODO(shared/api.ts): replace with SuggestionListResponse once the backend type lands. */
export type SuggestionListResponse = SuggestionView[];

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export type HttpMethod = 'GET' | 'POST' | 'DELETE' | 'PATCH' | 'PUT';
export type RequestBody = object | FormData | undefined;

const MOCK_KEY = 'waymark.mock';

export function isMockEnabled(): boolean {
  if (import.meta.env.VITE_MOCK === '1') return true;
  try {
    if (new URLSearchParams(window.location.search).get('mock') === '1') {
      sessionStorage.setItem(MOCK_KEY, '1');
      return true;
    }
    return sessionStorage.getItem(MOCK_KEY) === '1';
  } catch {
    return new URLSearchParams(window.location.search).get('mock') === '1';
  }
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return typeof value === 'object' && value !== null && 'error' in value && typeof (value as { error: unknown }).error === 'string';
}

async function http<T>(method: HttpMethod, path: string, body?: RequestBody): Promise<T> {
  if (isMockEnabled()) {
    // Mocks only replace the network. They are loaded lazily so they never ship in the normal path.
    const mocks = await import('./mocks');
    return mocks.mockRequest<T>(method, path, body);
  }
  const init: RequestInit = { method };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError('Can’t reach the server. Check your connection and try again.', 0);
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch((): unknown => null);
  if (!res.ok) {
    throw new ApiError(isErrorBody(data) ? data.error : `Something went wrong (${res.status}).`, res.status);
  }
  return data as T;
}

const u = (id: string): string => `/users/${encodeURIComponent(id)}`;

export const api = {
  listUsers: (): Promise<UserListResponse> => http('GET', '/users'),
  submitOnboarding: (answers: OnboardingAnswers): Promise<OnboardingResponse> => http('POST', '/onboarding', answers),
  getUnderstanding: (id: string): Promise<UnderstandingResponse> => http('GET', `${u(id)}/understanding`),
  getDashboard: (id: string): Promise<DashboardResponse> => http('GET', `${u(id)}/dashboard`),
  listTransactions: (id: string, limit = 50): Promise<TransactionListResponse> => http('GET', `${u(id)}/transactions?limit=${limit}`),
  createTransaction: (id: string, req: CreateTransactionRequest): Promise<CreateTransactionResponse> => http('POST', `${u(id)}/transactions`, req),
  parseEntry: (id: string, req: ParseEntryRequest): Promise<ParseEntryResponse> => http('POST', `${u(id)}/parse-entry`, req),
  getQuickAdd: (id: string, at?: string): Promise<QuickAddResponse> => http('GET', `${u(id)}/quick-add${at ? `?at=${encodeURIComponent(at)}` : ''}`),
  listSuggestions: (id: string): Promise<SuggestionListResponse> => http('GET', `${u(id)}/suggestions`),
  getStrategy: (id: string, strategyId: string): Promise<StrategyDetailResponse> => http('GET', `${u(id)}/strategies/${encodeURIComponent(strategyId)}`),
  getPulseDetail: (pulseId: string, userId: string): Promise<PulseDetailResponse> => http('GET', `/pulse/${encodeURIComponent(pulseId)}?userId=${encodeURIComponent(userId)}`),
  deleteTransaction: (id: string, transactionId: string): Promise<void> => http('DELETE', `${u(id)}/transactions/${encodeURIComponent(transactionId)}`),
  undoSuggestion: (id: string, suggestionId: string): Promise<UndoSuggestionResponse> =>
    http('POST', `${u(id)}/suggestions/${encodeURIComponent(suggestionId)}/undo`),
  updateProfile: (id: string, req: UpdateProfileRequest): Promise<ProfileResponse> => http('PATCH', `${u(id)}/profile`, req),
  updateAccount: (id: string, accountId: string, req: UpdateAccountRequest): Promise<UpdateAccountResponse> => http('PUT', `${u(id)}/accounts/${encodeURIComponent(accountId)}`, req),
  createAccount: (id: string, req: CreateAccountRequest): Promise<CreateAccountResponse> => http('POST', `${u(id)}/accounts`, req),
  updateTransaction: (id: string, transactionId: string, req: UpdateTransactionRequest): Promise<UpdateTransactionResponse> => http('PATCH', `${u(id)}/transactions/${encodeURIComponent(transactionId)}`, req),
  getSpending: (id: string, months = 3): Promise<SpendingResponse> => http('GET', `${u(id)}/spending?months=${months}`),
  planDraft: (id: string, req: PlanDraftRequest): Promise<PlanDraftResponse> => http('POST', `${u(id)}/plans/draft`, req),
  acceptPlan: (id: string, draftId: string, req: AcceptPlanRequest): Promise<GoalPlanView> => http('POST', `${u(id)}/plans/draft/${encodeURIComponent(draftId)}/accept`, req),
  listGoals: (id: string): Promise<GoalListResponse> => http('GET', `${u(id)}/goals`),
  getGoalPlan: (id: string, goalId: string): Promise<GoalPlanView> => http('GET', `${u(id)}/goals/${encodeURIComponent(goalId)}/plan`),
  replanGoal: (id: string, goalId: string, req: { optionId: string }): Promise<GoalPlanView> => http('POST', `${u(id)}/goals/${encodeURIComponent(goalId)}/replan`, req),
  closeGoal: (id: string, goalId: string, req: CloseGoalRequest): Promise<unknown> => http('POST', `${u(id)}/goals/${encodeURIComponent(goalId)}/close`, req),
  getTrends: (id: string): Promise<TrendsResponse> => http('GET', `${u(id)}/trends`),
  getAccountsOverview: (id: string): Promise<AccountsOverview> => http('GET', `${u(id)}/accounts/overview`),
  getAccountDetail: (id: string, accountId: string): Promise<AccountDetail> => http('GET', `${u(id)}/accounts/${encodeURIComponent(accountId)}`),
  createMove: (id: string, req: CreateMoveRequest): Promise<AccountMove> => http('POST', `${u(id)}/moves`, req),
  completeMove: (id: string, moveId: string, req: CompleteMoveRequest): Promise<AccountMove> => http('POST', `${u(id)}/moves/${encodeURIComponent(moveId)}/done`, req),
  cancelMove: (id: string, moveId: string): Promise<AccountMove> => http('POST', `${u(id)}/moves/${encodeURIComponent(moveId)}/cancel`),
  getProfile: (id: string): Promise<ProfileResponse> => http('GET', `${u(id)}/profile`),
  respondSuggestion: (id: string, suggestionId: string, req: RespondSuggestionRequest): Promise<RespondSuggestionResponse> =>
    http('POST', `${u(id)}/suggestions/${encodeURIComponent(suggestionId)}/respond`, req),
  afford: (id: string, req: AffordApiRequest): Promise<AffordApiResponse> => http('POST', `${u(id)}/afford`, req),
  listStrategies: (id: string): Promise<StrategyListResponse> => http('GET', `${u(id)}/strategies`),
  getPulse: (userId: string): Promise<PulseCardListResponse> => http('GET', `/pulse?userId=${encodeURIComponent(userId)}`),
  tryPulse: (id: string, pulseId: string): Promise<TryPulseResponse> => http('POST', `${u(id)}/pulse/${encodeURIComponent(pulseId)}/try`),
  getEconomy: (): Promise<EconomyResponse> => http('GET', '/economy'),
  listAccounts: (id: string): Promise<AccountListResponse> => http('GET', `${u(id)}/accounts`),
  setGoal: (id: string, req: SetGoalRequest): Promise<SetGoalResponse> => http('POST', `${u(id)}/goal`, req),
  uploadReceipt: (id: string, file: File): Promise<ReceiptResponse> => {
    const form = new FormData();
    form.append('image', file);
    return http('POST', `${u(id)}/receipt`, form);
  },
};
