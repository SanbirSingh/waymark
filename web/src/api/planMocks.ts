// Dev-only mocks for goal plans (draft chat, accept, goal page, close). Not decision logic: canned, plausible numbers.

import type { StrategyView } from '@shared/api';
import type { SeriesPoint } from '@shared/insights';
import type { FitCheck, Projection } from '@shared/insights';
import type { GoalListResponse, GoalPlanView, PlanComponent, PlanConstraints, PlanDraftMessage, PlanDraftRequest, PlanDraftResponse, PlanOption, PlanReality, PlanReview, CloseGoalRequest, MoneyInsight } from '@shared/plans';
import type { Goal, Strategy, TrackStatus, WhyBreakdown, WhyRow } from '@shared/types';
import { ApiError } from './client';

const row = (label: string, value: string, tone: WhyRow['tone'] = null): WhyRow => ({ label, value, tone });
const iso = (d: Date): string => d.toISOString().slice(0, 10);
const addMonths = (base: Date, n: number): Date => { const d = new Date(base); d.setMonth(d.getMonth() + n); return d; };
const money0 = (n: number): string => `$${Math.round(n).toLocaleString('en-CA')}`;
let seq = 500;
const nid = (p: string): string => `${p}-${++seq}`;
const pts = (n: number, f: (m: number) => number): SeriesPoint[] => Array.from({ length: n + 1 }, (_, m) => ({ month: m, value: Math.round(f(m)) }));

interface Draft { goal: PlanDraftResponse['goal']; constraints: PlanConstraints; messages: PlanDraftMessage[] }
const drafts = new Map<string, Draft>();
const goalViews = new Map<string, GoalPlanView[]>();

const STEPS = [{ title: 'Auto-transfer on payday', cadence: 'payday' as const }, { title: 'Check the total on Sunday', cadence: 'weekly' as const }];

function parseGoal(text: string, previous: PlanDraftResponse['goal']): PlanDraftResponse['goal'] {
  const amount = text.match(/\$?\s?(\d[\d,]*)/)?.[1];
  const target = amount ? Number(amount.replace(/,/g, '')) : (previous?.targetAmount ?? null);
  if (target === null || !Number.isFinite(target) || target < 50) return previous;
  const t = text.toLowerCase();
  const label = /credit card|card/.test(t) ? 'Pay off my credit card' : /trip|travel|vacation/.test(t) ? 'Save for a trip' : /emergenc|cushion/.test(t) ? 'Build an emergency fund' : (previous?.label ?? 'Savings goal');
  return { kind: /credit card|card|debt/.test(t) ? 'pay_off_debt' : /emergenc|cushion/.test(t) ? 'emergency_fund' : 'big_purchase', label, targetAmount: target, targetDate: previous?.targetDate ?? iso(addMonths(new Date(), 8)) };
}

function buildOption(userId: string, label: PlanOption['label'], monthly: number, recommended: boolean, goal: NonNullable<PlanDraftResponse['goal']>): PlanOption {
  const target = goal.targetAmount ?? 1000;
  const months = Math.ceil(target / monthly);
  const finish = months <= 36 ? iso(addMonths(new Date(), months)) : null;
  const meets = goal.targetDate && finish ? finish <= goal.targetDate : null;
  const capPart = label === 'Steady' ? 0 : Math.round(monthly * 0.35);
  const comps: PlanComponent[] = [
    { template: 'auto_transfer_payday', title: `Auto-transfer ${money0(monthly - capPart)} every payday`, monthlyAmount: monthly - capPart, category: null, capAmount: null, steps: STEPS },
    ...(capPart > 0 ? [{ template: 'category_cap' as const, title: 'Cap shopping at $210 a month', monthlyAmount: capPart, category: 'shopping' as const, capAmount: 210, steps: STEPS }] : []),
    ...(label === 'Faster' ? [{ template: 'round_up' as const, title: 'Round up every purchase', monthlyAmount: 20, category: null, capAmount: null, steps: STEPS }] : []),
  ];
  const projection: Projection = {
    metric: 'goal', label: goal.label, startDate: iso(new Date()), horizonMonths: 12,
    baseline: pts(12, (m) => 40 * m), withPlan: pts(12, (m) => Math.min(target, monthly * m)), withPlanLow: pts(12, (m) => Math.min(target, monthly * 0.7 * m)),
    target, milestones: finish ? [{ month: months, label: `Reach ${money0(target)}`, value: target }] : [], assumptions: ['Based on your usual left over'],
  };
  const left = 242;
  const fit: FitCheck = { verdict: monthly <= left * 0.7 ? 'fits' : monthly <= left ? 'stretch' : 'too_much', monthlyAmount: monthly, monthlyLeftOver: left, shareOfLeftOver: monthly / left, note: monthly <= left * 0.7 ? 'Leaves room each month.' : monthly <= left ? 'Most of what is left over.' : 'More than you have left over now.' };
  const why: WhyBreakdown = { now: [row('Left over', `${money0(left)}/mo`), row('Goal', money0(target))], expected: [row('Per month', `${money0(monthly)}/mo`), row('Done by', finish ? new Date(finish).toLocaleDateString('en-CA', { month: 'short', year: 'numeric' }) : 'Not yet', meets === false ? 'caution' : 'positive')], because: label === 'Steady' ? 'Smallest monthly step, takes longest.' : label === 'Faster' ? 'Biggest monthly step, done soonest.' : 'Best fit for your date and budget.' };
  const two = userId === 'demo-jordan';
  const phaseOne: PlanOption['phaseOne'] = two ? { shortfall: 355, freesPerMonth: label === 'Steady' ? 225 : label === 'Balanced' ? 285 : 405, components: [{ template: 'category_cap', title: 'Cap food delivery at $380 a month', monthlyAmount: label === 'Steady' ? 160 : 210, category: 'food_delivery', capAmount: 380, steps: STEPS }, { template: 'category_cap', title: 'Cap restaurants & coffee at $230 a month', monthlyAmount: label === 'Steady' ? 65 : 95, category: 'restaurants', capAmount: 230, steps: STEPS }], closesGap: label === 'Faster', step2Monthly: label === 'Faster' ? 49 : 0 } : null;
  const surpriseBuffer = { monthly: Math.max(10, Math.round(monthly * 0.15 / 5) * 5), basis: 'Your surprises averaged $180/mo over 6 months', balance: 0 };
  return { id: nid('opt'), surpriseBuffer, phaseOne, useSavings: null, label, recommended, components: comps, monthlyTotal: monthly, finishDate: finish, meetsTargetDate: meets, projection, fit, why };
}

export function mockPlanDraft(userId: string, req: PlanDraftRequest): PlanDraftResponse {
  const draftId = req.draftId ?? nid('draft');
  const d: Draft = drafts.get(draftId) ?? { goal: null, constraints: { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] }, messages: [] };
  const now = new Date().toISOString();
  d.messages.push({ role: 'user', text: req.message, createdAt: now });
  d.goal = parseGoal(req.message, d.goal);
  const cap = req.message.match(/no more than \$?\s?(\d[\d,]*)/i)?.[1];
  if (cap) d.constraints.maxMonthly = Number(cap.replace(/,/g, ''));
  if (/slow/i.test(req.message) && !d.constraints.maxMonthly && d.goal?.targetAmount) d.constraints.maxMonthly = Math.round(d.goal.targetAmount / 10);
  let options: PlanOption[] = [];
  let reply = { text: 'How much do you want to reach, and what is it for?', source: 'fallback' as const };
  let followUps: string[] = ['Save $1,000 for emergencies', 'Pay off my credit card', 'Save for a trip'];
  if (d.goal?.targetAmount) {
    const t = d.goal.targetAmount;
    const max = d.constraints.maxMonthly ?? Infinity;
    const ms: [PlanOption['label'], number][] = [['Steady', Math.round(t / 10 / 5) * 5], ['Balanced', Math.round(t / 7 / 5) * 5], ['Faster', Math.round(t / 4 / 5) * 5]];
    const allowed = ms.filter(([, m]) => m <= max);
    const picked = allowed.length > 0 ? allowed : [ms[0] ?? ['Steady', 100] as [PlanOption['label'], number]];
    options = picked.map(([l, m], i) => buildOption(userId, l, m, i === Math.min(1, picked.length - 1), d.goal as NonNullable<Draft['goal']>));
    reply = { text: `Here ${options.length === 1 ? 'is a way' : 'are ways'} to reach ${money0(t)}. The ${options.find((o) => o.recommended)?.label ?? 'first'} one fits your budget best.`, source: 'fallback' };
    followUps = ['Make it slower', 'I can’t cut shopping', 'No more than $150 a month'];
  }
  d.messages.push({ role: 'scout', text: reply.text, createdAt: new Date().toISOString() });
  drafts.set(draftId, d);
  const reality: PlanReality | null = d.goal?.targetAmount && options.length > 0 ? {
    target: d.goal.targetAmount, targetDate: d.goal.targetDate, neededMonthly: null, freeNow: 240,
    fastestMonthly: Math.max(...options.map((o) => o.monthlyTotal)), fastestFinish: options[options.length - 1]?.finishDate ?? null, reachableByDate: null, meetsDate: null,
  } : null;
  const insights: MoneyInsight[] = reality ? [
    { id: 'subscriptions', kind: 'subscriptions', category: 'subscriptions', title: '5 subscriptions · $84/mo', detail: "Cancel one you don't use: about $16 a month back", monthly: 84, frees: 16, merchants: ['Netflix', 'Spotify', 'Crave', 'iCloud'] },
    { id: 'rising:food_delivery', kind: 'rising', category: 'food_delivery', title: 'Food delivery is up 32%', detail: 'Back to $180 a month frees $60', monthly: 240, frees: 60, merchants: [] },
  ] : [];
  return { draftId, goal: d.goal, constraints: d.constraints, step: d.goal ? (reality ? 'pace' : 'amount') : 'goal', options, reality, insights, reply, followUps, messages: d.messages, acceptedGoalId: null };
}

function strategyFor(userId: string, goalId: string, c: PlanComponent): StrategyView {
  const s: Strategy = {
    id: nid('st'), userId, source: 'intent', template: c.template, title: c.title, category: c.category, monthlyAmount: c.monthlyAmount, targetAmount: null,
    startDate: iso(new Date()), endDate: iso(addMonths(new Date(), 8)), status: 'active', closeReason: null, createdAt: new Date().toISOString(), pulseId: null, goalId,
  };
  return { strategy: s, progress: { strategyId: s.id, status: 'not_started', pctComplete: 0, expectedSoFar: 0, actualSoFar: 0, drivers: [], why: { now: [row('Saved so far', '$0')], expected: [row('Per month', `${money0(c.monthlyAmount)}/mo`)], because: 'Just started.' } } };
}

export function mockAcceptPlan(userId: string, draftId: string, optionId: string, last: PlanDraftResponse | null): { view: GoalPlanView; strategies: StrategyView[] } {
  const d = drafts.get(draftId);
  if (!d?.goal || !last) throw new ApiError('That plan draft expired.', 404);
  const opt = last.options.find((o) => o.id === optionId);
  if (!opt) throw new ApiError('Option not found.', 404);
  const goal: Goal = { id: nid('goal'), userId, kind: d.goal.kind, label: d.goal.label, targetAmount: d.goal.targetAmount, targetDate: d.goal.targetDate, sourceText: d.messages[0]?.text ?? null, status: 'active', createdAt: new Date().toISOString() };
  const strategies = opt.components.map((c) => strategyFor(userId, goal.id, c));
  const t = goal.targetAmount ?? 1000;
  const view: GoalPlanView = {
    buffer: { monthly: Math.max(10, Math.round(opt.monthlyTotal * 0.15 / 5) * 5), basis: 'Your surprises averaged $180/mo over 6 months', balance: 0 }, surprises: [], bend: null,
    goal, strategies, current: 0, target: t, pct: 0, status: 'not_started', phase: opt.phaseOne ? 'free_up' : 'saving', phaseOne: opt.phaseOne ? { shortfallNow: opt.phaseOne.shortfall - Math.round(opt.phaseOne.freesPerMonth / 2), shortfallAtStart: opt.phaseOne.shortfall, closed: false } : null,
    prediction: { likelyDate: opt.finishDate, earlyDate: opt.finishDate, lateDate: opt.finishDate, onTimeChance: goal.targetDate ? 'medium' : null, basis: [row('Plan per month', `${money0(opt.monthlyTotal)}/mo`), row('Saved so far', '$0')] },
    series: { planned: pts(10, (m) => Math.min(t, opt.monthlyTotal * m)), actual: [{ month: 0, value: 0 }], predicted: [], predictedLow: [], predictedHigh: [] },
    checkIns: [], review: null,
  };
  const list = goalViews.get(userId) ?? seedGoals(userId, []);
  list.unshift(view);
  goalViews.set(userId, list);
  return { view, strategies };
}

function seedGoals(userId: string, strategies: StrategyView[]): GoalPlanView[] {
  const start = addMonths(new Date(), -4);
  const g1: Goal = { id: 'goal-active', userId, kind: 'emergency_fund', label: 'Build a $3,000 cushion', targetAmount: 3000, targetDate: iso(addMonths(new Date(), 5)), sourceText: null, status: 'active', createdAt: start.toISOString() };
  const g2: Goal = { id: 'goal-done', userId, kind: 'big_purchase', label: 'Trip fund', targetAmount: 3000, targetDate: iso(addMonths(new Date(), -1)), sourceText: null, status: 'active', createdAt: addMonths(new Date(), -9).toISOString() };
  const checkWhy = (a: string, b: string, tone: WhyRow['tone']): WhyBreakdown => ({ now: [row('Saved', a), row('Planned', b, tone)], expected: [row('Finish', 'Jul 2027', tone)], because: 'Transfers were steady, shopping crept up.' });
  const active: GoalPlanView = {
    buffer: { monthly: 45, basis: 'Your surprises averaged $180/mo over 6 months', balance: 90 },
    surprises: [{ transactionId: null, date: iso(addMonths(new Date(), -2)), label: 'Vet visit', category: 'pets', amount: 140, coveredByBuffer: 140, uncovered: 0 }],
    bend: {
      surprise: { transactionId: null, date: iso(new Date()), label: 'Car repair', category: 'car_maintenance', amount: 640, coveredByBuffer: 90, uncovered: 550 },
      impact: { shortfall: 550, daysLate: 21 },
      options: [
        { id: 'rp-buffer', kind: 'push_date', label: 'Push the goal 3 weeks', detail: 'New date Jul 12, same $375/mo', newTargetDate: iso(addMonths(new Date(), 6)), newMonthly: null, category: null, capAmount: null, months: null, recommended: true, why: { now: [row('Car repair', '$640'), row('Buffer covered', '$90')], expected: [row('New date', 'Jul 12', 'positive'), row('Monthly', '$375/mo')], because: 'Keeps your monthly amount steady.' } },
        { id: 'rp-trim', kind: 'trim_category', label: 'Trim shopping for 3 months', detail: 'Cap at $180, frees about $60/mo', newTargetDate: null, newMonthly: null, category: 'shopping', capAmount: 180, months: 3, recommended: false, why: { now: [row('Shopping', '$267/mo')], expected: [row('Frees up', '+$87/mo', 'positive')], because: 'Small trims add up without moving the date.' } },
        { id: 'rp-raise', kind: 'raise_monthly', label: 'Save $30 more a month', detail: 'Back on the original date', newTargetDate: null, newMonthly: 405, category: null, capAmount: null, months: null, recommended: false, why: { now: [row('Left over', '$242/mo')], expected: [row('Monthly', '$405/mo', 'caution')], because: 'Uses most of what is left over.' } },
      ],
    },
    goal: g1, strategies: strategies.slice(0, 2), current: 1180, target: 3000, pct: 1180 / 3000, status: 'behind', phase: 'saving', phaseOne: null,
    prediction: { likelyDate: iso(addMonths(new Date(), 6)), earlyDate: iso(addMonths(new Date(), 5)), lateDate: iso(addMonths(new Date(), 7)), onTimeChance: 'medium', basis: [row('Saved per month', '$310 (plan $375)', 'caution'), row('Shopping under cap', '2 of 3 months'), row('Money in', 'Steady')] },
    series: {
      planned: pts(9, (m) => Math.min(3000, 375 * m)), actual: [0, 290, 610, 880, 1180].map((v, m) => ({ month: m, value: v })),
      predicted: pts(10, (m) => (m < 4 ? 0 : 1180 + 310 * (m - 4))).filter((p) => p.month >= 4), predictedLow: pts(10, (m) => 1180 + 250 * (m - 4)).filter((p) => p.month >= 4), predictedHigh: pts(10, (m) => 1180 + 370 * (m - 4)).filter((p) => p.month >= 4),
    },
    checkIns: [
      { month: iso(addMonths(new Date(), -1)).slice(0, 7), status: 'behind', why: checkWhy('$300', '$375', 'caution'), note: { text: 'You saved $300 of $375. Shopping ran over its cap.', source: 'fallback' }, suggestAdjust: true },
      { month: iso(addMonths(new Date(), -2)).slice(0, 7), status: 'on_track', why: checkWhy('$370', '$375', null), note: { text: 'Right on plan.', source: 'fallback' }, suggestAdjust: false },
    ],
    review: null,
  };
  const review: PlanReview = {
    outcome: 'reached', finalAmount: 3050, target: 3000, months: 8, daysEarlyOrLate: -21,
    contributions: [{ title: 'Auto-transfer on payday', amount: 2250, share: 0.74 }, { title: 'Shopping cap', amount: 560, share: 0.18 }, { title: 'Round-ups', amount: 240, share: 0.08 }],
    why: { now: [row('Target', '$3,000'), row('Months', '8')], expected: [row('Reached', '$3,050', 'positive'), row('Finished', '3 weeks early', 'positive')], because: 'Steady transfers did most of the work.' },
    note: { text: 'Nice work. Payday transfers carried this one.', source: 'fallback' },
  };
  const done: GoalPlanView = {
    buffer: null, surprises: [], bend: null,
    goal: g2, strategies: [], current: 3050, target: 3000, pct: 1, status: 'ahead', phase: 'saving', phaseOne: null,
    prediction: { likelyDate: iso(addMonths(new Date(), -1)), earlyDate: null, lateDate: null, onTimeChance: null, basis: [row('Saved per month', '$380')] },
    series: { planned: pts(8, (m) => Math.min(3000, 375 * m)), actual: pts(8, (m) => Math.min(3050, 390 * m)), predicted: [], predictedLow: [], predictedHigh: [] },
    checkIns: [], review,
  };
  const list = [active, done];
  goalViews.set(userId, list);
  return list;
}

export function mockGoals(userId: string, strategies: StrategyView[]): GoalListResponse {
  const list = goalViews.get(userId) ?? seedGoals(userId, strategies);
  return list.filter((g) => g.goal.status === 'active').map((g) => ({ goal: g.goal, current: g.current, target: g.target, pct: g.pct, status: g.status as TrackStatus, likelyDate: g.prediction.likelyDate }));
}

export function mockGoalPlan(userId: string, goalId: string, strategies: StrategyView[]): GoalPlanView {
  const list = goalViews.get(userId) ?? seedGoals(userId, strategies);
  const g = list.find((x) => x.goal.id === goalId);
  if (!g) throw new ApiError('Goal not found.', 404);
  return structuredClone(g);
}

export function mockReplan(userId: string, goalId: string, optionId: string): GoalPlanView {
  const g = (goalViews.get(userId) ?? []).find((x) => x.goal.id === goalId);
  if (!g) throw new ApiError('Goal not found.', 404);
  const opt = g.bend?.options.find((o) => o.id === optionId);
  if (opt?.newTargetDate) g.goal.targetDate = opt.newTargetDate;
  g.bend = null;
  g.status = 'on_track';
  return structuredClone(g);
}

export function mockCloseGoal(userId: string, goalId: string, req: CloseGoalRequest): { ok: true } {
  const g = (goalViews.get(userId) ?? []).find((x) => x.goal.id === goalId);
  if (!g) throw new ApiError('Goal not found.', 404);
  if (req.action === 'close') g.goal.status = 'done';
  else {
    g.review = null;
    g.goal.targetDate = iso(addMonths(new Date(g.goal.targetDate ?? new Date()), req.action === 'extend' ? (req.months ?? 1) : 6));
    if (req.action === 'restart') { g.current = 0; g.pct = 0; g.status = 'not_started'; }
  }
  return { ok: true };
}
