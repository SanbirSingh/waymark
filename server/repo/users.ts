// Users, accounts, goals and quick-add buttons. Maps DB rows to shared domain types.
import { and, asc, desc, eq } from 'drizzle-orm';
import type { CreateAccountRequest, OnboardingAnswers, QuickAddButton, UpdateAccountRequest, UpdateProfileRequest } from '../../shared/api.ts';
import type { Account, Goal, GoalKind, UserProfile, WidgetSpec } from '../../shared/types.ts';
import { db, schema } from '../db/client.ts';
import { newId, nowIso, round2 } from '../lib.ts';

type UserRow = typeof schema.users.$inferSelect;
type AccountRow = typeof schema.accounts.$inferSelect;
type GoalRow = typeof schema.goals.$inferSelect;

const ACCOUNT_NAMES: Record<Account['type'], string> = {
  chequing: 'Chequing', savings: 'Savings', tfsa: 'TFSA', fhsa: 'FHSA', rrsp: 'RRSP',
  credit_card: 'Credit card', car_loan: 'Car loan', student_loan: 'Student loan',
  line_of_credit: 'Line of credit', mortgage: 'Mortgage',
};

function toProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    displayName: row.displayName,
    age: row.age,
    province: row.province,
    housing: row.housing,
    dependents: row.dependents,
    monthlyTakeHome: row.monthlyTakeHome,
    payPattern: row.payPattern,
    monthlyEssentials: row.monthlyEssentials,
    riskComfort: row.riskComfort,
    nudgeStyle: row.nudgeStyle,
    peerComparisonOptIn: row.peerComparisonOptIn,
    struggles: row.struggles,
    goalText: row.goalText,
    isDemo: row.isDemo,
    personaKey: row.personaKey,
    tagline: row.tagline,
    homeValue: row.homeValue,
  };
}

function toAccount(row: AccountRow): Account {
  return { ...row };
}

function toGoal(row: GoalRow): Goal {
  const { startAmount: _startAmount, planMonthly: _planMonthly, bufferMonthly: _bufferMonthly, ...goal } = row; // plan-internal; read via repo/plans.ts
  return goal;
}

export function listUsers(): UserProfile[] {
  return db.select().from(schema.users).orderBy(desc(schema.users.isDemo), asc(schema.users.age)).all().map(toProfile);
}

export function getUser(userId: string): UserProfile | null {
  const row = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
  return row ? toProfile(row) : null;
}

export function listAccounts(userId: string): Account[] {
  return db.select().from(schema.accounts).where(eq(schema.accounts.userId, userId)).all().map(toAccount);
}

export function getAccount(userId: string, accountId: string): Account | null {
  const row = db.select().from(schema.accounts)
    .where(and(eq(schema.accounts.id, accountId), eq(schema.accounts.userId, userId))).get();
  return row ? toAccount(row) : null;
}

/** Adds an account and its first balance snapshot, atomically. */
export function createAccount(userId: string, req: CreateAccountRequest): Account {
  const now = nowIso();
  const row: AccountRow = {
    id: newId(), userId, type: req.type, name: ACCOUNT_NAMES[req.type],
    balance: round2(req.balance), interestRate: req.interestRate, updatedAt: now,
  };
  db.transaction((tx) => {
    tx.insert(schema.accounts).values(row).run();
    tx.insert(schema.balanceSnapshots).values({ id: newId(), accountId: row.id, balance: row.balance, takenAt: now }).run();
  });
  return toAccount(row);
}

/** Updates a balance (and optionally the rate) and records a balance snapshot, atomically. */
export function updateAccountBalance(userId: string, accountId: string, req: UpdateAccountRequest): Account | null {
  const now = nowIso();
  const balance = round2(req.balance);
  let changed = 0;
  db.transaction((tx) => {
    const set = req.interestRate === undefined ? { balance, updatedAt: now } : { balance, interestRate: req.interestRate, updatedAt: now };
    changed = tx.update(schema.accounts).set(set)
      .where(and(eq(schema.accounts.id, accountId), eq(schema.accounts.userId, userId))).run().changes;
    if (changed > 0) tx.insert(schema.balanceSnapshots).values({ id: newId(), accountId, balance, takenAt: now }).run();
  });
  return changed > 0 ? getAccount(userId, accountId) : null;
}

/** Partial profile update from the Me screen. */
export function updateProfile(userId: string, patch: UpdateProfileRequest): UserProfile | null {
  const set: Partial<UserRow> = {};
  if (patch.nudgeStyle !== undefined) set.nudgeStyle = patch.nudgeStyle;
  if (patch.riskComfort !== undefined) set.riskComfort = patch.riskComfort;
  if (patch.peerComparisonOptIn !== undefined) set.peerComparisonOptIn = patch.peerComparisonOptIn;
  if (patch.monthlyTakeHome !== undefined) set.monthlyTakeHome = round2(patch.monthlyTakeHome);
  if (patch.monthlyEssentials !== undefined) set.monthlyEssentials = round2(patch.monthlyEssentials);
  if (patch.homeValue !== undefined) set.homeValue = patch.homeValue === null ? null : round2(patch.homeValue);
  if (Object.keys(set).length > 0) db.update(schema.users).set(set).where(eq(schema.users.id, userId)).run();
  return getUser(userId);
}

export function listGoals(userId: string): Goal[] {
  return db.select().from(schema.goals)
    .where(eq(schema.goals.userId, userId))
    .orderBy(desc(schema.goals.createdAt))
    .all().map(toGoal);
}

export function activeGoal(userId: string): Goal | null {
  const row = db.select().from(schema.goals)
    .where(and(eq(schema.goals.userId, userId), eq(schema.goals.status, 'active')))
    .orderBy(desc(schema.goals.createdAt))
    .get();
  return row ? toGoal(row) : null;
}

export interface NewGoal {
  kind: GoalKind;
  label: string;
  targetAmount: number | null;
  targetDate: string | null;
  sourceText: string | null;
}

/** Replaces the user's active goal (older active goals are marked dropped) in one transaction. */
export function setActiveGoal(userId: string, goal: NewGoal): Goal {
  const row: GoalRow = {
    id: newId(), userId, ...goal,
    targetAmount: goal.targetAmount === null ? null : round2(goal.targetAmount),
    status: 'active', startAmount: null, planMonthly: null, bufferMonthly: null, createdAt: nowIso(),
  };
  db.transaction((tx) => {
    tx.update(schema.goals).set({ status: 'dropped' })
      .where(and(eq(schema.goals.userId, userId), eq(schema.goals.status, 'active'))).run();
    tx.insert(schema.goals).values(row).run();
  });
  return toGoal(row);
}

/** Creates a user + accounts (+ balance snapshots) from onboarding answers, atomically. */
/** Onboarding answers with every defaulted field filled in by the service. */
export type CompleteOnboarding = OnboardingAnswers & Required<Pick<OnboardingAnswers,
  'dependents' | 'payPattern' | 'struggles' | 'riskComfort' | 'nudgeStyle'>> & { monthlyEssentials: number };

export function createUserFromOnboarding(answers: CompleteOnboarding): string {
  const userId = newId();
  const now = nowIso();
  db.transaction((tx) => {
    tx.insert(schema.users).values({
      id: userId,
      displayName: answers.displayName.trim(),
      age: answers.age,
      province: answers.province,
      housing: answers.housing,
      dependents: answers.dependents,
      monthlyTakeHome: round2(answers.monthlyTakeHome),
      payPattern: answers.payPattern,
      monthlyEssentials: round2(answers.monthlyEssentials),
      riskComfort: answers.riskComfort,
      nudgeStyle: answers.nudgeStyle,
      peerComparisonOptIn: answers.peerComparisonOptIn,
      struggles: answers.struggles,
      goalText: answers.goalText.trim(),
      isDemo: false,
      personaKey: null,
      tagline: null,
      createdAt: now,
    }).run();
    for (const b of answers.balances) {
      const accountId = newId();
      tx.insert(schema.accounts).values({
        id: accountId, userId, type: b.type, name: ACCOUNT_NAMES[b.type],
        balance: round2(b.balance), interestRate: b.interestRate, updatedAt: now,
      }).run();
      tx.insert(schema.balanceSnapshots).values({ id: newId(), accountId, balance: round2(b.balance), takenAt: now }).run();
    }
  });
  return userId;
}

/** User-pinned quick-add buttons (learned buttons are computed by the engine, not stored). */
export function listPinnedQuickAdd(userId: string): QuickAddButton[] {
  return db.select({
    id: schema.quickAddButtons.id,
    label: schema.quickAddButtons.label,
    amount: schema.quickAddButtons.amount,
    category: schema.quickAddButtons.category,
    merchant: schema.quickAddButtons.merchant,
  }).from(schema.quickAddButtons)
    .where(eq(schema.quickAddButtons.userId, userId))
    .orderBy(asc(schema.quickAddButtons.sort))
    .all().map((b) => ({ ...b, hint: 'Pinned', suggestedNow: false }));
}

/** Remembers the last generated widget layout (groundwork for a dashboard that learns over time). */
export function saveLayout(userId: string, widgets: WidgetSpec[]): void {
  const generatedAt = nowIso();
  db.insert(schema.dashboardLayouts).values({ userId, widgets, generatedAt })
    .onConflictDoUpdate({ target: schema.dashboardLayouts.userId, set: { widgets, generatedAt } }).run();
}
