// Onboarding questions: what the app asks to understand a person.
// Each question says WHY it is asked (shown under the question) and which engine signal it feeds.
// Answers are typed by OnboardingAnswers in ./api.ts. Kept short on purpose: dependents, pay cadence,
// struggles, risk comfort and tone are defaulted by the server and learned or edited later (Me → Preferences).

import type { AccountType, GoalKind, Housing, Province } from './types.ts';

export interface Choice<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

export type OnboardingStepId = 'about' | 'money_flow' | 'balances' | 'goals';

interface QuestionBase {
  id: string;
  step: OnboardingStepId;
  prompt: string;
  why: string;          // one line shown to the user: why we ask
  feeds: string;        // internal: which engine signal this drives
  optional?: boolean;
}

export type OnboardingQuestion =
  | (QuestionBase & { input: 'text'; field: 'displayName' | 'goalText'; placeholder: string })
  | (QuestionBase & { input: 'number'; field: 'age' | 'monthlyTakeHome'; min: number; max: number; prefix?: '$'; suffix?: string })
  | (QuestionBase & { input: 'single'; field: 'province'; choices: Choice<Province>[] })
  | (QuestionBase & { input: 'single'; field: 'housing'; choices: Choice<Housing>[] })
  | (QuestionBase & { input: 'single'; field: 'goalKind'; choices: Choice<GoalKind>[] })
  | (QuestionBase & { input: 'balances'; field: 'balances'; accounts: Choice<AccountType>[] })
  | (QuestionBase & { input: 'toggle'; field: 'peerComparisonOptIn'; onLabel: string; offLabel: string });

export const ONBOARDING_STEPS: { id: OnboardingStepId; title: string; subtitle: string }[] = [
  { id: 'about', title: 'About you', subtitle: 'So suggestions fit your life, not someone else’s.' },
  { id: 'money_flow', title: 'Money in, money out', subtitle: 'Rough numbers are fine. You can fix them later.' },
  { id: 'balances', title: 'What you have and owe', subtitle: 'Only what you’re comfortable sharing. Nothing is linked.' },
  { id: 'goals', title: 'What you want', subtitle: 'Say it your way. We’ll turn it into a plan.' },
];

export const ONBOARDING_QUESTIONS: OnboardingQuestion[] = [
  // --- About you -----------------------------------------------------------
  {
    id: 'name', step: 'about', input: 'text', field: 'displayName',
    prompt: 'What should we call you?', placeholder: 'First name or nickname',
    why: 'Just for greetings. Never shared.', feeds: 'display only',
  },
  {
    id: 'age', step: 'about', input: 'number', field: 'age', min: 18, max: 99, suffix: 'years',
    prompt: 'How old are you?',
    why: 'Age plus your situation sets your life stage and which Canadian accounts matter (TFSA, FHSA, RRSP).',
    feeds: 'ageBand, lifeStage, peer benchmark band, TFSA/FHSA eligibility',
  },
  {
    id: 'province', step: 'about', input: 'single', field: 'province',
    prompt: 'Which province or territory do you live in?',
    why: 'Costs and some programs differ by province.',
    feeds: 'future regional benchmarks',
    choices: [
      { value: 'ON', label: 'Ontario' }, { value: 'QC', label: 'Quebec' },
      { value: 'BC', label: 'British Columbia' }, { value: 'AB', label: 'Alberta' },
      { value: 'MB', label: 'Manitoba' }, { value: 'SK', label: 'Saskatchewan' },
      { value: 'NS', label: 'Nova Scotia' }, { value: 'NB', label: 'New Brunswick' },
      { value: 'NL', label: 'Newfoundland and Labrador' }, { value: 'PE', label: 'Prince Edward Island' },
      { value: 'YT', label: 'Yukon' }, { value: 'NT', label: 'Northwest Territories' }, { value: 'NU', label: 'Nunavut' },
    ],
  },
  {
    id: 'housing', step: 'about', input: 'single', field: 'housing',
    prompt: 'What’s your home situation?',
    why: 'Renting vs. owning changes which goals make sense next.',
    feeds: 'rentDetected, lifeStage (first_home vs family), FHSA relevance',
    choices: [
      { value: 'rent', label: 'I rent' },
      { value: 'own_mortgage', label: 'I own, with a mortgage' },
      { value: 'own_outright', label: 'I own, paid off' },
      { value: 'with_family', label: 'I live with family' },
    ],
  },

  // --- Money in, money out --------------------------------------------------
  {
    id: 'take_home', step: 'money_flow', input: 'number', field: 'monthlyTakeHome', min: 0, max: 100000, prefix: '$', suffix: '/ month',
    prompt: 'About how much lands in your account each month, after tax?',
    why: 'Every suggestion is sized to your real income, never a generic number.',
    feeds: 'monthlyIncome (until transactions exist), savingsRate, debtToIncome',
  },
  // No "what do your must-pay costs add up to?" question: users shouldn't have to do that math.
  // The server starts from an estimate (engine/essentials.ts) and replaces it with detected bills + logged spending.

  // --- What you have and owe -----------------------------------------------
  {
    id: 'balances', step: 'balances', input: 'balances', field: 'balances',
    prompt: 'Add the balances you know. Skip anything that doesn’t apply.',
    why: 'This is how we measure your cushion and spot high-interest debt. We’ll ask for an update once a month.',
    feeds: 'cushionBalance, idleChequing, highInterestDebt, netWorth, hasCarLoan',
    accounts: [
      { value: 'chequing', label: 'Chequing' },
      { value: 'savings', label: 'Savings' },
      { value: 'tfsa', label: 'TFSA' },
      { value: 'fhsa', label: 'FHSA' },
      { value: 'rrsp', label: 'RRSP' },
      { value: 'credit_card', label: 'Credit card balance', hint: 'Add the interest rate if you know it' },
      { value: 'student_loan', label: 'Student loan' },
      { value: 'car_loan', label: 'Car loan' },
      { value: 'line_of_credit', label: 'Line of credit' },
      { value: 'mortgage', label: 'Mortgage' },
    ],
  },

  // --- What you want -------------------------------------------------------
  {
    id: 'goal_kind', step: 'goals', input: 'single', field: 'goalKind', optional: true,
    prompt: 'What matters most right now?',
    why: 'Your home screen is built around this.',
    feeds: 'activeGoal, widget priority, rule ranking',
    choices: [
      { value: 'emergency_fund', label: 'Build a safety cushion' },
      { value: 'pay_off_debt', label: 'Pay off debt' },
      { value: 'save_for_home', label: 'Save for a home' },
      { value: 'cut_spending', label: 'Stop overspending' },
      { value: 'big_purchase', label: 'Save for something big' },
      { value: 'start_investing', label: 'Start investing' },
      { value: 'get_organized', label: 'Just get organized' },
    ],
  },
  {
    id: 'goal_text', step: 'goals', input: 'text', field: 'goalText', optional: true,
    prompt: 'Want to say it in your own words?',
    placeholder: 'e.g. “Save $3,000 for a trip by June” or “Get my credit card to zero”',
    why: 'We’ll turn this into a goal with an amount and a date you can change.',
    feeds: 'AI parse → Goal{kind, targetAmount, targetDate}',
  },

  // --- How we work together -------------------------------------------------
  {
    id: 'peer', step: 'goals', input: 'toggle', field: 'peerComparisonOptIn',
    prompt: 'Show how people like you are doing?',
    why: 'Anonymous Canadian benchmarks for your age group. We lead with what you’re doing well. Turn off anytime.',
    feeds: 'peer_comparison widget, Strategy Pulse',
    onLabel: 'Yes, show me', offLabel: 'Not now',
  },
];
