// Canadian registered-account limits used for EDUCATION only (never as personalised advice).
// REVIEW YEARLY: CRA publishes the next year's TFSA and RRSP dollar limits each fall/winter.
// Verified 2026-10-23 against canada.ca:
//   - TFSA/RRSP: "MP, DB, RRSP, DPSP, ALDA, TFSA limits, YMPE and the YAMPE" (CRA)
//   - FHSA: "Contributing to your FHSA" (CRA)

export interface AccountLimit {
  year: number;
  amount: number;
  reviewedAt: string;
  nextReview: string;
  verified: boolean;
  internalSource: string;
}

export const LIMITS_YEAR = 2026;

export const TFSA_ANNUAL_LIMIT: AccountLimit = {
  year: 2026, amount: 7000, reviewedAt: '2026-10-23', nextReview: '2027-01-15', verified: true,
  internalSource: 'CRA — TFSA dollar limit table (canada.ca)',
};

/** TFSA annual dollar limits by year since the program began in 2009. */
export const TFSA_LIMIT_HISTORY: Readonly<Record<number, number>> = {
  2009: 5000, 2010: 5000, 2011: 5000, 2012: 5000, 2013: 5500, 2014: 5500, 2015: 10000,
  2016: 5500, 2017: 5500, 2018: 5500, 2019: 6000, 2020: 6000, 2021: 6000, 2022: 6000,
  2023: 6500, 2024: 7000, 2025: 7000, 2026: 7000,
};

export const FHSA_ANNUAL_LIMIT: AccountLimit = {
  year: 2026, amount: 8000, reviewedAt: '2026-10-23', nextReview: '2027-01-15', verified: true,
  internalSource: 'CRA — Contributing to your FHSA (canada.ca)',
};

export const FHSA_LIFETIME_LIMIT: AccountLimit = {
  year: 2026, amount: 40000, reviewedAt: '2026-10-23', nextReview: '2027-01-15', verified: true,
  internalSource: 'CRA — Contributing to your FHSA (canada.ca)',
};

/** RRSP room is 18% of prior-year earned income, up to the yearly dollar limit. */
export const RRSP_EARNED_INCOME_RATE = 0.18;
export const RRSP_DOLLAR_LIMIT: AccountLimit = {
  year: 2026, amount: 33810, reviewedAt: '2026-10-23', nextReview: '2027-01-15', verified: true,
  internalSource: 'CRA — RRSP dollar limit table (canada.ca)',
};

/** RRSPs must be converted (e.g. to a RRIF) by the end of the year the holder turns 71. */
export const RRSP_CONVERSION_AGE = 71;

/**
 * Rough cumulative TFSA room for someone who never contributed and has been a Canadian resident
 * since turning 18. Birth year is approximated as year − age, so this can be off by one year's limit.
 */
export function estimateTfsaRoom(age: number, year: number = LIMITS_YEAR): number {
  if (!Number.isFinite(age) || age < 18) return 0;
  const firstYear = Math.max(2009, year - age + 18);
  let room = 0;
  for (let y = firstYear; y <= year; y += 1) room += TFSA_LIMIT_HISTORY[y] ?? 0;
  return room;
}

export function rrspRoomFromEarnedIncome(priorYearEarnedIncome: number): number {
  if (!Number.isFinite(priorYearEarnedIncome) || priorYearEarnedIncome <= 0) return 0;
  return Math.min(priorYearEarnedIncome * RRSP_EARNED_INCOME_RATE, RRSP_DOLLAR_LIMIT.amount);
}
