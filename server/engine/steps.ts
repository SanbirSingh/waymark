// Concrete, short steps for each strategy template, using the user's real amounts.
// Every step is ≤ 48 characters so it fits one line on a phone.
import type { Account, AccountType, PayPattern, StrategyTemplateId, TxCategory } from '../../shared/types.ts';
import type { StrategyStep } from '../../shared/insights.ts';
import { ASSUMED_CARD_RATE } from './finance.ts';
import { formatCad, formatPct } from './format.ts';
import { CATEGORY_LABEL } from './labels.ts';
import { FHSA_ANNUAL_LIMIT } from './limits.ts';

export const MAX_STEP_CHARS = 48;

/** Paydays in an average month for each pay pattern. Irregular earners get monthly steps instead. */
export const PAYDAYS_PER_MONTH: Record<Exclude<PayPattern, 'irregular'>, number> = {
  biweekly: 26 / 12,
  semimonthly: 2,
  monthly: 1,
};

export interface StepOptions {
  payPattern: PayPattern;
  category?: TxCategory | null;
  /** Strategy or Pulse title; used to name a capped category when `category` is unknown. */
  title?: string | null;
  /** The debt an avalanche strategy targets (highest rate first). */
  debt?: Pick<Account, 'type' | 'interestRate'> | null;
}

const DEBT_NOUN: Partial<Record<AccountType, string>> = {
  credit_card: 'card',
  car_loan: 'car loan',
  student_loan: 'student loan',
  line_of_credit: 'line of credit',
  mortgage: 'mortgage',
};

/**
 * Per-payday amount for a monthly plan, rounded UP to whole dollars so the month is always covered.
 * Biweekly: $150/month → $70 per payday (26 paydays a year). Semimonthly: $150/month → $75.
 */
export function perPayday(monthlyAmount: number, payPattern: Exclude<PayPattern, 'irregular'>): number {
  const safe = Number.isFinite(monthlyAmount) ? Math.max(0, monthlyAmount) : 0;
  return Math.ceil(safe / PAYDAYS_PER_MONTH[payPattern] - 1e-9);
}

/** Same rule as finance.rateForPayoff: unknown card rates use the typical card rate; other loans stay unknown. */
function debtRate(debt: Pick<Account, 'type' | 'interestRate'>): number | null {
  if (debt.interestRate !== null) return debt.interestRate;
  return debt.type === 'credit_card' ? ASSUMED_CARD_RATE : null;
}

function step(title: string, cadence: StrategyStep['cadence'], fallback?: string): StrategyStep {
  const text = title.length <= MAX_STEP_CHARS || !fallback ? title : fallback;
  return { title: text.length <= MAX_STEP_CHARS ? text : `${text.slice(0, MAX_STEP_CHARS - 1)}…`, cadence };
}

/** Category words for a cap: the taxonomy label, else read from "Cap X at $Y" in the title. */
function capLabel(opts: StepOptions): string | null {
  if (opts.category) return CATEGORY_LABEL[opts.category];
  const match = opts.title?.match(/cap\s+(.+?)\s+at\s+\$/i);
  return match?.[1]?.trim().toLowerCase() ?? null;
}

/** "Auto-transfer $75 every payday" or, for irregular pay, "Auto-transfer $150 every month". */
function recurringMove(verb: string, monthlyAmount: number, payPattern: PayPattern): StrategyStep {
  if (payPattern === 'irregular') return step(`${verb} ${formatCad(monthlyAmount)} every month`, 'monthly');
  return step(`${verb} ${formatCad(perPayday(monthlyAmount, payPattern))} every payday`, 'payday');
}

function paydayNote(monthlyAmount: number, payPattern: PayPattern): StrategyStep {
  if (payPattern === 'irregular') return step('Move it the day income lands', 'payday');
  if (payPattern === 'biweekly') return step(`About ${formatCad(monthlyAmount)} a month over 26 paydays`, 'once', 'Set it for the day your pay lands');
  return step('Set it for the day your pay lands', 'once');
}

export function strategySteps(template: StrategyTemplateId, monthlyAmount: number, opts: StepOptions): StrategyStep[] {
  const amount = formatCad(monthlyAmount);
  switch (template) {
    case 'auto_transfer_payday':
      return [
        recurringMove('Auto-transfer', monthlyAmount, opts.payPattern),
        paydayNote(monthlyAmount, opts.payPattern),
        step('Check the balance once a month', 'monthly'),
      ];
    case 'category_cap': {
      const label = capLabel(opts);
      return [
        label
          ? step(`Cap ${label} at ${amount} a month`, 'monthly', `Cap it at ${amount} a month`)
          : step(`Cap it at ${amount} a month`, 'monthly'),
        step('Check in every Sunday', 'weekly'),
        step("Move what's left to savings at month-end", 'monthly'),
      ];
    }
    case 'debt_avalanche': {
      const noun = opts.debt ? (DEBT_NOUN[opts.debt.type] ?? 'debt') : 'highest-rate debt';
      const rate = opts.debt ? debtRate(opts.debt) : null;
      const first = rate !== null
        ? step(`Pay ${amount} extra on your ${formatPct(rate, 2)} ${noun}`, 'monthly', `Pay ${amount} extra on your ${noun}`)
        : step(`Pay ${amount} extra on your ${noun}`, 'monthly', `Pay ${amount} extra on the top-rate debt`);
      return [
        first,
        step('Keep minimums on everything else', 'monthly'),
        step("When it's paid off, roll it to the next", 'once'),
      ];
    }
    case 'starter_buffer':
      return [
        step('Open a separate savings account', 'once'),
        recurringMove('Move', monthlyAmount, opts.payPattern),
        step('Stop at $1,000 and leave it alone', 'once'),
      ];
    case 'move_idle_cash':
      return [
        step('Keep one month of bills in chequing', 'once'),
        step(`Move ${amount} to savings or a TFSA`, 'once'),
        step('Repeat when chequing builds up again', 'monthly'),
      ];
    case 'fhsa_contribution':
      return [
        step("Open an FHSA if you don't have one", 'once'),
        step(`Auto-contribute ${amount} a month`, 'monthly'),
        step(`Stay under the ${formatCad(FHSA_ANNUAL_LIMIT.amount)} yearly limit`, 'once'),
      ];
    case 'round_up':
      return [
        step('Turn on round-ups for your main card', 'once'),
        step(`Expect about ${amount} a month`, 'monthly'),
        step('Sweep round-ups to savings weekly', 'weekly'),
      ];
  }
}
