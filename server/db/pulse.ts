// Strategy Pulse example library (all labelled isExample). Random usernames, never linked to a profile.
// Each example says WHEN it fits (conditions) so Pulse can rank it for a viewer and resize it to their
// own numbers. Completion rates are honest (35–75%): not every example is a winner.
// Content is general education: no product or brand recommendations, no tax advice.
import type { AgeBand, StrategyTemplateId, TxCategory } from '../../shared/types.ts';
import type { PulseConditions } from '../../shared/pulse.ts';
import { createRng } from './rng.ts';

export interface PulseSeedRow {
  id: string;
  username: string;
  ageBand: AgeBand;
  incomeBand: string;
  title: string;
  description: string;
  template: StrategyTemplateId;
  monthlyAmount: number;
  durationMonths: number;
  resultText: string;
  triedCount: number;
  completedCount: number;
  isExample: true;
  conditions: PulseConditions;
  tags: string[];
  category: TxCategory | null;
}

type Income = 'Under $30k' | '$30–50k' | '$50–75k' | '$75–100k' | '$100–150k' | '$150k+';

interface LibraryEntry {
  title: string;
  description: string;
  template: StrategyTemplateId;
  category: TxCategory | null;
  monthly: number;
  months: number;
  result: string;
  age: AgeBand;
  income: Income;
  /** Share of people who tried it and finished (0.35–0.75). */
  rate: number;
  tags: string[];
  when: PulseConditions;
}

const REGULAR_PAY: PulseConditions['payPatterns'] = ['biweekly', 'semimonthly', 'monthly'];

/** The library, roughly grouped: spending, debt, payday & buffers, irregular income, home, family, investing, retirement. */
export const PULSE_LIBRARY: LibraryEntry[] = [
  // --- Food & everyday spending -------------------------------------------------------------
  {
    title: 'Delivery only on Fridays, capped at $200/month',
    description: 'Moved the delivery apps off the home screen and kept one Friday-night order a week. Other nights were cook-at-home or pick-up.',
    template: 'category_cap', category: 'food_delivery', monthly: 200, months: 4,
    result: 'Delivery went from about $480 to $210 a month', age: '25-34', income: '$50–75k', rate: 0.58,
    tags: ['Delivery', 'Spending'], when: { categories: ['food_delivery'] },
  },
  {
    title: 'Delivery cap of $150, the rest straight to the Visa',
    description: 'Set a monthly delivery limit and sent whatever was left of the old delivery spending to the credit card on the 1st.',
    template: 'category_cap', category: 'food_delivery', monthly: 150, months: 6,
    result: 'Delivery down about $250 a month, all of it paid onto the card', age: '25-34', income: '$50–75k', rate: 0.43,
    tags: ['Delivery', 'Credit card'], when: { categories: ['food_delivery'], debts: ['credit_card'] },
  },
  {
    title: 'Two delivery nights a week, ordered from one app only',
    description: 'Deleted all but one delivery app and picked two nights. Fewer apps meant fewer promo pings and impulse orders.',
    template: 'category_cap', category: 'food_delivery', monthly: 260, months: 3,
    result: 'Orders fell from 14 to 8 a month', age: '18-24', income: '$30–50k', rate: 0.51,
    tags: ['Delivery', 'Spending'], when: { categories: ['food_delivery'], maxAge: 34 },
  },
  {
    title: 'Meal-prep Sundays to replace $14 lunches',
    description: 'Cooked four lunches every Sunday afternoon and kept one bought lunch a week with coworkers.',
    template: 'category_cap', category: 'restaurants', monthly: 160, months: 6,
    result: 'About $190 a month back from bought lunches', age: '25-34', income: '$50–75k', rate: 0.47,
    tags: ['Meal prep', 'Restaurants'], when: { categories: ['restaurants'] },
  },
  {
    title: 'Coffee at home on weekdays, café on Fridays',
    description: 'Made coffee at home Monday to Thursday and kept the Friday café visit as the treat.',
    template: 'category_cap', category: 'restaurants', monthly: 120, months: 3,
    result: 'Café spending down by about $55 a month', age: '18-24', income: '$30–50k', rate: 0.64,
    tags: ['Coffee', 'Restaurants'], when: { categories: ['restaurants'] },
  },
  {
    title: 'Eating out once a week, budgeted at $60',
    description: 'Picked one night out a week, set $60 for it, and planned the rest of the week’s dinners on Sunday.',
    template: 'category_cap', category: 'restaurants', monthly: 260, months: 6,
    result: 'Restaurant spending down about 30%', age: '35-44', income: '$75–100k', rate: 0.45,
    tags: ['Restaurants', 'Spending'], when: { categories: ['restaurants'], minAge: 30 },
  },
  {
    title: 'Weekly $90 grocery cap with a written list',
    description: 'Shopped once a week from a list built around what was already in the fridge, and stopped mid-week top-up trips.',
    template: 'category_cap', category: 'groceries', monthly: 390, months: 4,
    result: 'Grocery bill down about 15% at the same stores', age: '25-34', income: '$30–50k', rate: 0.62,
    tags: ['Groceries', 'Spending'], when: { categories: ['groceries'], hasDependents: false },
  },
  {
    title: 'Grocery envelope: $400 for the month, tracked weekly',
    description: 'Treated groceries like a cash envelope: $100 a week, and anything left rolled into the next week.',
    template: 'category_cap', category: 'groceries', monthly: 400, months: 3,
    result: 'Stayed inside the envelope three months running', age: '18-24', income: '$30–50k', rate: 0.66,
    tags: ['Groceries', 'Envelope'], when: { categories: ['groceries'], hasDependents: false },
  },
  {
    title: 'Family grocery batch plan: $230 a week',
    description: 'Batch-cooked three dinners on Sundays, planned the week’s meals with the kids, and shopped from one list.',
    template: 'category_cap', category: 'groceries', monthly: 1000, months: 6,
    result: 'Family grocery bill down about $160 a month', age: '35-44', income: '$100–150k', rate: 0.52,
    tags: ['Family', 'Groceries'], when: { categories: ['groceries'], hasDependents: true },
  },
  {
    title: 'Subscription purge, then one streaming service at a time',
    description: 'Cancelled everything not used in 30 days and rotated streaming: one service a month, switching when the shows ran out.',
    template: 'category_cap', category: 'subscriptions', monthly: 25, months: 6,
    result: 'From 6 subscriptions ($84/mo) to 2 ($25/mo)', age: '25-34', income: '$50–75k', rate: 0.71,
    tags: ['Subscriptions', 'Spending'], when: { categories: ['subscriptions'] },
  },
  {
    title: 'Monthly transit pass instead of paying per ride',
    description: 'Counted rides for a month on a Presto card: 40+ trips, so a monthly pass beat paying per tap. Re-checked the count before renewing each month.',
    template: 'category_cap', category: 'transit', monthly: 130, months: 12,
    result: 'About $35 a month saved on the same commute', age: '18-24', income: '$30–50k', rate: 0.69,
    tags: ['Transit', 'Commute'], when: { categories: ['transit'] },
  },
  {
    title: 'Compass or OPUS pass for commute months, pay-per-ride in summer',
    description: 'Bought the monthly pass only in months with a full commute and tapped per ride in lighter months.',
    template: 'category_cap', category: 'transit', monthly: 110, months: 6,
    result: 'Transit costs down about $25 a month on average', age: '25-34', income: '$30–50k', rate: 0.57,
    tags: ['Transit', 'Commute'], when: { categories: ['transit'] },
  },
  {
    title: 'Switched to a cheaper phone plan that matches real data use',
    description: 'Checked actual data use for three months, then moved to a lower-cost plan (a carrier’s budget brand) with about that much data.',
    template: 'category_cap', category: 'phone_internet', monthly: 75, months: 12,
    result: 'About $45 a month back after one switch', age: '25-34', income: '$50–75k', rate: 0.74,
    tags: ['Phone', 'Bills'], when: { categories: ['phone_internet'] },
  },
  {
    title: 'Called to renegotiate internet before the promo ended',
    description: 'Set a reminder a month before the promo price expired, asked for the retention rate, and was ready to switch.',
    template: 'category_cap', category: 'phone_internet', monthly: 90, months: 12,
    result: 'Kept the promo price for another year (about $25/mo)', age: '35-44', income: '$75–100k', rate: 0.63,
    tags: ['Internet', 'Bills'], when: { categories: ['phone_internet'], minAge: 30 },
  },
  {
    title: 'No-spend weekends, twice a month',
    description: 'Two weekends a month with no shopping or takeout: free events, library, hikes, and cooking with friends.',
    template: 'category_cap', category: 'shopping', monthly: 200, months: 3,
    result: 'Shopping and takeout down about $140 a month', age: '25-34', income: '$50–75k', rate: 0.49,
    tags: ['No-spend', 'Spending'], when: { categories: ['shopping', 'entertainment'] },
  },
  {
    title: '48-hour rule on online orders over $50',
    description: 'Anything over $50 waited in the cart for two days. About half of it never got bought.',
    template: 'category_cap', category: 'shopping', monthly: 180, months: 4,
    result: 'Online shopping down about $110 a month', age: '25-34', income: '$50–75k', rate: 0.55,
    tags: ['Shopping', 'Spending'], when: { categories: ['shopping'] },
  },
  {
    title: 'Rideshare only after 10 pm',
    description: 'Took transit or walked during the day and kept rideshare for late nights only.',
    template: 'category_cap', category: 'rideshare', monthly: 40, months: 4,
    result: 'Rideshare down from about $90 to $40 a month', age: '25-34', income: '$50–75k', rate: 0.5,
    tags: ['Rideshare', 'Spending'], when: { categories: ['rideshare'] },
  },
  {
    title: 'Gas: one car-free day a week + filling up on cheaper days',
    description: 'Combined errands into one trip, carpooled one day a week and tracked the fill-up price.',
    template: 'category_cap', category: 'gas', monthly: 200, months: 4,
    result: 'Gas spending down about $50 a month', age: '35-44', income: '$50–75k', rate: 0.48,
    tags: ['Gas', 'Commute'], when: { categories: ['gas'] },
  },
  {
    title: 'Holiday gift budget set in October',
    description: 'Wrote the gift list with a dollar amount per person in October and bought only from the list.',
    template: 'category_cap', category: 'gifts', monthly: 60, months: 3,
    result: 'December stayed on budget for the first time', age: '35-44', income: '$75–100k', rate: 0.6,
    tags: ['Gifts', 'Spending'], when: { categories: ['gifts'] },
  },

  // --- Debt -----------------------------------------------------------------------------------
  {
    title: 'Tax refund straight to the credit card',
    description: 'Sent the whole tax refund to the card the day it landed, then kept paying the old payment plus a little extra.',
    template: 'debt_avalanche', category: null, monthly: 1400, months: 1,
    result: 'Card balance cut by $1,400 in one move', age: '25-34', income: '$50–75k', rate: 0.74,
    tags: ['Credit card', 'Tax refund'], when: { debts: ['credit_card'] },
  },
  {
    title: 'Avalanche: card first, then the student loan',
    description: 'Minimums on everything, every extra dollar to the card (highest rate). Once it was gone, the whole card payment rolled to the student loan.',
    template: 'debt_avalanche', category: null, monthly: 250, months: 10,
    result: 'Paid off a $2,600 card in 10 months, then rolled $430/mo to the loan', age: '25-34', income: '$50–75k', rate: 0.48,
    tags: ['Credit card', 'Student loan', 'Avalanche'], when: { debts: ['credit_card', 'student_loan'] },
  },
  {
    title: 'Snowball: smallest balance first for a quick win',
    description: 'Paid minimums everywhere and threw the extra at the smallest balance. Clearing one debt fast kept the motivation going.',
    template: 'debt_avalanche', category: null, monthly: 200, months: 12,
    result: 'Cleared 2 of 3 debts in a year', age: '25-34', income: '$30–50k', rate: 0.52,
    tags: ['Debt', 'Snowball'], when: { debts: ['credit_card', 'line_of_credit', 'student_loan', 'car_loan'] },
  },
  {
    title: 'Stopped using the card, paid $300 a month until zero',
    description: 'Put the card in a drawer, switched to debit for everything, and paid a fixed $300 every month.',
    template: 'debt_avalanche', category: null, monthly: 300, months: 11,
    result: 'Card at $0 in 11 months, now paid in full monthly', age: '25-34', income: '$50–75k', rate: 0.44,
    tags: ['Credit card', 'Debt'], when: { debts: ['credit_card'] },
  },
  {
    title: 'Debit only for 6 months + $150 extra on the card',
    description: 'No new card charges for six months; the minimum plus $150 went to the card on payday.',
    template: 'debt_avalanche', category: null, monthly: 150, months: 6,
    result: 'Card balance down $1,300 and no new charges', age: '18-24', income: '$30–50k', rate: 0.41,
    tags: ['Credit card', 'Debt'], when: { debts: ['credit_card'], maxAge: 30 },
  },
  {
    title: 'Raise went to the card; lifestyle stayed the same',
    description: 'When the raise came through, the new money went to the card automatically before it showed up in spending.',
    template: 'debt_avalanche', category: null, monthly: 220, months: 8,
    result: 'Paid off $1,900 of card debt in 8 months', age: '35-44', income: '$75–100k', rate: 0.5,
    tags: ['Credit card', 'Raise'], when: { debts: ['credit_card'], minLeftOver: 0 },
  },
  {
    title: 'Student loan: extra $100 a month once the card was gone',
    description: 'After the card was paid off, kept the same habit and added $100 a month to the student loan.',
    template: 'debt_avalanche', category: null, monthly: 100, months: 24,
    result: 'Student loan on track to finish about 2 years early', age: '25-34', income: '$50–75k', rate: 0.55,
    tags: ['Student loan', 'Debt'], when: { debts: ['student_loan'] },
  },
  {
    title: 'Car loan: extra $150 a month straight to principal',
    description: 'Asked the lender how to make principal-only payments, then added $150 a month on top of the regular payment.',
    template: 'debt_avalanche', category: null, monthly: 150, months: 18,
    result: 'Car on track to be paid off 14 months early', age: '35-44', income: '$50–75k', rate: 0.57,
    tags: ['Car loan', 'Debt'], when: { debts: ['car_loan'] },
  },
  {
    title: 'Rounded the car payment up to the next $100',
    description: 'A $437 payment became $500. Small enough not to notice, big enough to shorten the loan.',
    template: 'debt_avalanche', category: null, monthly: 60, months: 24,
    result: 'About 7 months cut off the loan', age: '25-34', income: '$50–75k', rate: 0.68,
    tags: ['Car loan', 'Debt'], when: { debts: ['car_loan'] },
  },
  {
    title: 'Line of credit: fixed $250 a month, no new draws',
    description: 'Treated the line of credit like a loan: a fixed payment every month and no new borrowing on it.',
    template: 'debt_avalanche', category: null, monthly: 250, months: 16,
    result: 'Paid off $3,800 in 16 months', age: '35-44', income: '$75–100k', rate: 0.46,
    tags: ['Line of credit', 'Debt'], when: { debts: ['line_of_credit'] },
  },

  // --- Payday & buffers -------------------------------------------------------------------------
  {
    title: 'Payday split: bills, spending and savings accounts',
    description: 'On payday, money moved automatically into three accounts: bills, everyday spending, and savings. Spending money was all that was left to spend.',
    template: 'auto_transfer_payday', category: null, monthly: 300, months: 6,
    result: 'No more overdrafts; $1,800 saved in 6 months', age: '25-34', income: '$50–75k', rate: 0.63,
    tags: ['Payday', 'Saving'], when: { payPatterns: REGULAR_PAY, minLeftOver: 100 },
  },
  {
    title: '$1,000 starter buffer from a first job',
    description: 'Opened a separate savings account and moved a fixed amount every payday until it reached $1,000, then left it alone.',
    template: 'starter_buffer', category: null, monthly: 125, months: 8,
    result: 'Hit $1,000 in 8 months; used it once for a dentist bill and refilled it', age: '18-24', income: '$30–50k', rate: 0.72,
    tags: ['Starter buffer', 'New grad'], when: { maxCushionMonths: 1, maxAge: 30 },
  },
  {
    title: '$25 every payday into a buffer, no matter what',
    description: 'Started tiny so it never felt impossible. The amount went up by $5 every couple of months.',
    template: 'starter_buffer', category: null, monthly: 55, months: 12,
    result: 'From $0 to $800 in a year', age: '25-34', income: '$30–50k', rate: 0.66,
    tags: ['Starter buffer', 'Saving'], when: { maxCushionMonths: 1 },
  },
  {
    title: 'Rent buffer: one month of rent set aside first',
    description: 'Saved one month of rent in its own account before any other goal, so a late paycheque never meant a late rent payment.',
    template: 'starter_buffer', category: null, monthly: 200, months: 9,
    result: 'A full month of rent set aside in 9 months', age: '25-34', income: '$50–75k', rate: 0.59,
    tags: ['Starter buffer', 'Rent'], when: { housing: ['rent'], maxCushionMonths: 1.5, minLeftOver: 50 },
  },
  {
    title: 'Emergency fund to 3 months, then everything else',
    description: 'One goal at a time: automatic transfers until three months of bills were saved, then the same amount moved on to the next goal.',
    template: 'auto_transfer_payday', category: null, monthly: 350, months: 18,
    result: 'Three months of bills saved in a year and a half', age: '35-44', income: '$50–75k', rate: 0.46,
    tags: ['Emergency fund', 'Saving'], when: { maxCushionMonths: 3, minLeftOver: 100 },
  },
  {
    title: '$150 auto-transfer every payday + $200/month food delivery cap',
    description: 'Automatic $150 transfer to savings on every payday, plus a $200 monthly limit on food delivery.',
    template: 'auto_transfer_payday', category: 'food_delivery', monthly: 325, months: 7,
    result: 'Built a 3-month emergency fund in 7 months', age: '25-34', income: '$50–75k', rate: 0.68,
    tags: ['Payday', 'Delivery', 'Emergency fund'], when: { payPatterns: REGULAR_PAY, categories: ['food_delivery'] },
  },
  {
    title: 'Round-ups to a TFSA',
    description: 'Turned on round-ups on everyday purchases and swept them weekly into a TFSA savings account.',
    template: 'round_up', category: null, monthly: 35, months: 12,
    result: 'About $420 in a year without noticing', age: '25-34', income: '$50–75k', rate: 0.7,
    tags: ['Round-ups', 'TFSA'], when: { minLeftOver: 0 },
  },
  {
    title: 'Round-ups plus $10 a week on top',
    description: 'Round-ups on every purchase, plus a fixed $10 every Friday. Small enough to keep going in tight months.',
    template: 'round_up', category: null, monthly: 75, months: 6,
    result: 'Saved $450 in 6 months', age: '18-24', income: '$30–50k', rate: 0.6,
    tags: ['Round-ups', 'Saving'], when: { minLeftOver: 0 },
  },
  {
    title: 'Travel fund: $250 a month so trips never go on the card',
    description: 'A separate travel account fed every payday. Trips got booked only once the money was there.',
    template: 'auto_transfer_payday', category: null, monthly: 250, months: 12,
    result: 'Paid for a $3,000 trip in cash', age: '25-34', income: '$75–100k', rate: 0.61,
    tags: ['Travel', 'Saving'], when: { minLeftOver: 300 },
  },

  // --- Irregular & gig income -------------------------------------------------------------------
  {
    title: 'Set aside 25% of every client payment for tax',
    description: 'Every deposit went in, 25% went straight to a separate tax account. Self-employed people may have to pay CRA instalments; a tax pot made that easier. (General info, not tax advice.)',
    template: 'auto_transfer_payday', category: null, monthly: 900, months: 12,
    result: 'Had the full tax bill ready in April for the first time', age: '25-34', income: '$50–75k', rate: 0.61,
    tags: ['Gig income', 'Tax set-aside'], when: { payPatterns: ['irregular'] },
  },
  {
    title: 'Separate account for business costs and tax',
    description: 'All freelance income landed in one account; business costs and a tax share were paid from there before anything moved to personal.',
    template: 'auto_transfer_payday', category: null, monthly: 400, months: 12,
    result: 'Tax time took one afternoon instead of a week', age: '25-34', income: '$30–50k', rate: 0.55,
    tags: ['Gig income', 'Tax set-aside'], when: { payPatterns: ['irregular'] },
  },
  {
    title: 'Two-month buffer before spending a good month',
    description: 'Big months topped up a buffer first. Spending only went up once two months of bills were set aside.',
    template: 'auto_transfer_payday', category: null, monthly: 500, months: 9,
    result: 'Built two months of bills; slow months stopped being scary', age: '25-34', income: '$30–50k', rate: 0.49,
    tags: ['Irregular income', 'Buffer'], when: { payPatterns: ['irregular'] },
  },
  {
    title: 'Paid myself a fixed "salary" from a holding account',
    description: 'All income went to a holding account; a fixed monthly "salary" moved to chequing, and anything above it stayed parked for slow months.',
    template: 'auto_transfer_payday', category: null, monthly: 400, months: 12,
    result: 'Same take-home every month for a year', age: '35-44', income: '$50–75k', rate: 0.53,
    tags: ['Gig income', 'Salary'], when: { payPatterns: ['irregular'] },
  },
  {
    title: 'Good month? Half of the extra goes to the buffer',
    description: 'In any month above the usual, half of the difference went straight to savings.',
    template: 'auto_transfer_payday', category: null, monthly: 300, months: 8,
    result: '$2,400 saved from the good months alone', age: '18-24', income: '$30–50k', rate: 0.56,
    tags: ['Irregular income', 'Saving'], when: { payPatterns: ['irregular'] },
  },

  // --- Home -------------------------------------------------------------------------------------
  {
    title: 'FHSA $8,000 a year + TFSA top-up',
    description: 'Contributed the FHSA yearly maximum first (contributions can be deductible), then topped up a TFSA for the rest of the down payment. (General info, not tax advice.)',
    template: 'fhsa_contribution', category: null, monthly: 665, months: 12,
    result: 'Maxed the FHSA for the year', age: '25-34', income: '$75–100k', rate: 0.6,
    tags: ['First home', 'FHSA'], when: { goalKinds: ['save_for_home'], housing: ['rent', 'with_family'] },
  },
  {
    title: 'FHSA at $400 a month while renting',
    description: 'A steady FHSA contribution every month, set up to go out the day after payday.',
    template: 'fhsa_contribution', category: null, monthly: 400, months: 12,
    result: '$4,800 toward a down payment in a year', age: '25-34', income: '$50–75k', rate: 0.57,
    tags: ['First home', 'FHSA'], when: { housing: ['rent', 'with_family'], maxAge: 40, minLeftOver: 200 },
  },
  {
    title: 'Opened an FHSA early just to start the room',
    description: 'Opened the account with a small amount so yearly contribution room started building, even before saving seriously.',
    template: 'fhsa_contribution', category: null, monthly: 100, months: 6,
    result: 'Room building from the first year', age: '18-24', income: '$30–50k', rate: 0.73,
    tags: ['First home', 'FHSA'], when: { housing: ['rent', 'with_family'], maxAge: 35 },
  },
  {
    title: 'Down payment: 20% of each paycheque to its own account',
    description: 'A fifth of every paycheque moved to a down-payment account automatically.',
    template: 'auto_transfer_payday', category: null, monthly: 900, months: 24,
    result: '$21,600 saved in two years', age: '25-34', income: '$75–100k', rate: 0.45,
    tags: ['First home', 'Down payment'], when: { goalKinds: ['save_for_home'] },
  },
  {
    title: 'Living at home: banked the rent I wasn’t paying',
    description: 'While living with family, moved what rent would have cost into an FHSA every month.',
    template: 'fhsa_contribution', category: null, monthly: 600, months: 18,
    result: '$10,800 toward a first home in 18 months', age: '18-24', income: '$30–50k', rate: 0.65,
    tags: ['First home', 'Living at home'], when: { housing: ['with_family'] },
  },
  {
    title: 'Mortgage renewal prep: priced options 4 months early',
    description: 'Started comparing renewal offers four months before the term ended and saved toward a lump-sum prepayment (checked the prepayment privileges first).',
    template: 'auto_transfer_payday', category: null, monthly: 200, months: 12,
    result: 'Put $2,400 on the principal at renewal', age: '45-54', income: '$100–150k', rate: 0.56,
    tags: ['Mortgage', 'Renewal'], when: { housing: ['own_mortgage'] },
  },

  // --- Family -----------------------------------------------------------------------------------
  {
    title: 'RESP: $2,500 a year per child for the 20% grant',
    description: 'Contributed about $208 a month per child. The basic federal grant adds 20% on the first $2,500 a year. (Education, not a product pick.)',
    template: 'auto_transfer_payday', category: null, monthly: 208, months: 12,
    result: 'Got the full basic grant each year', age: '35-44', income: '$75–100k', rate: 0.67,
    tags: ['Family', 'RESP'], when: { hasDependents: true },
  },
  {
    title: 'RESP started with $50 a month',
    description: 'Started small the month the child was born and raised it with each raise.',
    template: 'auto_transfer_payday', category: null, monthly: 50, months: 12,
    result: '$600 in plus $120 in grants in the first year', age: '25-34', income: '$50–75k', rate: 0.7,
    tags: ['Kids', 'RESP'], when: { hasDependents: true },
  },
  {
    title: 'Family sinking fund for back-to-school and holidays',
    description: 'A fixed transfer every payday into a "September & December" account, so the big months didn’t land on the card.',
    template: 'auto_transfer_payday', category: null, monthly: 150, months: 12,
    result: 'Paid for September and December without the card', age: '35-44', income: '$75–100k', rate: 0.64,
    tags: ['Family', 'Sinking fund'], when: { hasDependents: true },
  },
  {
    title: 'Card paid down before the kids’ activity season',
    description: 'Cleared the family credit card over the summer so fall registrations didn’t stack on an old balance.',
    template: 'debt_avalanche', category: null, monthly: 200, months: 6,
    result: 'Card at $0 by September', age: '35-44', income: '$100–150k', rate: 0.54,
    tags: ['Family', 'Credit card'], when: { hasDependents: true, debts: ['credit_card'] },
  },

  // --- Idle cash & investing basics -------------------------------------------------------------
  {
    title: 'Idle chequing moved to a high-interest savings account',
    description: 'Kept one month of bills in chequing and moved the rest to a savings account that pays interest.',
    template: 'move_idle_cash', category: null, monthly: 8000, months: 1,
    result: 'Moved $8,000 and started earning interest on it', age: '35-44', income: '$75–100k', rate: 0.74,
    tags: ['Idle cash', 'Saving'], when: {},
  },
  {
    title: 'Used unused TFSA room for cash that was sitting idle',
    description: 'Checked TFSA room (CRA My Account shows it), then moved idle chequing into the TFSA in one go.',
    template: 'move_idle_cash', category: null, monthly: 20000, months: 1,
    result: 'Used $20,000 of TFSA room in one move', age: '35-44', income: '$100–150k', rate: 0.68,
    tags: ['Idle cash', 'TFSA'], when: { minCushionMonths: 3 },
  },
  {
    title: 'Kept one month in chequing, swept the rest every month',
    description: 'Moved the idle chequing balance to savings in one go, then repeated on the 1st whenever chequing went above one month of bills.',
    template: 'move_idle_cash', category: null, monthly: 7200, months: 1,
    result: 'Moved about $7,200 out of chequing over a year', age: '25-34', income: '$75–100k', rate: 0.62,
    tags: ['Idle cash', 'Saving'], when: { minLeftOver: 200 },
  },
  {
    title: 'TFSA monthly contribution once the cushion was full',
    description: 'Once the emergency fund was done, the same transfer went to a TFSA. Learned the basics first: low fees, broad diversification, long time frame.',
    template: 'auto_transfer_payday', category: null, monthly: 500, months: 12,
    result: '$6,000 into the TFSA in a year', age: '35-44', income: '$75–100k', rate: 0.62,
    tags: ['TFSA', 'Investing'], when: { minCushionMonths: 3, minLeftOver: 300 },
  },
  {
    title: 'Learned investing basics, then $300 a month into a TFSA',
    description: 'Spent a month on the basics (fees, diversification, risk), wrote down a simple plan, then automated a monthly TFSA contribution.',
    template: 'auto_transfer_payday', category: null, monthly: 300, months: 12,
    result: 'Stuck with the plan through a market dip', age: '25-34', income: '$75–100k', rate: 0.53,
    tags: ['Investing', 'TFSA'], when: { goalKinds: ['start_investing'], minCushionMonths: 2 },
  },
  {
    title: 'RRSP contribution, refund into the TFSA',
    description: 'Contributed to an RRSP through the year and put the tax refund into a TFSA. Refunds depend on your tax bracket. (General info, not tax advice.)',
    template: 'auto_transfer_payday', category: null, monthly: 700, months: 12,
    result: 'Refund of about $2,600 went straight into the TFSA', age: '35-44', income: '$100–150k', rate: 0.58,
    tags: ['RRSP', 'TFSA'], when: { minLeftOver: 500, minCushionMonths: 3 },
  },

  // --- Pre-retirement ---------------------------------------------------------------------------
  {
    title: 'Pre-retirement: build a 1-year cash bucket',
    description: 'Before the last paycheque, built up a year of spending in savings so investments wouldn’t have to be sold in a bad year.',
    template: 'auto_transfer_payday', category: null, monthly: 600, months: 18,
    result: 'A year of spending in savings before retiring', age: '55-64', income: '$75–100k', rate: 0.62,
    tags: ['Retirement', 'Cash bucket', 'Saving'], when: { minAge: 50 },
  },
  {
    title: 'Mapped RRSP-to-RRIF timing and which account to draw first',
    description: 'Learned the rules (an RRSP has to be converted by the end of the year you turn 71), mapped which account to draw from first, and kept $300 a month going to cash. (Education; a planner can help with the details.)',
    template: 'auto_transfer_payday', category: null, monthly: 300, months: 12,
    result: 'A written drawdown order and conversion date', age: '55-64', income: '$100–150k', rate: 0.54,
    tags: ['Retirement', 'RRSP'], when: { minAge: 55 },
  },
  {
    title: 'Trial-ran the retirement budget for 6 months',
    description: 'Lived on the planned retirement income for six months while still working, and banked the difference.',
    template: 'auto_transfer_payday', category: null, monthly: 1000, months: 6,
    result: 'Found the budget worked, with $6,000 banked', age: '55-64', income: '$75–100k', rate: 0.51,
    tags: ['Retirement', 'Saving'], when: { minAge: 55, minLeftOver: 500 },
  },
  {
    title: 'Cleared the last debts before retiring',
    description: 'Paid off the card and line of credit in the last working years so retirement income only had to cover living costs.',
    template: 'debt_avalanche', category: null, monthly: 400, months: 12,
    result: 'Debt-free a year before retiring', age: '55-64', income: '$75–100k', rate: 0.6,
    tags: ['Retirement', 'Debt'], when: { minAge: 50, debts: ['credit_card', 'line_of_credit', 'car_loan'] },
  },
];

const ADJECTIVES: string[] = [
  'Quiet', 'Brave', 'Steady', 'Sunny', 'Calm', 'Clever', 'Gentle', 'Bright', 'Mellow', 'Swift',
  'Patient', 'Cosy', 'Plucky', 'Nimble', 'Frosty', 'Maple', 'Lucky', 'Humble', 'Witty', 'Chill',
];
const ANIMALS: string[] = [
  'Otter', 'Moose', 'Beaver', 'Loon', 'Fox', 'Lynx', 'Heron', 'Badger', 'Caribou', 'Puffin',
  'Marmot', 'Orca', 'Hare', 'Wren', 'Bison', 'Owl', 'Finch', 'Seal', 'Elk', 'Raccoon',
];

/** The original example keeps its id, username and counts (pulse-001 / QuietOtter27). */
const QUIET_OTTER = '$150 auto-transfer every payday + $200/month food delivery cap';

export const buildPulseStrategies = (): PulseSeedRow[] => {
  const rng = createRng('pulse-library-v2');
  const used = new Set<string>(['QuietOtter27']);
  const rows: PulseSeedRow[] = [];
  let next = 2;
  for (const e of PULSE_LIBRARY) {
    const isOtter = e.title === QUIET_OTTER;
    let username = 'QuietOtter27';
    if (!isOtter) {
      do {
        username = `${rng.pick(ADJECTIVES)}${rng.pick(ANIMALS)}${rng.int(10, 99)}`;
      } while (used.has(username));
      used.add(username);
    }
    const tried = isOtter ? 250 : rng.int(40, 420);
    const completed = isOtter ? 170 : Math.round(tried * e.rate);
    const id = isOtter ? 'pulse-001' : `pulse-${String(next++).padStart(3, '0')}`;
    rows.push({
      id, username, ageBand: e.age, incomeBand: e.income, title: e.title, description: e.description, template: e.template,
      monthlyAmount: e.monthly, durationMonths: e.months, resultText: e.result, triedCount: tried, completedCount: completed,
      isExample: true, conditions: e.when, tags: e.tags, category: e.category,
    });
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
};
