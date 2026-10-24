// SQLite schema (Drizzle). Kept portable to Postgres: text ids, ISO date strings, JSON as text.
// Money columns are REAL dollars (MVP simplification; switch to integer cents before real money moves).

import { sqliteTable, text, integer, real, index, check, uniqueIndex, primaryKey } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import type {
  AccountType, GoalKind, Housing, NoReason, NudgeStyle, PayPattern, Province, RiskComfort,
  RiskTag, StrategyStatus, StrategyTemplateId, Struggle, SuggestionAction, SuggestionStatus,
  TxCategory, TxSource, AgeBand, WidgetSpec, WhyBreakdown, TrackStatus,
} from '../../shared/types.ts';
import type { ScoutBlock } from '../../shared/scout.ts';
import type { PlanConstraints, PlanDraftMessage, PlanGoalDraft, PlanOption, PlanReview, ReplanOption, SurpriseEvent } from '../../shared/plans.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { RecurringFrequency } from '../../shared/recurring.ts';
import type { AccountMove } from '../../shared/accounts.ts';
import type { PulseConditions } from '../../shared/pulse.ts';

type StoredText = { text: string; source: 'ai' | 'fallback' | 'cache' };

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  displayName: text('display_name').notNull(),
  age: integer('age').notNull(),
  province: text('province').$type<Province>().notNull(),
  housing: text('housing').$type<Housing>().notNull(),
  dependents: integer('dependents').notNull().default(0),
  monthlyTakeHome: real('monthly_take_home').notNull(),
  payPattern: text('pay_pattern').$type<PayPattern>().notNull(),
  monthlyEssentials: real('monthly_essentials').notNull(),
  riskComfort: text('risk_comfort').$type<RiskComfort>().notNull(),
  nudgeStyle: text('nudge_style').$type<NudgeStyle>().notNull(),
  peerComparisonOptIn: integer('peer_opt_in', { mode: 'boolean' }).notNull().default(false),
  struggles: text('struggles', { mode: 'json' }).$type<Struggle[]>().notNull().default([]),
  goalText: text('goal_text').notNull().default(''),
  isDemo: integer('is_demo', { mode: 'boolean' }).notNull().default(false),
  personaKey: text('persona_key'),
  tagline: text('tagline'),
  /**
   * Self-reported home value (owners). Null = unknown: net worth then leaves out the home AND the mortgage.
   * No CHECK on purpose: adding one makes drizzle-kit rebuild users (with a broken copy statement);
   * ≥ 0 is enforced by the zod schema.
   */
  homeValue: real('home_value'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  check('users_age_chk', sql`${t.age} BETWEEN 18 AND 120`),
  check('users_dependents_chk', sql`${t.dependents} >= 0`),
  check('users_money_chk', sql`${t.monthlyTakeHome} >= 0 AND ${t.monthlyEssentials} >= 0`),
]);

export const accounts = sqliteTable('accounts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').$type<AccountType>().notNull(),
  name: text('name').notNull(),
  balance: real('balance').notNull(),
  interestRate: real('interest_rate'),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('accounts_user_idx').on(t.userId),
  check('accounts_balance_chk', sql`${t.balance} >= 0`),
  check('accounts_rate_chk', sql`${t.interestRate} IS NULL OR ${t.interestRate} BETWEEN 0 AND 100`),
]);

export const balanceSnapshots = sqliteTable('balance_snapshots', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  balance: real('balance').notNull(),
  takenAt: text('taken_at').notNull(),
}, (t) => [index('snapshots_account_idx').on(t.accountId)]);

export const transactions = sqliteTable('transactions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: text('date').notNull(),
  amount: real('amount').notNull(),
  direction: text('direction').$type<'in' | 'out'>().notNull(),
  merchant: text('merchant').notNull(),
  category: text('category').$type<TxCategory>().notNull(),
  /** Which account a loan_payment / mortgage / transfer went to. Kept (nulled) if the account is deleted. */
  accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  /** Local time of day 'HH:MM' (24h) when known; drives time-of-day quick-add suggestions. */
  time: text('time'),
  source: text('source').$type<TxSource>().notNull(),
  note: text('note'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('tx_user_date_idx').on(t.userId, t.date),
  index('tx_account_idx').on(t.accountId),
  check('tx_amount_chk', sql`${t.amount} > 0`),
  check('tx_direction_chk', sql`${t.direction} IN ('in', 'out')`),
  check('tx_date_chk', sql`${t.date} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`),
  check('tx_time_chk', sql`${t.time} IS NULL OR ${t.time} GLOB '[0-2][0-9]:[0-5][0-9]'`),
]);

/** Learned from corrections: this merchant (normalised key) → this category (and loan account). */
export const merchantRules = sqliteTable('merchant_rules', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  merchantKey: text('merchant_key').notNull(),
  category: text('category').$type<TxCategory>().notNull(),
  accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  hitCount: integer('hit_count').notNull().default(1),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  uniqueIndex('merchant_rules_user_key_uq').on(t.userId, t.merchantKey),
  check('merchant_rules_hits_chk', sql`${t.hitCount} >= 1`),
]);

/** User-pinned quick-add buttons (optional). Learned buttons are computed from transactions, not stored. */
export const quickAddButtons = sqliteTable('quick_add_buttons', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  amount: real('amount').notNull(),
  category: text('category').$type<TxCategory>().notNull(),
  merchant: text('merchant').notNull(),
  sort: integer('sort').notNull().default(0),
}, (t) => [
  index('quick_add_user_idx').on(t.userId),
  check('quick_add_amount_chk', sql`${t.amount} > 0`),
]);

export const goals = sqliteTable('goals', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<GoalKind>().notNull(),
  label: text('label').notNull(),
  targetAmount: real('target_amount'),
  targetDate: text('target_date'),
  sourceText: text('source_text'),
  status: text('status').$type<'active' | 'done' | 'dropped'>().notNull().default('active'),
  /** Goal plans: amount already counted toward the goal when the plan started (null = not a plan goal). */
  startAmount: real('start_amount'),
  /** Goal plans: money toward the goal per month that the accepted option promised (null = not a plan goal). */
  planMonthly: real('plan_monthly'),
  /**
   * Goal plans: surprise buffer set aside each month INSIDE the plan's monthly amount (null = none / older plans).
   * No CHECK on purpose (adding one makes drizzle-kit rebuild goals); ≥ 0 is enforced by the engine.
   */
  bufferMonthly: real('buffer_monthly'),
  createdAt: text('created_at').notNull(),
}, (t) => [index('goals_user_idx').on(t.userId, t.status)]);

/** Registry of rule versions (rule logic lives in code: server/engine/rules). Sources stay internal. */
export const rulesRegistry = sqliteTable('rules_registry', {
  id: text('id').notNull(),
  version: integer('version').notNull(),
  title: text('title').notNull(),
  usedFor: text('used_for').notNull(),
  internalSource: text('internal_source').notNull(),
  phase: text('phase').$type<'mvp' | 'later'>().notNull(),
  reviewedAt: text('reviewed_at').notNull(),
  nextReview: text('next_review').notNull(),
}, (t) => [uniqueIndex('rules_registry_id_version_uq').on(t.id, t.version)]);

export const suggestions = sqliteTable('suggestions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ruleId: text('rule_id').notNull(),
  ruleVersion: integer('rule_version').notNull(),
  title: text('title').notNull(),
  reason: text('reason').notNull(),
  riskTag: text('risk_tag').$type<RiskTag>().notNull(),
  action: text('action', { mode: 'json' }).$type<SuggestionAction>().notNull(),
  facts: text('facts', { mode: 'json' }).$type<Record<string, number | string | boolean>>().notNull(),
  /** Structured "Why?" (now / expected / because). Rows created before it existed get an empty breakdown. */
  why: text('why', { mode: 'json' }).$type<WhyBreakdown>().notNull().default(sql`'{"now":[],"expected":[],"because":""}'`),
  /** The trend that backs this suggestion (null = cash-flow fact without a trend, or older rows). */
  evidence: text('evidence', { mode: 'json' }).$type<TrendSignal | null>(),
  status: text('status').$type<SuggestionStatus>().notNull().default('pending'),
  noReason: text('no_reason').$type<NoReason>(),
  shownAt: text('shown_at').notNull(),
  respondedAt: text('responded_at'),
  snoozeUntil: text('snooze_until'),
}, (t) => [
  index('suggestions_user_idx').on(t.userId, t.status),
  check('suggestions_status_chk', sql`${t.status} IN ('pending', 'yes', 'no', 'later')`),
]);

export const strategies = sqliteTable('strategies', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  source: text('source').$type<'suggestion' | 'pulse' | 'intent'>().notNull(),
  template: text('template').$type<StrategyTemplateId>().notNull(),
  title: text('title').notNull(),
  category: text('category').$type<TxCategory>(),
  monthlyAmount: real('monthly_amount').notNull(),
  targetAmount: real('target_amount'),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  status: text('status').$type<StrategyStatus>().notNull().default('active'),
  closeReason: text('close_reason'),
  /** The Strategy Pulse example this was copied from ("Try this strategy"), if any. */
  pulseId: text('pulse_id').references(() => pulseStrategies.id, { onDelete: 'set null' }),
  /** The goal plan this strategy belongs to (null = standalone). Kept (nulled) if the goal is deleted. */
  goalId: text('goal_id').references(() => goals.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('strategies_user_idx').on(t.userId, t.status),
  index('strategies_goal_idx').on(t.goalId),
  check('strategies_amount_chk', sql`${t.monthlyAmount} >= 0`),
  check('strategies_status_chk', sql`${t.status} IN ('active', 'completed', 'paused', 'abandoned')`),
]);

export const pulseStrategies = sqliteTable('pulse_strategies', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  ageBand: text('age_band').$type<AgeBand>().notNull(),
  incomeBand: text('income_band').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  template: text('template').$type<StrategyTemplateId>().notNull(),
  monthlyAmount: real('monthly_amount').notNull(),
  durationMonths: integer('duration_months').notNull(),
  resultText: text('result_text').notNull(),
  triedCount: integer('tried_count').notNull(),
  completedCount: integer('completed_count').notNull(),
  isExample: integer('is_example', { mode: 'boolean' }).notNull().default(true),
  /** When the strategy fits someone (see shared/pulse.ts). */
  conditions: text('conditions', { mode: 'json' }).$type<PulseConditions>().notNull().default(sql`'{}'`),
  /** 1–3 short display tags, e.g. ["Delivery", "Credit card"]. */
  tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
  /** The capped / affected category, used to resize the strategy to a viewer. */
  category: text('category').$type<TxCategory>(),
}, (t) => [check('pulse_counts_chk', sql`${t.completedCount} BETWEEN 0 AND ${t.triedCount}`)]);

export const dashboardLayouts = sqliteTable('dashboard_layouts', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  widgets: text('widgets', { mode: 'json' }).$type<WidgetSpec[]>().notNull(),
  generatedAt: text('generated_at').notNull(),
});

/** Cache of AI responses keyed by a hash of (task, prompt, schema, model). */
export const aiCache = sqliteTable('ai_cache', {
  hash: text('hash').primaryKey(),
  task: text('task').notNull(),
  response: text('response', { mode: 'json' }).$type<unknown>().notNull(),
  createdAt: text('created_at').notNull(),
});

/** Product metrics from day one: advice acted on, strategies completed, finances improved. */
export const events = sqliteTable('events', {
  id: text('id').primaryKey(),
  userId: text('user_id'),
  type: text('type').notNull(),
  payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [index('events_type_idx').on(t.type)]);

/** Ask Scout chat threads. */
export const scoutConversations = sqliteTable('scout_conversations', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [index('scout_conversations_user_idx').on(t.userId, t.updatedAt)]);

/** One chat message. Scout answers carry engine-built visual blocks (JSON) and follow-up questions. */
export const scoutMessages = sqliteTable('scout_messages', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id').notNull().references(() => scoutConversations.id, { onDelete: 'cascade' }),
  role: text('role').$type<'user' | 'scout'>().notNull(),
  text: text('text').notNull(),
  blocks: text('blocks', { mode: 'json' }).$type<ScoutBlock[]>().notNull().default([]),
  followUps: text('follow_ups', { mode: 'json' }).$type<string[]>().notNull().default([]),
  source: text('source').$type<'ai' | 'fallback' | 'cache'>(),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('scout_messages_conversation_idx').on(t.conversationId, t.createdAt),
  check('scout_messages_role_chk', sql`${t.role} IN ('user', 'scout')`),
  check('scout_messages_source_chk', sql`${t.source} IS NULL OR ${t.source} IN ('ai', 'fallback', 'cache')`),
]);

/** A goal-plan chat in progress: what Scout understood so far, the engine's options and the messages. */
export const planDrafts = sqliteTable('plan_drafts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  goal: text('goal', { mode: 'json' }).$type<PlanGoalDraft | null>(),
  constraints: text('constraints', { mode: 'json' }).$type<PlanConstraints>().notNull(),
  options: text('options', { mode: 'json' }).$type<PlanOption[]>().notNull().default([]),
  messages: text('messages', { mode: 'json' }).$type<PlanDraftMessage[]>().notNull().default([]),
  status: text('status').$type<'open' | 'accepted' | 'abandoned'>().notNull().default('open'),
  /** The goal created when this draft was accepted (accept is idempotent through it). */
  goalId: text('goal_id').references(() => goals.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
}, (t) => [
  index('plan_drafts_user_idx').on(t.userId, t.status),
  check('plan_drafts_status_chk', sql`${t.status} IN ('open', 'accepted', 'abandoned')`),
]);

/** Monthly "how did it go" for a goal plan, one per goal per full month (cached, never recomputed). */
export const planCheckins = sqliteTable('plan_checkins', {
  id: text('id').primaryKey(),
  goalId: text('goal_id').notNull().references(() => goals.id, { onDelete: 'cascade' }),
  month: text('month').notNull(),
  status: text('status').$type<TrackStatus>().notNull(),
  why: text('why', { mode: 'json' }).$type<WhyBreakdown>().notNull(),
  note: text('note', { mode: 'json' }).$type<StoredText | null>(),
  suggestAdjust: integer('suggest_adjust', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('plan_checkins_goal_month_uq').on(t.goalId, t.month),
  check('plan_checkins_month_chk', sql`${t.month} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'`),
  check('plan_checkins_status_chk', sql`${t.status} IN ('ahead', 'on_track', 'behind', 'not_started')`),
]);

/** Final review of a goal plan, written once when it is first produced. */
export const planReviews = sqliteTable('plan_reviews', {
  goalId: text('goal_id').primaryKey().references(() => goals.id, { onDelete: 'cascade' }),
  review: text('review', { mode: 'json' }).$type<PlanReview>().notNull(),
  createdAt: text('created_at').notNull(),
});

/**
 * A surprise the user re-planned for ("plans that bend, not break"): one row per goal + surprise, so the same
 * surprise never prompts twice. `covered` = what it took from the surprise buffer (use_buffer only).
 */
export const planBends = sqliteTable('plan_bends', {
  id: text('id').primaryKey(),
  goalId: text('goal_id').notNull().references(() => goals.id, { onDelete: 'cascade' }),
  /** The surprise's transaction (null for a category-month surprise). Kept (nulled) if the transaction is deleted. */
  transactionId: text('transaction_id').references(() => transactions.id, { onDelete: 'set null' }),
  /** surprises.surpriseKey(): 'tx:<id>' or 'cat:<category>:<YYYY-MM>'. */
  surpriseKey: text('surprise_key').notNull(),
  surprise: text('surprise', { mode: 'json' }).$type<SurpriseEvent>().notNull(),
  option: text('option', { mode: 'json' }).$type<ReplanOption>().notNull(),
  covered: real('covered').notNull().default(0),
  createdAt: text('created_at').notNull(),
}, (t) => [
  uniqueIndex('plan_bends_goal_surprise_uq').on(t.goalId, t.surpriseKey),
  index('plan_bends_tx_idx').on(t.transactionId),
  check('plan_bends_covered_chk', sql`${t.covered} >= 0`),
]);

/**
 * "Scout noticed" weekly trend note. One row per user: `week` is the ISO week of the last AI call
 * (so at most one call per user per week) and `signalKey` the top-3 signal ids it was written for.
 */
export const trendNotes = sqliteTable('trend_notes', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  week: text('week').notNull(),
  signalKey: text('signal_key').notNull(),
  note: text('note', { mode: 'json' }).$type<StoredText>().notNull(),
  createdAt: text('created_at').notNull(),
});

// ---------------------------------------------------------------------------
// Recurring money (bills, paydays, regular estimates) and guided account moves
// ---------------------------------------------------------------------------

const DATE_GLOB = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]';

/** A tracked bill / payday / regular estimate. The schedule is derived from anchor_date + frequency. */
export const recurringItems = sqliteTable('recurring_items', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  direction: text('direction').$type<'in' | 'out'>().notNull(),
  label: text('label').notNull(),
  merchant: text('merchant'),
  category: text('category').$type<TxCategory>().notNull(),
  /** Loan payments / savings transfers: the destination account. Kept (nulled) if the account is deleted. */
  accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  amount: real('amount').notNull(),
  amountType: text('amount_type').$type<'fixed' | 'estimate'>().notNull(),
  frequency: text('frequency').$type<RecurringFrequency>().notNull(),
  anchorDate: text('anchor_date').notNull(),
  endDate: text('end_date'),
  autoLog: integer('auto_log', { mode: 'boolean' }).notNull().default(false),
  source: text('source').$type<'manual' | 'detected'>().notNull(),
  status: text('status').$type<'active' | 'paused'>().notNull().default('active'),
  /** The detected candidate this was accepted from (so it is never offered again). */
  candidateKey: text('candidate_key'),
  createdAt: text('created_at').notNull(),
}, (t) => [
  index('recurring_items_user_idx').on(t.userId, t.status),
  check('recurring_items_direction_chk', sql`${t.direction} IN ('in', 'out')`),
  check('recurring_items_amount_type_chk', sql`${t.amountType} IN ('fixed', 'estimate')`),
  check('recurring_items_frequency_chk', sql`${t.frequency} IN ('weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly')`),
  check('recurring_items_source_chk', sql`${t.source} IN ('manual', 'detected')`),
  check('recurring_items_status_chk', sql`${t.status} IN ('active', 'paused')`),
  check('recurring_items_amount_chk', sql`${t.amount} > 0`),
  check('recurring_items_anchor_chk', sql`${t.anchorDate} GLOB ${sql.raw(`'${DATE_GLOB}'`)}`),
  check('recurring_items_end_chk', sql`${t.endDate} IS NULL OR (${t.endDate} GLOB ${sql.raw(`'${DATE_GLOB}'`)} AND ${t.endDate} >= ${t.anchorDate})`),
]);

/** What happened to one occurrence: logged (with its transaction) or skipped. Absent = upcoming / due. */
export const recurringLogs = sqliteTable('recurring_logs', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  itemId: text('item_id').notNull().references(() => recurringItems.id, { onDelete: 'cascade' }),
  dueDate: text('due_date').notNull(),
  state: text('state').$type<'logged' | 'skipped'>().notNull(),
  /** Kept (nulled) if the transaction is deleted: the occurrence stays answered, so auto-log never loops. */
  transactionId: text('transaction_id').references(() => transactions.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
}, (t) => [
  primaryKey({ columns: [t.itemId, t.dueDate] }),
  index('recurring_logs_user_idx').on(t.userId),
  check('recurring_logs_state_chk', sql`${t.state} IN ('logged', 'skipped')`),
  check('recurring_logs_due_chk', sql`${t.dueDate} GLOB ${sql.raw(`'${DATE_GLOB}'`)}`),
]);

/** Detected candidates the user said "no" to (recurring.candidateKey). */
export const recurringDismissed = sqliteTable('recurring_dismissed', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  createdAt: text('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.userId, t.key] })]);

/** A guided money move: Scout proposes, the user does it in their bank, taps Done → balances update. */
export const accountMoves = sqliteTable('account_moves', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** Moves disappear with either account. */
  fromAccountId: text('from_account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  toAccountId: text('to_account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  amount: real('amount').notNull(),
  date: text('date').notNull(),
  status: text('status').$type<AccountMove['status']>().notNull().default('planned'),
  repeat: text('repeat').$type<RecurringFrequency>(),
  recurringItemId: text('recurring_item_id').references(() => recurringItems.id, { onDelete: 'set null' }),
  source: text('source').$type<AccountMove['source']>().notNull(),
  suggestionId: text('suggestion_id').references(() => suggestions.id, { onDelete: 'set null' }),
  strategyId: text('strategy_id').references(() => strategies.id, { onDelete: 'set null' }),
  /** Optional ledger transaction recording the same event (feeds linkedMoveTransactionIds). */
  transactionId: text('transaction_id').references(() => transactions.id, { onDelete: 'set null' }),
  howTo: text('how_to').notNull(),
  note: text('note'),
  createdAt: text('created_at').notNull(),
  doneAt: text('done_at'),
}, (t) => [
  index('account_moves_user_idx').on(t.userId, t.status, t.date),
  index('account_moves_from_idx').on(t.fromAccountId),
  index('account_moves_to_idx').on(t.toAccountId),
  check('account_moves_accounts_chk', sql`${t.fromAccountId} <> ${t.toAccountId}`),
  check('account_moves_amount_chk', sql`${t.amount} > 0`),
  check('account_moves_status_chk', sql`${t.status} IN ('planned', 'done', 'cancelled')`),
  check('account_moves_repeat_chk', sql`${t.repeat} IS NULL OR ${t.repeat} IN ('weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly')`),
  check('account_moves_source_chk', sql`${t.source} IN ('suggestion', 'plan', 'scout', 'manual')`),
  check('account_moves_date_chk', sql`${t.date} GLOB ${sql.raw(`'${DATE_GLOB}'`)}`),
]);
