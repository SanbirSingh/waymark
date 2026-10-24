// Plan insights: where money for a goal could come from, in plain numbers (pure, deterministic).
// Shown in the plan chat before the "how fast?" question; the plan's own caps come from the same
// candidates (goalPlans.capCandidates), so an insight never promises money the plan can't find.
//
// - Subscriptions: ≥ 2 services in the last 3 full months and ≥ $20/mo. Frees = the average one
//   ("cancel one you don't use"), never the whole category.
// - Rising / big wants: capCandidates (rising, or > 8% of income; every want ≥ $30 when nothing is left
//   over), excluding subscriptions. Frees = the cap's money freed.
// - Skipped: categories the user said not to touch, and everything after "no cuts". At most 3, most freed first.
import type { MoneyInsight, PlanConstraints } from '../../shared/plans.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { Features } from '../../shared/types.ts';
import type { EngineInput } from './types.ts';
import { fullMonthsBefore, monthKey } from './dates.ts';
import { monthlySurplus } from './features.ts';
import { formatCad, round, roundDownTo } from './format.ts';
import { capCandidates, isRising } from './goalPlans.ts';
import { CATEGORY_LABEL } from './labels.ts';
import { displayMerchant } from './merchants.ts';

export const MAX_INSIGHTS = 3;
const SUBS_MIN_COUNT = 2;
const SUBS_MIN_MONTHLY = 20;
const MAX_MERCHANTS = 4;

/** Distinct subscription merchants in the last 3 full months, biggest spend first. */
export function subscriptionNames(input: EngineInput): string[] {
  const months = new Set(fullMonthsBefore(input.today, 3));
  const totals = new Map<string, { name: string; total: number }>();
  for (const t of input.transactions) {
    if (t.category !== 'subscriptions' || t.direction !== 'out' || !months.has(monthKey(t.date))) continue;
    const key = t.merchant.trim().toLowerCase();
    const entry = totals.get(key) ?? { name: displayMerchant(t.merchant), total: 0 };
    entry.total += t.amount;
    totals.set(key, entry);
  }
  return [...totals.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)).map((e) => e.name);
}

function subscriptionsInsight(input: EngineInput, f: Features): MoneyInsight | null {
  const monthly = f.categoryMonthly.subscriptions ?? 0;
  const names = subscriptionNames(input);
  if (names.length < SUBS_MIN_COUNT || monthly < SUBS_MIN_MONTHLY) return null;
  const average = roundDownTo(monthly / names.length, 1);
  return {
    id: 'subscriptions', kind: 'subscriptions', category: 'subscriptions',
    title: `${names.length} subscriptions · ${formatCad(monthly)}/mo`,
    detail: `Cancel one you don't use: about ${formatCad(average)} a month back`,
    monthly: round(monthly, 2), frees: average, merchants: names.slice(0, MAX_MERCHANTS),
  };
}

export function moneyInsights(input: EngineInput, f: Features, signals: TrendSignal[], constraints: PlanConstraints): MoneyInsight[] {
  if (constraints.noCuts) return [];
  const out: MoneyInsight[] = [];
  if (!constraints.avoidCategories.includes('subscriptions')) {
    const subs = subscriptionsInsight(input, f);
    if (subs) out.push(subs);
  }
  for (const c of capCandidates(f, signals, constraints, monthlySurplus(f) <= 0)) {
    if (c.category === 'subscriptions') continue;
    const name = CATEGORY_LABEL[c.category];
    const label = name.charAt(0).toUpperCase() + name.slice(1);
    const pct = c.rising ? isRising(c.category, f, signals).pct : null;
    out.push({
      id: `${c.rising ? 'rising' : 'big'}:${c.category}`, kind: c.rising ? 'rising' : 'big_spend', category: c.category,
      title: pct !== null && pct > 0 ? `${label} is up ${Math.round(pct)}%` : `${label} · ${formatCad(c.monthly)}/mo`,
      detail: c.rising ? `Back to ${formatCad(c.cap)} a month frees ${formatCad(c.freed)}` : `Capping it at ${formatCad(c.cap)} frees ${formatCad(c.freed)} a month`,
      monthly: c.monthly, frees: c.freed, merchants: [],
    });
  }
  return out.sort((a, b) => b.frees - a.frees || a.id.localeCompare(b.id)).slice(0, MAX_INSIGHTS);
}
