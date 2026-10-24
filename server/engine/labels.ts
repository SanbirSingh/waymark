// Engine view of the category taxonomy (shared/categories.ts is the single source of truth).
import { CATEGORIES, CATEGORY_KEYS, type CategoryKind, type CpiLink } from '../../shared/categories.ts';
import type { GoalKind, LifeStage, TxCategory } from '../../shared/types.ts';

/** Lower-case category labels for use inside sentences ("your food delivery spending"). */
export const CATEGORY_LABEL: Record<TxCategory, string> = Object.fromEntries(
  CATEGORY_KEYS.map((c) => [c, CATEGORIES[c].label.toLowerCase()]),
) as Record<TxCategory, string>;

export const LIFE_STAGE_LABEL: Record<LifeStage, string> = {
  starting_out: 'Starting out',
  building: 'Building',
  first_home: 'Saving for a first home',
  family: 'Family',
  established: 'Established',
  pre_retirement: 'Pre-retirement',
};

export const GOAL_KIND_LABEL: Record<GoalKind, string> = {
  emergency_fund: 'safety cushion',
  save_for_home: 'home savings',
  pay_off_debt: 'debt payoff',
  cut_spending: 'spending plan',
  big_purchase: 'savings goal',
  start_investing: 'investing plan',
  get_organized: 'money plan',
};

export function kindOf(category: TxCategory): CategoryKind {
  return CATEGORIES[category].kind;
}

/**
 * Income = kind 'income' EXCEPT refunds: a refund returns earlier spending, so counting it as income
 * would inflate take-home and make income look more volatile than it is. Refunds are left out of
 * both income and spending.
 */
export function isIncomeCategory(category: TxCategory): boolean {
  return kindOf(category) === 'income' && category !== 'refund';
}

/** "Wants" in the 50/30/20 sense. */
export function isWantCategory(category: TxCategory): boolean {
  return kindOf(category) === 'want';
}

/**
 * Essentials = needs + debt payments. Minimum loan payments are must-pay bills, so they belong in the
 * essentials that size the safety cushion, even though the taxonomy tracks them as their own kind.
 */
export function isEssentialCategory(category: TxCategory): boolean {
  const kind = kindOf(category);
  return kind === 'need' || kind === 'debt';
}

export function isSavingCategory(category: TxCategory): boolean {
  return kindOf(category) === 'saving';
}

export function isDebtCategory(category: TxCategory): boolean {
  return kindOf(category) === 'debt';
}

export function cpiLinkOf(category: TxCategory): CpiLink {
  return CATEGORIES[category].cpi;
}

/** Categories whose prices a CPI component tracks. */
export function categoriesForCpi(link: Exclude<CpiLink, null>): TxCategory[] {
  return CATEGORY_KEYS.filter((c) => CATEGORIES[c].cpi === link);
}
