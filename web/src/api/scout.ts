import type { RespondSuggestionRequest, RespondSuggestionResponse, ApiError as ApiErrorBody } from '@shared/api';
import type { AskScoutRequest, AskScoutResponse, ScoutConversationResponse } from '@shared/scout';
import { api, ApiError, isMockEnabled } from './client';

// client.ts keeps its request helper private, so this mirrors it for the three Scout endpoints.
// Mock mode swaps only the network; the mocks load lazily and never ship in the normal path.

function isErrorBody(value: unknown): value is ApiErrorBody {
  return typeof value === 'object' && value !== null && 'error' in value && typeof (value as { error: unknown }).error === 'string';
}

async function scoutHttp<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Can’t reach the server. Check your connection and try again.', 0);
  }
  const data: unknown = await res.json().catch((): unknown => null);
  if (!res.ok) throw new ApiError(isErrorBody(data) ? data.error : `Something went wrong (${res.status}).`, res.status);
  return data as T;
}

const base = (userId: string): string => `/users/${encodeURIComponent(userId)}/scout`;

export async function getScout(userId: string): Promise<ScoutConversationResponse> {
  if (isMockEnabled()) return (await import('./scoutMocks')).mockGetScout(userId);
  return scoutHttp<ScoutConversationResponse>('GET', base(userId));
}

export async function askScout(userId: string, req: AskScoutRequest): Promise<AskScoutResponse> {
  if (isMockEnabled()) return (await import('./scoutMocks')).mockAskScout(userId, req);
  return scoutHttp<AskScoutResponse>('POST', base(userId), req);
}

export async function newScoutChat(userId: string): Promise<ScoutConversationResponse> {
  if (isMockEnabled()) return (await import('./scoutMocks')).mockNewScoutChat(userId);
  return scoutHttp<ScoutConversationResponse>('POST', `${base(userId)}/new`, {});
}

/** Suggestion Yes/No/Later from inside a Scout answer; same endpoint as Home. */
export async function respondToScoutSuggestion(userId: string, suggestionId: string, req: RespondSuggestionRequest): Promise<RespondSuggestionResponse> {
  if (isMockEnabled()) {
    const mocks = await import('./scoutMocks');
    const handled = await mocks.mockRespondSuggestion(suggestionId, req);
    if (handled) return handled;
  }
  return api.respondSuggestion(userId, suggestionId, req);
}
