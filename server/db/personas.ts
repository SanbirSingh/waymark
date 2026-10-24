// Typed demo persona specs. Numbers are targets for generated monthly averages (+/- 5%).
import type {
  AccountType, GoalKind, Housing, NudgeStyle, PayPattern, Province, RiskComfort, Struggle, TxCategory,
} from '../../shared/types.ts';

export interface AccountSpec {
  type: AccountType;
  name: string;
  balance: number;
  interestRate: number | null;
}

export interface GoalSpec {
  kind: GoalKind;
  label: string;
  targetAmount: number | null;
  /** Months from the run date; null when the goal has no date. */
  targetMonthsOut: number | null;
  sourceText: string;
}

export type IncomeSpec =
  | { kind: 'biweekly' | 'semimonthly' | 'monthly'; merchant: string; monthlyTakeHome: number; day?: number }
  | { kind: 'irregular'; merchants: string[]; monthlyPattern: number[]; depositsPerMonth: [number, number]; category: 'gig_income' };

export interface BillSpec {
  merchant: string;
  category: TxCategory;
  amount: number;
  day: number;
  jitterPct?: number;
  /** Loan / mortgage payments name the account type they pay (must be unique in the persona). */
  account?: AccountType;
}

export type SpendPattern = 'weekly' | 'weekend_evening' | 'weekday' | 'random';

export interface VariableSpec {
  category: TxCategory;
  merchants: string[];
  monthly: [number, number];
  /** Used for the last 3 full months and the current month (trend). */
  recentMonthly?: [number, number];
  avgTicket: number;
  pattern: SpendPattern;
}

export interface TransferSpec {
  merchant: string;
  amount: number;
  day: number;
  category?: 'transfer_savings' | 'investments';
  /** Destination account type (must be unique in the persona). */
  account: AccountType;
}

/**
 * One unplanned cost (a "surprise") shortly before the run date, for the plans-that-bend demo. Dated `daysAgo`
 * days before the run date but never before the 1st of the current month, so it stays out of the full months
 * every plan is sized from and lands inside a plan started today's surprise window (planTracking.ts).
 */
export interface OneOffSpec {
  daysAgo: number;
  merchant: string;
  category: TxCategory;
  amount: number;
  time: string;
}

export interface PersonaSpec {
  key: string;
  id: string;
  displayName: string;
  age: number;
  province: Province;
  housing: Housing;
  dependents: number;
  monthlyTakeHome: number;
  payPattern: PayPattern;
  monthlyEssentials: number;
  riskComfort: RiskComfort;
  nudgeStyle: NudgeStyle;
  peerComparisonOptIn: boolean;
  struggles: Struggle[];
  tagline: string;
  accounts: AccountSpec[];
  goal: GoalSpec;
  recipe: {
    income: IncomeSpec;
    bills: BillSpec[];
    variable: VariableSpec[];
    transfers: TransferSpec[];
    /** Recent one-off surprises (demo for "plans that bend"); added after generation so other rows don't change. */
    oneOffs?: OneOffSpec[];
  };
}

/** Range of +/- pct around a monthly target. */
const around = (target: number, pct: number = 0.1): [number, number] => [
  Math.round(target * (1 - pct)),
  Math.round(target * (1 + pct)),
];

const acct = (type: AccountType, name: string, balance: number, interestRate: number | null = null): AccountSpec =>
  ({ type, name, balance, interestRate });

const DELIVERY: string[] = ['Uber Eats', 'SkipTheDishes', 'DoorDash'];

export const PERSONAS: PersonaSpec[] = [
  {
    key: 'new_grad', id: 'demo-new-grad', displayName: 'Priya', age: 23, province: 'ON', housing: 'rent', dependents: 0,
    monthlyTakeHome: 3350, payPattern: 'biweekly', monthlyEssentials: 2100, riskComfort: 'safety_first', nudgeStyle: 'gentle',
    peerComparisonOptIn: true, struggles: ['dont_know_where_it_goes'], tagline: 'New grad, first apartment, small cushion',
    accounts: [
      acct('chequing', 'RBC Chequing', 1400), acct('savings', 'RBC Savings', 1200, 1.5),
      acct('student_loan', 'OSAP / NSLSC Student Loan', 18500, 6.0), acct('credit_card', 'TD Visa', 900, 20.99),
    ],
    goal: { kind: 'emergency_fund', label: 'Have $1,000 I never touch', targetAmount: 1000, targetMonthsOut: null, sourceText: 'I want $1,000 I never touch' },
    recipe: {
      income: { kind: 'biweekly', merchant: 'Payroll Deposit', monthlyTakeHome: 3350 },
      bills: [
        { merchant: 'Rent - e-Transfer (shared apartment)', category: 'rent', amount: 1250, day: 1 },
        { merchant: 'Fido', category: 'phone_internet', amount: 55, day: 12 },
        { merchant: 'Toronto Hydro (share)', category: 'utilities', amount: 45, day: 20, jitterPct: 0.15 },
        { merchant: 'NSLSC Student Loan Payment', category: 'loan_payment', amount: 180, day: 5, account: 'student_loan' },
        { merchant: 'TD Visa Payment', category: 'loan_payment', amount: 40, day: 18, account: 'credit_card' },
        { merchant: 'Spotify', category: 'subscriptions', amount: 11.99, day: 8 },
        { merchant: 'Netflix', category: 'subscriptions', amount: 16.49, day: 14 },
      ],
      variable: [
        { category: 'groceries', merchants: ['No Frills', 'Loblaws', 'Metro'], monthly: around(320), avgTicket: 70, pattern: 'weekly' },
        { category: 'transit', merchants: ['Presto'], monthly: around(150), avgTicket: 3.3, pattern: 'weekday' },
        { category: 'restaurants', merchants: ['Tim Hortons'], monthly: around(45), avgTicket: 2.45, pattern: 'weekday' },
        { category: 'restaurants', merchants: ['Pizza Pizza', 'Subway', 'Starbucks'], monthly: around(175), avgTicket: 20, pattern: 'random' },
        { category: 'food_delivery', merchants: DELIVERY, monthly: around(140), avgTicket: 32, pattern: 'weekend_evening' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Dollarama', 'Winners'], monthly: around(260), avgTicket: 52, pattern: 'random' },
        { category: 'entertainment', merchants: ['Cineplex', 'Ticketmaster'], monthly: around(110), avgTicket: 30, pattern: 'weekend_evening' },
        { category: 'personal_care', merchants: ['Shoppers Drug Mart', 'Sephora'], monthly: around(60), avgTicket: 30, pattern: 'random' },
        { category: 'health', merchants: ['Shoppers Drug Mart'], monthly: around(50), avgTicket: 25, pattern: 'random' },
        { category: 'gifts', merchants: ['Amazon.ca', 'Indigo'], monthly: around(40), avgTicket: 40, pattern: 'random' },
        { category: 'household', merchants: ['Dollarama', 'Canadian Tire'], monthly: around(110), avgTicket: 30, pattern: 'random' },
        { category: 'other', merchants: ['e-Transfer'], monthly: around(60), avgTicket: 40, pattern: 'random' },
      ],
      transfers: [],
    },
  },
  {
    key: 'first_home', id: 'demo-first-home', displayName: 'Marcus', age: 29, province: 'BC', housing: 'rent', dependents: 0,
    monthlyTakeHome: 5200, payPattern: 'semimonthly', monthlyEssentials: 3300, riskComfort: 'balanced', nudgeStyle: 'direct',
    peerComparisonOptIn: true, struggles: ['dont_know_next_step'], tagline: 'Renter saving for a first home',
    accounts: [
      acct('chequing', 'Vancity Chequing', 3100), acct('savings', 'Vancity Savings', 9000, 2.5), acct('tfsa', 'Questrade TFSA', 4000),
    ],
    goal: { kind: 'save_for_home', label: 'Save $40k for a down payment in 4 years', targetAmount: 40000, targetMonthsOut: 48, sourceText: 'Save $40k for a down payment in 4 years' },
    recipe: {
      income: { kind: 'semimonthly', merchant: 'Payroll Deposit', monthlyTakeHome: 5200 },
      bills: [
        { merchant: 'Rent - e-Transfer', category: 'rent', amount: 2100, day: 1 },
        { merchant: 'BC Hydro', category: 'utilities', amount: 75, day: 14, jitterPct: 0.2 },
        { merchant: 'Telus', category: 'phone_internet', amount: 85, day: 10 },
        { merchant: 'Compass Card Monthly', category: 'transit', amount: 102, day: 3 },
        { merchant: 'ICBC Tenant Insurance', category: 'insurance', amount: 55, day: 6 },
        { merchant: 'Spotify', category: 'subscriptions', amount: 11.99, day: 9 },
        { merchant: 'Netflix', category: 'subscriptions', amount: 20.99, day: 17 },
        { merchant: 'Crave', category: 'subscriptions', amount: 19.99, day: 22 },
      ],
      variable: [
        { category: 'groceries', merchants: ['Save-On-Foods', 'Costco', 'Safeway'], monthly: around(700), avgTicket: 120, pattern: 'weekly' },
        { category: 'health', merchants: ['Shoppers Drug Mart', 'GoodLife Fitness'], monthly: around(80), avgTicket: 40, pattern: 'random' },
        { category: 'restaurants', merchants: ['Cactus Club Cafe', 'Starbucks', 'Tim Hortons'], monthly: around(280), avgTicket: 28, pattern: 'random' },
        { category: 'food_delivery', merchants: DELIVERY, monthly: around(120), avgTicket: 35, pattern: 'weekend_evening' },
        { category: 'entertainment', merchants: ['Cineplex', 'Ticketmaster'], monthly: around(150), avgTicket: 45, pattern: 'weekend_evening' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Canadian Tire', 'Winners'], monthly: around(200), avgTicket: 50, pattern: 'random' },
        { category: 'personal_care', merchants: ['Shoppers Drug Mart', 'Barber & Co'], monthly: around(60), avgTicket: 30, pattern: 'random' },
        { category: 'travel', merchants: ['Air Canada', 'Airbnb'], monthly: around(100, 0.5), avgTicket: 100, pattern: 'random' },
        { category: 'gifts', merchants: ['Amazon.ca'], monthly: around(50), avgTicket: 50, pattern: 'random' },
        { category: 'household', merchants: ['Dollarama', 'Canadian Tire', 'Costco'], monthly: around(90), avgTicket: 30, pattern: 'random' },
      ],
      transfers: [{ merchant: 'Transfer to Savings', amount: 700, day: 16, account: 'savings' }],
      // Plans that bend: a cracked-tooth dental bill 8 days ago (his usual health spend is ~$80/mo).
      oneOffs: [{ daysAgo: 8, merchant: 'Kits Dental Clinic', category: 'health', amount: 640, time: '16:10' }],
    },
  },
  {
    key: 'still_broke', id: 'demo-still-broke', displayName: 'Jordan', age: 31, province: 'ON', housing: 'rent', dependents: 0,
    monthlyTakeHome: 4250, payPattern: 'biweekly', monthlyEssentials: 2700, riskComfort: 'balanced', nudgeStyle: 'gentle',
    peerComparisonOptIn: true, struggles: ['overspend_food', 'dont_know_where_it_goes'], tagline: 'Tracks everything, still broke by month-end',
    accounts: [
      acct('chequing', 'Scotiabank Chequing', 600), acct('savings', 'Scotiabank Savings', 400, 1.0),
      acct('credit_card', 'Scotia Visa', 3200, 21.99),
    ],
    goal: { kind: 'cut_spending', label: 'Stop being broke at the end of every month', targetAmount: null, targetMonthsOut: null, sourceText: 'I want to stop being broke at the end of every month' },
    recipe: {
      income: { kind: 'biweekly', merchant: 'Payroll Deposit', monthlyTakeHome: 4250 },
      bills: [
        { merchant: 'Rent - e-Transfer', category: 'rent', amount: 1650, day: 1 },
        { merchant: 'Rogers', category: 'phone_internet', amount: 70, day: 11 },
        { merchant: 'Toronto Hydro', category: 'utilities', amount: 60, day: 19, jitterPct: 0.15 },
        { merchant: 'Presto Monthly Pass', category: 'transit', amount: 156, day: 2 },
        { merchant: 'Intact Tenant Insurance', category: 'insurance', amount: 70, day: 7 },
        { merchant: 'Scotia Visa Payment', category: 'loan_payment', amount: 260, day: 20, account: 'credit_card' },
        { merchant: 'Netflix', category: 'subscriptions', amount: 20.99, day: 4 },
        { merchant: 'Spotify', category: 'subscriptions', amount: 11.99, day: 8 },
        { merchant: 'Crave', category: 'subscriptions', amount: 19.99, day: 13 },
        { merchant: 'Disney Plus', category: 'subscriptions', amount: 11.99, day: 15 },
        { merchant: 'Amazon Prime', category: 'subscriptions', amount: 9.99, day: 21 },
        { merchant: 'YouTube Premium', category: 'subscriptions', amount: 16.99, day: 24 },
        { merchant: 'iCloud Storage', category: 'subscriptions', amount: 3.99, day: 27 },
      ],
      variable: [
        { category: 'groceries', merchants: ['Metro', 'No Frills', 'Loblaws'], monthly: around(380), avgTicket: 80, pattern: 'weekly' },
        { category: 'health', merchants: ['Shoppers Drug Mart'], monthly: around(60), avgTicket: 30, pattern: 'random' },
        { category: 'food_delivery', merchants: DELIVERY, monthly: [340, 420], recentMonthly: [520, 600], avgTicket: 34, pattern: 'weekend_evening' },
        { category: 'restaurants', merchants: ['Tim Hortons'], monthly: around(60), avgTicket: 2.6, pattern: 'weekday' },
        { category: 'restaurants', merchants: ['Pizza Pizza', 'Starbucks', 'Popeyes'], monthly: around(240), avgTicket: 22, pattern: 'random' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Dollarama', 'Canadian Tire'], monthly: around(300), avgTicket: 50, pattern: 'random' },
        { category: 'entertainment', merchants: ['Cineplex', 'LCBO', 'Ticketmaster'], monthly: around(160), avgTicket: 35, pattern: 'weekend_evening' },
        { category: 'personal_care', merchants: ['Shoppers Drug Mart'], monthly: around(60), avgTicket: 30, pattern: 'random' },
        { category: 'household', merchants: ['Dollarama'], monthly: around(60), avgTicket: 25, pattern: 'random' },
        { category: 'rideshare', merchants: ['Uber'], monthly: around(60), avgTicket: 20, pattern: 'weekend_evening' },
      ],
      transfers: [],
    },
  },
  {
    key: 'car_loan', id: 'demo-car-loan', displayName: 'Alex', age: 34, province: 'AB', housing: 'rent', dependents: 0,
    monthlyTakeHome: 3900, payPattern: 'biweekly', monthlyEssentials: 2600, riskComfort: 'balanced', nudgeStyle: 'direct',
    peerComparisonOptIn: true, struggles: ['debt_stuck'], tagline: 'Commuter with a car loan',
    accounts: [
      acct('chequing', 'ATB Chequing', 1200), acct('savings', 'ATB Savings', 2800, 1.5), acct('car_loan', 'Car Loan', 21000, 8.9),
    ],
    goal: { kind: 'pay_off_debt', label: 'Pay off my car faster', targetAmount: null, targetMonthsOut: null, sourceText: 'I want to pay off my car faster' },
    recipe: {
      income: { kind: 'biweekly', merchant: 'Payroll Deposit', monthlyTakeHome: 3900 },
      bills: [
        { merchant: 'Rent - e-Transfer', category: 'rent', amount: 1500, day: 1 },
        { merchant: 'Car Loan Payment', category: 'loan_payment', amount: 520, day: 3, account: 'car_loan' },
        { merchant: 'Intact Auto Insurance', category: 'insurance', amount: 100, day: 9 },
        { merchant: 'Telus', category: 'phone_internet', amount: 55, day: 14 },
        { merchant: 'Enmax', category: 'utilities', amount: 70, day: 18, jitterPct: 0.15 },
        { merchant: 'Netflix', category: 'subscriptions', amount: 16.49, day: 6 },
        { merchant: 'Spotify', category: 'subscriptions', amount: 11.99, day: 12 },
        { merchant: 'Crave', category: 'subscriptions', amount: 19.99, day: 25 },
      ],
      variable: [
        { category: 'gas', merchants: ['Petro-Canada', 'Esso', 'Shell'], monthly: around(140), avgTicket: 55, pattern: 'weekly' },
        { category: 'groceries', merchants: ['Sobeys', 'Save-On-Foods', 'Costco', 'Superstore'], monthly: around(280), avgTicket: 70, pattern: 'weekly' },
        { category: 'restaurants', merchants: ['Tim Hortons', 'A&W', 'Boston Pizza'], monthly: around(200), avgTicket: 20, pattern: 'random' },
        { category: 'food_delivery', merchants: DELIVERY, monthly: around(110), avgTicket: 32, pattern: 'weekend_evening' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Canadian Tire', 'Walmart'], monthly: around(220), avgTicket: 55, pattern: 'random' },
        { category: 'entertainment', merchants: ['Cineplex', 'Cascades Casino'], monthly: around(130), avgTicket: 35, pattern: 'weekend_evening' },
        { category: 'personal_care', merchants: ['Shoppers Drug Mart', 'Great Clips'], monthly: around(50), avgTicket: 25, pattern: 'random' },
        { category: 'gifts', merchants: ['Amazon.ca'], monthly: around(40), avgTicket: 40, pattern: 'random' },
        { category: 'car_maintenance', merchants: ['Canadian Tire', 'Esso Car Wash'], monthly: around(70), avgTicket: 35, pattern: 'random' },
        { category: 'household', merchants: ['Dollarama', 'Walmart'], monthly: around(50), avgTicket: 25, pattern: 'random' },
      ],
      transfers: [{ merchant: 'Transfer to Savings', amount: 100, day: 17, account: 'savings' }],
    },
  },
  {
    key: 'gig_worker', id: 'demo-gig-worker', displayName: 'Sam', age: 27, province: 'QC', housing: 'rent', dependents: 0,
    monthlyTakeHome: 3600, payPattern: 'irregular', monthlyEssentials: 2200, riskComfort: 'safety_first', nudgeStyle: 'gentle',
    peerComparisonOptIn: true, struggles: ['irregular_income', 'saving_feels_impossible'], tagline: 'Freelancer with up-and-down income',
    accounts: [
      acct('chequing', 'Desjardins Chequing', 2000), acct('savings', 'Desjardins Savings', 1500, 1.5),
      acct('line_of_credit', 'Desjardins Line of Credit', 4000, 9.5),
    ],
    goal: { kind: 'emergency_fund', label: 'Stop panicking in slow months', targetAmount: null, targetMonthsOut: null, sourceText: 'I want to stop panicking in slow months' },
    recipe: {
      income: {
        kind: 'irregular',
        merchants: ['Uber Driver Payout', 'DoorDash Dasher Payout', 'Client e-Transfer - Design', 'Fiverr Payout', 'Client e-Transfer - Editing'],
        monthlyPattern: [2450, 5100, 3300, 4200, 2900, 3650],
        depositsPerMonth: [3, 8],
        category: 'gig_income',
      },
      bills: [
        { merchant: 'Rent - e-Transfer', category: 'rent', amount: 1100, day: 1 },
        { merchant: 'Fido', category: 'phone_internet', amount: 65, day: 12 },
        { merchant: 'Hydro-Quebec', category: 'utilities', amount: 80, day: 17, jitterPct: 0.2 },
        { merchant: 'Intact Insurance', category: 'insurance', amount: 80, day: 8 },
        { merchant: 'Line of Credit Payment', category: 'loan_payment', amount: 150, day: 15, account: 'line_of_credit' },
        { merchant: 'Spotify', category: 'subscriptions', amount: 11.99, day: 9 },
        { merchant: 'Adobe Creative Cloud', category: 'subscriptions', amount: 28.79, day: 20 },
      ],
      variable: [
        { category: 'groceries', merchants: ['IGA', 'Metro', 'Maxi', 'Costco'], monthly: around(380), avgTicket: 65, pattern: 'weekly' },
        { category: 'gas', merchants: ['Petro-Canada', 'Esso'], monthly: around(120), avgTicket: 50, pattern: 'random' },
        { category: 'health', merchants: ['Jean Coutu', 'Pharmaprix'], monthly: around(60), avgTicket: 30, pattern: 'random' },
        { category: 'restaurants', merchants: ['Café Olimpico'], monthly: around(55), avgTicket: 4.5, pattern: 'weekday' },
        { category: 'restaurants', merchants: ['Subway', 'St-Hubert'], monthly: around(115), avgTicket: 20, pattern: 'random' },
        { category: 'food_delivery', merchants: DELIVERY, monthly: around(110), avgTicket: 30, pattern: 'weekend_evening' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Dollarama'], monthly: around(180), avgTicket: 45, pattern: 'random' },
        { category: 'entertainment', merchants: ['SAQ', 'Cineplex'], monthly: around(110), avgTicket: 30, pattern: 'weekend_evening' },
        { category: 'personal_care', merchants: ['Pharmaprix'], monthly: around(50), avgTicket: 25, pattern: 'random' },
        { category: 'household', merchants: ['Canadian Tire', 'Dollarama'], monthly: around(70), avgTicket: 35, pattern: 'random' },
        { category: 'other', merchants: ['Staples'], monthly: around(70), avgTicket: 35, pattern: 'random' },
      ],
      transfers: [],
    },
  },
  {
    key: 'cash_heavy', id: 'demo-cash-heavy', displayName: 'Mei', age: 36, province: 'ON', housing: 'rent', dependents: 0,
    monthlyTakeHome: 6800, payPattern: 'monthly', monthlyEssentials: 3400, riskComfort: 'growth', nudgeStyle: 'direct',
    peerComparisonOptIn: true, struggles: ['dont_know_next_step'], tagline: 'Great saver, cash sitting idle',
    accounts: [
      acct('chequing', 'TD Chequing', 40000), acct('savings', 'TD High Interest Savings', 25000, 2.0), acct('tfsa', 'TD TFSA', 12000),
    ],
    goal: { kind: 'start_investing', label: 'Figure out what to do with the cash sitting in chequing', targetAmount: null, targetMonthsOut: null, sourceText: 'Figure out what to do with the cash sitting in my chequing account' },
    recipe: {
      income: { kind: 'monthly', merchant: 'Payroll Deposit', monthlyTakeHome: 6800, day: 28 },
      bills: [
        { merchant: 'Rent - e-Transfer', category: 'rent', amount: 2300, day: 1 },
        { merchant: 'Hydro One', category: 'utilities', amount: 90, day: 15, jitterPct: 0.2 },
        { merchant: 'Rogers', category: 'phone_internet', amount: 80, day: 11 },
        { merchant: 'Intact Tenant Insurance', category: 'insurance', amount: 60, day: 6 },
        { merchant: 'Spotify', category: 'subscriptions', amount: 11.99, day: 8 },
        { merchant: 'Netflix', category: 'subscriptions', amount: 20.99, day: 14 },
        { merchant: 'Crave', category: 'subscriptions', amount: 19.99, day: 21 },
        { merchant: 'Apple iCloud', category: 'subscriptions', amount: 12.99, day: 25 },
      ],
      variable: [
        { category: 'groceries', merchants: ['Loblaws', 'Metro', 'Sobeys', 'Costco'], monthly: around(500), avgTicket: 100, pattern: 'weekly' },
        { category: 'rideshare', merchants: ['Uber'], monthly: around(90), avgTicket: 24, pattern: 'weekend_evening' },
        { category: 'transit', merchants: ['Presto'], monthly: around(60), avgTicket: 3.3, pattern: 'random' },
        { category: 'health', merchants: ['Shoppers Drug Mart', 'Physio Plus'], monthly: around(150), avgTicket: 50, pattern: 'random' },
        { category: 'restaurants', merchants: ['Starbucks', 'Pür & Simple', 'Cactus Club Cafe'], monthly: around(450), avgTicket: 38, pattern: 'random' },
        { category: 'food_delivery', merchants: DELIVERY, monthly: around(150), avgTicket: 38, pattern: 'weekend_evening' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Indigo', 'Winners'], monthly: around(350), avgTicket: 70, pattern: 'random' },
        { category: 'entertainment', merchants: ['Cineplex', 'Ticketmaster', 'LCBO'], monthly: around(200), avgTicket: 50, pattern: 'weekend_evening' },
        { category: 'travel', merchants: ['Air Canada', 'Airbnb'], monthly: around(250, 0.5), avgTicket: 125, pattern: 'random' },
        { category: 'personal_care', merchants: ['Shoppers Drug Mart', 'Pilates Studio'], monthly: around(120), avgTicket: 60, pattern: 'random' },
        { category: 'gifts', merchants: ['Amazon.ca', 'Indigo'], monthly: around(80), avgTicket: 80, pattern: 'random' },
      ],
      transfers: [{ merchant: 'Transfer to Savings', amount: 500, day: 29, account: 'savings' }],
    },
  },
  {
    key: 'family', id: 'demo-family', displayName: 'Dana', age: 42, province: 'NS', housing: 'own_mortgage', dependents: 2,
    monthlyTakeHome: 7400, payPattern: 'semimonthly', monthlyEssentials: 5200, riskComfort: 'balanced', nudgeStyle: 'gentle',
    peerComparisonOptIn: true, struggles: ['dont_know_where_it_goes'], tagline: 'Parent of two, mortgage, busy',
    accounts: [
      acct('chequing', 'Scotiabank Chequing', 3500), acct('savings', 'Scotiabank Savings', 8000, 1.5),
      acct('tfsa', 'Scotia TFSA', 15000), acct('rrsp', 'Scotia RRSP', 62000),
      acct('mortgage', 'Home Mortgage', 310000, 4.79), acct('credit_card', 'Scotia Visa', 1800, 19.99),
    ],
    goal: { kind: 'get_organized', label: 'Get a handle on family spending', targetAmount: null, targetMonthsOut: null, sourceText: 'Get a handle on our family spending' },
    recipe: {
      income: { kind: 'semimonthly', merchant: 'Payroll Deposit', monthlyTakeHome: 7400 },
      bills: [
        { merchant: 'Mortgage Payment', category: 'mortgage', amount: 2100, day: 1, account: 'mortgage' },
        { merchant: 'Daycare Fee', category: 'childcare', amount: 900, day: 3 },
        { merchant: 'Nova Scotia Power', category: 'utilities', amount: 260, day: 16, jitterPct: 0.2 },
        { merchant: 'Bell', category: 'phone_internet', amount: 140, day: 12 },
        { merchant: 'Intact Home & Auto Insurance', category: 'insurance', amount: 220, day: 8 },
        { merchant: 'Scotia Visa Payment', category: 'loan_payment', amount: 150, day: 22, account: 'credit_card' },
        { merchant: 'Netflix', category: 'subscriptions', amount: 20.99, day: 5 },
        { merchant: 'Disney Plus', category: 'subscriptions', amount: 11.99, day: 11 },
        { merchant: 'Spotify Family', category: 'subscriptions', amount: 17.99, day: 19 },
        { merchant: 'Crave', category: 'subscriptions', amount: 19.99, day: 24 },
      ],
      variable: [
        { category: 'groceries', merchants: ['Sobeys', 'Atlantic Superstore', 'Costco'], monthly: around(1000), avgTicket: 130, pattern: 'weekly' },
        { category: 'gas', merchants: ['Irving', 'Esso', 'Petro-Canada'], monthly: around(300), avgTicket: 75, pattern: 'weekly' },
        { category: 'health', merchants: ['Shoppers Drug Mart', 'Lawtons Drugs'], monthly: around(120), avgTicket: 40, pattern: 'random' },
        { category: 'restaurants', merchants: ['Tim Hortons', 'Pizza Delight', 'Boston Pizza'], monthly: around(300), avgTicket: 45, pattern: 'weekend_evening' },
        { category: 'food_delivery', merchants: DELIVERY, monthly: around(130), avgTicket: 45, pattern: 'weekend_evening' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Canadian Tire', 'Walmart', 'Old Navy'], monthly: around(450), avgTicket: 65, pattern: 'random' },
        { category: 'entertainment', merchants: ['Cineplex', 'Rec Centre', 'Ticketmaster'], monthly: around(200), avgTicket: 40, pattern: 'weekend_evening' },
        { category: 'personal_care', merchants: ['Shoppers Drug Mart', 'Great Clips'], monthly: around(90), avgTicket: 40, pattern: 'random' },
        { category: 'gifts', merchants: ['Amazon.ca', 'Indigo'], monthly: around(120), avgTicket: 60, pattern: 'random' },
        { category: 'travel', merchants: ['Maritime Bus', 'Airbnb'], monthly: around(150, 0.5), avgTicket: 150, pattern: 'random' },
        { category: 'household', merchants: ['Costco', 'Canadian Tire', 'Dollarama'], monthly: around(150), avgTicket: 40, pattern: 'random' },
      ],
      transfers: [
        { merchant: 'Transfer to Savings', amount: 250, day: 17, account: 'savings' },
        { merchant: 'RRSP Contribution', amount: 150, day: 17, category: 'investments', account: 'rrsp' },
      ],
    },
  },
  {
    key: 'pre_retire', id: 'demo-pre-retire', displayName: 'Robin', age: 59, province: 'MB', housing: 'own_outright', dependents: 0,
    monthlyTakeHome: 5600, payPattern: 'monthly', monthlyEssentials: 3000, riskComfort: 'safety_first', nudgeStyle: 'direct',
    peerComparisonOptIn: false, struggles: ['dont_know_next_step'], tagline: 'Six years from retirement',
    accounts: [
      acct('chequing', 'Assiniboine Credit Union Chequing', 4500), acct('savings', 'ACU Savings', 30000, 2.5),
      acct('tfsa', 'ACU TFSA', 68000), acct('rrsp', 'ACU RRSP', 410000),
    ],
    goal: { kind: 'big_purchase', label: 'Take a $12,000 trip next fall', targetAmount: 12000, targetMonthsOut: 11, sourceText: 'Take a $12,000 trip next fall' },
    recipe: {
      income: { kind: 'monthly', merchant: 'Payroll Deposit', monthlyTakeHome: 5600, day: 15 },
      bills: [
        { merchant: 'City of Winnipeg Property Tax', category: 'property_tax', amount: 420, day: 2 },
        { merchant: 'Manitoba Hydro', category: 'utilities', amount: 420, day: 14, jitterPct: 0.2 },
        { merchant: 'Bell MTS', category: 'phone_internet', amount: 180, day: 10 },
        { merchant: 'Manitoba Public Insurance', category: 'insurance', amount: 330, day: 5 },
        { merchant: 'Netflix', category: 'subscriptions', amount: 20.99, day: 7 },
        { merchant: 'Crave', category: 'subscriptions', amount: 19.99, day: 18 },
      ],
      variable: [
        { category: 'groceries', merchants: ['Sobeys', 'Safeway', 'Costco'], monthly: around(700), avgTicket: 110, pattern: 'weekly' },
        { category: 'gas', merchants: ['Petro-Canada', 'Esso'], monthly: around(240), avgTicket: 65, pattern: 'weekly' },
        { category: 'car_maintenance', merchants: ['Canadian Tire Auto Service', 'Impark Parking'], monthly: around(220, 0.3), avgTicket: 90, pattern: 'random' },
        { category: 'transit', merchants: ['Winnipeg Transit'], monthly: around(40), avgTicket: 3.15, pattern: 'random' },
        { category: 'health', merchants: ['Shoppers Drug Mart', 'Dental Clinic', 'Optical Centre'], monthly: around(380, 0.15), avgTicket: 95, pattern: 'random' },
        { category: 'restaurants', merchants: ['Tim Hortons', 'Earls', 'Boston Pizza'], monthly: around(300), avgTicket: 38, pattern: 'random' },
        { category: 'food_delivery', merchants: ['SkipTheDishes'], monthly: around(40), avgTicket: 40, pattern: 'weekend_evening' },
        { category: 'shopping', merchants: ['Amazon.ca', 'Canadian Tire', 'Winners'], monthly: around(250), avgTicket: 62, pattern: 'random' },
        { category: 'entertainment', merchants: ['Cineplex', 'Royal Manitoba Theatre', 'Liquor Mart'], monthly: around(180), avgTicket: 45, pattern: 'weekend_evening' },
        { category: 'travel', merchants: ['WestJet', 'Airbnb'], monthly: around(150, 0.5), avgTicket: 150, pattern: 'random' },
        { category: 'gifts', merchants: ['Amazon.ca', 'Indigo'], monthly: around(120), avgTicket: 60, pattern: 'random' },
        { category: 'personal_care', merchants: ['Shoppers Drug Mart'], monthly: around(80), avgTicket: 40, pattern: 'random' },
        { category: 'household', merchants: ['Canadian Tire', 'Dollarama'], monthly: around(100), avgTicket: 35, pattern: 'random' },
      ],
      transfers: [
        { merchant: 'Transfer to Savings', amount: 500, day: 16, account: 'savings' },
        { merchant: 'TFSA Contribution', amount: 300, day: 16, category: 'investments', account: 'tfsa' },
      ],
    },
  },
];
