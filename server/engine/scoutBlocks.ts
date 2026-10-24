// Ask Scout visual blocks. Scout (AI) only chooses which block to show and with which parameters;
// every number in a block is computed here from the user's own data.
//
// Spending above income (left-over ≤ 0, Oct 24, 2026 QA fix): savings can't grow, so a savings projection
// switches to a free-up-first projection (a cap on the top flexible category, sized like Plan's caps) or, with
// nothing to cap, a flat line; compare blocks give savings options no "months to target", put a cap option
// first, and the framing facts/summary say "Spending is above income, so savings can't grow yet".
// Change % for a category/group cites the detected trend signal (whole percent) when there is one.
import { CATEGORIES, CATEGORY_KEYS, GROUPS, type CategoryGroup } from '../../shared/categories.ts';
import type { SuggestionView } from '../../shared/api.ts';
import type {
  AffordBlock, CashflowBlock, CategoryTrendBlock, CompareBlock, EconomyBlock, GoalProgressBlock, ProjectionBlock,
  ScoutBlock, ScoutBlockRequest, SpendingBreakdownBlock, TransactionsBlock,
} from '../../shared/scout.ts';
import type { Features, StrategyTemplateId, TxCategory, UserProfile, WhyBreakdown } from '../../shared/types.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { EngineInput } from './types.ts';
import { checkAffordability } from './afford.ts';
import { estimateTrueCost, extrasPhrase, inferPurchaseContext } from './trueCost.ts';
import { addDays, fullMonthsBefore, monthBounds, monthKey } from './dates.ts';
import { cpiForCategory } from './economy.ts';
import {
  activeMonths, emergencyTargetAmount, isHighInterest, loanPaymentsByAccount, monthlySurplus, primaryActiveGoal, STARTER_BUFFER,
} from './features.ts';
import { payoffMonths, rateForPayoff } from './finance.ts';
import { capitalize, formatCad, formatMonths, formatPct, formatShare, round, roundDownTo, safeDiv } from './format.ts';
import { isIncomeCategory, kindOf } from './labels.ts';
import { merchantKey } from './merchants.ts';
import { capCandidates } from './goalPlans.ts';
import { cappedCategories } from './rules/helpers.ts';
import { avalancheTarget, fitCheck, projectPlan, SAVINGS_TEMPLATES } from './projection.ts';
import { trendForCategory, trendForGroup } from './trends.ts';
import { economyForStat, goalSnapshot } from './widgets.ts';

export interface ScoutBlockContext {
  /** ISO timestamp of the question. */
  now: string;
  /** The user's current top pending suggestion (from the service, which owns ids). */
  suggestion?: SuggestionView | null;
  /** detectTrends for the same input: change % then matches Trends and suggestions. */
  signals?: TrendSignal[];
  /** The user's own question: true-cost details (distance, nights…) are read only from these words. */
  question?: string;
}

/** The framing line when spending is above income (facts + deterministic summaries). */
export const NO_GROWTH_LINE = "Spending is above income, so savings can't grow yet.";
const NO_CONSTRAINTS = { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] };

/** A recurring savings template (a one-time move from idle cash doesn't need monthly room). */
function needsMonthlyRoom(template: StrategyTemplateId): boolean {
  return SAVINGS_TEMPLATES.includes(template) && template !== 'move_idle_cash';
}

/**
 * The cap Plan would start with when nothing is left over (top flexible category, deficit sizing),
 * skipping categories that already have an active cap (never suggest a duplicate strategy).
 */
function freeUpCap(input: EngineInput, f: Features, signals: TrendSignal[] | undefined): { category: TxCategory; cap: number; freed: number } | null {
  const capped = cappedCategories(input);
  const top = capCandidates(f, signals ?? [], { ...NO_CONSTRAINTS, avoidCategories: capped }, true)[0];
  return top ? { category: top.category, cap: top.cap, freed: top.freed } : null;
}

const MAX_TRANSACTIONS = 10;
const MAX_COMPARE = 3;
const SPENDING_GROUPS: CategoryGroup[] = GROUPS.map((g) => g.id).filter((g) => g !== 'income' && g !== 'savings');
const GROUP_LABEL = new Map(GROUPS.map((g) => [g.id, g.label]));
const MONTH_NAME = new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function monthLabel(key: string): string {
  return MONTH_NAME.format(new Date(`${key}-15T00:00:00Z`));
}

function isSpending(category: TxCategory): boolean {
  const kind = kindOf(category);
  return kind !== 'income' && kind !== 'saving';
}

function isCategory(value: unknown): value is TxCategory {
  return typeof value === 'string' && (CATEGORY_KEYS as string[]).includes(value);
}

function isGroup(value: unknown): value is CategoryGroup {
  return typeof value === 'string' && GROUPS.some((g) => g.id === value);
}

// ---------------------------------------------------------------------------
// Monthly ledger over arbitrary windows
// ---------------------------------------------------------------------------

interface MonthTotals {
  income: number;
  byCategory: Map<TxCategory, number>;
}

/** Per-month income and net outflow per category, for months with full history only. */
function monthTotals(input: EngineInput, months: string[]): Map<string, MonthTotals> {
  const active = new Set(activeMonths(input.transactions, months));
  const out = new Map<string, MonthTotals>();
  for (const m of months) if (active.has(m)) out.set(m, { income: 0, byCategory: new Map() });
  for (const tx of input.transactions) {
    const t = out.get(monthKey(tx.date));
    if (!t) continue;
    if (kindOf(tx.category) === 'income') {
      if (tx.direction === 'in' && isIncomeCategory(tx.category)) t.income += tx.amount;
      continue;
    }
    const signed = tx.direction === 'out' ? tx.amount : -tx.amount;
    t.byCategory.set(tx.category, (t.byCategory.get(tx.category) ?? 0) + signed);
  }
  return out;
}

function avgBy(totals: Map<string, MonthTotals>, pick: (t: MonthTotals) => number): number {
  if (totals.size === 0) return 0;
  let sum = 0;
  for (const t of totals.values()) sum += pick(t);
  return sum / totals.size;
}

function spendIn(t: MonthTotals, match: (c: TxCategory) => boolean): number {
  let sum = 0;
  for (const [c, v] of t.byCategory) if (match(c)) sum += v;
  return Math.max(0, sum);
}

function wholePct(pct: number | null): number | null {
  return pct === null ? null : Math.round(pct);
}

function changePct(current: number, prior: number | null): number | null {
  if (prior === null || prior <= 0) return null;
  return round((current / prior - 1) * 100, 1);
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function spendingBreakdown(input: EngineInput, months: 1 | 3 | 6, focusGroup: CategoryGroup | null): SpendingBreakdownBlock | null {
  const window = fullMonthsBefore(input.today, months);
  const prior = fullMonthsBefore(input.today, months, months);
  const cur = monthTotals(input, window);
  if (cur.size === 0) return null;
  const before = monthTotals(input, prior);
  const groupAvg = (totals: Map<string, MonthTotals>, g: CategoryGroup): number =>
    avgBy(totals, (t) => spendIn(t, (c) => CATEGORIES[c].group === g && isSpending(c)));
  const total = avgBy(cur, (t) => spendIn(t, isSpending));
  const groups = SPENDING_GROUPS
    .map((g) => {
      const monthly = round(groupAvg(cur, g));
      return {
        group: g, label: GROUP_LABEL.get(g) ?? g, monthly, share: round(safeDiv(monthly, total), 3),
        changePct: before.size > 0 ? changePct(monthly, groupAvg(before, g)) : null,
      };
    })
    .filter((g) => g.monthly > 0)
    .sort((a, b) => b.monthly - a.monthly || a.group.localeCompare(b.group));
  const focus = focusGroup && groups.some((g) => g.group === focusGroup)
    ? {
      group: focusGroup,
      categories: CATEGORY_KEYS.filter((c) => CATEGORIES[c].group === focusGroup && isSpending(c))
        .map((c) => ({ category: c, label: CATEGORIES[c].label, monthly: round(avgBy(cur, (t) => spendIn(t, (x) => x === c))) }))
        .filter((c) => c.monthly > 0)
        .sort((a, b) => b.monthly - a.monthly),
    }
    : null;
  const keys = [...cur.keys()];
  const first = keys[0] ?? window[0] ?? '';
  const last = keys[keys.length - 1] ?? first;
  const title = keys.length === 1 ? `Where your money went · ${monthLabel(first)}` : `Where your money went · last ${keys.length} months`;
  return {
    type: 'spending_breakdown', title, from: monthBounds(first)[0], to: monthBounds(last)[1], months: keys.length,
    total: round(total), groups, focus,
  };
}

function categoryTrend(
  input: EngineInput, category: TxCategory | null, group: CategoryGroup | null, months: 3 | 6 | 12, signals?: TrendSignal[],
): CategoryTrendBlock | null {
  if (category === null && group === null) return null;
  const match = (c: TxCategory): boolean => (category ? c === category : CATEGORIES[c].group === group && isSpending(c));
  const window = fullMonthsBefore(input.today, Math.max(months, 6));
  const totals = monthTotals(input, window);
  const series = [...totals.entries()].map(([month, t]) => ({ month, amount: round(spendIn(t, match)) }));
  if (series.length === 0 || series.every((p) => p.amount === 0)) return null;
  const last3 = series.slice(-3);
  const prior3 = series.length >= 6 ? series.slice(-6, -3) : [];
  const avg = (ps: { amount: number }[]): number => ps.reduce((s, p) => s + p.amount, 0) / Math.max(1, ps.length);
  const priceCategory = category ?? CATEGORY_KEYS.find((c) => CATEGORIES[c].group === group && CATEGORIES[c].cpi !== null) ?? null;
  const name = category ? CATEGORIES[category].label : GROUP_LABEL.get(group ?? 'other') ?? 'Spending';
  const points = series.slice(-months);
  const signal = signals ? (category ? trendForCategory(signals, category) : group ? trendForGroup(signals, group) : null) : null;
  const signalPct = signal?.changePct ?? null;
  return {
    type: 'category_trend', title: `${name} · last ${points.length} months`, category, group: category ? null : group, points,
    changePct: signalPct ?? (prior3.length === 3 ? wholePct(changePct(avg(last3), avg(prior3))) : null),
    priceChangePct: priceCategory ? cpiForCategory(input.economy, priceCategory)?.pct ?? null : null,
  };
}

function cashflow(input: EngineInput, months: 3 | 6 | 12): CashflowBlock | null {
  const totals = monthTotals(input, fullMonthsBefore(input.today, months));
  if (totals.size === 0) return null;
  const points = [...totals.entries()].map(([month, t]) => ({ month, income: round(t.income), spend: round(spendIn(t, isSpending)) }));
  const avgLeftOver = round(points.reduce((s, p) => s + p.income - p.spend, 0) / points.length);
  return { type: 'cashflow', title: `Money in vs out · last ${points.length} months`, points, avgLeftOver };
}

/** A sensible default monthly amount when Scout didn't name one. null = nothing sensible. */
function defaultMonthly(template: StrategyTemplateId, category: TxCategory | null, f: Features, input: EngineInput): number | null {
  if (template === 'category_cap') {
    const spend = category ? f.categoryMonthly[category] ?? 0 : 0;
    return spend > 0 ? roundDownTo(spend * 0.8, 10) : null;
  }
  if (template === 'move_idle_cash') return f.idleChequing >= 50 ? roundDownTo(f.idleChequing, 50) : null;
  const half = roundDownTo(monthlySurplus(f) * 0.5, 10);
  if (template === 'debt_avalanche' && !avalancheTarget(input.accounts)) return null;
  return half >= 10 ? half : 25;
}

function savingsTarget(template: StrategyTemplateId, f: Features, input: EngineInput): number | null {
  const goal = primaryActiveGoal(input.goals);
  if (template === 'starter_buffer') return Math.max(0, 1000 - f.cushionBalance) || null;
  if (template === 'fhsa_contribution') return 8000;
  if (goal?.targetAmount && goal.kind !== 'pay_off_debt') return goal.targetAmount;
  const gap = emergencyTargetAmount(f) - f.cushionBalance;
  return gap > 0 ? round(gap) : null;
}

function resolvePlan(
  template: StrategyTemplateId, monthlyAmount: number | null, category: TxCategory | null, f: Features, input: EngineInput,
): { monthly: number; category: TxCategory | null } | null {
  if (template === 'category_cap' && !category) return null;
  // A starter buffer is pointless once the cushion already holds it.
  if (template === 'starter_buffer' && f.cushionBalance >= STARTER_BUFFER) return null;
  const monthly = monthlyAmount !== null && Number.isFinite(monthlyAmount) && monthlyAmount > 0
    ? round(monthlyAmount) : defaultMonthly(template, category, f, input);
  return monthly === null ? null : { monthly, category: template === 'category_cap' ? category : null };
}

function projection(
  input: EngineInput, f: Features, template: StrategyTemplateId, monthlyAmount: number | null, category: TxCategory | null,
  signals?: TrendSignal[],
): ProjectionBlock | null {
  if (monthlySurplus(f) <= 0 && needsMonthlyRoom(template)) {
    // Free up first: the cap that frees money, not a savings line that can't grow.
    const cap = freeUpCap(input, f, signals);
    if (cap) {
      const block = projection(input, f, 'category_cap', cap.cap, cap.category);
      return block ? { ...block, title: `Free up first: cap ${CATEGORIES[cap.category].label.toLowerCase()} at ${formatCad(cap.cap)}/month` } : null;
    }
  }
  const plan = resolvePlan(template, monthlyAmount, category, f, input);
  if (!plan) return null;
  const targetAmount = template === 'category_cap' || template === 'debt_avalanche' ? null : savingsTarget(template, f, input);
  const proj = projectPlan(
    { template, monthlyAmount: plan.monthly, targetAmount, category: plan.category, startDate: input.today },
    { features: f, accounts: input.accounts, goal: primaryActiveGoal(input.goals), transactions: input.transactions },
  );
  const noRoom = monthlySurplus(f) <= 0 && needsMonthlyRoom(template);
  return {
    type: 'projection', title: noRoom ? `${proj.label}: no room to save yet` : `${proj.label} with ${formatCad(plan.monthly)}/month`, projection: proj,
    fit: fitCheck(plan.monthly, f, { template, category: plan.category }),
  };
}

const TEMPLATE_NOUN: Record<StrategyTemplateId, string> = {
  auto_transfer_payday: 'auto-transfer', category_cap: 'cap', debt_avalanche: 'extra on debt', starter_buffer: 'starter buffer',
  move_idle_cash: 'move idle cash', fhsa_contribution: 'FHSA', round_up: 'round-ups',
};

function monthsToTarget(template: StrategyTemplateId, monthly: number, f: Features, input: EngineInput): number | null {
  if (template === 'category_cap' || monthly <= 0) return null;
  if (monthlySurplus(f) <= 0 && needsMonthlyRoom(template)) return null; // no room: savings can't grow
  if (template === 'debt_avalanche') {
    const debts = input.accounts.filter(isHighInterest);
    const target = debts.length > 0 ? debts : input.accounts.filter((a) => a.id === avalancheTarget(input.accounts)?.id);
    const balance = target.reduce((s, a) => s + a.balance, 0);
    const rates = target.map(rateForPayoff);
    if (balance <= 0 || rates.some((r) => r === null)) return null;
    const rate = safeDiv(target.reduce((s, a, i) => s + a.balance * (rates[i] ?? 0), 0), balance);
    const payments = loanPaymentsByAccount(input);
    const current = target.reduce((s, a) => s + (payments.get(a.id) ?? 0), 0);
    return payoffMonths(balance, rate, current + monthly);
  }
  const target = savingsTarget(template, f, input);
  return target ? Math.ceil(target / monthly) : null;
}

function compare(
  input: EngineInput, f: Features, requested: { template: StrategyTemplateId; monthlyAmount: number | null; category: TxCategory | null }[],
  signals?: TrendSignal[],
): CompareBlock | null {
  const noRoom = monthlySurplus(f) <= 0;
  let options = requested;
  if (noRoom) {
    // Free up first: the cap that frees money goes in front of savings options that can't grow yet.
    const caps = requested.filter((o) => o.template === 'category_cap');
    const cap = caps.length === 0 ? freeUpCap(input, f, signals) : null;
    const lead = cap ? [{ template: 'category_cap' as const, monthlyAmount: cap.cap, category: cap.category }] : caps;
    options = [...lead, ...requested.filter((o) => o.template !== 'category_cap')];
  }
  const built = options.slice(0, MAX_COMPARE).map((o) => {
    const plan = resolvePlan(o.template, o.monthlyAmount, o.category, f, input);
    if (!plan) return null;
    const what = o.template === 'category_cap' && plan.category ? `cap ${CATEGORIES[plan.category].label.toLowerCase()}` : TEMPLATE_NOUN[o.template];
    return {
      label: `${formatCad(plan.monthly)}/month ${what}`,
      monthlyAmount: plan.monthly,
      monthsToTarget: monthsToTarget(o.template, plan.monthly, f, input),
      fit: fitCheck(plan.monthly, f, { template: o.template, category: plan.category }),
    };
  }).filter((o): o is NonNullable<typeof o> => o !== null);
  if (built.length < 2) return null;
  const words = ['', '', 'Two', 'Three'];
  const title = noRoom ? 'Free up money first' : `${words[built.length] ?? built.length} ways compared`;
  return { type: 'compare', title, options: built };
}

/**
 * Afford block, judged on the true cost. The item comes from Scout (AI), so the purchase kind may come from it,
 * but numbers (distance, nights, people, monthly price) are read only from the user's own question.
 */
function afford(input: EngineInput, f: Features, item: string, price: number, question?: string): AffordBlock | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  const name = item.trim().slice(0, 80) || 'this purchase';
  const fromItem = inferPurchaseContext(name);
  const said = question ? inferPurchaseContext(question) : null;
  const kind = said && said.kind !== 'other' ? said.kind : fromItem.kind;
  const context = {
    kind,
    distanceKm: said?.distanceKm ?? null,
    roundTrips: said?.roundTrips ?? null,
    nights: kind === 'travel' ? said?.nights ?? null : null,
    people: said?.people ?? null,
    international: said?.international ?? fromItem.international,
    monthlyPrice: said?.monthlyPrice ?? null,
  };
  const trueCost = estimateTrueCost(price, context, {
    province: input.profile.province, features: f, economy: input.economy, today: input.today, item: question ?? name,
  });
  return { type: 'afford', result: checkAffordability(input, f, { item: name, price }, trueCost) };
}

function goalProgress(input: EngineInput, f: Features): GoalProgressBlock | null {
  const snap = goalSnapshot(input, f);
  if (!snap) return null;
  const onTrack = snap.status === 'ahead' || snap.status === 'on_track' ? true : snap.status === 'behind' ? false : null;
  return { type: 'goal_progress', goal: snap.goal, current: snap.current, target: snap.target, monthlyNeeded: snap.monthlyNeeded, onTrack };
}

function transactions(
  input: EngineInput, category: TxCategory | null, group: CategoryGroup | null, merchant: string | null, month: string | null, limit: number,
): TransactionsBlock | null {
  const validMonth = month !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null;
  if (month !== null && validMonth === null) return null;
  const [from, to] = validMonth ? monthBounds(validMonth) : [addDays(input.today, -30), input.today];
  const key = merchant ? merchantKey(merchant) : null;
  const matching = input.transactions
    .filter((t) => t.direction === 'out' && t.date >= from && t.date <= to && isSpending(t.category))
    .filter((t) => (category ? t.category === category : true))
    .filter((t) => (group ? CATEGORIES[t.category].group === group : true))
    .filter((t) => (key ? merchantKey(t.merchant) === key || merchantKey(t.merchant).includes(key) : true))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.time ?? '').localeCompare(a.time ?? '') || b.amount - a.amount);
  const n = Math.min(MAX_TRANSACTIONS, Math.max(1, Math.round(Number.isFinite(limit) ? limit : MAX_TRANSACTIONS)));
  const what = category ? CATEGORIES[category].label : group ? GROUP_LABEL.get(group) ?? 'Spending' : merchant?.trim() || 'Spending';
  const when = validMonth ? monthLabel(validMonth) : 'last 30 days';
  return {
    type: 'transactions', title: `${what} · ${when}`, total: round(matching.reduce((s, t) => s + t.amount, 0)),
    items: matching.slice(0, n),
  };
}

function economy(input: EngineInput, f: Features, stat: Parameters<typeof economyForStat>[2]): EconomyBlock | null {
  const pick = economyForStat(input, f, stat);
  if (!pick || !input.economy) return null;
  return { type: 'economy', label: pick.label, value: pick.value, unit: pick.unit, personalLink: pick.personalLink, asOf: input.economy.asOf };
}

/**
 * Builds one block from Scout's request. Requests are validated defensively (they come from an AI):
 * unknown categories/groups, non-positive prices, bad months or impossible plans give null.
 */
export function buildScoutBlock(req: ScoutBlockRequest, input: EngineInput, features: Features, ctx: ScoutBlockContext): ScoutBlock | null {
  const cat = (v: TxCategory | null): TxCategory | null | undefined => (v === null ? null : isCategory(v) ? v : undefined);
  const grp = (v: CategoryGroup | null): CategoryGroup | null | undefined => (v === null ? null : isGroup(v) ? v : undefined);
  switch (req.type) {
    case 'spending_breakdown': {
      const g = grp(req.focusGroup);
      if (g === undefined || ![1, 3, 6].includes(req.months)) return null;
      return spendingBreakdown(input, req.months, g);
    }
    case 'category_trend': {
      const c = cat(req.category);
      const g = grp(req.group);
      if (c === undefined || g === undefined || ![3, 6, 12].includes(req.months)) return null;
      return categoryTrend(input, c, g, req.months, ctx.signals);
    }
    case 'cashflow':
      return [3, 6, 12].includes(req.months) ? cashflow(input, req.months) : null;
    case 'projection': {
      const c = cat(req.category);
      if (c === undefined || !(req.template in TEMPLATE_NOUN)) return null;
      return projection(input, features, req.template, req.monthlyAmount, c, ctx.signals);
    }
    case 'afford':
      return afford(input, features, req.item, req.price, ctx.question);
    case 'goal_progress':
      return goalProgress(input, features);
    case 'compare': {
      const options = req.options.filter((o) => o.template in TEMPLATE_NOUN && cat(o.category) !== undefined);
      return options.length === req.options.length ? compare(input, features, options, ctx.signals) : null;
    }
    case 'transactions': {
      const c = cat(req.category);
      const g = grp(req.group);
      if (c === undefined || g === undefined) return null;
      return transactions(input, c, g, req.merchant, req.month, req.limit);
    }
    case 'economy':
      return economy(input, features, req.stat);
    case 'suggestion':
      return ctx.suggestion ? { type: 'suggestion', suggestion: ctx.suggestion } : null;
  }
}

// ---------------------------------------------------------------------------
// Facts for the AI framing, and a deterministic one-liner fallback
// ---------------------------------------------------------------------------

type Facts = Record<string, number | string | boolean>;

/** Every number (and key label) the framing may mention for this block. */
export function blockFacts(block: ScoutBlock): Facts {
  const f: Facts = {};
  // Amounts of $100+ are given in whole dollars so the framing reads "about $4,278", not "$4,277.95".
  const put = (k: string, v: number | string | boolean | null | undefined): void => {
    if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return;
    f[k] = typeof v === 'number' ? (Math.abs(v) >= 100 ? Math.round(v) : round(v, 2)) : v;
  };
  // The structured "Why?" rows travel as "Label: value" strings plus the one-line reason.
  // Spending above income: the framing must not promise growth.
  const putNoRoom = (leftOver: number): void => {
    if (leftOver > 0) return;
    put('spendingAboveIncome', true);
    put('monthlyShortfall', Math.max(0, -leftOver));
    put('savingsCanGrow', false);
    put('note', NO_GROWTH_LINE);
  };
  const putWhy = (prefix: string, w: WhyBreakdown): void => {
    w.now.forEach((r, i) => put(`${prefix}_now${i + 1}`, `${r.label}: ${r.value}`));
    w.expected.forEach((r, i) => put(`${prefix}_expected${i + 1}`, `${r.label}: ${r.value}`));
    if (w.because) put(`${prefix}_because`, w.because);
  };
  switch (block.type) {
    case 'spending_breakdown':
      put('spending_monthlyTotal', block.total);
      put('spending_months', block.months);
      put('spending_period', block.title);
      block.groups.slice(0, 5).forEach((g, i) => {
        put(`spending_group${i + 1}`, g.label);
        put(`spending_group${i + 1}_monthly`, g.monthly);
        put(`spending_group${i + 1}_sharePct`, round(g.share * 100));
        put(`spending_group${i + 1}_changePct`, wholePct(g.changePct));
      });
      block.focus?.categories.slice(0, 4).forEach((c, i) => {
        put(`focus_category${i + 1}`, c.label);
        put(`focus_category${i + 1}_monthly`, c.monthly);
      });
      break;
    case 'category_trend': {
      const last = block.points[block.points.length - 1];
      put('trend_name', block.title);
      put('trend_lastMonth', last?.month);
      put('trend_lastMonthAmount', last?.amount);
      put('trend_firstMonthAmount', block.points[0]?.amount);
      put('trend_changePct', wholePct(block.changePct));
      put('trend_priceChangePct', block.priceChangePct);
      break;
    }
    case 'cashflow': {
      const last = block.points[block.points.length - 1];
      put('cashflow_avgLeftOver', block.avgLeftOver);
      put('cashflow_months', block.points.length);
      put('cashflow_lastIncome', last?.income);
      put('cashflow_lastSpend', last?.spend);
      break;
    }
    case 'projection': {
      const p = block.projection;
      put('projection_label', p.label);
      put('projection_horizonMonths', p.horizonMonths);
      put('projection_target', p.target);
      put('projection_baselineEnd', p.baseline[p.baseline.length - 1]?.value);
      put('projection_withPlanEnd', p.withPlan[p.withPlan.length - 1]?.value);
      p.milestones.slice(0, 2).forEach((m, i) => {
        put(`projection_milestone${i + 1}`, m.label);
        put(`projection_milestone${i + 1}_month`, m.month);
      });
      if (block.fit) {
        put('fit_verdict', block.fit.verdict);
        put('fit_monthlyAmount', block.fit.monthlyAmount);
        put('fit_monthlyLeftOver', block.fit.monthlyLeftOver);
        putNoRoom(block.fit.monthlyLeftOver);
      }
      break;
    }
    case 'afford': {
      const r = block.result;
      put('afford_item', r.item);
      put('afford_price', r.price);
      put('afford_verdict', r.verdict);
      put('afford_cushionBefore', r.cushionBefore);
      put('afford_cushionAfter', r.cushionAfter);
      put('afford_monthsOfEssentialsAfter', r.monthsOfEssentialsAfter);
      put('afford_goalDelayMonths', r.goalDelayMonths);
      if (r.trueCost) {
        put('afford_stickerPrice', r.trueCost.basePrice);
        put('afford_trueCost', r.trueCost.oneTimeTotal);
        if (r.trueCost.monthlyAdded > 0) put('afford_monthlyAdded', r.trueCost.monthlyAdded);
        put('afford_firstYearCost', r.trueCost.firstYearCost);
        const extras = extrasPhrase(r.trueCost);
        if (extras) put('afford_trueCostExtras', extras);
        put('afford_trueCostIsEstimate', true);
      }
      putWhy('afford', r.why);
      for (const p of r.pathsToYes) {
        if (p.kind === 'save_monthly') { put('afford_saveMonthly', p.monthlyAmount); put('afford_saveMonths', p.months); }
        if (p.kind === 'cheaper_option') put('afford_cheaperPrice', p.price);
        if (p.kind === 'wait') put('afford_waitMonths', p.months);
      }
      break;
    }
    case 'goal_progress':
      put('goal_label', block.goal.label);
      put('goal_current', block.current);
      put('goal_target', block.target);
      put('goal_monthlyNeeded', block.monthlyNeeded);
      put('goal_onTrack', block.onTrack);
      break;
    case 'compare':
      block.options.forEach((o, i) => {
        put(`option${i + 1}`, o.label);
        put(`option${i + 1}_monthlyAmount`, o.monthlyAmount);
        put(`option${i + 1}_monthsToTarget`, o.monthsToTarget);
        put(`option${i + 1}_fit`, o.fit.verdict);
        put(`option${i + 1}_fitNote`, o.fit.note);
      });
      if (block.options[0]) putNoRoom(block.options[0].fit.monthlyLeftOver);
      break;
    case 'transactions': {
      const biggest = [...block.items].sort((a, b) => b.amount - a.amount)[0];
      put('transactions_title', block.title);
      put('transactions_total', block.total);
      put('transactions_count', block.items.length);
      put('transactions_biggestMerchant', biggest?.merchant);
      put('transactions_biggestAmount', biggest?.amount);
      break;
    }
    case 'economy':
      put('economy_label', block.label);
      put('economy_value', block.value);
      put('economy_unit', block.unit);
      put('economy_asOf', block.asOf);
      break;
    case 'suggestion':
      put('suggestion_title', block.suggestion.title);
      putWhy('suggestion', block.suggestion.why);
      break;
  }
  return f;
}

/** Deterministic ≤ 2-sentence answer from the first block (used when the AI framing is unavailable). */
export function blockSummary(block: ScoutBlock): string {
  switch (block.type) {
    case 'spending_breakdown': {
      const top = block.groups[0];
      const period = block.months === 1 ? `in ${monthLabel(block.from.slice(0, 7))}` : `a month over the last ${block.months} months`;
      return top
        ? `You spent about ${formatCad(block.total)} ${period}. ${top.label} was the biggest share at ${formatShare(top.share)}.`
        : `You spent about ${formatCad(block.total)} ${period}.`;
    }
    case 'category_trend': {
      const name = block.title.split(' · ')[0] ?? 'This';
      if (block.changePct === null) return `Here's ${name.toLowerCase()} month by month.`;
      const dir = block.changePct >= 0 ? 'up' : 'down';
      const price = block.priceChangePct !== null ? ` Prices for it moved ${formatPct(block.priceChangePct, 1)} over a year.` : '';
      return `${name} is ${dir} ${formatPct(Math.abs(block.changePct))} over the last three months compared with the three before.${price}`;
    }
    case 'cashflow':
      return block.avgLeftOver >= 0
        ? `On average about ${formatCad(block.avgLeftOver)} a month is left after spending.`
        : `On average spending ran about ${formatCad(-block.avgLeftOver)} a month above income.`;
    case 'projection': {
      if (block.fit && block.fit.monthlyLeftOver <= 0) {
        const freed = block.projection.metric === 'freed_cash' ? block.projection.withPlan[1]?.value ?? 0 : 0;
        return freed > 0
          ? `${NO_GROWTH_LINE} ${block.title.replace(/^Free up first: cap/, 'Capping')} frees about ${formatCad(freed)} a month first.`
          : `${NO_GROWTH_LINE} Freeing up money with a spending cap comes first.`;
      }
      const fit = block.fit ? ` That ${block.fit.verdict === 'fits' ? 'fits' : block.fit.verdict === 'stretch' ? 'is a stretch for' : 'is more than'} your usual left-over.` : '';
      return `${block.title}: here's where it gets you compared with your current pace.${fit}`;
    }
    case 'afford':
      return block.result.reasons[0] ?? `Here's how ${formatCad(block.result.price)} fits your cushion.`;
    case 'goal_progress':
      return block.target
        ? `${capitalize(block.goal.label)}: ${formatCad(block.current)} of ${formatCad(block.target)} so far.`
        : `Here's where ${block.goal.label.toLowerCase()} stands.`;
    case 'compare':
      if ((block.options[0]?.fit.monthlyLeftOver ?? 1) <= 0) {
        return `${NO_GROWTH_LINE} ${block.options[0]?.label ?? 'A cap'} comes first, to free money each month.`;
      }
      return `Here are ${block.options.length} ways side by side, with how each fits your monthly left-over.`;
    case 'transactions':
      return `${block.title}: ${block.items.length} ${block.items.length === 1 ? 'purchase' : 'purchases'} shown, ${formatCad(block.total)} in total.`;
    case 'economy':
      return block.personalLink;
    case 'suggestion':
      return `Your one thing right now: ${block.suggestion.title.charAt(0).toLowerCase()}${block.suggestion.title.slice(1)}.`;
  }
}

// ---------------------------------------------------------------------------
// Starters
// ---------------------------------------------------------------------------

/** 3–4 personalised starter questions for an empty chat. */
export function scoutStarters(features: Features, _profile: UserProfile, input: EngineInput): string[] {
  const out: string[] = ['Where did my money go last month?'];
  const rising = (Object.entries(features.categoryTrendPct) as [TxCategory, number][])
    .filter(([c, v]) => kindOf(c) === 'want' && v >= 15 && (features.categoryMonthly[c] ?? 0) >= 50)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (rising) out.push(`Why is ${CATEGORIES[rising[0]].label.toLowerCase()} up?`);
  if (features.highInterestDebt > 0) out.push("What's the fastest way to clear my credit card?");
  if (features.cushionMonths < features.emergencyTargetMonths) out.push('How do I build my cushion faster?');
  else if (primaryActiveGoal(input.goals)) out.push('Am I on track for my goal?');
  if (out.length < 4) out.push('Can I afford a $1,200 laptop?');
  if (out.length < 3) out.push(`What does ${formatMonths(features.emergencyTargetMonths)} of savings look like for me?`);
  return out.slice(0, 4);
}
