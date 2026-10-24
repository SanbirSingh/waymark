// Goal plans: drafts (the plan chat), accepted goals with linked strategies, cached check-ins and reviews.
import { and, desc, eq, inArray } from 'drizzle-orm';
import type {
  PlanCheckIn, PlanConstraints, PlanDraftMessage, PlanGoalDraft, PlanOption, PlanReview, ReplanOption, SurpriseEvent,
} from '../../shared/plans.ts';
import type { Goal, Strategy, TxCategory } from '../../shared/types.ts';
import type { HandledSurprise, PlanBasis } from '../engine/planTracking.ts';
import { db, schema } from '../db/client.ts';
import { newId, nowIso, round2 } from '../lib.ts';

type DraftRow = typeof schema.planDrafts.$inferSelect;
type GoalRow = typeof schema.goals.$inferSelect;
type CheckInRow = typeof schema.planCheckins.$inferSelect;

export interface PlanDraftRecord {
  id: string;
  userId: string;
  goal: PlanGoalDraft | null;
  constraints: PlanConstraints;
  options: PlanOption[];
  messages: PlanDraftMessage[];
  status: 'open' | 'accepted' | 'abandoned';
  goalId: string | null;
}

/** A goal plus its plan basis (null = not created as a plan). */
export interface PlanGoalRecord {
  goal: Goal;
  basis: PlanBasis | null;
}

export const EMPTY_CONSTRAINTS: PlanConstraints = { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] };

function toDraft(row: DraftRow): PlanDraftRecord {
  return {
    id: row.id, userId: row.userId, goal: row.goal ?? null, constraints: { ...EMPTY_CONSTRAINTS, ...row.constraints },
    options: row.options, messages: row.messages, status: row.status, goalId: row.goalId ?? null,
  };
}

function toRecord(row: GoalRow): PlanGoalRecord {
  const { startAmount, planMonthly, bufferMonthly, ...goal } = row;
  return {
    goal,
    basis: startAmount === null ? null : { startAmount, plannedMonthly: planMonthly ?? null, bufferMonthly: bufferMonthly ?? null },
  };
}

function toCheckIn(row: CheckInRow): PlanCheckIn {
  return { month: row.month, status: row.status, why: row.why, note: row.note ?? null, suggestAdjust: row.suggestAdjust };
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export function createDraft(userId: string): PlanDraftRecord {
  const now = nowIso();
  const row: DraftRow = {
    id: newId(), userId, goal: null, constraints: EMPTY_CONSTRAINTS, options: [], messages: [], status: 'open', goalId: null,
    createdAt: now, updatedAt: now,
  };
  db.insert(schema.planDrafts).values(row).run();
  return toDraft(row);
}

/** The draft when it exists and belongs to the user. */
export function getDraft(userId: string, draftId: string): PlanDraftRecord | null {
  const row = db.select().from(schema.planDrafts)
    .where(and(eq(schema.planDrafts.id, draftId), eq(schema.planDrafts.userId, userId))).get();
  return row ? toDraft(row) : null;
}

export interface DraftUpdate {
  goal: PlanGoalDraft | null;
  constraints: PlanConstraints;
  options: PlanOption[];
  messages: PlanDraftMessage[];
}

export function saveDraft(draftId: string, update: DraftUpdate): void {
  db.update(schema.planDrafts).set({ ...update, updatedAt: nowIso() }).where(eq(schema.planDrafts.id, draftId)).run();
}

// ---------------------------------------------------------------------------
// Accept
// ---------------------------------------------------------------------------

export interface NewPlanGoal {
  kind: Goal['kind'];
  label: string;
  targetAmount: number | null;
  targetDate: string | null;
  sourceText: string | null;
  startAmount: number;
  planMonthly: number;
  /** Surprise buffer inside the monthly amount (null = none). planMonthly is the goal portion (excludes it). */
  bufferMonthly: number | null;
}

export type NewPlanStrategy = Omit<Strategy, 'id' | 'createdAt' | 'goalId' | 'userId'>;

/**
 * One transaction: the old active goal is dropped (its plan strategies abandoned), the new goal and its
 * strategies are created, the draft is marked accepted, and a `plan_accepted` event is logged.
 */
export function acceptPlan(
  userId: string, draftId: string, newGoal: NewPlanGoal, strategies: NewPlanStrategy[], event: Record<string, unknown>,
  /** Extra writes in the SAME DB transaction (e.g. the planned "Use savings" move), given the created strategies. */
  alsoWrite: ((tx: Parameters<Parameters<typeof db.transaction>[0]>[0], created: Strategy[]) => void) | null = null,
): { goal: Goal; strategies: Strategy[] } {
  const now = nowIso();
  const goalRow: GoalRow = {
    id: newId(), userId, kind: newGoal.kind, label: newGoal.label,
    targetAmount: newGoal.targetAmount === null ? null : round2(newGoal.targetAmount), targetDate: newGoal.targetDate,
    sourceText: newGoal.sourceText, status: 'active', startAmount: round2(newGoal.startAmount),
    planMonthly: round2(newGoal.planMonthly),
    bufferMonthly: newGoal.bufferMonthly === null ? null : round2(Math.max(0, newGoal.bufferMonthly)), createdAt: now,
  };
  const created: Strategy[] = strategies.map((s) => ({
    ...s, monthlyAmount: round2(s.monthlyAmount), targetAmount: s.targetAmount === null ? null : round2(s.targetAmount),
    id: newId(), userId, goalId: goalRow.id, createdAt: now,
  }));
  db.transaction((tx) => {
    const previous = tx.select({ id: schema.goals.id }).from(schema.goals)
      .where(and(eq(schema.goals.userId, userId), eq(schema.goals.status, 'active'))).all().map((g) => g.id);
    if (previous.length > 0) {
      tx.update(schema.goals).set({ status: 'dropped' }).where(inArray(schema.goals.id, previous)).run();
      tx.update(schema.strategies).set({ status: 'abandoned', closeReason: 'goal_replaced' })
        .where(and(inArray(schema.strategies.goalId, previous), eq(schema.strategies.status, 'active'))).run();
    }
    tx.insert(schema.goals).values(goalRow).run();
    for (const s of created) tx.insert(schema.strategies).values(s).run();
    if (alsoWrite) alsoWrite(tx, created);
    tx.update(schema.planDrafts).set({ status: 'accepted', goalId: goalRow.id, updatedAt: now })
      .where(eq(schema.planDrafts.id, draftId)).run();
    tx.insert(schema.events).values({
      id: newId(), userId, type: 'plan_accepted',
      payload: { ...event, draftId, goalId: goalRow.id, strategyIds: created.map((s) => s.id), replacedGoalIds: previous }, createdAt: now,
    }).run();
  });
  return { goal: toRecord(goalRow).goal, strategies: created };
}

// ---------------------------------------------------------------------------
// Goals, strategies, check-ins, reviews
// ---------------------------------------------------------------------------

export function getPlanGoal(userId: string, goalId: string): PlanGoalRecord | null {
  const row = db.select().from(schema.goals).where(and(eq(schema.goals.id, goalId), eq(schema.goals.userId, userId))).get();
  return row ? toRecord(row) : null;
}

/** Newest first. */
export function listPlanGoals(userId: string): PlanGoalRecord[] {
  return db.select().from(schema.goals).where(eq(schema.goals.userId, userId))
    .orderBy(desc(schema.goals.createdAt)).all().map(toRecord);
}

export function goalStrategies(goalId: string): Strategy[] {
  return db.select().from(schema.strategies).where(eq(schema.strategies.goalId, goalId))
    .orderBy(schema.strategies.createdAt).all().map((row) => ({ ...row }));
}

/** Newest month first. */
export function listCheckIns(goalId: string): PlanCheckIn[] {
  return db.select().from(schema.planCheckins).where(eq(schema.planCheckins.goalId, goalId))
    .orderBy(desc(schema.planCheckins.month)).all().map(toCheckIn);
}

/** Inserts check-ins that don't exist yet (unique per goal + month), in one transaction. */
export function saveCheckIns(goalId: string, checkIns: PlanCheckIn[]): void {
  if (checkIns.length === 0) return;
  const now = nowIso();
  db.transaction((tx) => {
    for (const c of checkIns) {
      tx.insert(schema.planCheckins).values({
        id: newId(), goalId, month: c.month, status: c.status, why: c.why, note: c.note, suggestAdjust: c.suggestAdjust, createdAt: now,
      }).onConflictDoNothing({ target: [schema.planCheckins.goalId, schema.planCheckins.month] }).run();
    }
  });
}

export function getReview(goalId: string): PlanReview | null {
  return db.select().from(schema.planReviews).where(eq(schema.planReviews.goalId, goalId)).get()?.review ?? null;
}

/** Written once, when the review is first produced. */
export function saveReview(goalId: string, review: PlanReview): void {
  db.insert(schema.planReviews).values({ goalId, review, createdAt: nowIso() }).onConflictDoNothing().run();
}

// ---------------------------------------------------------------------------
// Close / extend / restart
// ---------------------------------------------------------------------------

export interface StrategyDates {
  id: string;
  startDate: string;
  endDate: string;
}

export type GoalChange =
  | { action: 'close' }
  | { action: 'extend'; targetDate: string | null; strategies: StrategyDates[] }
  | { action: 'restart'; targetDate: string | null; strategies: StrategyDates[] };

/** Applies a close / extend / restart to a goal and its linked strategies, plus an event, atomically. */
export function changeGoal(userId: string, goalId: string, change: GoalChange, event: Record<string, unknown>): void {
  const now = nowIso();
  db.transaction((tx) => {
    if (change.action === 'close') {
      tx.update(schema.goals).set({ status: 'done' }).where(and(eq(schema.goals.id, goalId), eq(schema.goals.userId, userId))).run();
      tx.update(schema.strategies).set({ status: 'completed', closeReason: 'goal_closed' })
        .where(and(eq(schema.strategies.goalId, goalId), inArray(schema.strategies.status, ['active', 'paused']))).run();
    } else {
      tx.update(schema.goals).set({ status: 'active', targetDate: change.targetDate })
        .where(and(eq(schema.goals.id, goalId), eq(schema.goals.userId, userId))).run();
      for (const s of change.strategies) {
        tx.update(schema.strategies).set({ startDate: s.startDate, endDate: s.endDate, status: 'active', closeReason: null })
          .where(and(eq(schema.strategies.id, s.id), eq(schema.strategies.goalId, goalId))).run();
      }
      // The goal is running again, so any final review no longer applies.
      tx.delete(schema.planReviews).where(eq(schema.planReviews.goalId, goalId)).run();
    }
    tx.insert(schema.events).values({ id: newId(), userId, type: `plan_${change.action}`, payload: { ...event, goalId }, createdAt: now }).run();
  });
}

// ---------------------------------------------------------------------------
// Bends (surprises the user re-planned for)
// ---------------------------------------------------------------------------

/** Handled surprises for a goal, oldest first. */
export function listBends(goalId: string): HandledSurprise[] {
  return db.select().from(schema.planBends).where(eq(schema.planBends.goalId, goalId))
    .orderBy(schema.planBends.createdAt).all()
    .map((r) => ({ key: r.surpriseKey, surprise: r.surprise, kind: r.option.kind, covered: r.covered }));
}

/** What the user said to leave alone when the plan was built (the accepted draft's avoid list). */
export function goalAvoidCategories(goalId: string): TxCategory[] {
  const row = db.select({ constraints: schema.planDrafts.constraints }).from(schema.planDrafts)
    .where(eq(schema.planDrafts.goalId, goalId)).orderBy(desc(schema.planDrafts.updatedAt)).get();
  return row?.constraints.avoidCategories ?? [];
}

export interface BendWrite {
  surpriseKey: string;
  surprise: SurpriseEvent;
  option: ReplanOption;
  covered: number;
  goal: { targetDate?: string | null; targetAmount?: number; planMonthly?: number };
  strategyEnds: { id: string; endDate: string }[];
  strategyAmounts: { id: string; monthlyAmount: number; endDate?: string; title?: string }[];
  newStrategy: NewPlanStrategy | null;
  event: Record<string, unknown>;
}

/**
 * Applies a re-plan atomically: records the handled surprise (unique per goal + surprise), updates the goal and
 * its strategies, adds a trim cap if any, and logs `plan_bent`. False (and nothing written) when this surprise
 * was already handled.
 */
export function applyBend(userId: string, goalId: string, write: BendWrite): boolean {
  const now = nowIso();
  return db.transaction((tx) => {
    const existing = tx.select({ id: schema.planBends.id }).from(schema.planBends)
      .where(and(eq(schema.planBends.goalId, goalId), eq(schema.planBends.surpriseKey, write.surpriseKey))).get();
    if (existing) return false;
    const txId = write.surprise.transactionId;
    const txExists = txId !== null
      && tx.select({ id: schema.transactions.id }).from(schema.transactions)
        .where(and(eq(schema.transactions.id, txId), eq(schema.transactions.userId, userId))).get() !== undefined;
    const bendId = newId();
    tx.insert(schema.planBends).values({
      id: bendId, goalId, transactionId: txExists ? txId : null, surpriseKey: write.surpriseKey,
      surprise: write.surprise, option: write.option, covered: round2(Math.max(0, write.covered)), createdAt: now,
    }).run();
    const g = write.goal;
    const goalSet: Partial<typeof schema.goals.$inferInsert> = {};
    if (g.targetDate !== undefined) goalSet.targetDate = g.targetDate;
    if (g.targetAmount !== undefined) goalSet.targetAmount = round2(g.targetAmount);
    if (g.planMonthly !== undefined) goalSet.planMonthly = round2(g.planMonthly);
    if (Object.keys(goalSet).length > 0) {
      tx.update(schema.goals).set(goalSet).where(and(eq(schema.goals.id, goalId), eq(schema.goals.userId, userId))).run();
    }
    for (const s of write.strategyEnds) {
      tx.update(schema.strategies).set({ endDate: s.endDate })
        .where(and(eq(schema.strategies.id, s.id), eq(schema.strategies.goalId, goalId))).run();
    }
    for (const s of write.strategyAmounts) {
      tx.update(schema.strategies).set({ monthlyAmount: round2(s.monthlyAmount), ...(s.endDate ? { endDate: s.endDate } : {}), ...(s.title ? { title: s.title } : {}) })
        .where(and(eq(schema.strategies.id, s.id), eq(schema.strategies.goalId, goalId))).run();
    }
    let createdStrategyId: string | null = null;
    if (write.newStrategy) {
      createdStrategyId = newId();
      const ns = write.newStrategy;
      tx.insert(schema.strategies).values({
        ...ns, monthlyAmount: round2(ns.monthlyAmount), targetAmount: ns.targetAmount === null ? null : round2(ns.targetAmount),
        id: createdStrategyId, userId, goalId, createdAt: now,
      }).run();
    }
    tx.insert(schema.events).values({
      id: newId(), userId, type: 'plan_bent',
      payload: { ...write.event, goalId, bendId, surpriseKey: write.surpriseKey, createdStrategyId }, createdAt: now,
    }).run();
    return true;
  });
}
