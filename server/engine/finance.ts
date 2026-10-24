// Loan math shared by rules, widgets and strategies. Never promise a payoff the numbers don't support.
import type { Account } from '../../shared/types.ts';

/** Used when a credit card's rate is unknown; typical Canadian purchase rate. */
export const ASSUMED_CARD_RATE = 19.99;

/**
 * Annual rate to use for payoff math. Cards without a rate use the typical card rate; other loans
 * without a rate return null, because guessing would invent a payoff date.
 */
export function rateForPayoff(account: Account): number | null {
  if (account.interestRate !== null) return account.interestRate;
  return account.type === 'credit_card' ? ASSUMED_CARD_RATE : null;
}

/** Months to clear `balance` at annual `ratePct` with a fixed monthly payment; null if it never clears. */
export function payoffMonths(balance: number, ratePct: number, payment: number): number | null {
  if (balance <= 0) return 0;
  if (!Number.isFinite(payment) || payment <= 0) return null;
  const r = ratePct / 1200;
  if (r === 0) return Math.ceil(balance / payment);
  if (payment <= r * balance) return null;
  return Math.ceil(-Math.log(1 - (r * balance) / payment) / Math.log(1 + r));
}

/** Fixed monthly payment that clears `balance` in `months` at annual `ratePct`. */
export function paymentFor(balance: number, ratePct: number, months: number): number {
  if (months <= 0) return balance;
  const r = ratePct / 1200;
  return r === 0 ? balance / months : (balance * r) / (1 - (1 + r) ** -months);
}

export function monthlyInterestOn(balance: number, ratePct: number): number {
  return (balance * ratePct) / 1200;
}
