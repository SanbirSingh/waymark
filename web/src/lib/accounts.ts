import type { AccountType } from '@shared/types';
import { ACCOUNT_GROUP } from '@shared/accounts';
import type { AccountGroup } from '@shared/accounts';
import type { RecurringFrequency } from '@shared/recurring';
import type { IconName } from '../components/icons';

export const ACCOUNT_LABELS: Record<AccountType, string> = {
  chequing: 'Chequing', savings: 'Savings', tfsa: 'TFSA', fhsa: 'FHSA', rrsp: 'RRSP',
  credit_card: 'Credit card', car_loan: 'Car loan', student_loan: 'Student loan', line_of_credit: 'Line of credit', mortgage: 'Mortgage',
};

export const ACCOUNT_ICONS: Record<AccountType, IconName> = {
  chequing: 'wallet', savings: 'piggy', tfsa: 'landmark', fhsa: 'house', rrsp: 'landmark',
  credit_card: 'loan', car_loan: 'car', student_loan: 'book', line_of_credit: 'loan', mortgage: 'key',
};

export const ALL_ACCOUNT_TYPES = Object.keys(ACCOUNT_LABELS) as AccountType[];

export function isDebtType(t: AccountType): boolean {
  return ACCOUNT_GROUP[t] === 'debt';
}
export function groupOf(t: AccountType): AccountGroup {
  return ACCOUNT_GROUP[t];
}

export const REPEAT_OPTIONS: { value: Exclude<RecurringFrequency, 'yearly'>; label: string }[] = [
  { value: 'weekly', label: 'Weekly' }, { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'semimonthly', label: 'Twice a month' }, { value: 'monthly', label: 'Monthly' },
];

export const MISSING_EXPLAINERS: Partial<Record<AccountType, string>> = {
  tfsa: 'A TFSA lets savings and investment growth stay tax-free, and you can take money out any time. Many people use it for a cushion or a big goal.',
  fhsa: 'An FHSA is for a first home: contributions are tax-deductible and qualifying withdrawals are tax-free.',
  rrsp: 'An RRSP lowers your taxable income now. You pay tax when you take the money out, often at a lower rate.',
  savings: 'A separate savings account keeps your cushion out of everyday spending and usually pays interest.',
};
