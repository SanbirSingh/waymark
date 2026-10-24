// Suggestions, strategies, Strategy Pulse, rule registry and product events.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SuggestionView } from '../../shared/api.ts';
import type {
  NoReason, PulseStrategy, RuleMeta, Strategy, SuggestionDraft, SuggestionStatus, TxCategory,
} from '../../shared/types.ts';
import type { PulseConditions } from '../../shared/pulse.ts';
import { db, schema } from '../db/client.ts';
import { newId, nowIso } from '../lib.ts';

type SuggestionRow = typeof schema.suggestions.$inferSelect;
type StrategyRow = typeof schema.strategies.$inferSelect;
type PulseRow = typeof schema.pulseStrategies.$inferSelect;

export interface SuggestionHistoryRow {
  ruleId: string;
  status: SuggestionStatus;
  respondedAt: string | null;
  snoozeUntil: string | null;
}

const LATER_SNOOZE_HOURS = 7 * 24;

function toView(row: SuggestionRow): SuggestionView {
  return {
    id: row.id, ruleId: row.ruleId, title: row.title, reason: row.reason, why: row.why, explanation: null,
    riskTag: row.riskTag, action: row.action, status: row.status, evidence: row.evidence ?? null,
  };
}

function toStrategy(row: StrategyRow): Strategy {
  return { ...row };
}

function toPulse(row: PulseRow): PulseStrategy {
  return {
    id: row.id, username: row.username, ageBand: row.ageBand, incomeBand: row.incomeBand, title: row.title,
    description: row.description, template: row.template, monthlyAmount: row.monthlyAmount, durationMonths: row.durationMonths,
    resultText: row.resultText, triedCount: row.triedCount, completedCount: row.completedCount, isExample: true,
  };
}

/** A Pulse row with when it fits (conditions), tags and the affected category. */
export type PulseRecord = PulseStrategy & { conditions: PulseConditions; tags: string[]; category: TxCategory | null };

function toPulseRecord(row: PulseRow): PulseRecord {
  return { ...toPulse(row), conditions: row.conditions ?? {}, tags: row.tags ?? [], category: row.category ?? null };
}

export function suggestionHistory(userId: string): SuggestionHistoryRow[] {
  return db.select({
    ruleId: schema.suggestions.ruleId,
    status: schema.suggestions.status,
    respondedAt: schema.suggestions.respondedAt,
    snoozeUntil: schema.suggestions.snoozeUntil,
  }).from(schema.suggestions).where(eq(schema.suggestions.userId, userId)).all();
}

export function pendingSuggestions(userId: string): SuggestionView[] {
  return db.select().from(schema.suggestions)
    .where(and(eq(schema.suggestions.userId, userId), eq(schema.suggestions.status, 'pending')))
    .orderBy(desc(schema.suggestions.shownAt))
    .all().map(toView);
}

/**
 * Makes the pending set match the engine's current drafts: keeps pending rows whose rule is still
 * recommended (same id, refreshed content), removes stale pending rows, inserts new ones.
 * Answered rows are history and are never touched.
 */
export function syncPendingSuggestions(userId: string, drafts: SuggestionDraft[]): SuggestionView[] {
  const wanted = new Set(drafts.map((d) => d.ruleId));
  db.transaction((tx) => {
    const pending = tx.select().from(schema.suggestions)
      .where(and(eq(schema.suggestions.userId, userId), eq(schema.suggestions.status, 'pending'))).all();
    const stale = pending.filter((p) => !wanted.has(p.ruleId)).map((p) => p.id);
    if (stale.length > 0) tx.delete(schema.suggestions).where(inArray(schema.suggestions.id, stale)).run();
    // Kept rows keep their id (stable for the UI) but take the current draft's wording, numbers and
    // action, so a "yes" always builds the strategy from today's numbers, never a stale amount.
    const byRule = new Map(drafts.map((d) => [d.ruleId, d]));
    for (const p of pending) {
      const d = byRule.get(p.ruleId);
      if (!d) continue;
      tx.update(schema.suggestions).set({
        ruleVersion: d.ruleVersion, title: d.title, reason: d.reason, why: d.why, riskTag: d.riskTag, action: d.action, facts: d.facts,
        evidence: d.evidence,
      }).where(eq(schema.suggestions.id, p.id)).run();
    }
    const existing = new Set(pending.map((p) => p.ruleId));
    for (const d of drafts.filter((x) => !existing.has(x.ruleId))) {
      tx.insert(schema.suggestions).values({
        id: newId(), userId, ruleId: d.ruleId, ruleVersion: d.ruleVersion, title: d.title,
        reason: d.reason, why: d.why, riskTag: d.riskTag, action: d.action, facts: d.facts, evidence: d.evidence,
        status: 'pending', noReason: null, shownAt: nowIso(), respondedAt: null, snoozeUntil: null,
      }).run();
    }
  });
  const order = new Map(drafts.map((d, i) => [d.ruleId, i]));
  return pendingSuggestions(userId).sort((a, b) => (order.get(a.ruleId) ?? 99) - (order.get(b.ruleId) ?? 99));
}

export function getSuggestion(userId: string, suggestionId: string): (SuggestionView & { facts: SuggestionRow['facts'] }) | null {
  const row = db.select().from(schema.suggestions)
    .where(and(eq(schema.suggestions.id, suggestionId), eq(schema.suggestions.userId, userId))).get();
  return row ? { ...toView(row), facts: row.facts } : null;
}

/** Records the user's answer; 'yes' optionally creates a strategy in the same transaction. */
export function respondToSuggestion(
  userId: string,
  suggestionId: string,
  status: Exclude<SuggestionStatus, 'pending'>,
  noReason: NoReason | null,
  strategy: Omit<Strategy, 'id' | 'createdAt'> | null,
  snoozeHours: number | null = null,
  /** Extra writes in the SAME DB transaction (e.g. the planned move for a move_money "yes"). */
  alsoWrite: ((tx: Parameters<Parameters<typeof db.transaction>[0]>[0], strategyId: string | null) => void) | null = null,
): { suggestion: SuggestionView; strategy: Strategy | null } {
  const now = new Date();
  const snoozeUntil = status === 'later'
    ? new Date(now.getTime() + (snoozeHours ?? LATER_SNOOZE_HOURS) * 3_600_000).toISOString()
    : null;
  let created: Strategy | null = null;
  db.transaction((tx) => {
    tx.update(schema.suggestions)
      .set({ status, noReason: status === 'no' ? noReason : null, respondedAt: now.toISOString(), snoozeUntil })
      .where(and(eq(schema.suggestions.id, suggestionId), eq(schema.suggestions.userId, userId))).run();
    if (strategy) {
      created = { ...strategy, id: newId(), createdAt: now.toISOString() };
      tx.insert(schema.strategies).values(created).run();
    }
    if (alsoWrite) alsoWrite(tx, (created as Strategy | null)?.id ?? null);
    tx.insert(schema.events).values({
      id: newId(), userId, type: 'suggestion_response',
      payload: { suggestionId, status, noReason, strategyId: created?.id ?? null }, createdAt: now.toISOString(),
    }).run();
  });
  const updated = getSuggestion(userId, suggestionId);
  if (!updated) throw new Error(`suggestion ${suggestionId} disappeared after update`);
  const { facts: _facts, ...view } = updated;
  return { suggestion: view, strategy: created };
}

/** Records a reason on an already-declined suggestion (the "No" → reason-chip flow). */
export function setNoReason(userId: string, suggestionId: string, noReason: NoReason): SuggestionView | null {
  db.update(schema.suggestions).set({ noReason })
    .where(and(eq(schema.suggestions.id, suggestionId), eq(schema.suggestions.userId, userId), eq(schema.suggestions.status, 'no'))).run();
  logEvent(userId, 'suggestion_no_reason', { suggestionId, noReason });
  return viewOrNull(userId, suggestionId);
}

/** Puts a declined or snoozed suggestion back to pending. Accepted ones are not undoable here. */
export function undoSuggestion(userId: string, suggestionId: string): SuggestionView | null {
  db.transaction((tx) => {
    tx.update(schema.suggestions)
      .set({ status: 'pending', noReason: null, respondedAt: null, snoozeUntil: null })
      .where(and(
        eq(schema.suggestions.id, suggestionId), eq(schema.suggestions.userId, userId),
        inArray(schema.suggestions.status, ['no', 'later']),
      )).run();
    tx.insert(schema.events).values({
      id: newId(), userId, type: 'suggestion_undo', payload: { suggestionId }, createdAt: nowIso(),
    }).run();
  });
  return viewOrNull(userId, suggestionId);
}

function viewOrNull(userId: string, suggestionId: string): SuggestionView | null {
  const found = getSuggestion(userId, suggestionId);
  if (!found) return null;
  const { facts: _facts, ...view } = found;
  return view;
}

export function listStrategies(userId: string): Strategy[] {
  return db.select().from(schema.strategies)
    .where(eq(schema.strategies.userId, userId))
    .orderBy(desc(schema.strategies.createdAt))
    .all().map(toStrategy);
}

export function createStrategy(userId: string, strategy: Omit<Strategy, 'id' | 'createdAt'>, eventType: string): Strategy {
  const row: Strategy = { ...strategy, id: newId(), createdAt: nowIso() };
  db.transaction((tx) => {
    tx.insert(schema.strategies).values(row).run();
    tx.insert(schema.events).values({
      id: newId(), userId, type: eventType, payload: { strategyId: row.id, template: row.template }, createdAt: row.createdAt,
    }).run();
  });
  return row;
}

export function listPulse(): PulseStrategy[] {
  return db.select().from(schema.pulseStrategies).all().map(toPulse);
}

export function listPulseRecords(): PulseRecord[] {
  return db.select().from(schema.pulseStrategies).all().map(toPulseRecord);
}

export function getPulseRecord(pulseId: string): PulseRecord | null {
  const row = db.select().from(schema.pulseStrategies).where(eq(schema.pulseStrategies.id, pulseId)).get();
  return row ? toPulseRecord(row) : null;
}

export function getPulse(pulseId: string): PulseStrategy | null {
  const row = db.select().from(schema.pulseStrategies).where(eq(schema.pulseStrategies.id, pulseId)).get();
  return row ? toPulse(row) : null;
}

/** Upserts rule metadata so every suggestion can be traced to an exact rule version. */
export function syncRuleRegistry(metas: RuleMeta[]): void {
  db.transaction((tx) => {
    for (const m of metas) {
      tx.insert(schema.rulesRegistry).values(m)
        .onConflictDoUpdate({
          target: [schema.rulesRegistry.id, schema.rulesRegistry.version],
          set: { title: m.title, usedFor: m.usedFor, internalSource: m.internalSource, phase: m.phase, reviewedAt: m.reviewedAt, nextReview: m.nextReview },
        }).run();
    }
  });
}

export function logEvent(userId: string | null, type: string, payload: Record<string, unknown>): void {
  db.insert(schema.events).values({ id: newId(), userId, type, payload, createdAt: nowIso() }).run();
}

/** Start date of the user's earliest active strategy (progress needs transactions from before it). */
export function earliestActiveStrategyStart(userId: string): string | null {
  const row = db.select({ start: sql<string | null>`min(${schema.strategies.startDate})` }).from(schema.strategies)
    .where(and(eq(schema.strategies.userId, userId), eq(schema.strategies.status, 'active'))).get();
  return row?.start ?? null;
}
