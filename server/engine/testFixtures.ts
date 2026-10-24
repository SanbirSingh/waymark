// Small hand-built fixtures shared by the engine tests.

import type {
  Account, AccountType, EconomySnapshot, Goal, GoalKind, Transaction, TxCategory, UserProfile,
} from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { CATEGORIES } from '../../shared/categories.ts';

export const TODAY = '2026-10-23';
export const LAST_3 = ['2026-07', '2026-08', '2026-09'];
export const PRIOR_3 = ['2026-04', '2026-05', '2026-06'];
export const SIX_MONTHS = [...PRIOR_3, ...LAST_3];

export function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'u1', displayName: 'Test', age: 30, province: 'ON', housing: 'rent', dependents: 0,
    monthlyTakeHome: 4000, payPattern: 'biweekly', monthlyEssentials: 2000, riskComfort: 'balanced',
    nudgeStyle: 'gentle', peerComparisonOptIn: false, struggles: [], goalText: '', isDemo: true,
    personaKey: null, tagline: null, ...overrides,
  };
}

let accountSeq = 0;
export function acct(type: AccountType, balance: number, interestRate: number | null = null): Account {
  accountSeq += 1;
  return { id: `a${accountSeq}`, userId: 'u1', type, name: type, balance, interestRate, updatedAt: '2026-10-01' };
}

let txSeq = 0;
export function tx(
  date: string, amount: number, category: TxCategory, direction: 'in' | 'out' = CATEGORIES[category].kind === 'income' ? 'in' : 'out',
  merchant: string = category, accountId: string | null = null, time: string | null = null,
): Transaction {
  txSeq += 1;
  return { id: `t${txSeq}`, userId: 'u1', date, amount, direction, merchant, category, accountId, time, source: 'seed', note: null };
}

export interface MonthlyItem {
  category: TxCategory;
  amount: number;
  day?: number;
  merchant?: string;
  accountId?: string;
}

/** The same items in every listed month ('YYYY-MM'). */
export function everyMonth(months: string[], items: MonthlyItem[]): Transaction[] {
  return months.flatMap((m) => items.map((i) => tx(`${m}-${String(i.day ?? 2).padStart(2, '0')}`, i.amount, i.category, undefined, i.merchant, i.accountId ?? null)));
}

export function goal(kind: GoalKind, overrides: Partial<Goal> = {}): Goal {
  return {
    id: `g-${kind}`, userId: 'u1', kind, label: 'my goal', targetAmount: null, targetDate: null, sourceText: null,
    status: 'active', createdAt: '2026-07-01T00:00:00.000Z', ...overrides,
  };
}

export function makeEconomy(overrides: Partial<EconomySnapshot> = {}): EconomySnapshot {
  return {
    asOf: '2026-09-01', inflationYoY: 3.1, foodStoresYoY: 4.2, restaurantsYoY: 3.1, shelterYoY: 2.5, rentYoY: 5.4,
    gasolineYoY: 10, transportationYoY: 4, unemploymentRate: 6.5, unemploymentChange12m: -0.6, wageGrowthYoY: 3.2,
    realWageGrowthYoY: 0.1, householdSavingRate: 3.7, policyRate: 2.25, mortgage5yrRate: 6.19, sources: [], ...overrides,
  };
}

export function makeInput(overrides: Partial<EngineInput> = {}): EngineInput {
  return {
    profile: makeProfile(), accounts: [], transactions: [], goals: [], economy: null, benchmarks: [], today: TODAY,
    ...overrides,
  };
}

/** A steady renter: $4,000 in, $1,900 needs, $500 wants, $300 to savings, 6 months of history. */
export function steadyTransactions(): Transaction[] {
  return everyMonth(SIX_MONTHS, [
    { category: 'salary', amount: 2000, day: 1 }, { category: 'salary', amount: 2000, day: 15 },
    { category: 'rent', amount: 1500 }, { category: 'groceries', amount: 400 },
    { category: 'entertainment', amount: 200 }, { category: 'shopping', amount: 300 },
    { category: 'transfer_savings', amount: 300 },
  ]);
}
