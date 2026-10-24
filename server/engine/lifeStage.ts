import type { AgeBand, Features, LifeStage, UserProfile } from '../../shared/types.ts';

export function ageBand(age: number): AgeBand {
  if (age < 25) return '18-24';
  if (age < 35) return '25-34';
  if (age < 45) return '35-44';
  if (age < 55) return '45-54';
  if (age < 65) return '55-64';
  return '65+';
}

/** The subset of features life stage depends on, plus whether the user signals a home purchase. */
export type LifeStageSignals = Pick<
  Features,
  'cushionMonths' | 'highInterestDebt' | 'hasMortgage' | 'rentDetected' | 'incomeVolatility'
> & {
  /** Active save_for_home goal, home words in goalText, or an FHSA already open. */
  homeIntent: boolean;
};

/** Income counts as stable when pay is regular and month-to-month swings stay under 25%. */
export function isStableIncome(profile: UserProfile, incomeVolatility: number): boolean {
  return profile.payPattern !== 'irregular' && incomeVolatility <= 0.25;
}

/**
 * Life stage = life situation + behaviour, not age alone. First match wins:
 *  1. pre_retirement — age 55+ (drawdown and protection questions dominate).
 *  2. family         — dependents or a mortgage (obligations shape every decision).
 *  3. first_home     — renting, age 25–40, stable income, AND a home signal (save_for_home goal,
 *                      an FHSA, or home words in the goal text). Renting alone is not a home plan.
 *  4. established    — cushion ≥ 6 months of essentials and no high-interest debt.
 *  5. starting_out   — under 26, or less than 1 month of essentials set aside.
 *  6. building       — everyone else (stable footing, still growing savings).
 */
export function deriveLifeStage(profile: UserProfile, signals: LifeStageSignals): LifeStage {
  if (profile.age >= 55) return 'pre_retirement';
  if (profile.dependents > 0 || signals.hasMortgage) return 'family';
  const renting = profile.housing === 'rent' || signals.rentDetected;
  const firstHomeAge = profile.age >= 25 && profile.age <= 40;
  if (renting && firstHomeAge && isStableIncome(profile, signals.incomeVolatility) && signals.homeIntent) return 'first_home';
  if (signals.cushionMonths >= 6 && signals.highInterestDebt === 0) return 'established';
  if (profile.age < 26 || signals.cushionMonths < 1) return 'starting_out';
  return 'building';
}
