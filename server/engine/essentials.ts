import type { Housing } from '../../shared/types.ts';

/**
 * Starting estimate of monthly must-pay costs for a brand-new user, so onboarding never asks people
 * to add up their bills. Anchored on the "needs ≈ 50%" guideline, nudged up for renters and owners with
 * a mortgage (Canadian housing costs) and for dependents. Replaced as soon as real data exists:
 * features.ts prefers observed essentials, and tracked recurring bills set a floor.
 */
const NEEDS_SHARE: Record<Housing, number> = {
  rent: 0.55,
  own_mortgage: 0.55,
  own_outright: 0.45,
  with_family: 0.4,
};
const PER_DEPENDENT = 0.05;
const MAX_DEPENDENT_BUMP = 0.15;
const ROUND_TO = 50;

export function estimateEssentials(monthlyTakeHome: number, housing: Housing, dependents: number): number {
  if (!Number.isFinite(monthlyTakeHome) || monthlyTakeHome <= 0) return 0;
  const share = NEEDS_SHARE[housing] + Math.min(MAX_DEPENDENT_BUMP, Math.max(0, dependents) * PER_DEPENDENT);
  return Math.round((monthlyTakeHome * share) / ROUND_TO) * ROUND_TO;
}
