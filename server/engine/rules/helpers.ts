import type {
  Account, Features, LearnTopic, RiskTag, RuleMeta, SuggestionAction, SuggestionDraft, TxCategory, WhyBreakdown,
} from '../../../shared/types.ts';
import type { RuleContext } from '../types.ts';
import { categoryName, leftOver, moneyIn, moneyOut, perMo, row, signedPerMo, why } from '../why.ts';
import { monthlySurplus } from '../features.ts';
import { formatCad, formatMonths, round, roundDownTo, safeDiv } from '../format.ts';
import { CATEGORY_LABEL, isWantCategory } from '../labels.ts';

export const REVIEWED_AT = '2026-10-23';
export const NEXT_REVIEW = '2027-10-23';
/** CRA-driven rules are reviewed when the next year's limits are published. */
export const NEXT_REVIEW_CRA = '2027-01-15';

/** Suggested monthly amounts never exceed this share of the observed monthly surplus. */
export const MAX_SURPLUS_SHARE = 0.5;
const MIN_MONTHLY = 10;
const MAX_PLAN_MONTHS = 60;

export function meta(
  id: string, title: string, usedFor: string, internalSource: string, nextReview: string = NEXT_REVIEW, version = 1,
): RuleMeta {
  return { id, version, title, usedFor, internalSource, phase: 'mvp', reviewedAt: REVIEWED_AT, nextReview };
}

export interface DraftParts {
  title: string;
  reason: string;
  /** Structured now / expected / because, from the same numbers as `reason`. */
  why: WhyBreakdown;
  riskTag: RiskTag;
  priority: number;
  action: SuggestionAction;
  facts: Record<string, number | string | boolean>;
}

/**
 * Boolean fact set by every rule that suggests cutting spending (template 'category_cap'): true when
 * the rule's own share-of-income threshold is met. recommend() keeps a cap only when this is true or
 * a trend shows the capped spending moving the wrong way (see capJustified in recommend.ts).
 */
export const INCOME_SHARE_TRIGGER = 'incomeShareTrigger';

/** Rules never pick evidence: recommend() attaches the matching trend signal (null here). */
export function draft(m: RuleMeta, parts: DraftParts): SuggestionDraft {
  const facts: Record<string, number | string | boolean> = {};
  for (const [k, v] of Object.entries(parts.facts)) facts[k] = typeof v === 'number' ? round(v) : v;
  return { ruleId: m.id, ruleVersion: m.version, ...parts, facts, evidence: null };
}

/** The most we will suggest per month: half the surplus, rounded down to $10. 0 when there's no room. */
export function affordableMonthly(features: Features): number {
  const cap = roundDownTo(monthlySurplus(features) * MAX_SURPLUS_SHARE, 10);
  return cap >= MIN_MONTHLY ? cap : 0;
}

/** Monthly amount for a target: the ideal amount, limited by affordableMonthly(). 0 = no room. */
export function sizeMonthly(features: Features, ideal: number): number {
  const cap = affordableMonthly(features);
  if (cap === 0) return 0;
  const wanted = Math.max(MIN_MONTHLY, roundDownTo(ideal, 10));
  return Math.min(cap, wanted);
}

/** Months to save `target` at `monthly`; null when it would take longer than we'd honestly plan for. */
export function monthsToReach(target: number, monthly: number): number | null {
  if (target <= 0) return 0;
  if (monthly <= 0) return null;
  const months = Math.ceil(target / monthly);
  return months <= MAX_PLAN_MONTHS ? months : null;
}

/** Plan horizon used when the full target is out of reach: we promise a first year, not the target. */
export const PLAN_HORIZON_MONTHS = 12;

export interface SavingsPlan {
  months: number;
  targetAmount: number;
  reachable: boolean;
}

/** Either the full target in N months, or (when that's over 5 years away) a first 12-month step. */
export function savingsPlan(target: number, monthly: number): SavingsPlan {
  const months = monthsToReach(target, monthly);
  if (months !== null && months > 0) return { months, targetAmount: target, reachable: true };
  return { months: PLAN_HORIZON_MONTHS, targetAmount: monthly * PLAN_HORIZON_MONTHS, reachable: false };
}

/** "gets you there in about 4 months" / "adds $1,200 over a year as a first step". */
export function planPhrase(plan: SavingsPlan): string {
  return plan.reachable
    ? `gets you there in about ${formatMonths(plan.months)}`
    : `adds ${formatCad(plan.targetAmount)} over a year as a first step`;
}

export interface CategoryAmount {
  category: TxCategory;
  monthly: number;
}

/** Largest "want" category by monthly average (deterministic tie-break by name). */
export function topWantCategory(features: Features, exclude: TxCategory[] = []): CategoryAmount | null {
  const wants = (Object.entries(features.categoryMonthly) as [TxCategory, number][])
    .filter(([c, v]) => isWantCategory(c) && !exclude.includes(c) && v > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const top = wants[0];
  return top ? { category: top[0], monthly: top[1] } : null;
}

/** Categories that already have an ACTIVE cap: cap rules pick the next category instead of a duplicate. */
export function cappedCategories(input: RuleContext['input']): TxCategory[] {
  return (input.strategies ?? [])
    .filter((s) => s.status === 'active' && s.template === 'category_cap' && s.category !== null)
    .flatMap((s) => (s.category ? [s.category] : []));
}

/** A 20% trim of a category, rounded down to $10. */
export function trimmedCap(monthly: number): number {
  return roundDownTo(monthly * 0.8, 10);
}

/**
 * When there is no monthly surplus, savings suggestions turn into a cap on the biggest flexible
 * category so the user frees room first. Returns null when there is nothing flexible to cap.
 */
export function capInstead(
  m: RuleMeta, ctx: RuleContext, purpose: string, priority: number, facts: DraftParts['facts'],
): SuggestionDraft | null {
  const top = topWantCategory(ctx.features, cappedCategories(ctx.input));
  if (!top) return null;
  const cap = trimmedCap(top.monthly);
  const freed = top.monthly - cap;
  const label = CATEGORY_LABEL[top.category];
  const surplus = monthlySurplus(ctx.features);
  return draft(m, {
    title: `Cap ${label} at ${formatCad(cap)}/month`,
    reason: `About ${formatCad(ctx.features.monthlySpend)} goes out each month against ${formatCad(ctx.features.monthlyIncome)} coming in, so there's no room yet to ${purpose}. ` +
      `Capping ${label} (about ${formatCad(top.monthly)} a month) at ${formatCad(cap)} frees about ${formatCad(freed)} a month to start.`,
    riskTag: 'low',
    priority,
    action: { kind: 'create_strategy', template: 'category_cap', monthlyAmount: cap, months: 3, targetAmount: null, category: top.category },
    // Only called when there is no affordable room (spending takes ~all of income): that is the threshold.
    facts: {
      ...facts, monthlySurplus: surplus, capCategory: top.category, categoryMonthly: top.monthly, cap, freedMonthly: freed,
      [INCOME_SHARE_TRIGGER]: true,
    },
    why: capWhy(ctx.features, top.category, top.monthly, cap,
      surplus < 0 ? "Spending is above income, so savings can't grow." : `There's no room left over yet to ${purpose}.`),
  });
}

/** Shared "cap a category" why: money in/out, left over, the category → cap, frees up, new left over. */
export function capWhy(f: Features, category: TxCategory, monthly: number, cap: number, because: string): WhyBreakdown {
  const freed = monthly - cap;
  const name = categoryName(category);
  return why(
    [moneyIn(f), moneyOut(f), leftOver(f), row(name, perMo(monthly))],
    [row(`Cap ${name.toLowerCase()}`, perMo(cap)), row('Frees up', signedPerMo(freed), 'positive'), leftOver(f, freed)],
    because,
  );
}

export function learn(topic: LearnTopic): SuggestionAction {
  return { kind: 'learn', topic };
}

export function monthlyInterest(account: Account, assumedRate: number): number {
  const rate = account.interestRate ?? assumedRate;
  return safeDiv(account.balance * rate, 1200);
}
