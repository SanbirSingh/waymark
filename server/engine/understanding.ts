import type { Features, TxCategory, UserProfile } from '../../shared/types.ts';
import { capitalize, formatCad, formatMonths, formatShare } from './format.ts';
import { CATEGORY_LABEL, isWantCategory, LIFE_STAGE_LABEL } from './labels.ts';

export interface KeyFact {
  label: string;
  value: string;
}

function biggestWant(features: Features): [TxCategory, number] | null {
  const wants = (Object.entries(features.categoryMonthly) as [TxCategory, number][])
    .filter(([c, v]) => isWantCategory(c) && v > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return wants[0] ?? null;
}

/** 5–7 short, deterministic facts for "here's what I understood about you". */
export function keyFacts(features: Features, profile: UserProfile, essentialsEstimated = false): KeyFact[] {
  const facts: KeyFact[] = [
    { label: 'Life stage', value: LIFE_STAGE_LABEL[features.lifeStage] },
    { label: 'Monthly take-home', value: formatCad(features.monthlyIncome) },
    // Until bills and spending are seen, essentials are an onboarding estimate — say so.
    { label: essentialsEstimated ? 'Essentials (est.)' : 'Essentials', value: `${formatCad(features.monthlyEssentials)}/month` },
    { label: 'Safety cushion', value: `${formatMonths(features.cushionMonths)} (target ${formatMonths(features.emergencyTargetMonths)})` },
    { label: 'High-interest debt', value: features.highInterestDebt > 0 ? formatCad(features.highInterestDebt) : 'None' },
    { label: 'Left over each month', value: features.monthlyIncome > 0 ? formatShare(features.savingsRate) + ' of income' : 'Not known yet' },
  ];
  const want = biggestWant(features);
  if (want) facts.push({ label: 'Biggest flexible cost', value: `${capitalize(CATEGORY_LABEL[want[0]])}, ${formatCad(want[1])}/month` });
  else if (profile.payPattern === 'irregular') facts.push({ label: 'Pay', value: 'Varies month to month' });
  return facts;
}

/**
 * Home's one-line summary (deterministic; Home makes no AI calls), e.g.
 * "Hi Jordan — your one thing right now: cap food delivery at $430/month."
 */
export function homeLine(displayName: string, features: Features, topSuggestionTitle: string | null): string {
  if (topSuggestionTitle) {
    const thing = topSuggestionTitle.charAt(0).toLowerCase() + topSuggestionTitle.slice(1);
    return `Hi ${displayName} — your one thing right now: ${thing}.`;
  }
  return `Hi ${displayName} — nothing urgent right now; your cushion covers ${formatMonths(features.cushionMonths)} of essentials.`;
}
