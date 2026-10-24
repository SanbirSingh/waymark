// Spending rules: food category cap (with CPI context), 50/30/20 insight, subscriptions, round-ups.

import type { SuggestionDraft, TxCategory } from '../../../shared/types.ts';
import type { Rule, RuleContext } from '../types.ts';
import * as W from '../why.ts';
import { fullMonthsBefore, monthKey } from '../dates.ts';
import { cpiForCategory, priceVsVolumeSentence } from '../economy.ts';
import { hasObservedHistory, monthlySurplus } from '../features.ts';
import { formatCad, formatPct, formatShare, round, roundDownTo, safeDiv } from '../format.ts';
import { CATEGORY_LABEL } from '../labels.ts';
import { categoryChangePct } from '../trends.ts';
import { affordableMonthly, cappedCategories, draft, INCOME_SHARE_TRIGGER, meta, topWantCategory, trimmedCap } from './helpers.ts';

/** Food spending is flagged when it rose ≥ 15% vs the prior 3 months, or eating out exceeds ~8% of income. */
const FOOD_TREND_TRIGGER = 15;
const FOOD_SHARE_TRIGGER = 0.08;
const FOOD_MIN_MONTHLY = 50;
const FOOD_CATEGORIES: TxCategory[] = ['food_delivery', 'restaurants'];

const foodMeta = meta(
  'category_cap_food', 'Cap food delivery / restaurants', 'Spending insights, overspending on food',
  'Common budgeting guidance (category caps) + Statistics Canada CPI for price context',
);

interface FoodPick {
  category: TxCategory;
  monthly: number;
  trend: number | null;
}

function pickFoodCategory(ctx: RuleContext): FoodPick | null {
  const f = ctx.features;
  const capped = cappedCategories(ctx.input);
  // One change % everywhere: the trend signal's (whole percent) when detected, else the features' trend.
  const picks: FoodPick[] = FOOD_CATEGORIES
    .filter((c) => !capped.includes(c))
    .map((c) => ({ category: c, monthly: f.categoryMonthly[c] ?? 0, trend: categoryChangePct(ctx.signals, f, c) }))
    .filter((p) => p.monthly >= FOOD_MIN_MONTHLY);
  const rising = picks
    .filter((p) => p.trend !== null && p.trend >= FOOD_TREND_TRIGGER)
    .sort((a, b) => increase(b) - increase(a) || a.category.localeCompare(b.category));
  if (rising[0]) return rising[0];
  const total = picks.reduce((s, p) => s + p.monthly, 0);
  if (!overFoodShare(total, f.monthlyIncome)) return null;
  return [...picks].sort((a, b) => b.monthly - a.monthly || a.category.localeCompare(b.category))[0] ?? null;
}

/** Eating out (restaurants + delivery) above ~8% of take-home: the share-of-income trigger. */
function overFoodShare(foodTotal: number, monthlyIncome: number): boolean {
  return monthlyIncome > 0 && foodTotal > monthlyIncome * FOOD_SHARE_TRIGGER;
}

function increase(p: FoodPick): number {
  if (p.trend === null) return 0;
  return p.monthly - p.monthly / (1 + p.trend / 100);
}

function foodCap(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const pick = pickFoodCategory(ctx);
  if (!pick) return null;
  const label = CATEGORY_LABEL[pick.category];
  const isRising = pick.trend !== null && pick.trend >= FOOD_TREND_TRIGGER;
  const before = isRising && pick.trend !== null ? pick.monthly / (1 + pick.trend / 100) : pick.monthly;
  const cap = isRising ? roundDownTo(Math.max(before, pick.monthly * 0.75), 10) : trimmedCap(pick.monthly);
  const freed = round(pick.monthly - cap);
  const price = cpiForCategory(ctx.input.economy, pick.category);
  const foodTotal = FOOD_CATEGORIES.reduce((s, c) => s + (f.categoryMonthly[c] ?? 0), 0);

  let head: string;
  if (isRising && pick.trend !== null) {
    head = price
      ? priceVsVolumeSentence(price, label, pick.trend)
      : `Your ${label} spending rose ${formatPct(pick.trend)} over the last three months, to about ${formatCad(pick.monthly)} a month.`;
  } else {
    head = `Restaurants and delivery come to about ${formatCad(foodTotal)} a month, ${formatShare(safeDiv(foodTotal, f.monthlyIncome))} of your take-home.`;
  }
  const where = isRising ? ', about where it was,' : '';
  return draft(foodMeta, {
    title: `Cap ${label} at ${formatCad(cap)}/month`,
    why: W.why(
      [
        W.row(W.categoryName(pick.category), W.perMo(pick.monthly)),
        ...(isRising && pick.trend !== null ? [W.row('3-month change', W.signedPct(pick.trend), 'caution' as const)] : []),
        ...(price ? [W.row('Prices, past year', `${price.pct < 0 ? '−' : '+'}${W.pct(Math.abs(price.pct), 1)}`)] : []),
        ...(!isRising ? [W.row('Eating out, of income', W.pct(safeDiv(foodTotal, f.monthlyIncome) * 100), 'caution' as const)] : []),
      ],
      [W.row(`Cap ${W.categoryName(pick.category).toLowerCase()}`, W.perMo(cap)), W.row('Frees up', W.signedPerMo(freed), 'positive')],
      isRising
        ? (price && pick.trend !== null && pick.trend > Math.abs(price.pct) * 3 ? "You're ordering more often; prices rose much less." : 'This rose faster than your usual spending.')
        : 'Eating out takes a big share of your take-home.',
    ),
    reason: `${head} Capping it at ${formatCad(cap)} a month${where} frees about ${formatCad(freed)}.`,
    riskTag: 'low',
    priority: 65,
    action: { kind: 'create_strategy', template: 'category_cap', monthlyAmount: cap, months: 3, targetAmount: null, category: pick.category },
    facts: {
      category: pick.category, monthlyAvg: pick.monthly, trendPct: pick.trend ?? 'n/a', cap, freedMonthly: freed,
      foodShareOfIncome: round(safeDiv(foodTotal, f.monthlyIncome), 3),
      priceChangePct: price?.pct ?? 'n/a',
      [INCOME_SHARE_TRIGGER]: overFoodShare(foodTotal, f.monthlyIncome),
    },
  });
}

// ---------------------------------------------------------------------------

const splitMeta = meta(
  'split_50_30_20', '50/30/20 spending split', 'Spending insights', 'Common rule of thumb (50/30/20)',
);
const WANTS_TRIGGER = 0.4;

function split503020(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (f.split.wants <= WANTS_TRIGGER || f.monthlyIncome <= 0) return null;
  if (!hasObservedHistory(ctx.input.transactions, ctx.input.today)) return null;
  const top = topWantCategory(f, cappedCategories(ctx.input));
  if (!top) return null;
  const cap = trimmedCap(top.monthly);
  const freed = round(top.monthly - cap);
  const points = Math.round(safeDiv(freed, f.monthlyIncome) * 100);
  const label = CATEGORY_LABEL[top.category];
  const closer = points >= 1 ? `moves you about ${points} ${points === 1 ? 'point' : 'points'} closer` : `frees about ${formatCad(freed)} a month`;
  return draft(splitMeta, {
    title: 'Bring wants closer to 30%',
    why: W.why(
      [W.row('Wants', W.pct(f.split.wants * 100), 'caution'), W.row('Needs', W.pct(f.split.needs * 100)), W.row('Savings', W.pct(f.split.savings * 100)),
        W.row(W.categoryName(top.category), W.perMo(top.monthly))],
      [W.row(`Cap ${W.categoryName(top.category).toLowerCase()}`, W.perMo(cap)), W.row('Frees up', W.signedPerMo(freed), 'positive')],
      'A common guideline is about half needs, a third wants, a fifth savings.',
    ),
    reason: `About ${formatShare(f.split.wants)} of your take-home goes to wants, versus roughly 30% in the common 50/30/20 guideline. ` +
      `Capping ${label} at ${formatCad(cap)} a month ${closer}.`,
    riskTag: 'low',
    priority: 45,
    action: { kind: 'create_strategy', template: 'category_cap', monthlyAmount: cap, months: 3, targetAmount: null, category: top.category },
    facts: {
      needsShare: f.split.needs, wantsShare: f.split.wants, savingsShare: f.split.savings,
      capCategory: top.category, categoryMonthly: top.monthly, cap, freedMonthly: freed,
      // Fires only when wants exceed 40% of take-home: that is the share-of-income threshold.
      [INCOME_SHARE_TRIGGER]: true,
    },
  });
}

// ---------------------------------------------------------------------------

const subsMeta = meta(
  'subscriptions_review', 'Review recurring subscriptions', 'Spending insights',
  'Common budgeting guidance (review recurring charges)',
);

function subscriptionMerchants(ctx: RuleContext): string[] {
  const months = new Set(fullMonthsBefore(ctx.input.today, 3));
  const names = ctx.input.transactions
    .filter((t) => t.category === 'subscriptions' && t.direction === 'out' && months.has(monthKey(t.date)))
    .map((t) => t.merchant.trim().toLowerCase());
  return [...new Set(names)].sort();
}

function subscriptions(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const monthly = f.categoryMonthly.subscriptions ?? 0;
  if (monthly <= 0) return null;
  const count = subscriptionMerchants(ctx).length;
  if (monthly < 50 && count < 4 && monthly <= f.monthlyIncome * 0.03) return null;
  const avg = round(safeDiv(monthly, Math.max(1, count)));
  const countText = count > 0 ? `${count} ${count === 1 ? 'subscription' : 'subscriptions'}` : 'subscriptions';
  return draft(subsMeta, {
    title: `Review ${formatCad(monthly)}/month in subscriptions`,
    why: W.why(
      [W.row('Subscriptions', count > 0 ? String(count) : 'Several'), W.row('Monthly total', W.perMo(monthly)), W.row('Per year', W.cad(monthly * 12), 'caution')],
      [W.row('Cancel one', `${W.signedCad(avg * 12)}/yr`, 'positive')],
      'Most people find one or two they no longer use.',
    ),
    reason: `You have ${countText} adding up to about ${formatCad(monthly)} a month (${formatCad(monthly * 12)} a year). ` +
      `Cancelling one ${formatCad(avg)} subscription you no longer use saves about ${formatCad(avg * 12)} a year.`,
    riskTag: 'low',
    priority: 35,
    action: { kind: 'review', what: 'subscriptions' },
    facts: { subscriptionsMonthly: monthly, subscriptionCount: count, averageSubscription: avg },
  });
}

// ---------------------------------------------------------------------------

const roundUpMeta = meta(
  'round_up_savings', 'Round-up micro-savings', 'Users with a small surplus',
  'Behavioural savings guidance (small automatic amounts)',
);
const ROUND_UP_MAX = 30;

function roundUp(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const surplus = monthlySurplus(f);
  const room = affordableMonthly(f);
  if (surplus <= 0 || surplus >= 300 || room === 0 || f.cushionMonths >= f.emergencyTargetMonths) return null;
  const monthly = Math.min(room, ROUND_UP_MAX);
  return draft(roundUpMeta, {
    title: `Round up purchases (about ${formatCad(monthly)}/month)`,
    why: W.why(
      [W.moneyIn(f), W.moneyOut(f), W.leftOver(f)],
      [W.row('Round-ups', W.perMo(monthly)), W.row('In a year', W.signedCad(monthly * 12), 'positive')],
      'Small automatic amounts add up without a budget overhaul.',
    ),
    reason: `With about ${formatCad(surplus)} left in a typical month, small automatic amounts still add up. ` +
      `Rounding purchases up, about ${formatCad(monthly)} a month, adds ${formatCad(monthly * 12)} in a year.`,
    riskTag: 'low',
    priority: 40,
    action: { kind: 'create_strategy', template: 'round_up', monthlyAmount: monthly, months: 12, targetAmount: monthly * 12 },
    facts: { monthlySurplus: surplus, monthlyAmount: monthly, yearlyTotal: monthly * 12 },
  });
}

export const SPENDING_RULES: Rule[] = [
  { meta: foodMeta, evaluate: foodCap },
  { meta: splitMeta, evaluate: split503020 },
  { meta: subsMeta, evaluate: subscriptions },
  { meta: roundUpMeta, evaluate: roundUp },
];
