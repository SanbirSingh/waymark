// Spending breakdown by taxonomy group over the last N full calendar months (same months as features).
import { CATEGORIES, GROUPS, type CategoryGroup } from '../../shared/categories.ts';
import type { SpendingResponse } from '../../shared/api.ts';
import type { Account, AccountType, TxCategory } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { fullMonthsBefore, monthBounds, monthKey } from './dates.ts';
import { activeMonths, paymentAccountId } from './features.ts';
import { clamp, round, safeDiv } from './format.ts';
import { isDebtCategory, isIncomeCategory, kindOf } from './labels.ts';

const DEBT_ACCOUNT_TYPES: readonly AccountType[] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit', 'mortgage'];

/** Mortgage payments link to their own account, else to the user's single mortgage (if exactly one). */
function mortgageAccountFor(accountId: string | null, accounts: Account[]): string | null {
  if (accountId) return accountId;
  const mortgages = accounts.filter((a) => a.type === 'mortgage');
  return mortgages.length === 1 ? mortgages[0]?.id ?? null : null;
}

/**
 * Monthly averages over the last `months` full calendar months (1–12). Months before the user's
 * history starts (or a partial first month) are not counted. Shares are of total outflow, which
 * includes savings transfers and loan payments, so the groups add up to 100%.
 */
export function spendingSummary(input: EngineInput, monthsRequested: number): SpendingResponse {
  const months = clamp(Math.round(monthsRequested), 1, 12);
  const window = fullMonthsBefore(input.today, months);
  const active = activeMonths(input.transactions, window);
  const divisor = Math.max(1, active.length);
  const inWindow = new Set(active);
  const byCategory = new Map<TxCategory, number>();
  const byLoan = new Map<string, number>();
  let income = 0;

  for (const tx of input.transactions) {
    if (!inWindow.has(monthKey(tx.date))) continue;
    if (kindOf(tx.category) === 'income') {
      if (tx.direction === 'in' && isIncomeCategory(tx.category)) income += tx.amount;
      continue;
    }
    const signed = tx.direction === 'out' ? tx.amount : -tx.amount;
    byCategory.set(tx.category, (byCategory.get(tx.category) ?? 0) + signed);
    if (isDebtCategory(tx.category) || tx.category === 'mortgage') {
      const id = tx.category === 'mortgage' ? mortgageAccountFor(tx.accountId, input.accounts) : paymentAccountId(tx, input.accounts);
      if (id) byLoan.set(id, (byLoan.get(id) ?? 0) + signed);
    }
  }

  const total = [...byCategory.values()].reduce((s, v) => s + Math.max(0, v), 0) / divisor;
  const groups = GROUPS.filter((g) => g.id !== 'income').map((g) => groupView(g.id, g.label, byCategory, divisor, total))
    .filter((g) => g.monthly > 0)
    .sort((a, b) => b.monthly - a.monthly || a.group.localeCompare(b.group));

  const loans = input.accounts
    .filter((a) => DEBT_ACCOUNT_TYPES.includes(a.type))
    .map((a) => ({ accountId: a.id, name: a.name, monthly: round(Math.max(0, byLoan.get(a.id) ?? 0) / divisor), balance: round(a.balance) }))
    .sort((a, b) => b.monthly - a.monthly || a.name.localeCompare(b.name));

  const first = window[0] ?? monthKey(input.today);
  const last = window[window.length - 1] ?? first;
  return {
    months, from: monthBounds(active[0] ?? first)[0], to: monthBounds(last)[1],
    income: round(income / divisor), groups, loans,
  };
}

function groupView(
  group: CategoryGroup, label: string, byCategory: Map<TxCategory, number>, divisor: number, total: number,
): SpendingResponse['groups'][number] {
  const categories = [...byCategory.entries()]
    .filter(([c, v]) => CATEGORIES[c].group === group && v > 0)
    .map(([category, v]) => ({ category, label: CATEGORIES[category].label, monthly: round(v / divisor) }))
    .filter((c) => c.monthly > 0)
    .sort((a, b) => b.monthly - a.monthly || a.category.localeCompare(b.category));
  const monthly = round(categories.reduce((s, c) => s + c.monthly, 0));
  return { group, label, monthly, share: round(safeDiv(monthly, total), 3), categories };
}
