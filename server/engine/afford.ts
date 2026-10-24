import type { AffordRequest, AffordResult, AffordVerdict, Features, Goal, GoalKind, PathToYes, TxCategory, WhyBreakdown } from '../../shared/types.ts';
import * as W from './why.ts';
import type { EngineInput } from './types.ts';
import { balanceOf, monthlySurplus, monthsOf, primaryActiveGoal, STARTER_BUFFER } from './features.ts';
import { capitalize, formatCad, formatMonths, round, roundDownTo, roundUpTo } from './format.ts';
import { capCandidates } from './goalPlans.ts';
import { CATEGORY_LABEL, isWantCategory } from './labels.ts';
import { PURCHASE_IMPACT_META } from './rules/index.ts';

/**
 * Payment assumption: a purchase is paid from liquid money beyond a chequing float of two weeks of
 * essentials (kept for bills). "Cushion" here = savings + TFSA + chequing above that float; FHSA and
 * RRSP money is never used. If that can't cover the price, the purchase would need borrowing, which
 * we treat as high-interest debt. The why rows label that pool "Savings + spare chequing" so it is never
 * silently confused with Home's cushion (savings + TFSA only).
 *
 * Small purchases (≤ $100, or ≤ 5% of monthly spending — whichever is larger) are judged against the
 * month, not the cushion: they fit when the usual left-over covers them (comfortable), are a stretch
 * when they have to come out of this month's flexible ("want") spending, and only fall back to the
 * cushion rules when there is no flexible spending to swap. A cushion already below its floor shouldn't
 * make an $80 purchase "would hurt".
 *
 * Paths to yes (every non-comfortable verdict gets at least one when the numbers allow):
 * - left-over ≤ 0 → "free up $X/mo first" (X = the monthly gap, or — exactly at income — the price spread
 *   over 12 months; category = the cap Plan would start with),
 *   then, if the usual caps free more than the gap, saving from that post-cap money;
 * - save monthly at ≤ half the left-over (≤ 36 months), a cheaper option, or waiting (≤ 36 months);
 * - when none of those fit, the price that half the left-over saves within 36 months (cheaper option).
 */
export const CHEQUING_FLOAT_MONTHS = 14 / 30.4375;
const SAVE_PATH_SURPLUS_SHARE = 0.5;
const MAX_PATH_MONTHS = 36;
const GOAL_DELAY_TOLERANCE_MONTHS = 1;
/** Small purchase: at most this much, or this share of monthly spending (whichever is larger). */
export const SMALL_PURCHASE_MAX = 100;
export const SMALL_PURCHASE_SPEND_SHARE = 0.05;
/** How many of Plan's cap candidates a free-up path counts on (same as Plan's Balanced option). */
const FREE_UP_CAPS = 3;
const SAVINGS_GOALS: readonly GoalKind[] = ['emergency_fund', 'save_for_home', 'big_purchase', 'start_investing', 'pay_off_debt'];

interface Position {
  price: number;
  essentials: number;
  surplus: number;
  spareChequing: number;
  cushionBefore: number;
  cushionAfter: number;
  requiresBorrowing: boolean;
  floor: number;          // max(1 month of essentials, starter buffer)
  targetLow: number;
  targetHigh: number;
  targetMonths: number;
  goal: Goal | null;
  goalDelayMonths: number | null;
  delaysGoal: boolean;
  small: boolean;
  flexible: number;       // usual monthly "want" spending
  shortfall: number;      // monthly gap when spending is above income (≥ 0)
  freeUpCategory: TxCategory | null;
  capsFree: number;       // what Plan's usual caps would free per month
}

const NO_CONSTRAINTS = { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] };

function position(input: EngineInput, features: Features, rawPrice: number): Position {
  const price = Number.isFinite(rawPrice) ? Math.max(0, rawPrice) : 0;
  const essentials = features.monthlyEssentials;
  const surplus = monthlySurplus(features);
  const spareChequing = Math.max(0, balanceOf(input.accounts, 'chequing') - essentials * CHEQUING_FLOAT_MONTHS);
  const cushionBefore = features.cushionBalance + spareChequing;
  const goal = primaryActiveGoal(input.goals);
  const goalRelevant = goal !== null && SAVINGS_GOALS.includes(goal.kind) && price > 0;
  const goalDelayMonths = goalRelevant && surplus > 0 ? round(price / surplus, 1) : null;
  const flexible = (Object.entries(features.categoryMonthly) as [TxCategory, number][])
    .filter(([c]) => isWantCategory(c)).reduce((sum, [, v]) => sum + Math.max(0, Number.isFinite(v) ? v : 0), 0);
  const caps = surplus <= 0 ? capCandidates(features, [], NO_CONSTRAINTS, true).slice(0, FREE_UP_CAPS) : [];
  return {
    small: price > 0 && price <= Math.max(SMALL_PURCHASE_MAX, features.monthlySpend * SMALL_PURCHASE_SPEND_SHARE),
    flexible: round(flexible),
    shortfall: round(Math.max(0, -surplus)),
    freeUpCategory: caps[0]?.category ?? null,
    capsFree: caps.reduce((sum, c) => sum + c.freed, 0),
    price, essentials, surplus, spareChequing, cushionBefore,
    cushionAfter: round(Math.max(0, cushionBefore - price)),
    requiresBorrowing: price > cushionBefore,
    floor: Math.max(essentials, STARTER_BUFFER),
    targetLow: round(features.emergencyTargetMonths * essentials),
    targetHigh: round(6 * essentials),
    targetMonths: features.emergencyTargetMonths,
    goal: goalRelevant ? goal : null,
    goalDelayMonths,
    delaysGoal: goalRelevant && (surplus <= 0 || (goalDelayMonths ?? 0) > GOAL_DELAY_TOLERANCE_MONTHS),
  };
}

/** A small purchase paid from the month: left-over covers it, or it swaps out flexible spending. */
function smallVerdict(p: Position): AffordVerdict | null {
  if (!p.small || p.requiresBorrowing) return null;
  if (p.surplus >= p.price) return 'comfortable';
  if (p.flexible >= p.price) return 'stretch';
  return null;
}

function verdictFor(p: Position): AffordVerdict {
  const small = smallVerdict(p);
  if (small) return small;
  if (p.requiresBorrowing || p.cushionAfter < p.floor) return 'would_hurt';
  if (p.cushionAfter >= p.targetLow && !p.delaysGoal) return 'comfortable';
  return 'stretch';
}

// ---------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------

function essentialsPhrase(months: number): string {
  if (months < 0.5) return 'less than two weeks of essentials';
  if (months < 1) return 'less than a month of essentials';
  return `about ${formatMonths(months)} of essentials`;
}

function targetRange(p: Position): string {
  const months = p.targetMonths < 6 ? `${p.targetMonths}–6 months` : '6 months';
  const amounts = p.targetMonths < 6 ? `${formatCad(p.targetLow)}–${formatCad(p.targetHigh)}` : formatCad(p.targetHigh);
  return `${months} of essentials (${amounts})`;
}

function goalSentence(p: Position): string | null {
  if (!p.goal) return null;
  if (p.goalDelayMonths === null) {
    return `With little left over each month right now, it would be hard to rebuild toward your ${p.goal.label} afterwards.`;
  }
  if (!p.delaysGoal) return `It would set your ${p.goal.label} back by less than a month.`;
  return `It would also push your ${p.goal.label} back by about ${formatMonths(p.goalDelayMonths)}.`;
}

function verdictReasons(p: Position, verdict: AffordVerdict): string[] {
  const after = essentialsPhrase(monthsOf(p.cushionAfter, p.essentials));
  if (p.requiresBorrowing) {
    return [`Would need to borrow ${formatCad(borrowAmount(p))}: ${formatCad(p.price)} is more than your savings and spare chequing (${formatCad(p.cushionBefore)}), and borrowing often costs high interest.`];
  }
  if (smallVerdict(p) === 'comfortable') {
    return [`${formatCad(p.price)} fits in your usual ${formatCad(p.surplus)} left over in a month, so your savings stay untouched.`];
  }
  if (smallVerdict(p) === 'stretch') {
    const month = p.surplus < 0
      ? `Spending is already about ${formatCad(p.shortfall)} a month above income, so`
      : `It's more than your usual ${formatCad(Math.max(0, p.surplus))} left over, so`;
    return [`${month} this ${formatCad(p.price)} would need to replace other flexible spending this month (about ${formatCad(p.flexible)} a month), not come from savings.`];
  }
  if (verdict === 'would_hurt') {
    const below = p.cushionBefore < p.targetLow
      ? `You're already below a safe cushion of ${targetRange(p)}, and paying`
      : `Based on common guidelines, a safe cushion is ${targetRange(p)}. Paying`;
    const buffer = p.cushionAfter < STARTER_BUFFER ? `, under the ${formatCad(STARTER_BUFFER)} starter buffer` : '';
    return [`${below} ${formatCad(p.price)} would leave ${formatCad(p.cushionAfter)}, ${after}${buffer}.`];
  }
  if (verdict === 'comfortable') {
    const untouched = p.price <= p.spareChequing ? ' Spare cash in chequing covers it, so your savings stay untouched.' : '';
    const first = `After paying ${formatCad(p.price)}, you'd still have ${formatCad(p.cushionAfter)} set aside, ${after}, at or above the ${p.targetMonths}-month cushion that fits your situation.${untouched}`;
    return [first, goalSentence(p)].filter((s): s is string => s !== null);
  }
  const cushionPart = p.cushionAfter >= p.targetLow
    ? `Your cushion would stay at ${formatCad(p.cushionAfter)}, ${after}.`
    : `Paying ${formatCad(p.price)} would leave ${formatCad(p.cushionAfter)} set aside, ${after}. That keeps a basic safety net, but it's below the ${p.targetMonths}-month cushion that fits your situation.`;
  return [cushionPart, goalSentence(p)].filter((s): s is string => s !== null);
}

// ---------------------------------------------------------------------------
// Paths to yes
// ---------------------------------------------------------------------------

/**
 * Spread the price over months at no more than half the monthly surplus. If that isn't reachable
 * within 36 months (or there is no surplus), there is no honest save path: return null.
 */
function savePath(p: Position): { kind: 'save_monthly'; monthlyAmount: number; months: number } | null {
  const perMonth = p.surplus * SAVE_PATH_SURPLUS_SHARE;
  if (perMonth <= 0 || p.price <= 0) return null;
  for (let months = Math.max(1, Math.ceil(p.price / perMonth)); months <= MAX_PATH_MONTHS; months += 1) {
    const monthlyAmount = roundUpTo(p.price / months, 10);
    if (monthlyAmount <= perMonth) return { kind: 'save_monthly', monthlyAmount, months };
  }
  return null;
}

/** Highest price that would improve the verdict by one level (would_hurt → stretch, stretch → comfortable). */
function cheaperPrice(p: Position, verdict: AffordVerdict): number {
  const threshold = verdict === 'would_hurt' ? p.floor : p.targetLow;
  let max = p.cushionBefore - threshold;
  if (verdict === 'stretch' && p.goal && p.surplus > 0) max = Math.min(max, p.surplus * GOAL_DELAY_TOLERANCE_MONTHS);
  return roundDownTo(max, 10);
}

function waitMonths(p: Position, verdict: AffordVerdict): number | null {
  if (p.surplus <= 0) return null;
  const threshold = verdict === 'would_hurt' ? p.floor : p.targetLow;
  const need = p.price - (p.cushionBefore - threshold);
  if (need <= 0) return null;
  const months = Math.ceil(need / p.surplus);
  return months <= MAX_PATH_MONTHS ? months : null;
}

function borrowAmount(p: Position): number {
  return round(Math.max(0, p.price - p.cushionBefore));
}

/** Money left each month after the usual caps close the gap (left-over ≤ 0 only); 0 when they don't. */
function postCapSurplus(p: Position): number {
  return p.surplus <= 0 ? Math.max(0, p.capsFree - p.shortfall) : 0;
}

function paths(p: Position, verdict: AffordVerdict): PathToYes[] {
  if (verdict === 'comfortable') return [];
  const out: PathToYes[] = [];
  if (p.surplus <= 0) {
    // Spending above income: close the gap. Exactly at income: free enough to save the price over a year.
    const amount = p.shortfall > 0 ? Math.max(1, Math.round(p.shortfall)) : Math.max(10, roundUpTo(p.price / 12, 10));
    out.push({ kind: 'free_up', monthlyAmount: amount, category: p.freeUpCategory });
    const afterCaps = savePath({ ...p, surplus: postCapSurplus(p) });
    if (afterCaps) out.push(afterCaps);
    return out;
  }
  const save = savePath(p);
  if (save) out.push(save);
  const cheaper = smallVerdict(p) === 'stretch' ? 0 : cheaperPrice(p, verdict);
  if (cheaper > 0 && cheaper < p.price) out.push({ kind: 'cheaper_option', price: cheaper });
  const wait = smallVerdict(p) === 'stretch' ? null : waitMonths(p, verdict);
  if (wait !== null) out.push({ kind: 'wait', months: wait });
  if (out.length === 0) {
    // Nothing fits in 36 months at this price: the price half the left-over saves in 36 months.
    const reachable = roundDownTo(p.surplus * SAVE_PATH_SURPLUS_SHARE * MAX_PATH_MONTHS + Math.max(0, p.cushionBefore - p.floor), 10);
    if (reachable > 0 && reachable < p.price) out.push({ kind: 'cheaper_option', price: reachable });
  }
  return out;
}

function pathSentence(p: Position, verdict: AffordVerdict, list: PathToYes[]): string | null {
  if (verdict === 'comfortable') return null;
  const parts: string[] = [];
  let freeUp: string | null = null;
  for (const path of list) {
    if (path.kind === 'free_up') {
      const how = path.category ? ` (for example, a cap on ${CATEGORY_LABEL[path.category]})` : '';
      freeUp = `Free up about ${formatCad(path.monthlyAmount)} a month first${how} so money is left over each month`;
    } else if (path.kind === 'save_monthly') {
      const after = freeUp ? 'then ' : '';
      parts.push(`${after}saving about ${formatCad(path.monthlyAmount)}/month gets you there in ${formatMonths(path.months)} without touching your safety net`);
    } else if (path.kind === 'cheaper_option') {
      parts.push(`a version around ${formatCad(path.price)} or less fits much better`);
    } else if (parts.length === 0) {
      parts.push(`waiting about ${formatMonths(path.months)} lets your savings catch up first`);
    }
  }
  if (freeUp) return parts.length > 0 ? `${freeUp}; ${parts.join(', or ')}.` : `${freeUp}.`;
  if (parts.length === 0) return 'There isn\'t room in your monthly budget to save for this yet; freeing up some spending comes first.';
  return `${capitalize(parts.join(', or '))}.`;
}

const VERDICT_TONE: Record<AffordVerdict, 'positive' | 'caution' | 'negative'> = {
  comfortable: 'positive', stretch: 'caution', would_hurt: 'negative',
};

function affordBecause(p: Position, verdict: AffordVerdict): string {
  if (p.requiresBorrowing) return `Would need to borrow ${formatCad(borrowAmount(p))}; it costs more than your savings.`;
  const small = smallVerdict(p);
  if (small === 'comfortable') return 'Small enough to pay from what is left over this month.';
  if (small === 'stretch') return 'Small, but it has to replace other flexible spending this month.';
  if (verdict === 'would_hurt') {
    return p.cushionAfter < STARTER_BUFFER ? 'It would leave less than a starter buffer for surprises.' : 'It would leave less than a month of essentials set aside.';
  }
  if (verdict === 'stretch') {
    return p.cushionAfter >= p.targetLow ? 'Affordable, but it would slow down your goal.' : 'It keeps a safety net but drops you below your target cushion.';
  }
  return 'Your cushion stays at or above your target after buying.';
}

/** Structured why: cushion now → after buying, months covered, goal delay; one short reason. */
function affordWhy(p: Position, verdict: AffordVerdict): WhyBreakdown {
  const tone = VERDICT_TONE[verdict];
  const leftOverRow = W.row('Left over', W.signedPerMo(p.surplus), p.surplus < 0 ? 'caution' : null);
  const small = smallVerdict(p);
  if (small) {
    return W.why(
      [W.row('Price', W.cad(p.price)), leftOverRow, W.row('Flexible spending', W.perMo(p.flexible))],
      [W.row('Paid from', small === 'comfortable' ? 'Left over' : 'Flexible spend', tone),
        W.row('Savings + spare chequing', W.cad(p.cushionBefore))],
      affordBecause(p, verdict),
    );
  }
  const expected = p.requiresBorrowing
    ? [W.row('Would need to borrow', W.cad(borrowAmount(p)), 'negative')]
    : [W.row('After buying', W.cad(p.cushionAfter), tone), W.row('Months covered', W.months(monthsOf(p.cushionAfter, p.essentials)), tone)];
  if (p.goal && p.delaysGoal && p.goalDelayMonths !== null) expected.push(W.row('Goal delay', W.months(p.goalDelayMonths), 'caution'));
  return W.why(
    [W.row('Savings + spare chequing', W.cad(p.cushionBefore)), W.row('Essentials', W.perMo(p.essentials)), leftOverRow],
    expected,
    affordBecause(p, verdict),
  );
}

export function checkAffordability(input: EngineInput, features: Features, req: AffordRequest): AffordResult {
  const p = position(input, features, req.price);
  const verdict = verdictFor(p);
  const pathsToYes = paths(p, verdict);
  const pathText = pathSentence(p, verdict, pathsToYes);
  return {
    item: req.item,
    price: p.price,
    verdict,
    cushionBefore: round(p.cushionBefore),
    cushionAfter: p.cushionAfter,
    cushionTargetLow: p.targetLow,
    cushionTargetHigh: p.targetHigh,
    monthsOfEssentialsAfter: monthsOf(p.cushionAfter, p.essentials),
    goalDelayMonths: p.goalDelayMonths,
    reasons: pathText ? [...verdictReasons(p, verdict), pathText] : verdictReasons(p, verdict),
    pathsToYes,
    ruleIds: [PURCHASE_IMPACT_META.id, 'emergency_fund', 'starter_buffer'],
    why: affordWhy(p, verdict),
  };
}
