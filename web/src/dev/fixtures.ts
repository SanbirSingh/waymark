// Realistic, typed fixtures for the chart/block gallery. Jordan-like (delivery creep) and Mei-like (idle cash).
import type { ScoutBlock, SpendingBreakdownBlock, CategoryTrendBlock, CashflowBlock, ProjectionBlock, AffordBlock, GoalProgressBlock, CompareBlock, TransactionsBlock, EconomyBlock, SuggestionBlock } from '@shared/scout';
import type { BandPoint, FitCheck, PeerOutcomes, Projection, SeriesPoint, StrategyDetailResponse, StrategyStep } from '@shared/insights';
import type { Goal, Transaction } from '@shared/types';

const series = (n: number, f: (m: number) => number): SeriesPoint[] => Array.from({ length: n + 1 }, (_, m) => ({ month: m, value: Math.round(f(m)) }));
const band = (n: number, lo: (m: number) => number, hi: (m: number) => number): BandPoint[] => Array.from({ length: n + 1 }, (_, m) => ({ month: m, low: Math.round(lo(m) * 100) / 100, high: Math.round(hi(m) * 100) / 100 }));
const ratio = (n: number, f: (m: number) => number): SeriesPoint[] => Array.from({ length: n + 1 }, (_, m) => ({ month: m, value: Math.round(f(m) * 100) / 100 }));

export const spendingBreakdown: SpendingBreakdownBlock = {
  type: 'spending_breakdown',
  title: 'Where your money went · Sep 2026',
  from: '2026-04-01', to: '2026-09-30', months: 6, total: 3860,
  groups: [
    { group: 'housing', label: 'Housing', monthly: 1650, share: 0.43, changePct: 2 },
    { group: 'food', label: 'Food', monthly: 905, share: 0.23, changePct: 31 },
    { group: 'transport', label: 'Transport', monthly: 410, share: 0.11, changePct: -4 },
    { group: 'bills', label: 'Bills', monthly: 320, share: 0.08, changePct: 0 },
    { group: 'lifestyle', label: 'Lifestyle', monthly: 255, share: 0.07, changePct: 6 },
    { group: 'health_family', label: 'Health & family', monthly: 150, share: 0.04, changePct: 1 },
    { group: 'debt', label: 'Debt', monthly: 120, share: 0.03, changePct: 0 },
    { group: 'other', label: 'Other', monthly: 50, share: 0.01, changePct: null },
  ],
  focus: {
    group: 'food',
    categories: [
      { category: 'groceries', label: 'Groceries', monthly: 318 },
      { category: 'food_delivery', label: 'Food delivery', monthly: 562 },
      { category: 'restaurants', label: 'Restaurants & coffee', monthly: 25 },
    ],
  },
};
// Largest first for the focus list.
spendingBreakdown.focus?.categories.sort((a, b) => b.monthly - a.monthly);

export const categoryTrend: CategoryTrendBlock = {
  type: 'category_trend', title: 'Food delivery', category: 'food_delivery', group: null,
  points: [
    { month: '2026-04', amount: 392 }, { month: '2026-05', amount: 410 }, { month: '2026-06', amount: 388 },
    { month: '2026-07', amount: 471 }, { month: '2026-08', amount: 539 }, { month: '2026-09', amount: 562 },
  ],
  changePct: 43, priceChangePct: 3.1,
};

export const cashflow: CashflowBlock = {
  type: 'cashflow', title: 'Money in vs out',
  points: [
    { month: '2026-04', income: 4300, spend: 4020 }, { month: '2026-05', income: 4300, spend: 4150 },
    { month: '2026-06', income: 4450, spend: 4010 }, { month: '2026-07', income: 4300, spend: 4120 },
    { month: '2026-08', income: 4300, spend: 4260 }, { month: '2026-09', income: 4300, spend: 3860 },
  ],
  avgLeftOver: 242,
};

export const projection: Projection = {
  metric: 'cushion', label: 'Safety cushion', startDate: '2026-10-01', horizonMonths: 12,
  baseline: series(12, (m) => 80 + 40 * m),
  withPlan: series(12, (m) => 80 + 230 * m),
  withPlanLow: series(12, (m) => 80 + 161 * m),
  target: 1000,
  milestones: [{ month: 4, label: 'Reach $1,000', value: 1000 }],
  assumptions: ['Based on your usual $242/month left over', 'Prices and pay stay about the same'],
};

export const fitFits: FitCheck = { verdict: 'fits', monthlyAmount: 230, monthlyLeftOver: 242, shareOfLeftOver: 0.95, note: 'Tight, but it leaves a little room each month.' };
export const fitStretch: FitCheck = { verdict: 'stretch', monthlyAmount: 150, monthlyLeftOver: 242, shareOfLeftOver: 0.62, note: 'Most of what is left over, so you will want a buffer.' };
export const fitTooMuch: FitCheck = { verdict: 'too_much', monthlyAmount: 300, monthlyLeftOver: 242, shareOfLeftOver: 1.24, note: 'More than you have left over right now.' };

export const projectionBlock: ProjectionBlock = { type: 'projection', title: 'Safety cushion, next 12 months', projection, fit: fitStretch };

export const afford: AffordBlock = {
  type: 'afford',
  result: {
    item: 'Standing desk', price: 900, verdict: 'would_hurt',
    cushionBefore: 1480, cushionAfter: 580, cushionTargetLow: 7500, cushionTargetHigh: 15000,
    trueCost: null,
    why: {
      now: [{ label: 'Cushion now', value: '$1,480', tone: null }, { label: 'Desk', value: '$900', tone: null }],
      expected: [{ label: 'Cushion after', value: '$580', tone: 'negative' }, { label: 'Months of essentials', value: '0.4', tone: 'caution' }],
      because: 'The common goal is 3 to 6 months of essentials.',
    },
    monthsOfEssentialsAfter: 0.4, goalDelayMonths: 3.1, headline: 'It would leave only $420 for emergencies.',
    reasons: ['This would leave about 12 days of essentials.'],
    pathsToYes: [{ kind: 'save_monthly', monthlyAmount: 270, months: 4 }, { kind: 'cheaper_option', price: 450 }],
    ruleIds: ['afford.cushion'],
  },
};
export const affordComfortable: AffordBlock = {
  type: 'afford',
  result: {
    item: 'Headphones', price: 180, verdict: 'comfortable',
    cushionBefore: 9800, cushionAfter: 9620, cushionTargetLow: 7500, cushionTargetHigh: 15000,
    trueCost: null,
    why: {
      now: [{ label: 'Cushion now', value: '$9,800', tone: null }, { label: 'Headphones', value: '$180', tone: null }],
      expected: [{ label: 'Cushion after', value: '$9,620', tone: 'positive' }, { label: 'Months of essentials', value: '3.8', tone: 'positive' }],
      because: 'It fits your plan.',
    },
    monthsOfEssentialsAfter: 3.8, goalDelayMonths: null, headline: "Yes. You'd still have $9,100 set aside.",
    reasons: ['Your cushion stays above 3 months of essentials.'], pathsToYes: [], ruleIds: ['afford.cushion'],
  },
};

const goal: Goal = {
  id: 'g1', userId: 'u-jordan', kind: 'emergency_fund', label: 'Safety cushion to $7,200', targetAmount: 7200,
  targetDate: '2027-06-30', sourceText: null, status: 'active', createdAt: '2026-06-01',
};
export const goalProgress: GoalProgressBlock = { type: 'goal_progress', goal, current: 960, target: 7200, monthlyNeeded: 780, onTrack: false };

export const compare: CompareBlock = {
  type: 'compare', title: 'Two ways to get to $1,000',
  options: [
    { label: 'Auto-transfer on payday', monthlyAmount: 230, monthsToTarget: 4, fit: fitStretch },
    { label: 'Cap food delivery', monthlyAmount: 120, monthsToTarget: 8, fit: { ...fitFits, monthlyAmount: 120, shareOfLeftOver: 0.5 } },
    { label: 'Weekly round-ups', monthlyAmount: 45, monthsToTarget: null, fit: { ...fitFits, monthlyAmount: 45, shareOfLeftOver: 0.19 } },
  ],
};

const tx = (id: string, date: string, amount: number, direction: 'in' | 'out', merchant: string, category: Transaction['category']): Transaction =>
  ({ id, userId: 'u-jordan', date, amount, direction, merchant, category, accountId: null, time: null, source: 'seed', note: null });
export const transactions: TransactionsBlock = {
  type: 'transactions', title: 'Food delivery · September', total: 562,
  items: [
    tx('t1', '2026-09-28', 38.4, 'out', 'Uber Eats', 'food_delivery'),
    tx('t2', '2026-09-25', 52.1, 'out', 'DoorDash', 'food_delivery'),
    tx('t3', '2026-09-22', 29.75, 'out', 'SkipTheDishes', 'food_delivery'),
    tx('t4', '2026-09-19', 4.5, 'in', 'Uber Eats refund', 'refund'),
    tx('t5', '2026-09-17', 61.2, 'out', 'Uber Eats', 'food_delivery'),
  ],
};

export const economy: EconomyBlock = {
  type: 'economy', label: 'Restaurant prices, year over year', value: 3.1, unit: '%',
  personalLink: 'Your delivery spend rose far faster than prices, so most of it is volume.', asOf: '2026-08',
};

export const suggestion: SuggestionBlock = {
  type: 'suggestion',
  suggestion: {
    id: 's1', ruleId: 'delivery.cap', evidence: null, title: 'Cap food delivery at $400 a month',
    why: {
      now: [{ label: 'Money in', value: '$3,092/mo', tone: null }, { label: 'Money out', value: '$3,144/mo', tone: null }, { label: 'Left over', value: '\u2212$52/mo', tone: 'caution' }, { label: 'Food delivery', value: '$562/mo', tone: null }],
      expected: [{ label: 'Cap at', value: '$400/mo', tone: null }, { label: 'Frees up', value: '+$162/mo', tone: 'positive' }, { label: 'Left over', value: '+$110/mo', tone: 'positive' }],
      because: 'Spending is above income, so savings can’t grow.',
    },
    reason: 'You spent $562 last month, up 43%. A $400 cap frees about $160 a month.', explanation: null,
    riskTag: 'low', action: { kind: 'create_strategy', template: 'category_cap', monthlyAmount: 400, months: 3, targetAmount: null, category: 'food_delivery' }, status: 'pending',
  },
};

// Mei-like: idle cash earning nothing.
export const idleCashBreakdown: SpendingBreakdownBlock = {
  type: 'spending_breakdown', title: 'Where your money went · Sep 2026', from: '2026-07-01', to: '2026-09-30', months: 3, total: 2420,
  groups: [
    { group: 'housing', label: 'Housing', monthly: 1400, share: 0.58, changePct: 0 },
    { group: 'food', label: 'Food', monthly: 420, share: 0.17, changePct: 3 },
    { group: 'transport', label: 'Transport', monthly: 190, share: 0.08, changePct: 1 },
    { group: 'bills', label: 'Bills', monthly: 210, share: 0.09, changePct: 0 },
    { group: 'lifestyle', label: 'Lifestyle', monthly: 200, share: 0.08, changePct: -2 },
  ],
  focus: null,
};
export const idleCashProjection: Projection = {
  metric: 'freed_cash', label: 'Interest earned', startDate: '2026-10-01', horizonMonths: 12,
  baseline: series(12, () => 0),
  withPlan: series(12, (m) => 14000 * 0.045 * (m / 12)),
  withPlanLow: series(12, (m) => 14000 * 0.03 * (m / 12)),
  target: 630, milestones: [{ month: 12, label: '$630 in a year', value: 630 }], assumptions: ['Assumes a 4.5% savings account', 'Your $14,000 stays put'],
};
export const idleCashGoal: GoalProgressBlock = {
  type: 'goal_progress', goal: { ...goal, id: 'g2', userId: 'u-mei', label: 'Interest earned this year', targetAmount: 630 }, current: 0, target: 630, monthlyNeeded: null, onTrack: null,
};

export const peersHigh: PeerOutcomes = {
  isExample: true, sampleSize: 214, finishRate: 0.68, medianMonthsToFinish: 7, typicalDropOffMonth: 2,
  progressMedian: ratio(9, (m) => 0.7 * (m / 9) ** 1.05),
  progressBand: band(9, (m) => Math.max(0, 0.7 * (m / 9) ** 1.05 - 0.2 * Math.sin((m / 9) * Math.PI) - 0.03), (m) => Math.min(1, 0.7 * (m / 9) ** 1.05 + 0.26 * Math.sin((m / 9) * Math.PI) + 0.1 * (m / 9))),
  finishedByMonth: ratio(9, (m) => Math.min(0.68, 0.68 * (m / 9) ** 1.6)),
  whatFinishersDid: ['Automated it on payday', 'Started with a smaller amount', 'Checked in once a week'],
};
export const peersLow: PeerOutcomes = {
  isExample: false, sampleSize: 96, finishRate: 0.38, medianMonthsToFinish: 9, typicalDropOffMonth: 3,
  progressMedian: ratio(10, (m) => Math.min(0.62, 0.07 * m)),
  progressBand: band(10, (m) => Math.max(0, 0.07 * m - 0.1), (m) => Math.min(1, 0.07 * m + 0.14 + 0.01 * m)),
  finishedByMonth: ratio(10, (m) => Math.min(0.38, 0.045 * m)),
  whatFinishersDid: ['Paid extra the same day as payday'],
};

export const steps: StrategyStep[] = [
  { title: 'Auto-transfer $150 every payday', cadence: 'payday' },
  { title: 'Move the delivery apps off your main card', cadence: 'once' },
  { title: 'Check the total on Sunday', cadence: 'weekly' },
];

export const planVsActual: Pick<StrategyDetailResponse, 'planned' | 'actual' | 'projected' | 'finishEstimate' | 'checkpoints'> & { startDate: string } = {
  startDate: '2026-07-01',
  planned: series(8, (m) => 150 * m),
  actual: series(3, (m) => [0, 150, 270, 390][m] ?? 0),
  projected: series(8, (m) => (m < 3 ? 0 : 390 + 120 * (m - 3))).filter((p) => p.month >= 3),
  finishEstimate: { date: '2027-03-01', monthsLate: 1 },
  checkpoints: [
    { month: 1, label: '$150 saved', met: true },
    { month: 3, label: '$450 saved', met: false },
    { month: 6, label: '$900 saved', met: null },
  ],
};

export const allBlocks: { id: string; title: string; block: ScoutBlock }[] = [
  { id: 'spending', title: 'Spending breakdown (Jordan)', block: spendingBreakdown },
  { id: 'spending-mei', title: 'Spending breakdown (Mei, no focus)', block: idleCashBreakdown },
  { id: 'trend', title: 'Category trend', block: categoryTrend },
  { id: 'cashflow', title: 'Cashflow', block: cashflow },
  { id: 'projection', title: 'Projection crossing $1,000', block: projectionBlock },
  { id: 'projection-mei', title: 'Projection (Mei, idle cash)', block: { type: 'projection', title: 'If your $14,000 earned 4.5%', projection: idleCashProjection, fit: null } },
  { id: 'afford-bad', title: 'Afford: would hurt', block: afford },
  { id: 'afford-ok', title: 'Afford: comfortable', block: affordComfortable },
  { id: 'goal', title: 'Goal progress (behind)', block: goalProgress },
  { id: 'goal-mei', title: 'Goal progress (no pace)', block: idleCashGoal },
  { id: 'compare', title: 'Compare', block: compare },
  { id: 'transactions', title: 'Transactions', block: transactions },
  { id: 'economy', title: 'Economy', block: economy },
  { id: 'suggestion', title: 'Suggestion', block: suggestion },
];
