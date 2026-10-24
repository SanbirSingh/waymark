// Safety-net rules: starter buffer, emergency fund, cash flow, irregular income, pay yourself first.
// Reasons are at most two short sentences, built from the user's own numbers.

import type { Features, PayPattern, SuggestionDraft, TxCategory } from '../../../shared/types.ts';
import type { Rule, RuleContext } from '../types.ts';
import * as W from '../why.ts';
import { fullMonthsBefore } from '../dates.ts';
import {
  activeMonths, buildLedgers, emergencyTargetAmount, hasObservedHistory, monthlySurplus, STARTER_BUFFER,
} from '../features.ts';
import { formatCad, formatMonths, formatPct, formatPoints, joinList, round, roundUpTo, safeDiv } from '../format.ts';
import { CATEGORY_LABEL, isSavingCategory } from '../labels.ts';
import {
  affordableMonthly, capInstead, cappedCategories, capWhy, draft, INCOME_SHARE_TRIGGER, learn, meta, planPhrase, savingsPlan, sizeMonthly, topWantCategory,
  trimmedCap,
} from './helpers.ts';

/** Average monthly money moved to savings or investments. */
export function savingTransfers(f: Features): number {
  return (Object.entries(f.categoryMonthly) as [TxCategory, number][])
    .filter(([c]) => isSavingCategory(c))
    .reduce((s, [, v]) => s + v, 0);
}

// ---------------------------------------------------------------------------

const starterMeta = meta(
  'starter_buffer', 'Starter buffer of about $1,000', 'Early-stage users before bigger goals',
  'Common planning guidance (starter emergency buffer)',
);

function starterBuffer(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (f.cushionBalance >= STARTER_BUFFER) return null;
  const gap = roundUpTo(STARTER_BUFFER - f.cushionBalance, 10);
  const facts = { cushionBalance: f.cushionBalance, starterBuffer: STARTER_BUFFER, gap };
  const monthly = sizeMonthly(f, gap / 3);
  if (monthly === 0) return capInstead(starterMeta, ctx, 'build a starter buffer', 90, facts);
  const plan = savingsPlan(gap, monthly);
  const have = f.cushionBalance > 0 ? `You have ${formatCad(f.cushionBalance)} set aside` : `You don't have money set aside yet`;
  return draft(starterMeta, {
    title: `Build a ${formatCad(STARTER_BUFFER)} starter buffer`,
    why: W.why(
      [W.row('Cushion', W.cad(f.cushionBalance), 'caution'), W.row('Starter buffer', W.cad(STARTER_BUFFER)), W.row('Still to save', W.cad(gap))],
      [W.row('Save', W.perMo(monthly)), plan.reachable
        ? W.row('Reached in', W.months(plan.months), 'positive')
        : W.row('First year', W.signedCad(plan.targetAmount), 'positive')],
      'A small buffer covers surprises without reaching for a credit card.',
    ),
    reason: `${have}; a starter buffer of about ${formatCad(STARTER_BUFFER)} covers small surprises without a credit card. ` +
      `Putting ${formatCad(monthly)} a month toward it ${planPhrase(plan)}.`,
    riskTag: 'low',
    priority: 90,
    action: { kind: 'create_strategy', template: 'starter_buffer', monthlyAmount: monthly, months: plan.months, targetAmount: plan.targetAmount },
    facts: { ...facts, monthlyAmount: monthly, months: plan.months, reachable: plan.reachable, monthlySurplus: monthlySurplus(f) },
  });
}

// ---------------------------------------------------------------------------

const emergencyMeta = meta(
  'emergency_fund', 'Emergency fund of 3–6 months of essentials', 'Purchase checks, savings goals',
  'FCAC guidance (emergency fund 3–6 months of essentials)',
);

function targetReasons(ctx: RuleContext): string[] {
  const { profile, economy } = ctx.input;
  const why: string[] = [];
  if (profile.payPattern === 'irregular' || ctx.features.incomeVolatility > 0.25) why.push('income that varies');
  if (profile.dependents > 0) why.push(profile.dependents === 1 ? 'someone who depends on you' : 'people who depend on you');
  if ((economy?.unemploymentChange12m ?? 0) >= 0.5) why.push('a softer job market');
  return why;
}

function emergencyFund(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (f.cushionBalance < STARTER_BUFFER || f.cushionMonths >= f.emergencyTargetMonths || f.monthlyEssentials <= 0) return null;
  const targetAmount = emergencyTargetAmount(f);
  const gap = roundUpTo(targetAmount - f.cushionBalance, 10);
  const facts = {
    cushionBalance: f.cushionBalance, cushionMonths: f.cushionMonths, monthlyEssentials: f.monthlyEssentials,
    targetMonths: f.emergencyTargetMonths, targetAmount, gap,
  };
  const monthly = sizeMonthly(f, gap / 12);
  if (monthly === 0) return capInstead(emergencyMeta, ctx, 'grow your safety cushion', 80, facts);
  const plan = savingsPlan(gap, monthly);
  const why = targetReasons(ctx);
  const fit = why.length > 0 ? `, given ${joinList(why)}` : '';
  return draft(emergencyMeta, {
    title: `Grow your cushion to ${formatMonths(f.emergencyTargetMonths)}`,
    why: W.why(
      [W.cushion(f), W.row('Covers', W.months(f.cushionMonths), 'caution'), W.row('Target', `${W.months(f.emergencyTargetMonths)} · ${W.cad(targetAmount)}`.length <= W.VALUE_MAX ? `${W.months(f.emergencyTargetMonths)} · ${W.cad(targetAmount)}` : W.months(f.emergencyTargetMonths))],
      [W.row('Auto-save', W.perMo(monthly)), plan.reachable
        ? W.row('Target reached in', W.months(plan.months), 'positive')
        : W.row('First year', W.signedCad(plan.targetAmount), 'positive')],
      why.length > 0 ? `Extra months help with ${why[0]}.` : 'A few months of essentials covers a job loss or a big repair.',
    ),
    reason: `Your savings cover ${formatMonths(f.cushionMonths)} of essentials; common guidelines suggest ${formatMonths(f.emergencyTargetMonths)} (${formatCad(targetAmount)}) for you${fit}. ` +
      (plan.reachable
        ? `An automatic ${formatCad(monthly)} a month closes the ${formatCad(gap)} gap in about ${formatMonths(plan.months)}.`
        : `An automatic ${formatCad(monthly)} a month adds ${formatCad(plan.targetAmount)} toward the ${formatCad(gap)} gap in the first year.`),
    riskTag: 'low',
    priority: 80,
    action: { kind: 'create_strategy', template: 'auto_transfer_payday', monthlyAmount: monthly, months: plan.months, targetAmount: plan.targetAmount },
    facts: { ...facts, monthlyAmount: monthly, months: plan.months, reachable: plan.reachable, monthlySurplus: monthlySurplus(f) },
  });
}

// ---------------------------------------------------------------------------

const negativeMeta = meta(
  'negative_cash_flow', 'Spend less than comes in', 'Users spending more than their income',
  'Common planning guidance (positive monthly cash flow)',
);
/** Gaps smaller than this are noise in a manual-entry app (one late bill), not a cash-flow problem. */
function meaningfulGap(income: number): number {
  return Math.max(50, income * 0.02);
}

function negativeCashFlow(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const deficit = -monthlySurplus(f);
  if (deficit < meaningfulGap(f.monthlyIncome) || !hasObservedHistory(ctx.input.transactions, ctx.input.today)) return null;
  const top = topWantCategory(f, cappedCategories(ctx.input));
  const facts = { monthlyIncome: f.monthlyIncome, monthlySpend: f.monthlySpend, monthlyGap: deficit };
  const head = `About ${formatCad(f.monthlySpend)} goes out each month and ${formatCad(f.monthlyIncome)} comes in, a gap of ${formatCad(deficit)}.`;
  // Highest base priority: fixing cash flow comes before every other plan.
  const priority = 100;
  if (!top) {
    return draft(negativeMeta, {
      title: 'Find where the monthly gap comes from', reason: `${head} Reviewing your bills and balances is the first step to close it.`,
      why: W.why([W.moneyIn(f), W.moneyOut(f), W.leftOver(f)], [W.row('Aim for left over', '≥ $0/mo', 'positive')],
        "Spending is above income, so savings can't grow."),
      riskTag: 'low', priority, action: { kind: 'review', what: 'balances' }, facts,
    });
  }
  const cap = trimmedCap(top.monthly);
  const freed = round(top.monthly - cap);
  const label = CATEGORY_LABEL[top.category];
  const closes = freed >= deficit ? 'closing the gap' : `about ${formatPct(safeDiv(freed, deficit) * 100)} of the gap`;
  return draft(negativeMeta, {
    title: `Cap ${label} at ${formatCad(cap)}/month`,
    why: capWhy(f, top.category, top.monthly, cap, "Spending is above income, so savings can't grow."),
    reason: `${head} Capping ${label} at ${formatCad(cap)} frees about ${formatCad(freed)} a month, ${closes}.`,
    riskTag: 'low',
    priority,
    action: { kind: 'create_strategy', template: 'category_cap', monthlyAmount: cap, months: 3, targetAmount: null, category: top.category },
    // Fires only when spending exceeds income by a meaningful gap: that is the share-of-income threshold.
    facts: { ...facts, capCategory: top.category, categoryMonthly: top.monthly, cap, freedMonthly: freed, [INCOME_SHARE_TRIGGER]: true },
  });
}

// ---------------------------------------------------------------------------

const unemploymentMeta = meta(
  'unemployment_cushion', 'Strengthen the cushion when unemployment rises', 'Economy-aware cushion messaging',
  'Statistics Canada Labour Force Survey (context) + FCAC emergency fund guidance',
);

function unemploymentCushion(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const e = ctx.input.economy;
  if (!e || e.unemploymentRate === null || e.unemploymentChange12m === null) return null;
  if (e.unemploymentChange12m < 0.5 || f.cushionMonths >= f.emergencyTargetMonths) return null;
  return draft(unemploymentMeta, {
    title: 'Give your cushion extra room',
    why: W.why(
      [W.row('Unemployment', W.pct(e.unemploymentRate, 1)), W.row('Change in a year', `+${formatPoints(e.unemploymentChange12m).replace(' points', ' pts').replace(' point', ' pt')}`, 'caution'), W.cushionMonthsRow(f)],
      [W.row('Cushion target', W.months(f.emergencyTargetMonths))],
      'A bigger cushion gives you more time if work slows down.',
    ),
    reason: `Unemployment is at ${formatPct(e.unemploymentRate, 1)}, up ${formatPoints(e.unemploymentChange12m)} from a year ago. ` +
      `With ${formatMonths(f.cushionMonths)} of essentials set aside, building toward ${formatMonths(f.emergencyTargetMonths)} gives you more breathing room.`,
    riskTag: 'low',
    priority: 70,
    action: learn('emergency_fund'),
    facts: {
      unemploymentRate: e.unemploymentRate, unemploymentChange12m: e.unemploymentChange12m,
      cushionMonths: f.cushionMonths, targetMonths: f.emergencyTargetMonths, asOf: e.asOf,
    },
  });
}

// ---------------------------------------------------------------------------

const irregularMeta = meta(
  'irregular_income_buffer', 'Payday percentage + bigger cushion for variable income', 'Freelance, gig, commission earners',
  'Common planning guidance for variable income (percentage-of-pay saving, larger buffer)',
);

function incomeRange(ctx: RuleContext): { min: number; max: number; months: number } | null {
  const months = activeMonths(ctx.input.transactions, fullMonthsBefore(ctx.input.today, 6));
  if (months.length < 3) return null;
  const ledgers = buildLedgers(ctx.input.transactions, months);
  const incomes = months.map((m) => ledgers.get(m)?.income ?? 0);
  return { min: Math.min(...incomes), max: Math.max(...incomes), months: months.length };
}

function irregularIncome(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  if (ctx.input.profile.payPattern !== 'irregular' && f.incomeVolatility <= 0.25) return null;
  const targetAmount = emergencyTargetAmount(f);
  const gap = Math.max(0, roundUpTo(targetAmount - f.cushionBalance, 10));
  const facts = { incomeVolatility: f.incomeVolatility, targetMonths: f.emergencyTargetMonths, targetAmount, gap };
  const monthly = sizeMonthly(f, f.monthlyIncome * 0.1);
  if (monthly === 0) return capInstead(irregularMeta, ctx, 'set aside part of each payment', 75, facts);
  const pct = Math.max(1, Math.round(safeDiv(monthly, f.monthlyIncome) * 100));
  const range = incomeRange(ctx);
  const head = range
    ? `Your income ranged from ${formatCad(range.min)} to ${formatCad(range.max)} a month recently.`
    : 'Your income varies from month to month.';
  const plan = gap > 0 ? savingsPlan(gap, monthly) : null;
  const months = plan?.months ?? 12;
  return draft(irregularMeta, {
    title: `Save ${pct}% of every payment`,
    why: W.why(
      range
        ? [W.row('Lowest month', W.cad(range.min), 'caution'), W.row('Highest month', W.cad(range.max)), W.cushionMonthsRow(f)]
        : [W.moneyIn(f), W.cushionMonthsRow(f)],
      [W.row('Save each payment', `${pct}%`), W.row('About', W.perMo(monthly), 'positive'), W.row('Cushion target', W.months(f.emergencyTargetMonths))],
      'Saving a share of every payment smooths out slow months.',
    ),
    reason: `${head} Moving about ${pct}% of every payment (${formatCad(monthly)} in an average month) to savings smooths out slow months and builds toward a ${f.emergencyTargetMonths}-month cushion.`,
    riskTag: 'low',
    priority: 75,
    action: { kind: 'create_strategy', template: 'auto_transfer_payday', monthlyAmount: monthly, months, targetAmount: plan?.targetAmount ?? null },
    facts: { ...facts, percentOfPay: pct, monthlyAmount: monthly, months, incomeMin: range?.min ?? 0, incomeMax: range?.max ?? 0 },
  });
}

// ---------------------------------------------------------------------------

const payYourselfMeta = meta(
  'pay_yourself_first', 'Automatic transfer on payday', 'Users with a surplus that is not being saved',
  'Common planning principle (pay yourself first)',
);

const PAYDAYS_PER_MONTH: Record<PayPattern, number> = { biweekly: 26 / 12, semimonthly: 2, monthly: 1, irregular: 1 };
const PAY_PERIOD: Record<PayPattern, string> = { biweekly: 'payday', semimonthly: 'payday', monthly: 'payday', irregular: 'payment' };

function payYourselfFirst(ctx: RuleContext): SuggestionDraft | null {
  const f = ctx.features;
  const surplus = monthlySurplus(f);
  const transfers = savingTransfers(f);
  if (surplus < 100 || f.cushionBalance < STARTER_BUFFER || transfers >= f.monthlyIncome * 0.1) return null;
  const monthly = affordableMonthly(f);
  if (monthly === 0) return null;
  const pattern = ctx.input.profile.payPattern;
  const perPayday = roundUpTo(monthly / PAYDAYS_PER_MONTH[pattern], 5);
  const saved = transfers > 0 ? `only ${formatCad(transfers)} of it goes to savings` : 'none of it goes to savings';
  return draft(payYourselfMeta, {
    title: `Auto-save ${formatCad(perPayday)} every ${PAY_PERIOD[pattern]}`,
    why: W.why(
      [W.moneyIn(f), W.moneyOut(f), W.leftOver(f), W.row('To savings now', W.perMo(transfers))],
      [W.row(`Auto-save per ${PAY_PERIOD[pattern]}`, W.cad(perPayday)), W.row('Per month', W.signedPerMo(monthly), 'positive')],
      'Saving right after payday happens before the money gets spent.',
    ),
    reason: `About ${formatCad(surplus)} is left after spending in a typical month, but ${saved}. ` +
      `An automatic ${formatCad(perPayday)} right after each ${PAY_PERIOD[pattern]} (${formatCad(monthly)} a month) saves it before it gets spent.`,
    riskTag: 'low',
    priority: 58,
    action: { kind: 'create_strategy', template: 'auto_transfer_payday', monthlyAmount: monthly, months: 12, targetAmount: null },
    facts: { monthlySurplus: surplus, currentTransfers: transfers, monthlyAmount: monthly, perPayday, payPattern: pattern },
  });
}

export const FOUNDATION_RULES: Rule[] = [
  { meta: starterMeta, evaluate: starterBuffer },
  { meta: emergencyMeta, evaluate: emergencyFund },
  { meta: negativeMeta, evaluate: negativeCashFlow },
  { meta: unemploymentMeta, evaluate: unemploymentCushion },
  { meta: irregularMeta, evaluate: irregularIncome },
  { meta: payYourselfMeta, evaluate: payYourselfFirst },
];
