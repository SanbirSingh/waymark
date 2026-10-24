import type { RespondSuggestionRequest, RespondSuggestionResponse } from '@shared/api';
import type { AskScoutRequest, AskScoutResponse, ScoutBlock, ScoutConversationResponse, ScoutMessage } from '@shared/scout';
import * as fx from '../dev/fixtures';
import { ApiError } from './client';

// Mock Scout. Dev triggers: a question containing "fail" errors once; "slow" takes 25 s (to see the thinking row).

const STARTERS: string[] = ['Where did my money go last month?', 'Can I afford a $1,200 laptop?', 'Am I on track for my goal?', 'What is cutting into my cushion?'];
const MOCK_SUGGESTION_PREFIX = 's';

interface Conversation { id: string; messages: ScoutMessage[] }
const conversations = new Map<string, Conversation>();
let counter = 0;
let failedOnce = false;

const wait = (ms: number): Promise<void> => new Promise((r) => { window.setTimeout(r, ms); });
const nextId = (p: string): string => `${p}-${++counter}`;

function conv(userId: string): Conversation {
  let c = conversations.get(userId);
  if (!c) { c = { id: nextId('conv'), messages: [] }; conversations.set(userId, c); }
  return c;
}

interface Canned { text: string; blocks: ScoutBlock[]; followUps: string[] }

function pick(q: string): Canned {
  const s = q.toLowerCase();
  if (/afford|buy|laptop/.test(s)) {
    return { text: 'A $1,200 laptop would dip into your cushion. Waiting two months makes it comfortable.', blocks: [fx.afford], followUps: ['What if I save for it first?', 'Show my cushion over time'] };
  }
  if (/goal|track/.test(s)) {
    return { text: 'You are behind pace on your goal, but a small bump closes most of the gap.', blocks: [fx.goalProgress, fx.suggestion], followUps: ['Where can I find $780 a month?', 'Compare two ways to save'] };
  }
  if (/cushion|save|safety|cutting/.test(s)) {
    return { text: 'Putting $150 a month aside gets you past $1,000 in about seven months.', blocks: [fx.projectionBlock, fx.cashflow], followUps: ['Compare two ways to get there', 'How much is left over each month?'] };
  }
  if (/price|inflation|cost of/.test(s)) {
    return { text: 'Restaurant prices rose 3.1%, yet your delivery spend grew much faster.', blocks: [fx.economy, fx.categoryTrend], followUps: ['Show my delivery orders'] };
  }
  return {
    text: 'Food was your biggest flexible cost last month, and delivery drove most of the rise.',
    blocks: [fx.spendingBreakdown, fx.transactions],
    followUps: ['Why did delivery go up?', 'Cap delivery at $400', 'Show cashflow for 6 months'],
  };
}

export async function mockGetScout(userId: string): Promise<ScoutConversationResponse> {
  await wait(250);
  const c = conv(userId);
  return { conversationId: c.messages.length ? c.id : null, messages: structuredClone(c.messages), starters: STARTERS };
}

export async function mockAskScout(userId: string, req: AskScoutRequest): Promise<AskScoutResponse> {
  const q = req.message.trim();
  await wait(/slow/i.test(q) ? 25000 : 2200);
  if (/fail/i.test(q) && !failedOnce) { failedOnce = true; throw new ApiError('Scout lost its train of thought. Try that again.', 502); }
  const c = conv(userId);
  const now = new Date().toISOString();
  const question: ScoutMessage = { id: nextId('m'), role: 'user', text: q, blocks: [], followUps: [], source: null, createdAt: now };
  const canned = pick(q);
  const answer: ScoutMessage = { id: nextId('m'), role: 'scout', text: canned.text, blocks: structuredClone(canned.blocks), followUps: canned.followUps, source: 'fallback', createdAt: now };
  c.messages.push(question, answer);
  return { conversationId: c.id, question, answer };
}

export async function mockNewScoutChat(userId: string): Promise<ScoutConversationResponse> {
  await wait(200);
  conversations.delete(userId);
  return { conversationId: null, messages: [], starters: STARTERS };
}

/** Handles only the fixture suggestion; real ids fall through to client.ts mocks. */
export async function mockRespondSuggestion(suggestionId: string, req: RespondSuggestionRequest): Promise<RespondSuggestionResponse | null> {
  if (suggestionId !== fx.suggestion.suggestion.id || !suggestionId.startsWith(MOCK_SUGGESTION_PREFIX)) return null;
  await wait(300);
  return { suggestion: { ...fx.suggestion.suggestion, status: req.status }, createdStrategy: null };
}
