import { CATEGORIES } from '../../shared/categories.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { Features, Goal, GoalKind, LearnTopic, Strategy, StrategyTemplateId, Struggle, SuggestionAction, SuggestionDraft, TxCategory } from '../../shared/types.ts';
import type { EngineInput, SuggestionHistoryItem } from './types.ts';
import { addDays, daysBetween, localDate } from './dates.ts';
import { monthlySurplus } from './features.ts';
import { INCOME_SHARE_TRIGGER } from './rules/helpers.ts';
import { RULES } from './rules/index.ts';
import { trendForCategory, trendForGroup } from './trends.ts';

export const MAX_SUGGESTIONS = 3;
const NO_COOLDOWN_DAYS = 60;
const YES_COOLDOWN_DAYS = 180;
/** "Later" without an explicit snooze date hides the suggestion for a week. */
const DEFAULT_SNOOZE_DAYS = 7;
const STRUGGLE_BOOST = 15;
const GOAL_BOOST = 20;
/**
 * Learning about new accounts (TFSA, FHSA, RRSP, investing) is pushed down while spending exceeds
 * income or high-interest debt exists: fixing cash flow and debt comes first.
 */
const NEW_ACCOUNT_TOPICS: readonly LearnTopic[] = ['tfsa', 'fhsa', 'rrsp', 'investing_basics'];
const BASICS_FIRST_PENALTY = 40;

const STRUGGLE_RULES: Record<Struggle, string[]> = {
  dont_know_where_it_goes: ['split_50_30_20', 'subscriptions_review', 'category_cap_food'],
  overspend_food: ['category_cap_food'],
  irregular_income: ['irregular_income_buffer'],
  debt_stuck: ['high_interest_debt_avalanche', 'car_loan_payoff'],
  dont_know_next_step: ['starter_buffer', 'emergency_fund', 'tfsa_room_education'],
  saving_feels_impossible: ['round_up_savings', 'pay_yourself_first', 'negative_cash_flow'],
};

const GOAL_RULES: Record<GoalKind, string[]> = {
  emergency_fund: ['starter_buffer', 'emergency_fund', 'irregular_income_buffer', 'unemployment_cushion'],
  save_for_home: ['fhsa_first_home', 'pay_yourself_first'],
  pay_off_debt: ['high_interest_debt_avalanche', 'car_loan_payoff'],
  cut_spending: ['category_cap_food', 'split_50_30_20', 'subscriptions_review', 'negative_cash_flow'],
  big_purchase: ['pay_yourself_first', 'idle_chequing'],
  start_investing: ['investing_education', 'idle_chequing', 'tfsa_room_education', 'rrsp_education'],
  get_organized: ['split_50_30_20', 'subscriptions_review', 'idle_chequing'],
};

/** High-risk ideas only for users who opted out of "safety first", with no high-interest debt and a full cushion. */
export function riskAllowed(draft: SuggestionDraft, input: EngineInput, features: Features): boolean {
  if (draft.riskTag !== 'high') return true;
  return input.profile.riskComfort !== 'safety_first'
    && features.highInterestDebt === 0
    && features.cushionMonths >= features.emergencyTargetMonths;
}

function blocks(item: SuggestionHistoryItem, today: string): boolean {
  if (item.status === 'pending' || item.respondedAt === null) return false;
  // Stored timestamps are UTC; `today` is the user's local date, so compare local dates.
  const respondedDay = localDate(item.respondedAt);
  const age = daysBetween(respondedDay, today);
  if (item.status === 'no') return age < NO_COOLDOWN_DAYS;
  if (item.status === 'yes') return age < YES_COOLDOWN_DAYS;
  const until = item.snoozeUntil ? localDate(item.snoozeUntil) : addDays(respondedDay, DEFAULT_SNOOZE_DAYS);
  return today < until;
}

export function blockedByHistory(ruleId: string, history: SuggestionHistoryItem[], today: string): boolean {
  return history.some((h) => h.ruleId === ruleId && blocks(h, today));
}

function basicsFirstPenalty(draft: SuggestionDraft, features: Features): number {
  const isAccountEducation = draft.action.kind === 'learn' && NEW_ACCOUNT_TOPICS.includes(draft.action.topic);
  const basicsPending = monthlySurplus(features) < 0 || features.highInterestDebt > 0;
  return isAccountEducation && basicsPending ? BASICS_FIRST_PENALTY : 0;
}

function boost(draft: SuggestionDraft, input: EngineInput): number {
  let extra = 0;
  for (const s of input.profile.struggles) if (STRUGGLE_RULES[s].includes(draft.ruleId)) extra += STRUGGLE_BOOST;
  const goalKinds = new Set(input.goals.filter((g) => g.status === 'active').map((g) => g.kind));
  for (const kind of goalKinds) if (GOAL_RULES[kind].includes(draft.ruleId)) extra += GOAL_BOOST;
  return extra;
}

/** Two suggestions with the same action (e.g. two caps on the same category) are duplicates. */
function actionKey(action: SuggestionAction): string {
  switch (action.kind) {
    case 'create_strategy': return `strategy:${action.template}:${action.category ?? ''}`;
    case 'learn': return `learn:${action.topic}`;
    case 'review': return `review:${action.what}`;
    case 'move_money': return `move:${action.toAccountId}:${action.repeat ?? 'once'}`;
  }
}

function byPriority(a: SuggestionDraft, b: SuggestionDraft): number {
  return b.priority - a.priority || a.ruleId.localeCompare(b.ruleId);
}

// ---------------------------------------------------------------------------
// Evidence: suggestions cite a detected trend, and spending cuts need one (or an income-share trigger)
// ---------------------------------------------------------------------------

/**
 * Cash-flow and cushion rules cite the aggregate trend that motivates them. idle_chequing cites none:
 * no detected series describes chequing balances.
 */
const RULE_SIGNAL: Readonly<Record<string, string>> = {
  negative_cash_flow: 'left_over',
  pay_yourself_first: 'left_over',
  round_up_savings: 'left_over',
  starter_buffer: 'cushion',
  emergency_fund: 'cushion',
  irregular_income_buffer: 'cushion',
  unemployment_cushion: 'cushion',
};

/** The category a suggestion is about: a capped/strategy category, or the reviewed subscriptions. */
function subjectCategory(action: SuggestionAction): TxCategory | null {
  if (action.kind === 'create_strategy') return action.category ?? null;
  if (action.kind === 'review' && action.what === 'subscriptions') return 'subscriptions';
  return null;
}

/**
 * The trend a suggestion cites: its category's own trend, else that category's group trend, else the
 * rule's aggregate signal (left over / cushion). Null when nothing was detected.
 */
export function evidenceFor(d: SuggestionDraft, signals: TrendSignal[]): TrendSignal | null {
  const category = subjectCategory(d.action);
  const byCategory = category
    ? trendForCategory(signals, category) ?? trendForGroup(signals, CATEGORIES[category].group)
    : null;
  const ruleSignal = RULE_SIGNAL[d.ruleId];
  return byCategory ?? (ruleSignal ? signals.find((s) => s.id === ruleSignal) ?? null : null);
}

/** A real move the wrong way (spending up, left over / cushion down); flat and good-direction moves are not. */
export function isAdverse(signal: TrendSignal | null): boolean {
  return signal !== null && signal.direction !== 'flat' && signal.direction !== signal.goodDirection;
}

/** Spending-cut suggestions: every 'category_cap' strategy, whichever rule produced it. */
export function isSpendingCut(d: SuggestionDraft): boolean {
  return d.action.kind === 'create_strategy' && d.action.template === 'category_cap';
}

/**
 * The "not out of thin air" gate. A spending cut is kept only when its evidence shows a non-flat move
 * in the bad direction, or when the rule's own share-of-income threshold was met (the boolean
 * `incomeShareTrigger` fact: eating out > 8% of income, wants > 40%, spending above income).
 * Everything else passes.
 */
export function capJustified(d: SuggestionDraft, evidence: TrendSignal | null): boolean {
  if (!isSpendingCut(d)) return true;
  return isAdverse(evidence) || d.facts[INCOME_SHARE_TRIGGER] === true;
}

/** Attaches evidence and applies the gate; null = drop the draft. */
export function withEvidence(d: SuggestionDraft, signals: TrendSignal[]): SuggestionDraft | null {
  const evidence = evidenceFor(d, signals);
  return capJustified(d, evidence) ? { ...d, evidence } : null;
}

// ---------------------------------------------------------------------------
// No duplicates of what the user is already doing
// ---------------------------------------------------------------------------

/** Savings templates that all build the safety cushion: one active one is enough. */
const CUSHION_TEMPLATES: readonly StrategyTemplateId[] = ['starter_buffer', 'auto_transfer_payday'];

/**
 * What a strategy "is" for duplicate checks: a cap per category, the cushion as one family (a payday
 * transfer linked to a non-emergency goal saves for that goal, not the cushion), else template + category.
 */
export function strategyKey(template: StrategyTemplateId, category: TxCategory | null, goal: Goal | null = null): string {
  if (template === 'category_cap') return `cap:${category ?? ''}`;
  if (CUSHION_TEMPLATES.includes(template) && (goal === null || goal.kind === 'emergency_fund')) return 'cushion';
  return `${template}:${category ?? ''}`;
}

/** Keys of the user's ACTIVE strategies. */
export function activeStrategyKeys(input: EngineInput): Set<string> {
  const goals = new Map(input.goals.map((g) => [g.id, g]));
  return new Set((input.strategies ?? [])
    .filter((s: Strategy) => s.status === 'active')
    .map((s) => strategyKey(s.template, s.category, s.goalId ? goals.get(s.goalId) ?? null : null)));
}

/** True when the suggestion would start something the user already has running. */
export function duplicatesActive(d: SuggestionDraft, active: Set<string>): boolean {
  return d.action.kind === 'create_strategy' && active.has(strategyKey(d.action.template, d.action.category ?? null));
}

/**
 * Top suggestions (≤ 3). `signals` are detectTrends(input, features) for the same input: callers
 * must pass them (an empty list would silently drop every trend-backed spending cut).
 */
export function recommend(
  input: EngineInput, features: Features, history: SuggestionHistoryItem[], signals: TrendSignal[],
): SuggestionDraft[] {
  const drafts: SuggestionDraft[] = [];
  const active = activeStrategyKeys(input);
  for (const rule of RULES) {
    const raw = rule.evaluate({ input, features, signals });
    if (!raw || !riskAllowed(raw, input, features) || blockedByHistory(raw.ruleId, history, input.today)) continue;
    if (duplicatesActive(raw, active)) continue;
    const d = withEvidence(raw, signals);
    if (!d) continue;
    drafts.push({ ...d, priority: d.priority + boost(d, input) - basicsFirstPenalty(d, features) });
  }
  drafts.sort(byPriority);
  const seen = new Set<string>();
  const out: SuggestionDraft[] = [];
  for (const d of drafts) {
    const key = actionKey(d.action);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
    if (out.length === MAX_SUGGESTIONS) break;
  }
  return out;
}

/** Every rule that fires for this user, before history/risk filtering (for debugging and tests). */
export function evaluateAll(input: EngineInput, features: Features): SuggestionDraft[] {
  return RULES.map((r) => r.evaluate({ input, features })).filter((d): d is SuggestionDraft => d !== null).sort(byPriority);
}
