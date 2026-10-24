// Category taxonomy: the single source of truth for groups, labels, needs/wants, fixed costs,
// inflation links and icons. Engine, AI, seed and UI all read from here.

export type CategoryGroup =
  | 'income' | 'housing' | 'food' | 'transport' | 'debt' | 'bills'
  | 'health_family' | 'lifestyle' | 'savings' | 'other';

/** How a category counts in the needs / wants / savings split. */
export type CategoryKind = 'income' | 'need' | 'want' | 'saving' | 'debt';

/** Which Statistics Canada CPI component tracks prices for this category (see EconomySnapshot). */
export type CpiLink = 'food_stores' | 'restaurants' | 'rent' | 'shelter' | 'gasoline' | 'transportation' | null;

/** Icon names the web app maps to SVGs (web/src/components/icons.tsx). */
export type CategoryIcon =
  | 'paycheque' | 'laptop' | 'gov' | 'refund' | 'coins'
  | 'home' | 'key' | 'receipt' | 'bolt' | 'hammer' | 'spray'
  | 'cart' | 'coffee' | 'bag-food'
  | 'fuel' | 'train' | 'car' | 'wrench'
  | 'loan'
  | 'phone' | 'shield' | 'repeat'
  | 'pill' | 'sparkle' | 'baby' | 'book' | 'paw'
  | 'bag' | 'ticket' | 'plane' | 'gift' | 'heart'
  | 'piggy' | 'chart'
  | 'bank' | 'percent' | 'dots';

export interface CategoryMeta {
  label: string;
  group: CategoryGroup;
  kind: CategoryKind;
  fixed: boolean;          // usually the same amount every month (rent, phone, subscriptions)
  cpi: CpiLink;
  icon: CategoryIcon;
}

export const CATEGORIES = {
  // Income
  salary:            { label: 'Paycheque',            group: 'income',        kind: 'income', fixed: false, cpi: null,             icon: 'paycheque' },
  gig_income:        { label: 'Gig & freelance',      group: 'income',        kind: 'income', fixed: false, cpi: null,             icon: 'laptop' },
  benefits:          { label: 'Government benefits',  group: 'income',        kind: 'income', fixed: false, cpi: null,             icon: 'gov' },
  refund:            { label: 'Refunds',              group: 'income',        kind: 'income', fixed: false, cpi: null,             icon: 'refund' },
  other_income:      { label: 'Other income',         group: 'income',        kind: 'income', fixed: false, cpi: null,             icon: 'coins' },
  // Housing
  rent:              { label: 'Rent',                 group: 'housing',       kind: 'need',   fixed: true,  cpi: 'rent',           icon: 'home' },
  mortgage:          { label: 'Mortgage',             group: 'housing',       kind: 'need',   fixed: true,  cpi: 'shelter',        icon: 'key' },
  property_tax:      { label: 'Property tax',         group: 'housing',       kind: 'need',   fixed: true,  cpi: 'shelter',        icon: 'receipt' },
  utilities:         { label: 'Utilities',            group: 'housing',       kind: 'need',   fixed: true,  cpi: 'shelter',        icon: 'bolt' },
  home_maintenance:  { label: 'Home & repairs',       group: 'housing',       kind: 'need',   fixed: false, cpi: 'shelter',        icon: 'hammer' },
  household:         { label: 'Household supplies',   group: 'housing',       kind: 'need',   fixed: false, cpi: null,             icon: 'spray' },
  // Food
  groceries:         { label: 'Groceries',            group: 'food',          kind: 'need',   fixed: false, cpi: 'food_stores',    icon: 'cart' },
  restaurants:       { label: 'Restaurants & coffee', group: 'food',          kind: 'want',   fixed: false, cpi: 'restaurants',    icon: 'coffee' },
  food_delivery:     { label: 'Food delivery',        group: 'food',          kind: 'want',   fixed: false, cpi: 'restaurants',    icon: 'bag-food' },
  // Transport
  gas:               { label: 'Gas',                  group: 'transport',     kind: 'need',   fixed: false, cpi: 'gasoline',       icon: 'fuel' },
  transit:           { label: 'Transit',              group: 'transport',     kind: 'need',   fixed: false, cpi: 'transportation', icon: 'train' },
  rideshare:         { label: 'Taxi & rideshare',     group: 'transport',     kind: 'want',   fixed: false, cpi: 'transportation', icon: 'car' },
  car_maintenance:   { label: 'Car upkeep & parking', group: 'transport',     kind: 'need',   fixed: false, cpi: 'transportation', icon: 'wrench' },
  // Debt — which loan is identified by the transaction's accountId (car loan, student loan, card, line of credit)
  loan_payment:      { label: 'Loan payment',         group: 'debt',          kind: 'debt',   fixed: true,  cpi: null,             icon: 'loan' },
  // Bills
  phone_internet:    { label: 'Phone & internet',     group: 'bills',         kind: 'need',   fixed: true,  cpi: null,             icon: 'phone' },
  insurance:         { label: 'Insurance',            group: 'bills',         kind: 'need',   fixed: true,  cpi: null,             icon: 'shield' },
  subscriptions:     { label: 'Subscriptions',        group: 'bills',         kind: 'want',   fixed: true,  cpi: null,             icon: 'repeat' },
  // Health & family
  health:            { label: 'Health & pharmacy',    group: 'health_family', kind: 'need',   fixed: false, cpi: null,             icon: 'pill' },
  personal_care:     { label: 'Personal care',        group: 'health_family', kind: 'want',   fixed: false, cpi: null,             icon: 'sparkle' },
  childcare:         { label: 'Childcare',            group: 'health_family', kind: 'need',   fixed: true,  cpi: null,             icon: 'baby' },
  education:         { label: 'Education',            group: 'health_family', kind: 'need',   fixed: false, cpi: null,             icon: 'book' },
  pets:              { label: 'Pets',                 group: 'health_family', kind: 'want',   fixed: false, cpi: null,             icon: 'paw' },
  // Lifestyle
  shopping:          { label: 'Shopping',             group: 'lifestyle',     kind: 'want',   fixed: false, cpi: null,             icon: 'bag' },
  entertainment:     { label: 'Entertainment',        group: 'lifestyle',     kind: 'want',   fixed: false, cpi: null,             icon: 'ticket' },
  travel:            { label: 'Travel',               group: 'lifestyle',     kind: 'want',   fixed: false, cpi: null,             icon: 'plane' },
  gifts:             { label: 'Gifts',                group: 'lifestyle',     kind: 'want',   fixed: false, cpi: null,             icon: 'gift' },
  donations:         { label: 'Donations',            group: 'lifestyle',     kind: 'want',   fixed: false, cpi: null,             icon: 'heart' },
  // Savings
  transfer_savings:  { label: 'To savings',           group: 'savings',       kind: 'saving', fixed: false, cpi: null,             icon: 'piggy' },
  investments:       { label: 'Investing',            group: 'savings',       kind: 'saving', fixed: false, cpi: null,             icon: 'chart' },
  // Other
  fees:              { label: 'Bank fees & interest', group: 'other',         kind: 'need',   fixed: false, cpi: null,             icon: 'bank' },
  taxes:             { label: 'Taxes',                group: 'other',         kind: 'need',   fixed: false, cpi: null,             icon: 'percent' },
  other:             { label: 'Other',                group: 'other',         kind: 'want',   fixed: false, cpi: null,             icon: 'dots' },
} as const satisfies Record<string, CategoryMeta>;

export type TxCategory = keyof typeof CATEGORIES;

export const CATEGORY_KEYS = Object.keys(CATEGORIES) as TxCategory[];

export const GROUPS: { id: CategoryGroup; label: string }[] = [
  { id: 'income', label: 'Income' },
  { id: 'housing', label: 'Housing' },
  { id: 'food', label: 'Food' },
  { id: 'transport', label: 'Transport' },
  { id: 'debt', label: 'Debt' },
  { id: 'bills', label: 'Bills' },
  { id: 'health_family', label: 'Health & family' },
  { id: 'lifestyle', label: 'Lifestyle' },
  { id: 'savings', label: 'Savings' },
  { id: 'other', label: 'Other' },
];

export function categoryMeta(category: TxCategory): CategoryMeta {
  return CATEGORIES[category];
}

export function categoriesInGroup(group: CategoryGroup): TxCategory[] {
  return CATEGORY_KEYS.filter((c) => CATEGORIES[c].group === group);
}

/** Old (v1) category keys → new keys. Used by the data migration and to read legacy rows. */
export const LEGACY_CATEGORY_MAP: Record<string, TxCategory> = {
  income: 'salary',
  transport: 'transit',
  car_payment: 'loan_payment',
  debt_payment: 'loan_payment',
};
