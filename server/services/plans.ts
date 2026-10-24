// Goal plans: a short chat with Luca builds the plan (engine options, AI parses + frames), then tracking
// (progress, habit-based prediction, monthly check-ins, final review). The engine decides every number.
import type { AiText, StrategyView } from '../../shared/api.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type {
  CloseGoalRequest, GoalPlanView, GoalSummary, PlanBend, PlanCheckIn, PlanConstraints, PlanDraftMessage, PlanDraftResponse, PlanGoalDraft,
  PlanOption, PlanReality, PlanReview, PlanStep, ReplanOption, ReplanRequest, SurpriseBuffer,
} from '../../shared/plans.ts';
import type { Features, Goal, Strategy, StrategyTemplateId } from '../../shared/types.ts';
import {
  checkInNote, fallbackPlanTurn, framePlanReply, parsePlanTurn, reviewNote, type AiProvider, type PlanTurn, type PlanTurnInput,
} from '../ai/index.ts';
import {
  alreadySaved, computeFeatures, detectTrends, fullPlanMonths, goalProgress, monthlyCheckIn, planPhase, planReview, planSeries, planTarget,
  predictPlan, strategyProgress, buildPlanOptions, moneyInsights, planContext, CATEGORY_LABEL, formatCad,
} from '../engine/index.ts';
import { goalHorizonMonths, horizonYears } from '../engine/projection.ts';
import type { HandledSurprise, PlanPhaseInfo } from '../engine/index.ts';
import { loweredTarget, planSurprises, surpriseKey } from '../engine/index.ts';
import { addDays, addMonths, daysBetween, monthsBetween } from '../engine/dates.ts';
import type { EngineInput } from '../engine/types.ts';
import { monthYear } from '../engine/why.ts';
import { HttpError } from '../errors.ts';
import { nowIso } from '../lib.ts';
import {
  acceptPlan, applyBend, changeGoal, createDraft, getDraft, getPlanGoal, getReview, goalAvoidCategories, goalStrategies, listBends,
  listCheckIns, listPlanGoals, saveCheckIns, saveDraft, saveReview, type BendWrite, type NewPlanStrategy, type PlanDraftRecord,
  type PlanGoalRecord, type StrategyDates,
} from '../repo/plans.ts';
import { ai, loadEngineInput, withinBudget } from './context.ts';
import { checkNewMove, createMoveTx } from './moves.ts';

/** Each AI step (parse, frame, note) gets its own budget; on timeout the deterministic path answers. */
export const PLAN_BUDGET_MS = Number(process.env.WAYMARK_PLAN_BUDGET_MS ?? 12000);
/** 13 months so trend signals have 12 full months (same as GET /trends). */
const PLAN_HISTORY_MONTHS = 13;
const HISTORY_MESSAGES = 8;
const MAX_FOLLOW_UPS = 3;
const DEFAULT_PLAN_MONTHS = 12;
const SAVINGS_ONE_TIME: readonly StrategyTemplateId[] = ['move_idle_cash'];
/** "When do you need it by?" answers that mean no date. */
const NO_DEADLINE_RE = /\b(no rush|no deadline|no date|whenever|any ?time|no hurry|not sure( when)?|doesn't matter|don't know( when)?)\b/i;
const DATE_FOLLOW_UPS = ['In 6 months', 'In a year', 'No rush'];

interface PlanEnv {
  input: EngineInput;
  features: Features;
  signals: TrendSignal[];
}

function planEnv(userId: string): PlanEnv {
  const input = loadEngineInput(userId, PLAN_HISTORY_MONTHS);
  const features = computeFeatures(input);
  return { input, features, signals: detectTrends(input, features) };
}

function isComplete(goal: PlanGoalDraft): boolean {
  return (goal.targetAmount !== null && goal.targetAmount > 0) || goal.kind === 'emergency_fund' || goal.kind === 'pay_off_debt';
}

/** The goal when Luca knows enough to build options (an amount, or a kind with a natural target). */
function completeGoal(goal: PlanGoalDraft | null): PlanGoalDraft | null {
  return goal && isComplete(goal) ? goal : null;
}

function message(role: PlanDraftMessage['role'], text: string): PlanDraftMessage {
  return { role, text, createdAt: nowIso() };
}

/** "I want to buy a car in the next 5 months" → "Buy a car": the goal's name, without the ask or the timeframe. */
export function tidyGoalLabel(label: string): string {
  const out = label
    .replace(/^\s*(i\s*(want|need|would like|'d like|'m hoping|hope|plan)\s+to|i'm\s+(trying|planning|hoping)\s+to|help me( to)?|can you help me( to)?)\s+/i, '')
    .replace(/\s+(in|within|over)\s+(the\s+)?(next\s+)?(\d+|a|one|two|three|four|five|six|twelve)\s+(weeks?|months?|years?)\b.*$/i, '')
    .replace(/\s+(by|before|until|this|next)\s+(the\s+)?(end of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|spring|summer|fall|autumn|winter|year|month|christmas)\w*\b.*$/i, '')
    .replace(/\s+help me plan( it)?\s*$/i, '')
    .replace(/[\s,.!?]+$/, '')
    .trim();
  return out.length >= 3 ? out.charAt(0).toUpperCase() + out.slice(1) : label;
}

function stepOf(goal: PlanGoalDraft | null, constraints: PlanConstraints): Exclude<PlanStep, 'started'> {
  if (!goal) return 'goal';
  if (!isComplete(goal)) return 'amount';
  if (!(constraints.targetDate ?? goal.targetDate) && !constraints.noDeadline) return 'date';
  return 'pace';
}

const goalPortion = (o: PlanOption): number => Math.max(0, o.monthlyTotal - (o.surpriseBuffer?.monthly ?? 0));

/** The goal next to what is possible: what the date needs, what is free today, the fastest option. */
export function planReality(goal: PlanGoalDraft, constraints: PlanConstraints, options: PlanOption[], env: PlanEnv): PlanReality {
  const ctx = planContext(goal, constraints, env.input, env.features);
  const today = env.input.today;
  const monthly = options.filter((o) => !o.useSavings);
  const fastest = monthly.reduce<PlanOption | null>((best, o) => (!best || goalPortion(o) > goalPortion(best) ? o : best), null);
  const finishes = options.map((o) => o.finishDate).filter((d): d is string => d !== null).sort();
  const months = ctx.targetDate ? Math.max(1, Math.round(monthsBetween(today, ctx.targetDate))) : null;
  const neededMonthly = months !== null && ctx.remaining !== null && !ctx.isDebt ? Math.ceil(ctx.remaining / months) : null;
  let reachableByDate: number | null = null;
  if (months !== null && fastest && ctx.target !== null && !ctx.isDebt) {
    const points = fastest.projection.withPlan.filter((p) => p.month <= months);
    reachableByDate = Math.max(0, Math.round(points[points.length - 1]?.value ?? 0));
  }
  return {
    target: ctx.target, targetDate: ctx.targetDate, neededMonthly, freeNow: Math.round(ctx.leftOver),
    fastestMonthly: fastest ? Math.round(goalPortion(fastest)) : 0, fastestFinish: finishes[0] ?? null,
    reachableByDate, meetsDate: ctx.targetDate ? options.some((o) => o.meetsTargetDate === true) : null,
  };
}

/** The 'pace' step reply: the goal next to what's possible, then the question (≤ 2 sentences). */
function paceReply(goal: PlanGoalDraft, r: PlanReality, lead: string): ReplyPlan {
  const facts: Record<string, number | string | boolean> = { step: 'pace', goal: goal.label, freeNowPerMonth: r.freeNow };
  if (r.target !== null) facts.target = r.target;
  if (r.targetDate) facts.targetDate = monthYear(r.targetDate);
  if (r.neededMonthly !== null) facts.neededPerMonth = r.neededMonthly;
  if (r.meetsDate !== null) facts.meetsTargetDate = r.meetsDate;
  if (r.fastestFinish) facts.fastestFinish = monthYear(r.fastestFinish);
  else facts.reachesGoal = false;
  if (r.reachableByDate !== null && r.meetsDate === false) facts.reachableByDate = r.reachableByDate;
  const free = r.freeNow > 0 ? `you have about ${formatCad(r.freeNow)} a month free` : r.freeNow < 0 ? `you're ${formatCad(-r.freeNow)} a month short right now` : 'nothing is left over each month right now';
  let first: string;
  if (r.neededMonthly !== null && r.targetDate && r.target !== null && r.meetsDate === false) {
    first = `${formatCad(r.target)} by ${monthYear(r.targetDate)} needs ${formatCad(r.neededMonthly)} a month, and ${free}.`;
  } else if (r.meetsDate === true && r.targetDate) {
    first = `Good news: ${goal.label.toLowerCase()} by ${monthYear(r.targetDate)} fits.`;
  } else if (r.fastestFinish) {
    first = `At the fastest pace you'd get there by ${monthYear(r.fastestFinish)}.`;
  } else {
    first = `This one takes a while: ${free}.`;
  }
  return { fallback: `${lead}${first} How fast do you want to go?`.replace(/\s+/g, ' ').trim(), facts };
}

// ---------------------------------------------------------------------------
// Reply + follow-ups (deterministic; the AI may only reword the reply)
// ---------------------------------------------------------------------------

function recommendedOf(options: PlanOption[]): PlanOption | null {
  return options.find((o) => o.recommended) ?? options[0] ?? null;
}

interface Beyond {
  clause: string;   // after "but": "it won't get there by Oct 2030" / "it takes over 3 years"
  fact: string;     // the reply fact `finish`: "after Oct 2030" / "over 3 years"
}

/**
 * How an option with no finish (not reached within the goal horizon) is worded. The horizon follows the
 * goal's date (goalHorizonMonths: max(36, months to the date + 3), capped at 60), so no finish means after
 * the date whenever the date is inside the horizon; without a date (or past the 60-month cap) it is
 * "over N years" for the horizon (Oct 24, 2026 fix: a 4-year goal was worded "over 3 years").
 */
function beyondHorizon(today: string, targetDate: string | null): Beyond {
  const horizon = goalHorizonMonths(today, targetDate);
  if (targetDate && monthsBetween(today, targetDate) < horizon) {
    return { clause: `it won't get there by ${monthYear(targetDate)}`, fact: `after ${monthYear(targetDate)}` };
  }
  const years = `over ${horizonYears(horizon)} years`;
  return { clause: `it takes ${years}`, fact: years };
}

function optionLine(o: PlanOption, target: number | null, beyond: Beyond): string {
  const toward = target !== null ? `to ${formatCad(target)}` : 'there';
  if (o.useSavings) {
    const step = o.components[0]?.steps[0]?.title ?? `Move ${formatCad(o.useSavings.amount)}`;
    return `You already have this beyond your safety cushion: ${step.charAt(0).toLowerCase()}${step.slice(1)} and it's covered.`;
  }
  const one = o.phaseOne;
  if (one && !one.closesGap) {
    return `${o.label} frees ${formatCad(one.freesPerMonth)}/mo, but your gap is ${formatCad(one.shortfall)}/mo, so nothing reaches the goal yet.`;
  }
  if (one && o.monthlyTotal > 0) {
    const step1 = `Step 1: ${o.label} frees ${formatCad(one.freesPerMonth)}/mo to close your ${formatCad(one.shortfall)}/mo gap.`;
    const finish = o.finishDate ? `, getting you ${toward} by ${monthYear(o.finishDate)}` : `, but ${beyond.clause}`;
    return `${step1} Step 2: ${formatCad(o.monthlyTotal)}/mo goes toward it${finish}.`;
  }
  if (o.monthlyTotal <= 0) {
    const freed = o.components.filter((c) => c.template === 'category_cap').reduce((s, c) => s + c.monthlyAmount, 0);
    return `${o.label} frees ${formatCad(freed)}/mo, but spending would still be above income, so nothing reaches the goal yet.`;
  }
  if (!o.finishDate) return `${o.label} puts ${formatCad(o.monthlyTotal)}/mo toward it, but ${beyond.clause}.`;
  const late = o.meetsTargetDate === false ? " That's after your date, the closest that still fits." : '';
  return `${o.label} gets you ${toward} by ${monthYear(o.finishDate)} at ${formatCad(o.monthlyTotal)}/mo.${late}`;
}

interface ReplyPlan {
  fallback: string;
  facts: Record<string, number | string | boolean>;
}

function replyPlan(
  goal: PlanGoalDraft | null, constraints: PlanConstraints, options: PlanOption[], turn: PlanTurn, accepted: PlanOption | null,
  target: number | null, today: string,
): ReplyPlan {
  const facts: Record<string, number | string | boolean> = { intent: turn.intent, optionCount: options.length };
  if (!goal) return { fallback: 'What are you saving or paying off for, and roughly how much?', facts: { ...facts, needs: 'goal and amount' } };
  facts.goal = goal.label;
  if (!isComplete(goal)) return { fallback: 'Roughly how much do you need for it?', facts: { ...facts, needs: 'amount' } };
  if (target !== null) facts.target = target;
  if (constraints.avoidCategories.length > 0) facts.leftAlone = constraints.avoidCategories.map((c) => CATEGORY_LABEL[c]).join(', ');
  if (constraints.maxMonthly !== null) facts.maxMonthly = constraints.maxMonthly;
  if (constraints.noCuts) facts.noCuts = true;
  const targetDate = constraints.targetDate ?? goal.targetDate;
  if (targetDate) facts.targetDate = monthYear(targetDate);
  const beyond = beyondHorizon(today, targetDate);
  if (options.length === 0) {
    return {
      fallback: "Nothing is left over right now and there's no flexible spending to trim, so no plan fits yet.",
      facts: { ...facts, noOptions: true },
    };
  }
  const pick = accepted ?? recommendedOf(options);
  if (!pick) return { fallback: 'Here are a few ways to get there.', facts };
  const freed = pick.components.filter((c) => c.template === 'category_cap').reduce((sum, c) => sum + c.monthlyAmount, 0);
  Object.assign(facts, {
    option: pick.label, towardGoalPerMonth: pick.monthlyTotal,
    finish: pick.finishDate ? monthYear(pick.finishDate) : pick.monthlyTotal > 0 ? beyond.fact : 'not while spending is above income',
    meetsTargetDate: pick.meetsTargetDate ?? 'no date', fit: pick.fit.verdict, reachesGoal: pick.finishDate !== null,
  });
  if (freed > 0) facts.capsFreePerMonth = freed;
  if (pick.useSavings) Object.assign(facts, { useSavings: true, moveAmount: pick.useSavings.amount });
  Object.assign(facts, pick.phaseOne
    ? { twoPhase: true, shortfall: pick.phaseOne.shortfall, freesPerMonth: pick.phaseOne.freesPerMonth, step2Monthly: pick.phaseOne.step2Monthly, phase: 'free_up' }
    : { twoPhase: false, phase: 'saving' });
  if (accepted) {
    facts.started = true;
    const line = optionLine(accepted, target, beyond).replace(`${accepted.label} gets you`, "You'll get").replace(`Step 1: ${accepted.label} frees`, 'Step 1 frees');
    return { fallback: `Started ${accepted.label}. ${line}`, facts };
  }
  const avoided = constraints.avoidCategories[0];
  const lead = turn.intent === 'adjust' && avoided ? `I left ${CATEGORY_LABEL[avoided]} alone. ` : '';
  return { fallback: `${lead}${optionLine(pick, target, beyond)}`.replace(/\s+/g, ' ').trim(), facts };
}

function followUpsFor(goal: PlanGoalDraft | null, constraints: PlanConstraints, options: PlanOption[]): string[] {
  if (!goal) return ['Save $1,000 for emergencies', 'Pay off my credit card', 'Save $3,000 for a trip'];
  if (!isComplete(goal)) return ['About $1,000', 'About $3,000', 'About $5,000'];
  if (options.length === 0) return ['I can cut a little', 'Change the goal'];
  const rec = recommendedOf(options);
  const out: string[] = [];
  if (rec) out.push(`Let's do ${rec.label}`);
  const capped = options.flatMap((o) => o.components).find((c) => c.category !== null && !constraints.avoidCategories.includes(c.category));
  if (capped?.category) out.push(`I don't want to cut ${CATEGORY_LABEL[capped.category]}`);
  const index = rec ? options.indexOf(rec) : -1;
  if (index > 0) out.push('Make it slower');
  else if (index >= 0 && index < options.length - 1) out.push('Make it faster');
  if (constraints.maxMonthly === null && rec && rec.monthlyTotal >= 50) out.push(`No more than ${formatCad(Math.floor((rec.monthlyTotal * 0.7) / 10) * 10)} a month`);
  return out.slice(0, MAX_FOLLOW_UPS);
}

// ---------------------------------------------------------------------------
// Draft turn
// ---------------------------------------------------------------------------

function draftFor(userId: string, draftId: string | null): PlanDraftRecord {
  if (!draftId) return createDraft(userId);
  const draft = getDraft(userId, draftId);
  if (!draft) throw new HttpError(404, 'Plan draft not found');
  if (draft.status !== 'open') throw new HttpError(409, 'This plan was already started');
  return draft;
}

function pickOption(options: PlanOption[], label: PlanOption['label'] | null): PlanOption | null {
  return (label ? options.find((o) => o.label === label) : null) ?? recommendedOf(options);
}

/** Chips for the 'pace' step: a later date or a smaller amount when the date is out of reach, then one constraint. */
function paceFollowUps(constraints: PlanConstraints, options: PlanOption[], r: PlanReality, today: string): string[] {
  const out: string[] = [];
  if (r.meetsDate === false && r.targetDate) {
    out.push(`By ${monthYear(addMonths(r.targetDate > today ? r.targetDate : today, 6))}`);
    if (r.reachableByDate !== null && r.reachableByDate >= 100) out.push(`Make it ${formatCad(Math.floor(r.reachableByDate / 100) * 100)}`);
  }
  const capped = options.flatMap((o) => [...o.components, ...(o.phaseOne?.components ?? [])])
    .find((c) => c.category !== null && !constraints.avoidCategories.includes(c.category));
  if (capped?.category) out.push(`I don't want to cut ${CATEGORY_LABEL[capped.category]}`);
  return out.slice(0, MAX_FOLLOW_UPS);
}

export async function draftTurn(userId: string, text: string, draftId: string | null, provider: AiProvider = ai): Promise<PlanDraftResponse> {
  const env = planEnv(userId);
  const draft = draftFor(userId, draftId);
  const userMessage = message('user', text.trim());
  const turnInput: Omit<PlanTurnInput, 'signal'> = {
    message: userMessage.text,
    history: draft.messages.slice(-HISTORY_MESSAGES).map((m) => ({ role: m.role, text: m.text })),
    current: { goal: draft.goal, constraints: draft.constraints },
    today: env.input.today,
    monthlyTakeHome: env.input.profile.monthlyTakeHome,
  };
  const turn = await withinBudget<PlanTurn>(
    (signal) => parsePlanTurn(provider, { ...turnInput, signal }), fallbackPlanTurn(turnInput), PLAN_BUDGET_MS,
  );
  const goal = turn.goal ? { ...turn.goal, label: tidyGoalLabel(turn.goal.label) } : null;
  // The parser doesn't know "No rush"; it is kept on the draft until a date is given.
  const constraints: PlanConstraints = { ...turn.constraints, noDeadline: (draft.constraints.noDeadline ?? false) || NO_DEADLINE_RE.test(userMessage.text) };
  const pace = turn.intent === 'adjust' ? turn.pace : null;
  const ready = completeGoal(goal);
  const asked = stepOf(goal, constraints);
  const options = ready && asked === 'pace' ? buildPlanOptions(ready, constraints, env.input, env.features, env.signals, env.input.today, pace) : [];
  const target = ready ? planTarget(ready, env.input, env.features) : null;
  const accepted = turn.intent === 'accept' && ready && options.length > 0 ? pickOption(options, turn.acceptLabel) : null;
  const reality = ready && options.length > 0 ? planReality(ready, constraints, options, env) : null;
  const insights = ready && asked === 'pace' ? moneyInsights(env.input, env.features, env.signals, constraints) : [];

  let reply: AiText;
  let followUps: string[];
  if (asked === 'date' && goal) {
    // A fixed question: no AI call.
    reply = { text: 'When do you need it by?', source: 'fallback' };
    followUps = DATE_FOLLOW_UPS;
  } else if (asked !== 'pace' || !reality || !ready || accepted) {
    const plan = replyPlan(goal, constraints, options, turn, accepted, target, env.input.today);
    reply = asked !== 'pace'
      ? { text: plan.fallback, source: 'fallback' }  // "what for?" / "how much?": fixed questions, no AI call
      : await withinBudget<AiText>(
        (signal) => framePlanReply(provider, { nudgeStyle: env.input.profile.nudgeStyle, facts: plan.facts, fallback: plan.fallback, signal }),
        { text: plan.fallback, source: 'fallback' }, PLAN_BUDGET_MS,
      );
    followUps = accepted ? ['Show my plan'] : followUpsFor(goal, constraints, options);
  } else {
    const avoided = turn.intent === 'adjust' ? constraints.avoidCategories.find((c) => !draft.constraints.avoidCategories.includes(c)) : undefined;
    const plan = paceReply(ready, reality, avoided ? `I left ${CATEGORY_LABEL[avoided]} alone. ` : '');
    reply = await withinBudget<AiText>(
      (signal) => framePlanReply(provider, { nudgeStyle: env.input.profile.nudgeStyle, facts: plan.facts, fallback: plan.fallback, signal }),
      { text: plan.fallback, source: 'fallback' }, PLAN_BUDGET_MS,
    );
    followUps = paceFollowUps(constraints, options, reality, env.input.today);
  }

  const messages = [...draft.messages, userMessage, message('scout', reply.text)];
  saveDraft(draft.id, { goal, constraints, options, messages });
  const acceptedGoal = accepted && ready
    ? acceptOption(userId, { ...draft, goal, constraints, options, messages }, accepted, env)
    : null;
  return {
    draftId: draft.id, goal, constraints, step: acceptedGoal ? 'started' : asked, options, reality, insights, reply,
    acceptedGoalId: acceptedGoal?.id ?? null,
    followUps,
    messages,
  };
}

// ---------------------------------------------------------------------------
// Accept
// ---------------------------------------------------------------------------

/** Strategy length: to the finish (else the date), at most the goal horizon (36–60 months, follows the date). */
function planMonths(option: PlanOption, targetDate: string | null, today: string): number {
  const end = option.finishDate ?? targetDate;
  const months = end ? Math.ceil(monthsBetween(today, end) - 1e-9) : DEFAULT_PLAN_MONTHS;
  return Math.min(goalHorizonMonths(today, targetDate), Math.max(1, months));
}

function strategiesFor(option: PlanOption, remaining: number | null, months: number, today: string): NewPlanStrategy[] {
  return option.components.map((c) => {
    const oneTime = SAVINGS_ONE_TIME.includes(c.template);
    const isCap = c.template === 'category_cap';
    const savingsTarget = c.template === 'debt_avalanche' || isCap ? null
      : Math.min(remaining ?? Number.POSITIVE_INFINITY, oneTime ? c.monthlyAmount : c.monthlyAmount * months);
    return {
      source: 'intent', template: c.template, title: c.title, category: c.category,
      monthlyAmount: isCap ? (c.capAmount ?? c.monthlyAmount) : c.monthlyAmount,
      targetAmount: savingsTarget !== null && Number.isFinite(savingsTarget) ? savingsTarget : null,
      startDate: today, endDate: addMonths(today, oneTime ? 1 : months), status: 'active', closeReason: null, pulseId: null,
    };
  });
}

function acceptOption(userId: string, draft: PlanDraftRecord, option: PlanOption, env: PlanEnv): Goal {
  const goal = completeGoal(draft.goal);
  if (!goal) throw new HttpError(409, 'The goal needs an amount first');
  const today = env.input.today;
  const target = planTarget(goal, env.input, env.features);
  const startAmount = alreadySaved(goal.kind, env.input, env.features);
  const targetDate = draft.constraints.targetDate ?? goal.targetDate;
  const months = planMonths(option, targetDate, today);
  const remaining = target !== null ? Math.max(0, target - startAmount) : null;
  // "Use savings now": a PLANNED one-time move (validated first), written in the same DB transaction.
  // The goal completes when the move is marked done (planTracking counts linked done moves).
  const useSavings = option.useSavings;
  if (useSavings) checkNewMove(userId, useSavings);
  // The surprise buffer lives inside monthlyTotal: the goal's plan pace is the goal portion (see goalPlans.ts).
  const bufferMonthly = option.surpriseBuffer?.monthly ?? null;
  const created = acceptPlan(userId, draft.id, {
    kind: goal.kind, label: goal.label, targetAmount: target, targetDate,
    sourceText: draft.messages.find((m) => m.role === 'user')?.text ?? null, startAmount,
    planMonthly: Math.max(0, option.monthlyTotal - (bufferMonthly ?? 0)), bufferMonthly,
  }, strategiesFor(option, remaining, months, today), {
    optionId: option.id, label: option.label, monthlyTotal: option.monthlyTotal, templates: option.components.map((c) => c.template),
    bufferMonthly,
  }, useSavings ? (tx, strategies) => {
    createMoveTx(tx, userId, {
      fromAccountId: useSavings.fromAccountId, toAccountId: useSavings.toAccountId, amount: useSavings.amount, date: today,
      repeat: null, source: 'plan', suggestionId: null,
      strategyId: strategies.find((s) => s.template === 'move_idle_cash')?.id ?? null, note: goal.label,
    }, env.input.accounts);
  } : null);
  return created.goal;
}

export async function acceptDraft(userId: string, draftId: string, optionId: string, provider: AiProvider = ai): Promise<GoalPlanView> {
  const draft = getDraft(userId, draftId);
  if (!draft) throw new HttpError(404, 'Plan draft not found');
  if (draft.status === 'accepted' && draft.goalId) return goalPlan(userId, draft.goalId, provider); // idempotent
  if (draft.status !== 'open') throw new HttpError(409, 'This plan draft is closed');
  const option = draft.options.find((o) => o.id === optionId);
  if (!option) throw new HttpError(404, 'Option not found');
  const goal = acceptOption(userId, draft, option, planEnv(userId));
  return goalPlan(userId, goal.id, provider);
}

// ---------------------------------------------------------------------------
// Tracking view
// ---------------------------------------------------------------------------

function requireGoal(userId: string, goalId: string): PlanGoalRecord {
  const record = getPlanGoal(userId, goalId);
  if (!record) throw new HttpError(404, 'Goal not found');
  return record;
}

function factsFromWhy(c: { why: PlanCheckIn['why'] }, extra: Record<string, number | string | boolean>): Record<string, number | string | boolean> {
  const facts: Record<string, number | string | boolean> = { ...extra, because: c.why.because };
  for (const row of [...c.why.now, ...c.why.expected]) facts[row.label] = row.value;
  return facts;
}

/**
 * Deterministic check-in note: the month's number + ONE next step. Never repeats why.because (the UI
 * shows that line right above the note).
 */
export function fallbackCheckInNote(c: PlanCheckIn): string {
  const first = c.why.now[0];
  const plan = c.why.now.find((r) => r.label === 'Plan');
  const gapStart = c.why.now.find((r) => r.label === 'Gap at start');
  if (first && gapStart) {
    // Step 1 (free up) check-in: about the gap and the caps, not goal savings.
    const closed = first.value === 'Closed';
    const lead = closed ? `${first.label}: closed.` : `${first.label}: ${first.value}, from ${gapStart.value} at the start.`;
    const next = closed ? 'Next: start the Step 2 transfer.'
      : c.suggestAdjust ? 'A slightly lower cap could close the gap sooner.' : 'Keep the caps going next month.';
    return `${lead} ${next}`;
  }
  const lead = first && plan ? `${first.label}: ${first.value} against ${plan.value} planned.` : first ? `${first.label}: ${first.value}.` : 'This month is in.';
  // A handled surprise (the plan was bent for it): neutral, nothing to fix.
  if (c.why.now.some((r) => r.label === 'Surprise handled')) return `${lead} The re-plan already absorbed the surprise; same again next month.`;
  const next = c.suggestAdjust ? 'A smaller monthly amount or a later date could fit better.'
    : c.status === 'behind' ? 'A small top-up next month would catch up.'
      : c.status === 'ahead' ? 'Keep the same amount going next month.' : 'Same again next month keeps you on track.';
  return `${lead} ${next}`;
}

const REVIEW_NEXT: Record<PlanReview['outcome'], string> = {
  reached: 'Next: point the same monthly amount at your next goal.',
  reached_late: 'Next: point the same monthly amount at your next goal.',
  missed: 'Next: extend the date or aim for a smaller amount.',
  stopped: 'Next: restart it when the timing feels right.',
};

/** Deterministic review note: outcome + biggest contributor + one next step. Never repeats why.because. */
export function fallbackReviewNote(r: PlanReview): string {
  const months = `${r.months} month${r.months === 1 ? '' : 's'}`;
  const head = r.outcome === 'reached' || r.outcome === 'reached_late'
    ? `You reached ${formatCad(r.target ?? r.finalAmount)} in ${months}.`
    : `You put ${formatCad(r.finalAmount)} toward this over ${months}.`;
  const top = [...r.contributions].sort((a, b) => b.amount - a.amount)[0];
  const lead = top && top.amount > 0 ? ` Biggest share: ${top.title} (${formatCad(top.amount)}).` : '';
  return `${head}${lead} ${REVIEW_NEXT[r.outcome]}`;
}

/** Check-ins for every full month since the plan (re)started that isn't stored yet; ≤ 1 new AI note per request. */
async function syncCheckIns(
  record: PlanGoalRecord, strategies: Strategy[], env: PlanEnv, startPlan: string, phase: PlanPhaseInfo, provider: AiProvider,
  handled: HandledSurprise[] = [],
): Promise<PlanCheckIn[]> {
  const goal = record.goal;
  const existing = listCheckIns(goal.id);
  if (goal.status !== 'active') return existing;
  const have = new Set(existing.map((c) => c.month));
  const missing = fullPlanMonths(startPlan, env.input.today).filter((m) => !have.has(m));
  if (missing.length === 0) return existing;
  const built = missing.map((month) => monthlyCheckIn(goal, strategies, month, env.input, env.features, env.signals, record.basis, handled));
  const newest = built[built.length - 1] as PlanCheckIn;
  const withNotes: PlanCheckIn[] = built.map((c) => ({ ...c, note: { text: fallbackCheckInNote(c), source: 'fallback' as const } }));
  const fallback = fallbackCheckInNote(newest);
  const note = await withinBudget<AiText>(
    (signal) => checkInNote(provider, {
      nudgeStyle: env.input.profile.nudgeStyle,
      facts: factsFromWhy(newest, { month: monthYear(`${newest.month}-01`), status: newest.status, suggestAdjust: newest.suggestAdjust, ...phase.facts }),
      fallback, signal,
    }),
    { text: fallback, source: 'fallback' }, PLAN_BUDGET_MS,
  );
  withNotes[withNotes.length - 1] = { ...newest, note };
  saveCheckIns(goal.id, withNotes);
  return listCheckIns(goal.id);
}

async function reviewFor(record: PlanGoalRecord, strategies: Strategy[], env: PlanEnv, provider: AiProvider): Promise<PlanReview | null> {
  const stored = getReview(record.goal.id);
  if (stored) return stored;
  const review = planReview(record.goal, strategies, env.input, env.features, env.input.today, record.basis);
  if (!review) return null;
  const fallback = fallbackReviewNote(review);
  const note = await withinBudget<AiText>(
    (signal) => reviewNote(provider, {
      nudgeStyle: env.input.profile.nudgeStyle,
      facts: factsFromWhy(review, { outcome: review.outcome, finalAmount: review.finalAmount, months: review.months }),
      fallback, signal,
    }),
    { text: fallback, source: 'fallback' }, PLAN_BUDGET_MS,
  );
  const withNote = { ...review, note };
  saveReview(record.goal.id, withNote);
  return getReview(record.goal.id) ?? withNote;
}

function strategyViews(strategies: Strategy[], env: PlanEnv): StrategyView[] {
  return strategies.map((strategy) => ({ strategy, progress: strategyProgress(strategy, env.input, env.features) }));
}

export async function goalPlan(userId: string, goalId: string, provider: AiProvider = ai): Promise<GoalPlanView> {
  const env = planEnv(userId);
  const record = requireGoal(userId, goalId);
  const strategies = goalStrategies(goalId);
  const { goal, basis } = record;
  const today = env.input.today;
  const progress = goalProgress(goal, strategies, env.input, env.features, basis);
  const phase = planPhase(goal, strategies, env.input, env.features, basis);
  const handled = listBends(goalId);
  const bent = planSurprises(goal, strategies, env.input, env.features, env.signals, today, basis, handled, goalAvoidCategories(goalId));
  const checkIns = await syncCheckIns(record, strategies, env, progress.planStart, phase, provider, handled);
  const review = await reviewFor(record, strategies, env, provider);
  return {
    buffer: bent.buffer,
    surprises: bent.surprises,
    bend: bent.bend,
    goal,
    phase: phase.phase,
    phaseOne: phase.phaseOne,
    strategies: strategyViews(strategies, env),
    current: progress.current,
    target: progress.target,
    pct: progress.pct,
    status: progress.status,
    prediction: predictPlan(goal, strategies, env.input, env.features, env.signals, today, basis),
    series: planSeries(goal, strategies, env.input, env.features, today, basis),
    checkIns,
    review,
  };
}

export function listGoals(userId: string): GoalSummary[] {
  const env = planEnv(userId);
  return listPlanGoals(userId).map(({ goal, basis }) => {
    const strategies = goalStrategies(goal.id);
    const progress = goalProgress(goal, strategies, env.input, env.features, basis);
    const prediction = predictPlan(goal, strategies, env.input, env.features, env.signals, env.input.today, basis);
    return {
      goal, current: progress.current, target: progress.target, pct: progress.pct, status: progress.status,
      likelyDate: prediction.likelyDate,
    };
  });
}

// ---------------------------------------------------------------------------
// Close / extend / restart
// ---------------------------------------------------------------------------

function later(a: string, b: string): string {
  return a > b ? a : b;
}

function redate(strategies: Strategy[], today: string, action: 'extend' | 'restart', months: number): StrategyDates[] {
  return strategies.filter((s) => s.status !== 'abandoned').map((s) => {
    if (action === 'extend') return { id: s.id, startDate: s.startDate, endDate: addMonths(later(s.endDate, today), months) };
    const duration = Math.max(1, Math.round(monthsBetween(s.startDate, s.endDate)));
    return { id: s.id, startDate: today, endDate: addMonths(today, duration) };
  });
}

export async function closeGoal(userId: string, goalId: string, req: CloseGoalRequest, provider: AiProvider = ai): Promise<GoalPlanView> {
  const record = requireGoal(userId, goalId);
  const goal = record.goal;
  const today = loadEngineInput(userId).today;
  const strategies = goalStrategies(goalId);
  if (req.action === 'close') {
    if (goal.status !== 'active') throw new HttpError(409, 'This goal is already closed');
    changeGoal(userId, goalId, { action: 'close' }, {});
    return goalPlan(userId, goalId, provider);
  }
  const otherActive = listPlanGoals(userId).some((g) => g.goal.id !== goalId && g.goal.status === 'active');
  if (goal.status !== 'active' && otherActive) throw new HttpError(409, 'Another goal is active; close it first');
  const months = req.months ?? 1;
  if (req.action === 'extend') {
    const targetDate = goal.targetDate ? addMonths(later(goal.targetDate, today), months) : null;
    changeGoal(userId, goalId, { action: 'extend', targetDate, strategies: redate(strategies, today, 'extend', months) }, { months });
  } else {
    const dates = redate(strategies, today, 'restart', months);
    const longest = dates.reduce((end, s) => later(end, s.endDate), today);
    const targetDate = goal.targetDate && goal.targetDate < today ? longest : goal.targetDate;
    changeGoal(userId, goalId, { action: 'restart', targetDate, strategies: dates }, {});
  }
  return goalPlan(userId, goalId, provider);
}

// ---------------------------------------------------------------------------
// Re-plan after a surprise ("plans that bend, not break")
// ---------------------------------------------------------------------------

/** Templates whose monthly amount is the money the user moves toward the goal (raise_monthly adds to the first). */
const MAIN_SAVINGS_TEMPLATES: readonly StrategyTemplateId[] = ['fhsa_contribution', 'auto_transfer_payday', 'debt_avalanche', 'starter_buffer'];

function liveStrategies(strategies: Strategy[]): Strategy[] {
  return strategies.filter((s) => s.status === 'active' || s.status === 'paused');
}

/** The DB writes for one chosen option (pure; applied in one transaction by repo.applyBend). */
function bendWrite(
  record: PlanGoalRecord, strategies: Strategy[], bend: PlanBend, option: ReplanOption, buffer: SurpriseBuffer | null, today: string,
): BendWrite {
  const goal = record.goal;
  const live = liveStrategies(strategies);
  const covered = option.kind === 'use_buffer' ? Math.min(bend.surprise.amount, Math.max(0, buffer?.balance ?? 0)) : 0;
  const write: BendWrite = {
    surpriseKey: surpriseKey(bend.surprise), surprise: bend.surprise, option, covered,
    goal: {}, strategyEnds: [], strategyAmounts: [], newStrategy: null,
    event: {
      optionId: option.id, kind: option.kind, surprise: bend.surprise.label, amount: bend.surprise.amount, covered,
      shortfall: bend.impact.shortfall, daysLate: bend.impact.daysLate, newTargetDate: option.newTargetDate,
      newMonthly: option.newMonthly, category: option.category, capAmount: option.capAmount, months: option.months,
    },
  };
  // A later date (push_date, or a buffer that covers only part): the goal date and the strategies' end dates move.
  const pushDays = option.kind === 'push_date'
    ? (bend.impact.daysLate ?? 0)
    : goal.targetDate && option.newTargetDate && option.newTargetDate > goal.targetDate ? daysBetween(goal.targetDate, option.newTargetDate) : 0;
  if (pushDays > 0) {
    if (goal.targetDate) write.goal.targetDate = addDays(goal.targetDate, pushDays);
    write.strategyEnds = live.map((s) => ({ id: s.id, endDate: addDays(s.endDate, pushDays) }));
  }
  if (option.kind === 'trim_category' && option.category && option.capAmount !== null && option.months) {
    const end = addMonths(today, option.months);
    const existing = live.find((s) => s.template === 'category_cap' && s.category === option.category);
    if (existing) {
      write.strategyAmounts.push({
        id: existing.id, monthlyAmount: Math.min(existing.monthlyAmount, option.capAmount), endDate: existing.endDate > end ? existing.endDate : end,
      });
    } else {
      write.newStrategy = {
        source: 'intent', template: 'category_cap', title: `Cap ${CATEGORY_LABEL[option.category]} at ${formatCad(option.capAmount)}/month`,
        category: option.category, monthlyAmount: option.capAmount, targetAmount: null, startDate: today, endDate: end,
        status: 'active', closeReason: null, pulseId: null,
      };
    }
  }
  if (option.kind === 'raise_monthly' && option.newMonthly !== null) {
    const before = record.basis?.plannedMonthly ?? 0;
    const extra = Math.max(0, option.newMonthly - before);
    write.goal.planMonthly = option.newMonthly;
    const main = live.find((s) => MAIN_SAVINGS_TEMPLATES.includes(s.template));
    if (main && extra > 0) {
      const amount = main.monthlyAmount + extra;
      // Keep the title's amount in step ("Put $440/month in your FHSA" → "$455").
      const title = main.title.replace(formatCad(main.monthlyAmount), formatCad(amount));
      write.strategyAmounts.push({ id: main.id, monthlyAmount: amount, title });
    }
  }
  if (option.kind === 'lower_target' && goal.targetAmount !== null) {
    write.goal.targetAmount = loweredTarget(goal.targetAmount, bend.impact.shortfall);
  }
  return write;
}

/** Applies one re-plan option for the open bend; 409 when there is none (or it was just handled), 404 for an unknown option. */
export async function replanGoal(userId: string, goalId: string, req: ReplanRequest, provider: AiProvider = ai): Promise<GoalPlanView> {
  const record = requireGoal(userId, goalId);
  if (record.goal.status !== 'active') throw new HttpError(409, 'This goal is closed');
  const env = planEnv(userId);
  const strategies = goalStrategies(goalId);
  const today = env.input.today;
  const view = planSurprises(record.goal, strategies, env.input, env.features, env.signals, today, record.basis, listBends(goalId), goalAvoidCategories(goalId));
  const bend = view.bend;
  if (!bend) throw new HttpError(409, 'No surprise to re-plan for');
  const option = bend.options.find((o) => o.id === req.optionId);
  if (!option) throw new HttpError(404, 'Option not found');
  if (!applyBend(userId, goalId, bendWrite(record, strategies, bend, option, view.buffer, today))) {
    throw new HttpError(409, 'This surprise was already handled');
  }
  return goalPlan(userId, goalId, provider);
}
