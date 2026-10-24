// Dev-only mock layer. It replaces the network (see client.ts) and nothing else:
// no decision logic lives here beyond what is needed to make the fixtures feel alive.

import type {
  AffordApiRequest, AffordApiResponse, CreateTransactionRequest, DashboardResponse, EconomyResponse,
  OnboardingAnswers, ParseEntryResponse, QuickAddResponse, RespondSuggestionRequest,
  RespondSuggestionResponse, SetGoalResponse, StrategyListResponse, SuggestionView,
  UnderstandingResponse, UserListItem, AiText, ProfileResponse, UpdateProfileRequest, UpdateAccountRequest, CreateAccountRequest, UpdateTransactionRequest, SpendingResponse,
} from '@shared/api';
import { CATEGORIES, GROUPS } from '@shared/categories';
import type {
  PulseStrategy, WhyBreakdown, WhyRow, Account, AffordResult, Features, Goal, PathToYes, Strategy, Transaction, TxCategory,
} from '@shared/types';
import type { StrategyDetailResponse, TrendSignal, TrendsResponse } from '@shared/insights';
import type { PulseCard, PulseFit } from '@shared/pulse';
import * as fx from '../dev/fixtures';
import { ApiError } from './client';
import { mockTrueCost } from './trueCostMocks';
import { mockAccountDetail, mockCancelMove, mockCompleteMove, mockCreateMove, mockOverview } from './accountMocks';
import type { CompleteMoveRequest, CreateMoveRequest } from '@shared/accounts';
import { mockAcceptPlan, mockReplan, mockCloseGoal, mockGoalPlan, mockGoals, mockPlanDraft } from './planMocks';
import type { PlanDraftResponse } from '@shared/plans';
import type { AcceptPlanRequest, CloseGoalRequest, PlanDraftRequest } from '@shared/plans';
import type { HttpMethod, RequestBody } from './client';

const wait = (ms = 250): Promise<void> => new Promise((r) => setTimeout(r, ms));
const ai = (text: string): AiText => ({ text, source: 'ai' });
const tpl = (text: string): AiText => ({ text, source: 'fallback' });
let seq = 100;
const nextId = (p: string): string => `${p}-${++seq}`;
const daysAgo = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
};

interface Persona {
  user: UserListItem;
  dashboard: DashboardResponse;
  understanding: UnderstandingResponse;
  accounts: Account[];
  quickAdd: QuickAddResponse;
  transactions: Transaction[];
  strategies: StrategyListResponse;
}

const jordanFeatures: Features = {
  ageBand: '25-34', lifeStage: 'building', monthlyIncome: 3600, incomeVolatility: 0.06,
  monthlyEssentials: 2400, monthlySpend: 3720, savingsRate: -0.03, liquidAssets: 1240,
  cushionBalance: 960, cushionMonths: 0.4, emergencyTargetMonths: 3, idleChequing: 0,
  totalDebt: 4800, highInterestDebt: 4800, debtToIncome: 0.11, netWorth: -3560,
  rentDetected: true, hasCarLoan: false, hasMortgage: false,
  categoryMonthly: { rent: 1650, groceries: 420, food_delivery: 310, restaurants: 140, subscriptions: 62 },
  categoryTrendPct: { food_delivery: 22, restaurants: 4, groceries: 3 },
  split: { needs: 0.64, wants: 0.36, savings: 0 },
};

const meiFeatures: Features = {
  ageBand: '35-44', lifeStage: 'building', monthlyIncome: 6200, incomeVolatility: 0.04,
  monthlyEssentials: 3100, monthlySpend: 4700, savingsRate: 0.24, liquidAssets: 37600,
  cushionBalance: 19200, cushionMonths: 6.2, emergencyTargetMonths: 4, idleChequing: 18400,
  totalDebt: 0, highInterestDebt: 0, debtToIncome: 0, netWorth: 168000,
  rentDetected: true, hasCarLoan: false, hasMortgage: false,
  categoryMonthly: { rent: 2100, groceries: 480, restaurants: 260, travel: 220 },
  categoryTrendPct: { restaurants: 2, groceries: 3 },
  split: { needs: 0.5, wants: 0.26, savings: 0.24 },
};


const months6 = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
const sig = (id: string, kind: TrendSignal['subject']['kind'], key: string, label: string, values: number[], direction: TrendSignal['direction'], changePct: number | null, good: 'up' | 'down', severity: number, headline: string, priceChangePct: number | null = null, spikeAt: number | null = null): TrendSignal => ({
  id, subject: { kind, key, label }, points: values.map((v, i) => ({ month: months6[i] ?? '2026-09', value: v })), direction, changePct,
  streakMonths: direction === 'flat' ? 0 : 3, spike: spikeAt === null ? null : { month: months6[spikeAt] ?? '2026-09', value: values[spikeAt] ?? 0, typical: Math.round((values[0] ?? 0) * 1.05) }, priceChangePct, goodDirection: good, severity, headline,
});
const jordanTrends: TrendSignal[] = [
  sig('category:shopping', 'category', 'shopping', 'Shopping', [150, 160, 190, 210, 250, 267], 'up', 38, 'down', 0.82, 'Up 3 months in a row'),
  sig('category:food_delivery', 'category', 'food_delivery', 'Food delivery', [230, 240, 255, 270, 295, 310], 'up', 22, 'down', 0.7, 'Up 22% in 3 months', 3.1),
  sig('left_over', 'left_over', 'left_over', 'Left over', [120, 90, 40, -10, -150, -346], 'down', -190, 'up', 0.9, 'Down 4 months in a row'),
  sig('income', 'income', 'income', 'Money in', [3580, 3600, 3590, 3600, 3610, 3600], 'flat', 0, 'up', 0.1, 'Steady'),
  sig('cushion', 'cushion', 'cushion', 'Safety net', [700, 760, 810, 870, 920, 960], 'up', 18, 'up', 0.3, 'Growing slowly'),
  sig('category:groceries', 'category', 'groceries', 'Groceries', [430, 410, 425, 420, 415, 420], 'flat', 0, 'down', 0.1, 'Steady', 3.3, 2),
];

const jordanSuggestionsRaw: Omit<SuggestionView, 'why' | 'evidence'>[] = [
  {
    id: 'sg-j1', ruleId: 'category_cap_food_delivery', title: 'Cap shopping at $210 a month',
    reason: 'You spent about $267 a month on shopping. A $210 cap frees about $57 a month.',
    explanation: ai('Your orders went up a lot more than prices did, so a small cap keeps the habit and trims the extras.'),
    riskTag: 'medium', status: 'pending',
    action: { kind: 'create_strategy', template: 'category_cap', monthlyAmount: 210, months: 3, targetAmount: null, category: 'shopping' },
  },
  {
    id: 'sg-j2', ruleId: 'starter_buffer', title: 'Build a $1,000 starter buffer first',
    reason: 'Your cushion covers about 12 days of essentials. Setting aside $60 each payday reaches $1,000 in about 7 months.',
    explanation: null, riskTag: 'low', status: 'pending',
    action: { kind: 'create_strategy', template: 'starter_buffer', monthlyAmount: 120, months: 7, targetAmount: 1000 },
  },
  {
    id: 'sg-j3', ruleId: 'review_subscriptions', title: 'Look over your subscriptions',
    reason: 'You have 6 subscriptions adding up to $62 a month. Worth a two-minute look.',
    explanation: null, riskTag: 'low', status: 'pending', action: { kind: 'review', what: 'subscriptions' },
  },
];

const meiSuggestionsRaw: Omit<SuggestionView, 'why' | 'evidence'>[] = [
  {
    id: 'sg-m1', ruleId: 'move_idle_cash', title: 'Move $12,000 of idle chequing into savings',
    reason: 'You keep about $18,400 in chequing, roughly 6 months of essentials more than you use day to day. Savings accounts usually pay interest; chequing rarely does.',
    explanation: ai('Most of your chequing balance is just sitting. Moving part of it keeps it reachable and lets it earn something.'),
    riskTag: 'low', status: 'pending',
    action: { kind: 'create_strategy', template: 'move_idle_cash', monthlyAmount: 12000, months: 1, targetAmount: 12000 },
  },
  {
    id: 'sg-m2', ruleId: 'fhsa_contribution', title: 'Open an FHSA and add $500 a month',
    reason: 'You rent and you are saving toward a home. Many people in your spot use an FHSA, which has tax benefits for a first home.',
    explanation: null, riskTag: 'medium', status: 'pending',
    action: { kind: 'create_strategy', template: 'fhsa_contribution', monthlyAmount: 500, months: 12, targetAmount: 6000 },
  },
  {
    id: 'sg-m3', ruleId: 'learn_investing_basics', title: 'Learn how index funds work in a TFSA',
    reason: 'Your cushion is above the common 3 to 6 month range. Some people put extra into long-term investments, which can go down as well as up.',
    explanation: null, riskTag: 'high', status: 'pending', action: { kind: 'learn', topic: 'investing_basics' },
  },
];


const row = (label: string, value: string, tone: WhyRow['tone'] = null): WhyRow => ({ label, value, tone });
const JORDAN_WHY: WhyBreakdown = {
  now: [row('Money in', '$3,092/mo'), row('Money out', '$3,144/mo'), row('Left over', '\u2212$52/mo', 'caution'), row('Shopping', '$267/mo')],
  expected: [row('Cap shopping at', '$210/mo'), row('Frees up', '+$57/mo', 'positive'), row('Left over', '+$5/mo', 'positive')],
  because: 'Spending is above income, so savings can’t grow.',
};
function genericWhy(s: Omit<SuggestionView, 'why' | 'evidence'>, income: number, spend: number): WhyBreakdown {
  const left = Math.round(income - spend);
  const amt = s.action.kind === 'create_strategy' ? Math.round(s.action.monthlyAmount) : null;
  return {
    now: [row('Money in', `$${Math.round(income).toLocaleString('en-CA')}/mo`), row('Money out', `$${Math.round(spend).toLocaleString('en-CA')}/mo`), row('Left over', `${left < 0 ? '\u2212' : ''}$${Math.abs(left).toLocaleString('en-CA')}/mo`, left < 0 ? 'caution' : null)],
    expected: amt !== null ? [row('Set aside', `$${amt.toLocaleString('en-CA')}/mo`), row('Progress', 'Starts this month', 'positive')] : [row('Next step', 'Takes two minutes')],
    because: 'A small, steady step beats a big one.',
  };
}
const progressWhy = (): WhyBreakdown => ({
  now: [row('Saved so far', '$198'), row('Planned so far', '$150')],
  expected: [row('Finish', 'Mar 2027', 'positive')],
  because: 'Steady transfers keep this on track.',
});

const jordanSuggestions: SuggestionView[] = jordanSuggestionsRaw.map((s, i) => ({ ...s, evidence: i === 0 ? jordanTrends[0] ?? null : null, why: i === 0 ? JORDAN_WHY : genericWhy(s, jordanFeatures.monthlyIncome, jordanFeatures.monthlySpend) }));
const meiSuggestions: SuggestionView[] = meiSuggestionsRaw.map((s) => ({ ...s, evidence: null, why: genericWhy(s, meiFeatures.monthlyIncome, meiFeatures.monthlySpend) }));

const jordanWidgets: DashboardResponse['widgets'] = [
  {
    kind: 'spending_insight', priority: 90, headline: 'Food delivery is your fastest-growing spend',
    aiHeadline: ai('Most of the delivery increase is how often you order'),
    data: {
      kind: 'spending_insight', category: 'food_delivery', monthlyAvg: 310, trendPct: 22, priceChangePct: 3.1,
      split: { needs: 0.64, wants: 0.36, savings: 0 },
      topCategories: [{ category: 'rent', monthly: 1650 }, { category: 'groceries', monthly: 420 }, { category: 'food_delivery', monthly: 310 }],
    },
  },
  {
    kind: 'emergency_fund', priority: 80, headline: 'You have about 12 days of essentials set aside', aiHeadline: null,
    data: { kind: 'emergency_fund', cushionBalance: 960, cushionMonths: 0.4, targetMonths: 3, targetAmount: 7200, monthlyEssentials: 2400 },
  },
  {
    kind: 'savings_goal', priority: 70, headline: 'First stop: one month of essentials', aiHeadline: null,
    data: { kind: 'savings_goal', goalLabel: 'One month of essentials', current: 960, target: 2400, targetDate: '2027-03-31', monthlyNeeded: 288, status: 'behind' },
  },
  {
    kind: 'economy_context', priority: 40, headline: 'Restaurant prices are up 3.1% this year', aiHeadline: null,
    data: {
      kind: 'economy_context', headlineStat: { label: 'Restaurant prices, year over year', value: 3.1, unit: '%' },
      personalLink: 'Your own delivery spending rose 22% over the same stretch, so most of that rise is volume, not price.', asOf: '2026-09',
    },
  },
];

const meiWidgets: DashboardResponse['widgets'] = [
  {
    kind: 'emergency_fund', priority: 90, headline: 'Your cushion is above the common range', aiHeadline: ai('Your safety net is solid: about six months covered'),
    data: { kind: 'emergency_fund', cushionBalance: 19200, cushionMonths: 6.2, targetMonths: 4, targetAmount: 12400, monthlyEssentials: 3100 },
  },
  {
    kind: 'tfsa_fhsa', priority: 80, headline: 'Tax-free room you may not be using yet', aiHeadline: null,
    data: { kind: 'tfsa_fhsa', focus: 'fhsa', hasAccount: false, balance: null, annualLimit: 8000, note: 'Many people saving for a first home look at an FHSA. Contributions are tax-deductible and qualifying withdrawals are tax-free.' },
  },
  {
    kind: 'savings_goal', priority: 70, headline: 'Your down payment fund is ahead of schedule', aiHeadline: null,
    data: { kind: 'savings_goal', goalLabel: 'Home down payment', current: 42000, target: 80000, targetDate: '2029-06-30', monthlyNeeded: 1100, status: 'ahead' },
  },
  {
    kind: 'peer_comparison', priority: 50, headline: 'Ahead of most people your age on savings', aiHeadline: null,
    data: {
      kind: 'peer_comparison', ageBand: '35 to 44', refYear: 2023, userNetWorth: 168000, peerMedianNetWorth: 112000, userDebt: 0, peerMedianDebt: 54000,
      strengths: ['Your net worth is above the typical for your age group', 'You carry no high-interest debt'],
      nextStep: 'People one step ahead often keep savings in a TFSA or FHSA so growth is tax-free.',
    },
  },
  {
    kind: 'economy_context', priority: 40, headline: 'Interest rates matter for idle cash', aiHeadline: null,
    data: {
      kind: 'economy_context', headlineStat: { label: 'Bank of Canada policy rate', value: 2.25, unit: '%' },
      personalLink: 'Your $18,400 in chequing earns very little at any rate. Savings accounts usually follow this rate.', asOf: '2026-09',
    },
  },
];

const goal = (label: string, kind: Goal['kind'], target: number, date: string, userId: string): Goal => ({
  id: nextId('goal'), userId, kind, label, targetAmount: target, targetDate: date, sourceText: null, status: 'active', createdAt: new Date().toISOString(),
});

function strategy(userId: string, title: string, template: Strategy['template'], monthly: number, status: Strategy['status'], category: TxCategory | null = null): Strategy {
  return {
    id: nextId('st'), userId, source: 'suggestion', template, title, category, monthlyAmount: monthly, targetAmount: null,
    startDate: daysAgo(40), endDate: daysAgo(-50), status, closeReason: null, pulseId: null, goalId: null, createdAt: new Date().toISOString(),
  };
}

const baseQuick: QuickAddResponse = [
  { id: 'q1', label: 'Coffee', amount: 5, category: 'restaurants', merchant: 'Coffee', hint: 'Usually around now', suggestedNow: true },
  { id: 'q2', label: 'Lunch', amount: 16, category: 'restaurants', merchant: 'Lunch', hint: null, suggestedNow: false },
  { id: 'q3', label: 'Groceries', amount: 62, category: 'groceries', merchant: 'Groceries', hint: null, suggestedNow: false },
  { id: 'q4', label: 'Presto', amount: 40, category: 'transit', merchant: 'Presto', hint: null, suggestedNow: false },
  { id: 'q7', label: 'Pharmacy', amount: 18, category: 'health', merchant: 'Shoppers', hint: null, suggestedNow: false },
  { id: 'q5', label: 'Delivery', amount: 34, category: 'food_delivery', merchant: 'Delivery', hint: null, suggestedNow: false },
  { id: 'q6', label: 'Gas', amount: 55, category: 'gas', merchant: 'Gas', hint: null, suggestedNow: false },
];

const tx = (userId: string, n: number, amount: number, merchant: string, category: TxCategory): Transaction => ({
  id: nextId('tx'), userId, date: daysAgo(n), amount, direction: 'out', merchant, category, accountId: null, time: null, source: 'seed', note: null,
});

function buildJordan(): Persona {
  const id = 'demo-jordan';
  return {
    user: { id, displayName: 'Jordan', age: 31, lifeStage: 'building', tagline: 'Tracks everything, still feels broke', isDemo: true },
    dashboard: {
      user: { id, displayName: 'Jordan', age: 31, lifeStage: 'building', tagline: 'Tracks everything, still feels broke', isDemo: true },
      features: jordanFeatures,
      summary: ai('You have logged spending every week for 14 weeks and your essentials are covered each month, which is a real habit. The next win is a small cushion, and delivery orders are the quickest place to find room for it.'),
      topTrends: jordanTrends.filter((t) => t.severity > 0.6).slice(0, 3), trendNote: ai('Left over has slipped for four months, mostly shopping and delivery.'),
      widgets: jordanWidgets, suggestions: jordanSuggestions.map((s) => ({ ...s })),
      activeGoal: goal('One month of essentials', 'emergency_fund', 2400, '2027-03-31', id),
    },
    understanding: {
      lifeStage: 'building',
      summary: ai('You are 31, renting, with steady income and a thin cushion. You track a lot and want to stop feeling behind, so we will start with one small safety net and find room in food spending.'),
      goal: goal('One month of essentials', 'emergency_fund', 2400, '2027-03-31', id),
      keyFacts: [{ label: 'Cushion', value: '0.4 months' }, { label: 'High-interest debt', value: '$4,800' }, { label: 'Biggest growing spend', value: 'Food delivery' }],
    },
    accounts: [
      { id: 'a1', userId: id, type: 'chequing', name: 'Chequing', balance: 280, interestRate: null, updatedAt: daysAgo(3) },
      { id: 'a2', userId: id, type: 'savings', name: 'Savings', balance: 960, interestRate: 2.1, updatedAt: daysAgo(3) },
      { id: 'a3', userId: id, type: 'credit_card', name: 'Credit card', balance: 4800, interestRate: 21.99, updatedAt: daysAgo(3) },
    ],
    quickAdd: baseQuick,
    transactions: [tx(id, 0, 34.5, 'Uber Eats', 'food_delivery'), tx(id, 1, 5.25, 'Coffee', 'restaurants'), tx(id, 2, 88.1, 'Loblaws', 'groceries'), tx(id, 3, 41, 'SkipTheDishes', 'food_delivery')],
    strategies: [
      {
        strategy: strategy(id, 'Cap food delivery at $220 a month', 'category_cap', 220, 'active', 'food_delivery'),
        progress: { strategyId: 'x', status: 'behind', pctComplete: 0.35, expectedSoFar: 150, actualSoFar: 198, why: progressWhy(), drivers: ['You are at $198 of your $220 cap with 12 days left in the month.', 'Delivery orders ran about 3 a week, up from 2.'] },
      },
      {
        strategy: strategy(id, 'Set aside $60 each payday', 'auto_transfer_payday', 120, 'active'),
        progress: { strategyId: 'y', status: 'on_track', pctComplete: 0.52, expectedSoFar: 240, actualSoFar: 240, why: progressWhy(), drivers: ['All 4 transfers so far went through on payday.'] },
      },
      {
        strategy: strategy(id, 'Round up everyday purchases', 'round_up', 15, 'completed'),
        progress: { strategyId: 'z', status: 'ahead', pctComplete: 1, expectedSoFar: 90, actualSoFar: 112, why: progressWhy(), drivers: ['Round-ups added up to $112 over three months.'] },
      },
    ],
  };
}

function buildMei(): Persona {
  const id = 'demo-mei';
  return {
    user: { id, displayName: 'Mei', age: 36, lifeStage: 'first_home', tagline: 'Plenty of cash, sitting idle', isDemo: true },
    dashboard: {
      user: { id, displayName: 'Mei', age: 36, lifeStage: 'first_home', tagline: 'Plenty of cash, sitting idle', isDemo: true },
      features: meiFeatures,
      summary: ai('You are saving about a quarter of your income and your cushion covers over six months, which is well above the common range. The opportunity now is the $18,400 sitting in chequing.'),
      topTrends: [], trendNote: null,
      widgets: meiWidgets, suggestions: meiSuggestions.map((s) => ({ ...s })),
      activeGoal: goal('Home down payment', 'save_for_home', 80000, '2029-06-30', id),
    },
    understanding: {
      lifeStage: 'first_home',
      summary: ai('You are 36, renting, with strong savings and no debt. You want a down payment, so we will focus on making the cash you already have work harder.'),
      goal: goal('Home down payment', 'save_for_home', 80000, '2029-06-30', id),
      keyFacts: [{ label: 'Cushion', value: '6.2 months' }, { label: 'Idle chequing', value: '$18,400' }, { label: 'Savings rate', value: '24%' }],
    },
    accounts: [
      { id: 'b1', userId: id, type: 'chequing', name: 'RBC Chequing', balance: 40000, interestRate: null, updatedAt: daysAgo(2) },
      { id: 'b2', userId: id, type: 'savings', name: 'RBC Savings', balance: 25000, interestRate: 2.5, updatedAt: daysAgo(2) },
      { id: 'b3', userId: id, type: 'tfsa', name: 'TFSA', balance: 12000, interestRate: null, updatedAt: daysAgo(2) },
    ],
    quickAdd: baseQuick.slice(0, 4),
    transactions: [tx(id, 0, 14.2, 'Sushi', 'restaurants'), tx(id, 2, 112, 'Metro', 'groceries'), tx(id, 5, 60, 'Spa', 'personal_care')],
    strategies: [
      {
        strategy: strategy(id, 'Auto-transfer $1,100 on payday', 'auto_transfer_payday', 1100, 'active'),
        progress: { strategyId: 'm1', status: 'ahead', pctComplete: 0.53, expectedSoFar: 38000, actualSoFar: 42000, why: progressWhy(), drivers: ['You are $4,000 ahead of the schedule you set.', 'Rent was steady, so more of each paycheque reached savings.'] },
      },
    ],
  };
}

const lastDrafts = new Map<string, PlanDraftResponse>();
const personas = new Map<string, Persona>();
personas.set('demo-jordan', buildJordan());
personas.set('demo-mei', buildMei());
function buildPriya(): Persona {
  const p = buildJordan();
  const id = 'demo-priya';
  const user: UserListItem = { id, displayName: 'Priya', age: 23, lifeStage: 'starting_out', tagline: 'New grad, first apartment, small cushion', isDemo: true };
  p.user = user;
  p.dashboard = { ...p.dashboard, user };
  p.accounts = [
    { id: 'c1', userId: id, type: 'chequing', name: 'RBC Chequing', balance: 1400, interestRate: null, updatedAt: daysAgo(4) },
    { id: 'c2', userId: id, type: 'savings', name: 'RBC Savings', balance: 1200, interestRate: 1.5, updatedAt: daysAgo(4) },
    { id: 'c3', userId: id, type: 'student_loan', name: 'OSAP student loan', balance: 18500, interestRate: 6, updatedAt: daysAgo(4) },
    { id: 'c4', userId: id, type: 'credit_card', name: 'TD Visa', balance: 900, interestRate: 20.99, updatedAt: daysAgo(4) },
  ];
  return p;
}
personas.set('demo-priya', buildPriya());

const profileOverrides = new Map<string, Partial<ProfileResponse>>();

function profileFor(p: Persona): ProfileResponse {
  const f = p.dashboard.features;
  const jordan = p.user.id === 'demo-jordan';
  return {
    id: p.user.id, displayName: p.user.displayName, age: p.user.age, province: 'ON', housing: 'rent', dependents: 0,
    monthlyTakeHome: f.monthlyIncome, payPattern: jordan ? 'biweekly' : 'semimonthly', monthlyEssentials: f.monthlyEssentials,
    riskComfort: jordan ? 'safety_first' : 'balanced', nudgeStyle: 'gentle', peerComparisonOptIn: true,
    struggles: jordan ? ['overspend_food', 'saving_feels_impossible'] : ['dont_know_next_step'],
    goalText: p.dashboard.activeGoal?.label ?? '', isDemo: p.user.isDemo, personaKey: p.user.isDemo ? p.user.id : null, tagline: p.user.tagline,
    ...(profileOverrides.get(p.user.id) ?? {}),
  };
}

const ACCOUNT_NAMES: Record<Account['type'], string> = {
  chequing: 'Chequing', savings: 'Savings', tfsa: 'TFSA', fhsa: 'FHSA', rrsp: 'RRSP', credit_card: 'Credit card',
  car_loan: 'Car loan', student_loan: 'Student loan', line_of_credit: 'Line of credit', mortgage: 'Mortgage',
};
const DEBT_TYPES: Account['type'][] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit', 'mortgage'];

function spendingFor(p: Persona): SpendingResponse {
  const cm = p.dashboard.features.categoryMonthly;
  const entries = (Object.entries(cm) as [TxCategory, number][]).filter(([c]) => CATEGORIES[c].kind !== 'income');
  const total = entries.reduce((s, [, v]) => s + v, 0) || 1;
  const groups = GROUPS.map((g) => {
    const cats = entries.filter(([c]) => CATEGORIES[c].group === g.id);
    const monthly = cats.reduce((s, [, v]) => s + v, 0);
    return { group: g.id, label: g.label, monthly, share: monthly / total, categories: cats.map(([c, v]) => ({ category: c, label: CATEGORIES[c].label, monthly: v })) };
  }).filter((g) => g.monthly > 0).sort((a, b) => b.monthly - a.monthly);
  return {
    months: 3, from: daysAgo(90), to: daysAgo(1), income: p.dashboard.features.monthlyIncome, groups,
    loans: p.accounts.filter((a) => DEBT_TYPES.includes(a.type)).map((a) => ({ accountId: a.id, name: a.name, monthly: Math.round(a.balance * 0.04), balance: a.balance })),
  };
}

function personaFor(id: string): Persona {
  const p = personas.get(id);
  if (!p) throw new ApiError('We couldn’t find that person.', 404);
  return p;
}

const economy: EconomyResponse = {
  snapshot: {
    asOf: '2026-09', inflationYoY: 2.4, foodStoresYoY: 3.3, restaurantsYoY: 3.1, shelterYoY: 4.2, rentYoY: 5.6,
    gasolineYoY: -1.8, transportationYoY: 1.2, unemploymentRate: 6.9, unemploymentChange12m: 0.4, wageGrowthYoY: 3.6,
    realWageGrowthYoY: 1.2, householdSavingRate: 5.1, policyRate: 2.25, mortgage5yrRate: 4.6,
    sources: [
      { key: 'cpi', label: 'Consumer Price Index', source: 'Statistics Canada', tableId: '18-10-0004-01', refPeriod: '2026-09' },
      { key: 'lfs', label: 'Labour Force Survey', source: 'Statistics Canada', tableId: '14-10-0287-01', refPeriod: '2026-09' },
      { key: 'rate', label: 'Policy interest rate', source: 'Bank of Canada', tableId: 'V39079', refPeriod: '2026-10' },
    ],
  },
  benchmarks: [
    { ageBand: 'Under 35', minAge: 18, maxAge: 34, medianNetWorth: 32000, medianAssets: 98000, medianDebts: 61000, pctWithDebt: 83, medianIncome: 62000, refYear: 2023 },
    { ageBand: '35 to 44', minAge: 35, maxAge: 44, medianNetWorth: 112000, medianAssets: 275000, medianDebts: 147000, pctWithDebt: 87, medianIncome: 88000, refYear: 2023 },
    { ageBand: '45 to 54', minAge: 45, maxAge: 54, medianNetWorth: 263000, medianAssets: 430000, medianDebts: 112000, pctWithDebt: 82, medianIncome: 96000, refYear: 2023 },
    { ageBand: '55 to 64', minAge: 55, maxAge: 64, medianNetWorth: 459000, medianAssets: 540000, medianDebts: 54000, pctWithDebt: 71, medianIncome: 90000, refYear: 2023 },
    { ageBand: '65 and older', minAge: 65, maxAge: 120, medianNetWorth: 530000, medianAssets: 580000, medianDebts: 18000, pctWithDebt: 41, medianIncome: 56000, refYear: 2023 },
  ],
};

const pulseBase: PulseStrategy[] = [
  { id: 'p1', username: 'quiet_otter_41', ageBand: '25-34', incomeBand: '$50–75k', title: 'Delivery-free weeknights', description: 'Cook on Monday to Thursday and keep delivery for weekends.', template: 'category_cap', monthlyAmount: 180, durationMonths: 3, resultText: 'Cut about $95 a month from delivery.', triedCount: 212, completedCount: 144, isExample: true },
  { id: 'p2', username: 'maple_finch_07', ageBand: '25-34', incomeBand: '$25–50k', title: 'Payday $50 first', description: 'Move $50 to savings the moment pay lands, before spending.', template: 'auto_transfer_payday', monthlyAmount: 100, durationMonths: 6, resultText: 'Reached a $600 starter buffer in six months.', triedCount: 340, completedCount: 255, isExample: true },
  { id: 'p3', username: 'calm_heron_88', ageBand: '35-44', incomeBand: '$75–100k', title: 'Idle cash to savings', description: 'Moved everything above one month of bills into a high-interest savings account.', template: 'move_idle_cash', monthlyAmount: 8000, durationMonths: 1, resultText: 'Earned about $170 more in the first year.', triedCount: 96, completedCount: 90, isExample: true },
  { id: 'p4', username: 'cedar_lynx_22', ageBand: '35-44', incomeBand: '$75–100k', title: 'FHSA monthly top-up', description: 'Set up a monthly FHSA contribution alongside rent.', template: 'fhsa_contribution', monthlyAmount: 600, durationMonths: 12, resultText: 'Put $7,200 toward a down payment in a year.', triedCount: 128, completedCount: 87, isExample: true },
  { id: 'p5', username: 'river_wren_15', ageBand: '45-54', incomeBand: '$100k+', title: 'Debt avalanche', description: 'Put extra toward the highest-rate debt first while paying minimums on the rest.', template: 'debt_avalanche', monthlyAmount: 400, durationMonths: 9, resultText: 'Cleared a 20% credit card in nine months.', triedCount: 174, completedCount: 109, isExample: true },
];

const PULSE_TAGS: Record<string, string[]> = { p1: ['Delivery', 'Spending'], p2: ['Saving', 'Starter buffer'], p3: ['Idle cash', 'Saving'], p4: ['First home', 'Saving'], p5: ['Credit card', 'Debt'] };
const PULSE_FIT: Record<string, Record<string, PulseFit>> = {
  'demo-jordan': {
    p1: { score: 0.92, reasons: ['You spend $310/mo on delivery, up 22%', 'Spending is above income right now'], peer: 'same_band', forYou: { title: 'Cap delivery at $220 a month', monthlyAmount: 90, capAmount: 220, durationMonths: 3, outcome: 'Frees about $90 a month' } },
    p2: { score: 0.55, reasons: ['Your safety net covers 12 days'], peer: 'same_band', forYou: null },
    p5: { score: 0.5, reasons: ['Your card is at 21.99%'], peer: 'other', forYou: { title: 'Extra $60 a month on the card', monthlyAmount: 60, capAmount: null, durationMonths: 12, outcome: 'Saves about $400 in interest' } },
  },
  'demo-mei': {
    p3: { score: 0.94, reasons: ['You keep $18,400 idle in chequing', 'Your safety net is above 6 months'], peer: 'one_step_ahead', forYou: { title: 'Move $12,000 into savings', monthlyAmount: 12000, capAmount: null, durationMonths: 1, outcome: 'About $300 more a year' } },
    p4: { score: 0.82, reasons: ['You rent and save for a home', 'You have $1,600 a month left over'], peer: 'one_step_ahead', forYou: { title: 'FHSA $500 a month', monthlyAmount: 500, capAmount: null, durationMonths: 12, outcome: '$6,000 toward your home by Oct 2027' } },
    p2: { score: 0.3, reasons: ['You already save a lot each month'], peer: 'other', forYou: null },
  },
};

function pulseCards(userId: string | null): PulseCard[] {
  const fits = userId ? (PULSE_FIT[userId] ?? {}) : {};
  const cards: PulseCard[] = pulseBase.map((p) => ({
    ...p, tags: PULSE_TAGS[p.id] ?? [], category: null, conditions: {},
    fit: userId ? (fits[p.id] ?? { score: 0.1, reasons: [], peer: 'other', forYou: null }) : null,
  }));
  return cards.sort((a, b) => (b.fit?.score ?? b.completedCount / b.triedCount) - (a.fit?.score ?? a.completedCount / a.triedCount));
}
const pulse = pulseBase;


// ---------------------------------------------------------------------------

function categoryFromText(text: string): TxCategory | null {
  const t = text.toLowerCase();
  const map: [RegExp, TxCategory][] = [
    [/haircut|salon|barber|spa/, 'personal_care'], [/coffee|lunch|dinner|restaurant|cafe|sushi/, 'restaurants'],
    [/uber ?eats|skip|doordash|delivery/, 'food_delivery'], [/grocer|loblaws|metro|costco/, 'groceries'],
    [/gas|fuel/, 'gas'], [/bus|transit|uber|taxi|train/, 'transit'], [/netflix|spotify|subscription/, 'subscriptions'],
  ];
  return map.find(([re]) => re.test(t))?.[1] ?? null;
}

function parseText(text: string): ParseEntryResponse {
  const amount = Number(text.match(/(\d+(?:\.\d+)?)/)?.[1] ?? NaN);
  const rest = text.replace(/spent|paid|\$|\d+(\.\d+)?/gi, '').replace(/\b(on|for|at|a|an)\b/gi, '').trim();
  const category = categoryFromText(text);
  const merchant = rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : 'Purchase';
  return {
    draft: { date: daysAgo(0), amount: Number.isFinite(amount) ? amount : 0, direction: 'out', merchant, category: category ?? 'other', accountId: null, note: null },
    confidence: category && Number.isFinite(amount) ? 'high' : 'low',
    question: category ? null : 'Which category fits best?',
    options: category ? [] : ['groceries', 'shopping', 'personal_care', 'entertainment'],
    source: 'ai',
  };
}

function mockAfford(p: Persona, req: AffordApiRequest): AffordApiResponse {
  const f = p.dashboard.features;
  const trueCost = mockTrueCost(req.item, req.price, req.context, req.overrides);
  const judged = trueCost ? trueCost.oneTimeTotal + trueCost.monthlyAdded : req.price;
  const before = f.cushionBalance;
  const after = before - judged;
  const monthsAfter = after / f.monthlyEssentials;
  const verdict: AffordResult['verdict'] = monthsAfter >= f.emergencyTargetMonths ? 'comfortable' : monthsAfter >= 1 ? 'stretch' : 'would_hurt';
  const paths: PathToYes[] = verdict === 'comfortable' ? [] : [
    { kind: 'save_monthly', monthlyAmount: Math.round(req.price / 6), months: 6 },
    { kind: 'cheaper_option', price: Math.round(req.price * 0.7) },
    { kind: 'wait', months: 3 },
  ];
  const days = Math.max(0, Math.round((after / f.monthlyEssentials) * 30));
  const reasons = verdict === 'comfortable'
    ? ['It still leaves your cushion above the common range.']
    : after <= 0 ? ['This would use all of your cushion.', 'A common guideline is 3 to 6 months of essentials in reserve.'] : [`This would leave about ${days} days of essentials.`, 'A common guideline is 3 to 6 months of essentials in reserve.'];
  return {
    result: {
      item: req.item, price: req.price, trueCost, verdict, cushionBefore: before, cushionAfter: after,
      cushionTargetLow: f.monthlyEssentials * f.emergencyTargetMonths, cushionTargetHigh: f.monthlyEssentials * 6,
      why: { now: [row('Cushion now', `$${Math.round(before).toLocaleString('en-CA')}`), row('Price', `$${Math.round(req.price).toLocaleString('en-CA')}`)], expected: [row('Cushion after', `$${Math.max(0, Math.round(after)).toLocaleString('en-CA')}`, verdict === 'would_hurt' ? 'negative' : verdict === 'stretch' ? 'caution' : 'positive'), row('Months of essentials', Math.max(0, monthsAfter).toFixed(1), verdict === 'comfortable' ? 'positive' : 'caution')], because: verdict === 'comfortable' ? 'It fits your plan.' : 'The common goal is 3 to 6 months of essentials.' }, monthsOfEssentialsAfter: monthsAfter, goalDelayMonths: verdict === 'comfortable' ? null : 2, headline: verdict === 'comfortable' ? `Yes. You'd still have $${Math.round(after).toLocaleString('en-CA')} set aside.` : `It would leave only $${Math.max(0, Math.round(after)).toLocaleString('en-CA')} for emergencies.`, reasons, pathsToYes: paths, ruleIds: ['afford_v1'],
    },
    explanation: ai(verdict === 'comfortable' ? 'This fits your plan. It is your call.' : verdict === 'stretch'
      ? 'You could do it, but it would thin your cushion for a while. A short saving runway makes it easier.'
      : 'Buying this now would take most of your cushion. Saving toward it first keeps you protected, and there are a couple of ways to get there.'),
  };
}

function respond(p: Persona, sid: string, req: RespondSuggestionRequest): RespondSuggestionResponse {
  const s = p.dashboard.suggestions.find((x) => x.id === sid);
  if (!s) throw new ApiError('Suggestion not found.', 404);
  s.status = req.status;
  let created: Strategy | null = null;
  if (req.status === 'yes' && s.action.kind === 'create_strategy') {
    created = strategy(p.user.id, s.title, s.action.template, s.action.monthlyAmount, 'active', s.action.category ?? null);
    p.strategies.unshift({ strategy: created, progress: { strategyId: created.id, status: 'not_started', pctComplete: 0, expectedSoFar: 0, actualSoFar: 0, why: progressWhy(), drivers: ['Just started. We will compare against your real transactions as they come in.'] } });
  }
  return { suggestion: { ...s }, createdStrategy: created };
}

function createUser(a: OnboardingAnswers): string {
  const base = buildMei();
  const id = nextId('user');
  const stage = a.housing === 'rent' ? 'building' : 'established';
  const user: UserListItem = { id, displayName: a.displayName || 'You', age: a.age, lifeStage: stage, tagline: null, isDemo: false };
  base.user = user;
  base.dashboard = { ...base.dashboard, user, summary: tpl(`Thanks, ${user.displayName}. This is a starting picture from the numbers you gave. It gets sharper as you log spending.`) };
  base.understanding = { ...base.understanding, lifeStage: stage, summary: tpl(`You are ${a.age}, with about ${Math.round(a.monthlyTakeHome)} coming in each month. We will start simple and adjust as we learn more.`), keyFacts: [{ label: 'Monthly take-home', value: `$${Math.round(a.monthlyTakeHome).toLocaleString('en-CA')}` }, { label: 'Essentials (est.)', value: `$${Math.round(a.monthlyEssentials ?? a.monthlyTakeHome * 0.55).toLocaleString('en-CA')}` }] };
  base.strategies = [];
  base.transactions = [];
  personas.set(id, base);
  return id;
}

function bodyAs<T extends object>(body: RequestBody): T {
  if (body === undefined || body instanceof FormData) throw new ApiError('Bad request.', 400);
  return body as T;
}

export async function mockRequest<T>(method: HttpMethod, fullPath: string, body: RequestBody): Promise<T> {
  await wait();
  const [path = '', query = ''] = fullPath.split('?');
  const params = new URLSearchParams(query);
  const out = (value: unknown): T => value as T;
  let m: RegExpMatchArray | null;

  if (method === 'GET' && path === '/users') return out([...personas.values()].map((p) => p.user));
  if (method === 'POST' && path === '/onboarding') return out({ userId: createUser(bodyAs<OnboardingAnswers>(body)) });
  if (method === 'GET' && path === '/economy') return out(economy);
  if (method === 'GET' && path === '/pulse') return out(pulseCards(params.get('userId')));
  if (method === 'GET' && (m = path.match(/^\/pulse\/([^/]+)$/))) {
    const ps = pulse.find((x) => x.id === decodeURIComponent(m?.[1] ?? ''));
    if (!ps) throw new ApiError('Strategy not found.', 404);
    const card = pulseCards(params.get('userId')).find((c) => c.id === ps.id);
    return out({ pulse: ps, card, steps: fx.steps, peers: fx.peersHigh, projection: params.get('userId') ? fx.projection : null, fit: params.get('userId') ? fx.fitFits : null });
  }

  if ((m = path.match(/^\/users\/([^/]+)\/(.+)$/))) {
    const p = personaFor(decodeURIComponent(m[1] ?? ''));
    const rest = m[2] ?? '';
    if (method === 'GET' && rest === 'dashboard') return out(structuredClone(p.dashboard));
    if (method === 'GET' && rest === 'understanding') return out(p.understanding);
    if (method === 'GET' && rest === 'accounts/overview') return out(mockOverview(p.user.id, p.accounts));
    if (method === 'GET' && (m = rest.match(/^accounts\/([^/]+)$/))) return out(mockAccountDetail(p.user.id, p.accounts, decodeURIComponent(m?.[1] ?? '')));
    if (method === 'POST' && rest === 'moves') return out(mockCreateMove(p.user.id, p.accounts, bodyAs<CreateMoveRequest>(body)));
    if (method === 'POST' && (m = rest.match(/^moves\/([^/]+)\/done$/))) return out(mockCompleteMove(p.user.id, p.accounts, decodeURIComponent(m?.[1] ?? ''), bodyAs<CompleteMoveRequest>(body)));
    if (method === 'POST' && (m = rest.match(/^moves\/([^/]+)\/cancel$/))) return out(mockCancelMove(p.user.id, decodeURIComponent(m?.[1] ?? '')));
    if (method === 'GET' && rest === 'accounts') return out(p.accounts);
    if (method === 'GET' && rest === 'quick-add') return out(p.quickAdd);
    if (method === 'GET' && rest === 'strategies') return out(structuredClone(p.strategies));
    if (method === 'GET' && (m = rest.match(/^strategies\/([^/]+)$/))) {
      const v = p.strategies.find((x) => x.strategy.id === decodeURIComponent(m?.[1] ?? ''));
      if (!v) throw new ApiError('Plan not found.', 404);
      return out({ strategy: v.strategy, progress: v.progress, steps: fx.steps, ...fx.planVsActual, peers: v.strategy.pulseId ? fx.peersHigh : null } satisfies StrategyDetailResponse);
    }
    if (method === 'GET' && rest === 'suggestions') return out(p.dashboard.suggestions.filter((s) => s.status === 'pending').map((s) => ({ ...s })));
    if (method === 'GET' && rest.startsWith('transactions')) return out(p.transactions.slice(0, Number(params.get('limit') ?? 50)));
    if (method === 'POST' && rest === 'transactions') {
      const r = bodyAs<CreateTransactionRequest>(body);
      const t: Transaction = { id: nextId('tx'), userId: p.user.id, ...r, time: r.time ?? null };
      p.transactions.unshift(t);
      return out(t);
    }
    if (method === 'GET' && rest === 'trends') return out({ asOf: '2026-09', signals: p.user.id === 'demo-jordan' ? [...jordanTrends].sort((a, b) => b.severity - a.severity) : [], note: p.user.id === 'demo-jordan' ? ai('Left over has slipped for four months, mostly shopping and delivery.') : null } satisfies TrendsResponse);
    if (method === 'POST' && rest === 'plans/draft') { const res = mockPlanDraft(p.user.id, bodyAs<PlanDraftRequest>(body)); lastDrafts.set(res.draftId, res); return out(res); }
    if (method === 'POST' && (m = rest.match(/^plans\/draft\/([^/]+)\/accept$/))) {
      const did = decodeURIComponent(m?.[1] ?? '');
      const { view, strategies } = mockAcceptPlan(p.user.id, did, bodyAs<AcceptPlanRequest>(body).optionId, lastDrafts.get(did) ?? null);
      p.strategies.unshift(...strategies);
      return out(view);
    }
    if (method === 'GET' && rest === 'goals') return out(mockGoals(p.user.id, p.strategies));
    if (method === 'GET' && (m = rest.match(/^goals\/([^/]+)\/plan$/))) return out(mockGoalPlan(p.user.id, decodeURIComponent(m?.[1] ?? ''), p.strategies));
    if (method === 'POST' && (m = rest.match(/^goals\/([^/]+)\/replan$/))) return out(mockReplan(p.user.id, decodeURIComponent(m?.[1] ?? ''), bodyAs<{ optionId: string }>(body).optionId));
    if (method === 'POST' && (m = rest.match(/^goals\/([^/]+)\/close$/))) return out(mockCloseGoal(p.user.id, decodeURIComponent(m?.[1] ?? ''), bodyAs<CloseGoalRequest>(body)));
    if (method === 'GET' && rest === 'profile') return out(profileFor(p));
    if (method === 'PATCH' && rest === 'profile') {
      profileOverrides.set(p.user.id, { ...(profileOverrides.get(p.user.id) ?? {}), ...bodyAs<UpdateProfileRequest>(body) });
      return out(profileFor(p));
    }
    if (method === 'GET' && rest.startsWith('spending')) return out(spendingFor(p));
    if (method === 'POST' && rest === 'accounts') {
      const r = bodyAs<CreateAccountRequest>(body);
      const acc: Account = { id: nextId('acc'), userId: p.user.id, type: r.type, name: ACCOUNT_NAMES[r.type], balance: r.balance, interestRate: r.interestRate, updatedAt: new Date().toISOString() };
      p.accounts.push(acc);
      return out(acc);
    }
    if (method === 'PUT' && (m = rest.match(/^accounts\/([^/]+)$/))) {
      const acc = p.accounts.find((x) => x.id === decodeURIComponent(m?.[1] ?? ''));
      if (!acc) throw new ApiError('Account not found.', 404);
      const r = bodyAs<UpdateAccountRequest>(body);
      acc.balance = r.balance;
      if (r.interestRate !== undefined) acc.interestRate = r.interestRate;
      acc.updatedAt = new Date().toISOString();
      return out({ ...acc });
    }
    if (method === 'PATCH' && (m = rest.match(/^transactions\/([^/]+)$/))) {
      const t = p.transactions.find((x) => x.id === decodeURIComponent(m?.[1] ?? ''));
      if (!t) throw new ApiError('Transaction not found.', 404);
      const r = bodyAs<UpdateTransactionRequest>(body);
      t.category = r.category;
      if (r.accountId !== undefined) t.accountId = r.accountId;
      return out({ ...t });
    }
    if (method === 'DELETE' && (m = rest.match(/^transactions\/([^/]+)$/))) {
      p.transactions = p.transactions.filter((t) => t.id !== decodeURIComponent(m?.[1] ?? ''));
      return out(undefined);
    }
    if (method === 'POST' && (m = rest.match(/^suggestions\/([^/]+)\/undo$/))) {
      const s = p.dashboard.suggestions.find((x) => x.id === decodeURIComponent(m?.[1] ?? ''));
      if (!s) throw new ApiError('Suggestion not found.', 404);
      if (s.status === 'yes') throw new ApiError('A plan was already started from this.', 409);
      s.status = 'pending';
      return out({ suggestion: { ...s } });
    }
    if (method === 'POST' && rest === 'parse-entry') return out(parseText(bodyAs<{ text: string }>(body).text));
    if (method === 'POST' && rest === 'receipt') {
      return out({ draft: { date: daysAgo(0), amount: 47.83, direction: 'out', merchant: 'Shoppers Drug Mart', category: 'health', accountId: null, note: null }, confidence: 'low', question: 'Health or personal care?', options: ['health', 'personal_care', 'shopping'], source: 'ai' } satisfies ParseEntryResponse);
    }
    if (method === 'POST' && rest === 'afford') return out(mockAfford(p, bodyAs<AffordApiRequest>(body)));
    if (method === 'POST' && rest === 'goal') {
      const text = bodyAs<{ text: string }>(body).text;
      const g: Goal = { ...goal(text.length > 40 ? `${text.slice(0, 37)}...` : text, 'big_purchase', 3000, '2027-06-30', p.user.id), sourceText: text };
      p.dashboard.activeGoal = g;
      return out({ goal: g, message: 'Got it. I made that your active goal.' } satisfies SetGoalResponse);
    }
    if ((m = rest.match(/^suggestions\/([^/]+)\/respond$/)) && method === 'POST') return out(respond(p, decodeURIComponent(m[1] ?? ''), bodyAs<RespondSuggestionRequest>(body)));
    if ((m = rest.match(/^pulse\/([^/]+)\/try$/)) && method === 'POST') {
      const ps = pulse.find((x) => x.id === decodeURIComponent(m?.[1] ?? ''));
      if (!ps) throw new ApiError('Strategy not found.', 404);
      const s = { ...strategy(p.user.id, ps.title, ps.template, ps.monthlyAmount, 'active'), source: 'pulse' as const, pulseId: ps.id };
      p.strategies.unshift({ strategy: s, progress: { strategyId: s.id, status: 'not_started', pctComplete: 0, expectedSoFar: 0, actualSoFar: 0, why: progressWhy(), drivers: ['Just started from an example strategy.'] } });
      return out({ strategy: s });
    }
  }
  throw new ApiError(`No mock for ${method} ${path}`, 404);
}

