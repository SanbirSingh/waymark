// Goal plans: parse what the user says in the plan chat (goal + constraints), and word the plan notes.
// The engine builds options, predictions and check-ins; nothing here decides a number to show.
import { z } from 'zod';
import type { AiText } from '../../../shared/api.ts';
import { CATEGORY_KEYS } from '../../../shared/categories.ts';
import type { TxCategory } from '../../../shared/categories.ts';
import type { PlanConstraints, PlanGoalDraft, PlanOption } from '../../../shared/plans.ts';
import type { GoalKind, NudgeStyle, StrategyTemplateId } from '../../../shared/types.ts';
import { guardText } from '../guard.ts';
import type { AiProvider } from '../provider.ts';
import { factsBlock, system, toneLine, wrapUser } from '../prompts.ts';
import { generateText } from './common.ts';
import { GOAL_KINDS, KIND_RULES, findTimeframes, makeLabel, userAmounts } from './parseGoal.ts';
import type { Timeframe } from './parseGoal.ts';
import { PERSONA_SLIP, stripVisualReferences } from './scoutFrame.ts';
import { STRATEGY_TEMPLATES, findCategories, looksLikeInjection } from './scoutRoute.ts';
import { firstAmount, numberInText } from './userNumbers.ts';

export interface PlanTurnInput {
  message: string;
  /** ≤ 8 messages, oldest first. */
  history: { role: 'user' | 'scout'; text: string }[];
  current: { goal: PlanGoalDraft | null; constraints: PlanConstraints };
  today: string;
  monthlyTakeHome: number;
  signal?: AbortSignal;
}

export type PlanPace = 'slower' | 'faster';
export type PlanIntent = 'set_goal' | 'adjust' | 'accept' | 'question' | 'unclear';

export interface PlanTurn {
  intent: PlanIntent;
  /** Merged with current.goal: only fields the user changed are overwritten. */
  goal: PlanGoalDraft | null;
  /** Merged with current.constraints. */
  constraints: PlanConstraints;
  /** "let's do the balanced one" → 'Balanced'; null with intent 'accept' = the recommended option. */
  acceptLabel: PlanOption['label'] | null;
  /** "make it slower/faster" (intent 'adjust'). */
  pace: PlanPace | null;
  source: 'ai' | 'fallback' | 'cache';
}

export const PLAN_LABELS = ['Steady', 'Balanced', 'Faster', 'Slower', 'Custom'] as const satisfies readonly PlanOption['label'][];

// ---------------- deterministic reading of one message ----------------
interface MessageReading {
  kind: GoalKind | null;
  label: string | null;
  targetAmount: number | null;          // a goal-size amount the user wrote (never a monthly one)
  timeframe: Timeframe | null;
  maxMonthly: number | null;
  avoidAdd: TxCategory[];
  avoidRemove: TxCategory[];
  noCuts: boolean | null;
  prefer: StrategyTemplateId[];
  pace: PlanPace | null;
  accept: boolean;
  acceptLabel: PlanOption['label'] | null;
  question: boolean;
  newGoal: boolean;                     // explicit "new goal / instead / I want to ..." wording
}

const normalize = (s: string): string => s.replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
const clausesOf = (text: string): string[] =>
  text.split(/(?:[;!?]|\.(?!\d)|,(?!\d{3}\b))+|\s+(?:but|though|although|however|plus)\s+/i).map((c) => c.trim()).filter((c) => c.length > 0);

const MONTHLY_RE = /\b(a|per|each|every)\s+month\b|\/\s?mo(nth)?\b|\bmonthly\b|\bmonth to month\b/i;
const NO_CUTS_RE = /\b((don't|do not|won't|can't|cannot|rather not|not)\s+(want to\s+|going to\s+)?(cut|change|reduce|give up)\s+(anything|any of my spending|my spending|spending)|no cuts|without cutting( anything)?|not cutting anything|keep my spending (the same|as is))\b/i;
const CUTS_OK_RE = /\b(i can|i could|happy to|fine to|ok(ay)? to|willing to)\s+(cut|trim|reduce)\s+(some( things)?|a few things|stuff|a bit|a little)\b/i;
const AVOID_RE = /\b(?:(?:don't|do not|won't|can't|cannot|rather not|not|never)\s+(?:want to\s+|going to\s+|be able to\s+)?(?:cut|touch|give up|reduce|lose|drop|skip|cut back on|cut down on|trim)|keep(?:ing)? my|leave my)\b(.*)$/i;
const AVOID_AFTER_RE = /^(.*)\b(?:is|are|stays?)\s+(?:off[- ]limits|non[- ]negotiable|staying|untouchable)\b/i;
const ALLOW_RE = /\b(?:i can|i could|ok(?:ay)? to|fine to|happy to|willing to|go ahead and)\s+(?:cut|reduce|trim|give up|cut back on|cut down on)\b(.*)$/i;
const SLOWER_RE = /\b(slower|more slowly|take (it )?(longer|slow|easy)|less (each|a|per) month|ease off|more time|stretch it out|lower (monthly|payments?|amount))\b/i;
const FASTER_RE = /\b(faster|sooner|quicker|speed (it )?up|more (each|a|per) month|asap|as soon as possible|hurry)\b/i;
const ACCEPT_RE = /\b(let's (do|go with|go for|pick|try|start)|go with|i'll (take|go with|do)|i (pick|choose)|sounds good|looks good|i accept|that works|deal|perfect|start (it|the plan|this plan)|i like the|yes,? (that|the|let's|please|do it)|do it)\b/i;
const QUESTION_RE = /\?\s*$|^(what|how|why|when|can|could|would|will|is|are|do|does|should|which)\b/i;
const NEW_GOAL_RE = /\b(new goal|instead|change (my|the) goal|different goal|i want to|i'd like to|my goal is|i'm saving for|saving for|save (up )?for|pay off|buy)\b/i;
const ALREADY_HAVE_RE = /\b(i have|i've got|already|saved so far|in (my )?(savings|chequing|account))\b/i;

const PREFER_RULES: Array<{ re: RegExp; template: StrategyTemplateId }> = [
  { re: /\bauto[- ]?(transfer|save|saving|deposit)s?\b|\bpayday\b|\bevery pay(cheque|check)?\b/i, template: 'auto_transfer_payday' },
  { re: /\bround[- ]?ups?\b/i, template: 'round_up' },
  { re: /\bfhsa\b/i, template: 'fhsa_contribution' },
  { re: /\b(idle cash|sitting in (my )?chequing|from (my )?chequing)\b/i, template: 'move_idle_cash' },
  { re: /\b(pay (off )?(my )?(debts?|card|loan)s? first|avalanche|highest[- ]interest)\b/i, template: 'debt_avalanche' },
  { re: /\b(cap|limit|budget) (on |for )?(my )?[a-z]+/i, template: 'category_cap' },
];

function labelFrom(text: string): PlanOption['label'] | null {
  const m = /\b(steady|balanced|faster|slower|custom)\b/i.exec(text);
  if (m?.[1]) return (m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()) as PlanOption['label'];
  if (/\b(middle|in[- ]between)( one| option)?\b/i.test(text)) return 'Balanced';
  return null;
}

function readMessage(raw: string, today: string): MessageReading {
  const message = normalize(raw);
  const clauses = clausesOf(message);
  const monthlyClauses = clauses.filter((c) => MONTHLY_RE.test(c));
  const avoidAdd: TxCategory[] = [];
  const avoidRemove: TxCategory[] = [];
  let noCuts: boolean | null = null;
  const constraintClauses = new Set<string>(monthlyClauses);
  for (const c of clauses) {
    if (NO_CUTS_RE.test(c)) { noCuts = true; constraintClauses.add(c); continue; }
    if (CUTS_OK_RE.test(c)) { noCuts = false; constraintClauses.add(c); }
    const allow = ALLOW_RE.exec(c);
    if (allow) {
      for (const cat of findCategories(allow[1] ?? '')) if (!avoidRemove.includes(cat)) avoidRemove.push(cat);
      constraintClauses.add(c);
      continue;
    }
    const avoid = AVOID_RE.exec(c) ?? AVOID_AFTER_RE.exec(c);
    if (avoid) {
      for (const cat of findCategories(avoid[1] ?? '')) if (!avoidAdd.includes(cat)) avoidAdd.push(cat);
      constraintClauses.add(c);
    }
  }
  let maxMonthly: number | null = null;
  for (const c of monthlyClauses) {
    const n = firstAmount(c);
    if (n !== null && n > 0) { maxMonthly = n; break; }
  }
  const prefer = PREFER_RULES.filter((r) => r.re.test(message) && !(r.template === 'category_cap' && avoidAdd.length > 0)).map((r) => r.template);

  // Goal part: what's left once constraint clauses are removed.
  const goalClauses = clauses.filter((c) => !constraintClauses.has(c));
  const goalText = goalClauses.join(', ');
  const kind = goalText.length > 0 ? KIND_RULES.find((r) => r.re.test(goalText))?.kind ?? null : null;
  const amountText = goalClauses.filter((c) => !ALREADY_HAVE_RE.test(c)).join(', ');
  const targetAmount = userAmounts(amountText, today)[0] ?? null;
  const timeframe = findTimeframes(message, today)[0] ?? null; // "$200 a month" is a rate, never a time frame

  const accept = ACCEPT_RE.test(message);
  const acceptLabel = accept ? labelFrom(message) : null;
  const pace = accept && acceptLabel !== null ? null : SLOWER_RE.test(message) ? 'slower' : FASTER_RE.test(message) ? 'faster' : null;
  const firstGoalClause = goalClauses.find((c) => KIND_RULES.some((r) => r.re.test(c))) ?? goalClauses[0] ?? null;
  return {
    kind,
    label: firstGoalClause ? makeLabel(firstGoalClause) : null,
    targetAmount,
    timeframe,
    maxMonthly,
    avoidAdd,
    avoidRemove,
    noCuts,
    prefer,
    pace,
    accept,
    acceptLabel,
    question: QUESTION_RE.test(message),
    newGoal: NEW_GOAL_RE.test(goalText),
  };
}

// ---------------- merging ----------------
const EMPTY_CONSTRAINTS: PlanConstraints = { maxMonthly: null, targetDate: null, avoidCategories: [], noCuts: false, preferTemplates: [] };

interface Changes {
  newGoal: PlanGoalDraft | null;                       // replaces the current goal
  goalAmount: number | null;                           // overwrite current goal amount
  goalDate: string | null;                             // only when a new goal is being set
  maxMonthly: number | null;
  targetDate: string | null;                           // constraint date (goal already exists)
  avoidAdd: TxCategory[];
  avoidRemove: TxCategory[];
  noCuts: boolean | null;
  prefer: StrategyTemplateId[];
}

function merge(current: PlanTurnInput['current'], ch: Changes): { goal: PlanGoalDraft | null; constraints: PlanConstraints } {
  const base = { ...EMPTY_CONSTRAINTS, ...current.constraints };
  let goal: PlanGoalDraft | null = current.goal ? { ...current.goal } : null;
  if (ch.newGoal) goal = ch.newGoal;
  else if (goal && ch.goalAmount !== null) goal = { ...goal, targetAmount: ch.goalAmount };
  const avoid = [...base.avoidCategories.filter((c) => !ch.avoidRemove.includes(c)), ...ch.avoidAdd.filter((c) => !ch.avoidRemove.includes(c))];
  return {
    goal,
    constraints: {
      maxMonthly: ch.maxMonthly ?? base.maxMonthly,
      targetDate: ch.newGoal ? base.targetDate : ch.targetDate ?? base.targetDate,
      avoidCategories: [...new Set(avoid)],
      noCuts: ch.noCuts ?? base.noCuts,
      preferTemplates: [...new Set([...base.preferTemplates, ...ch.prefer])],
    },
  };
}

function intentOf(r: MessageReading, settingGoal: boolean, changed: boolean, paceSet: boolean): PlanIntent {
  if (r.accept && !settingGoal) return 'accept';
  if (settingGoal) return 'set_goal';
  if (changed || paceSet) return 'adjust';
  if (r.question) return 'question';
  return 'unclear';
}

const unchanged = (input: Omit<PlanTurnInput, 'signal'>, source: PlanTurn['source']): PlanTurn => ({
  intent: 'unclear',
  goal: input.current.goal,
  constraints: { ...EMPTY_CONSTRAINTS, ...input.current.constraints },
  acceptLabel: null,
  pace: null,
  source,
});

export function fallbackPlanTurn(input: Omit<PlanTurnInput, 'signal'>): PlanTurn {
  if (looksLikeInjection(input.message)) return unchanged(input, 'fallback');
  const r = readMessage(input.message, input.today);
  const cur = input.current.goal;
  const replacing = r.kind !== null && (cur === null || (r.newGoal && r.kind !== cur.kind));
  const newGoal: PlanGoalDraft | null = replacing && r.kind
    ? { kind: r.kind, label: r.label ?? makeLabel(input.message), targetAmount: r.targetAmount, targetDate: r.timeframe?.date ?? null }
    : null;
  const ch: Changes = {
    newGoal,
    goalAmount: newGoal ? null : r.targetAmount,
    goalDate: null,
    maxMonthly: r.maxMonthly,
    targetDate: newGoal ? null : r.timeframe?.date ?? null,
    avoidAdd: r.avoidAdd,
    avoidRemove: r.avoidRemove,
    noCuts: r.noCuts,
    prefer: r.prefer,
  };
  const changed = (cur !== null && r.targetAmount !== null) || r.maxMonthly !== null || (cur !== null && r.timeframe !== null)
    || r.avoidAdd.length > 0 || r.avoidRemove.length > 0 || r.noCuts !== null || r.prefer.length > 0;
  const merged = merge(input.current, ch);
  return {
    intent: intentOf(r, newGoal !== null, changed, r.pace !== null),
    ...merged,
    acceptLabel: r.accept && newGoal === null ? r.acceptLabel : null,
    pace: r.pace,
    source: 'fallback',
  };
}

// ---------------- AI path ----------------
export const planTurnSchema = z.object({
  intent: z.enum(['set_goal', 'adjust', 'accept', 'question', 'unclear']),
  goal: z.object({
    kind: z.enum(GOAL_KINDS).nullable(),
    label: z.string().nullable(),
    targetAmount: z.number().nullable(),
    targetDate: z.string().nullable().describe('YYYY-MM-DD or null'),
  }),
  maxMonthly: z.number().nullable(),
  targetDate: z.string().nullable().describe('YYYY-MM-DD or null: a new deadline for an existing goal'),
  avoidAdd: z.array(z.enum(CATEGORY_KEYS)),
  avoidRemove: z.array(z.enum(CATEGORY_KEYS)),
  noCuts: z.boolean().nullable(),
  preferTemplates: z.array(z.enum(STRATEGY_TEMPLATES)),
  pace: z.enum(['slower', 'faster']).nullable(),
  acceptLabel: z.enum(PLAN_LABELS).nullable(),
});
export type PlanTurnOut = z.infer<typeof planTurnSchema>;

const CUT_WORDS_RE = /\b(cut|cuts|cutting|touch|give up|keep|reduce|trim|off[- ]limits|non[- ]negotiable|spending|change)\b/i;
const PACE_WORDS_RE = /\b(slow|slower|fast|faster|sooner|later|longer|quick|quicker|speed|less|more|ease|stretch|asap)\b/i;

const inTimeframe = (date: string | null, tf: Timeframe | null, today: string): string | null => {
  if (!tf) return null;
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date > today && date >= tf.min && date <= tf.max ? date : tf.date;
};

/** Ground every AI field in the user's own words, then merge. Returns null when the AI output is unusable. */
export function sanitizePlanTurn(v: PlanTurnOut, input: PlanTurnInput): Omit<PlanTurn, 'source'> | null {
  const message = normalize(input.message);
  const r = readMessage(message, input.today);
  const cur = input.current.goal;

  // Goal: a new one only when the user set one (or none exists yet).
  const aiKind = v.goal.kind;
  const replacing = aiKind !== null && (cur === null || (v.intent === 'set_goal' && aiKind !== cur.kind && (r.newGoal || r.kind === aiKind)));
  const aiAmount = v.goal.targetAmount;
  const amountOk = aiAmount !== null && aiAmount > 0 && userAmounts(message, input.today).some((a) => Math.abs(a - aiAmount) < 1)
    && !(v.maxMonthly !== null && Math.abs(v.maxMonthly - aiAmount) < 1 && r.maxMonthly !== null);
  const goalAmount = amountOk ? aiAmount : r.targetAmount;
  let newGoal: PlanGoalDraft | null = null;
  if (replacing && aiKind) {
    const aiLabel = (v.goal.label ?? '').trim().replace(/\s+/g, ' ');
    const label = aiLabel.length > 0 && guardText(aiLabel, [message], { maxChars: 60, maxSentences: 1 }).ok
      ? aiLabel : r.label ?? makeLabel(message);
    newGoal = { kind: aiKind, label, targetAmount: goalAmount, targetDate: inTimeframe(v.goal.targetDate ?? v.targetDate, r.timeframe, input.today) };
  }
  const maxMonthly = v.maxMonthly !== null && v.maxMonthly > 0 && numberInText(v.maxMonthly, message) ? v.maxMonthly : r.maxMonthly;
  const cutsMentioned = CUT_WORDS_RE.test(message);
  const ch: Changes = {
    newGoal,
    goalAmount: newGoal ? null : goalAmount,
    goalDate: null,
    maxMonthly,
    targetDate: newGoal ? null : inTimeframe(v.targetDate ?? v.goal.targetDate, r.timeframe, input.today),
    avoidAdd: [...new Set([...(cutsMentioned ? v.avoidAdd : []), ...r.avoidAdd])],
    avoidRemove: [...new Set([...(cutsMentioned ? v.avoidRemove : []), ...r.avoidRemove])],
    noCuts: cutsMentioned ? v.noCuts ?? r.noCuts : r.noCuts,
    prefer: [...new Set([...v.preferTemplates, ...r.prefer])],
  };
  const pace = v.pace !== null && (r.pace !== null || PACE_WORDS_RE.test(message)) ? v.pace : r.pace;
  const labelInText = v.acceptLabel !== null && labelFrom(message) === v.acceptLabel ? v.acceptLabel : null;
  const merged = merge(input.current, ch);
  const changed = ch.goalAmount !== null || ch.maxMonthly !== null || ch.targetDate !== null || ch.avoidAdd.length > 0
    || ch.avoidRemove.length > 0 || ch.noCuts !== null || ch.prefer.length > 0;
  let intent: PlanIntent = v.intent;
  if (newGoal) intent = 'set_goal';
  else if (intent === 'set_goal') intent = changed ? 'adjust' : 'unclear';
  if (intent === 'accept' && !r.accept && !/\b(yes|ok|okay|sure|sounds|works|go|start|that one|this one)\b/i.test(message)) intent = changed ? 'adjust' : 'unclear';
  if (intent === 'adjust' && !changed && pace === null) intent = r.question ? 'question' : 'unclear';
  return {
    intent,
    ...merged,
    acceptLabel: intent === 'accept' ? labelInText ?? r.acceptLabel : null,
    pace: intent === 'accept' ? null : pace,
  };
}

const PLAN_TURN_INSTRUCTIONS = `Read ONE message from a plan chat where the user sets a savings goal and shapes a plan. Report only what THIS message sets or changes; use null or [] for anything it doesn't mention. The app keeps everything said earlier.
- intent: set_goal (states a goal or replaces it), adjust (changes amount, deadline, monthly limit, cuts or pace), accept (picks or agrees to an option), question (asks something), unclear.
- goal.kind: ${GOAL_KINDS.join(', ')}. goal.label: short restatement in the user's words (max 60 chars). goal.targetAmount: ONLY a total the user wrote (a year like 2028 is a date, not an amount; "$200 a month" is maxMonthly, not a target). goal.targetDate: YYYY-MM-DD only when setting a new goal with a time frame.
- targetDate: a new deadline for an existing goal ("July is fine" = the last day of the next July after TODAY).
- maxMonthly: a monthly limit the user wrote ("no more than $200 a month").
- avoidAdd: categories the user won't cut ("I can't cut takeout" = food_delivery, "eating out" or "coffee" = restaurants, "clothes" = shopping). avoidRemove: categories they now agree to cut.
- noCuts: true for "I don't want to cut anything", false for "I can cut some things", else null.
- preferTemplates: plan styles they ask for (auto_transfer_payday, category_cap, debt_avalanche, starter_buffer, move_idle_cash, fhsa_contribution, round_up).
- pace: "make it slower" = slower, "faster/sooner" = faster.
- acceptLabel: the option they pick by name (Steady, Balanced, Faster, Slower, Custom), else null.`;

export async function parsePlanTurn(provider: AiProvider, input: PlanTurnInput): Promise<PlanTurn> {
  const fallback = (): PlanTurn => fallbackPlanTurn(input);
  if (input.message.trim().length === 0 || looksLikeInjection(input.message)) return fallback();
  try {
    const history = input.history.slice(-8).map((h) => ({ role: h.role, text: h.text.slice(0, 300) }));
    const current = { goal: input.current.goal, constraints: input.current.constraints };
    const res = await provider.complete({
      task: 'plan_turn',
      system: system(PLAN_TURN_INSTRUCTIONS),
      prompt: [
        `TODAY: ${input.today}`,
        `<current>${JSON.stringify(current).replace(/</g, '＜').replace(/>/g, '＞')}</current>`,
        `<history>${JSON.stringify(history).replace(/</g, '＜').replace(/>/g, '＞')}</history>`,
        `Message: ${wrapUser(input.message)}`,
      ].join('\n'),
      schema: planTurnSchema,
      signal: input.signal,
    });
    if (res.ok) {
      const turn = sanitizePlanTurn(res.value, input);
      if (turn) return { ...turn, source: res.source };
    }
  } catch {
    // fall through
  }
  return fallback();
}

// ---------------- plan notes ----------------
export interface PlanNoteInput {
  nudgeStyle: NudgeStyle;
  facts: Record<string, number | string | boolean>;
  fallback: string;
  signal?: AbortSignal;
}

export const PLAN_NOTE_MAX_CHARS = 200;
/** Check-ins and reviews stay neutral: no scolding, no blame, no orders. */
export const SCOLDING = /\b(should have|shouldn't have|failed|failure|disappoint\w*|bad job|you need to|you must|again\?|blew|wasted|careless|overspent again|fell short again)\b/i;

export // Two-phase plans (spending above income): Step 1 frees money to close the shortfall, Step 2 saves toward the goal.
const TWO_PHASE_REPLY = ' This is a two-step plan: describe it as two clear steps, Step 1 frees freesPerMonth a month to stop the shortfall, then once that holds about step2Monthly a month goes to the goal (e.g. "Step 1 frees $155 a month to stop the shortfall; once that holds, about $40 a month goes to your goal.").';
const FREE_UP_CHECKIN = ' The plan is in Step 1 (freeing up money): talk about the monthly gap shrinking (shortfall, freesPerMonth), not about goal savings.';
const isTwoPhase = (facts: PlanNoteInput['facts']): boolean => facts.twoPhase === true;

// Claim checks: the guard checks numbers, these check the date/progress claim against the facts.
const ON_TIME_CLAIM = /\b(on track|in time|on schedule|you('| wi)ll (make|get there|reach))\b/i;
const AHEAD_CLAIM = /\b(on track|ahead|on schedule|in time)\b/i;
const EARLY_CLAIM = /\b(on time|early|ahead of schedule|in time|on schedule)\b/i;
const REACHED_CLAIM = /\b(reached|hit|made|met) (your|the) (goal|target)\b/i;

/** True when the facts say the recommended option does not reach the goal by its date (or at all). */
export function planIsLate(facts: PlanNoteInput['facts']): boolean {
  const toward = facts.towardGoalPerMonth;
  return facts.meetsTargetDate === false || facts.reachesGoal === false || (typeof toward === 'number' && toward <= 0);
}

export function planReplyClaim(text: string, facts: PlanNoteInput['facts']): string | null {
  return planIsLate(facts) && ON_TIME_CLAIM.test(text) ? 'claims on time while the plan is late' : null;
}
export function checkInClaim(text: string, facts: PlanNoteInput['facts']): string | null {
  return facts.status === 'behind' && AHEAD_CLAIM.test(text) ? 'claims on track while behind' : null;
}
export function reviewClaim(text: string, facts: PlanNoteInput['facts']): string | null {
  const late = facts.outcome === 'missed' || facts.outcome === 'reached_late';
  if (late && EARLY_CLAIM.test(text)) return 'claims on time while late';
  if (facts.outcome === 'missed' && REACHED_CLAIM.test(text)) return 'claims the goal was reached';
  return null;
}

interface NoteSpec { task: 'plan_reply' | 'plan_checkin' | 'plan_review' | 'trend_note'; maxChars: number; instructions: string; validate?: (text: string) => string | null }

/** Guarded ≤ 2-sentence note from facts (shared by the plan notes and the trend note). */
export function planNote(provider: AiProvider, input: PlanNoteInput, spec: NoteSpec): Promise<AiText> {
  return generateText({
    provider, task: spec.task, facts: input.facts, signal: input.signal,
    // "Step 1" / "Step 2" are labels, not figures: allowed only for two-phase plans.
    guard: { maxChars: spec.maxChars, maxSentences: 2, extraAllowed: isTwoPhase(input.facts) || typeof input.facts.phase === 'string' ? [1, 2] : [] },
    fallback: input.fallback,
    system: system(`${spec.instructions} At most 2 short sentences (max ${spec.maxChars} characters). Use only numbers from FACTS, and only the one or two that matter most. Never mention charts, cards, "below" or "above". ${toneLine(input.nudgeStyle)}
Return {"text": "..."}.`),
    prompt: factsBlock(input.facts),
    preprocess: stripVisualReferences,
    validate: (text) => {
      if (PERSONA_SLIP.test(text)) return 'persona slip';
      return spec.validate ? spec.validate(text) : null;
    },
  });
}

/** Luca's reply in the plan chat (what changed, or the recommended option). */
export function framePlanReply(provider: AiProvider, input: PlanNoteInput): Promise<AiText> {
  return planNote(provider, input, {
    task: 'plan_reply', maxChars: PLAN_NOTE_MAX_CHARS,
    instructions: `Reply in the goal-plan chat. ${input.facts.step === 'pace'
      ? 'Say plainly what the goal needs per month next to what is free today (or when the fastest pace gets there), then end by asking how fast they want to go. Do not describe a specific plan.'
      : 'Lead with what changed or with the recommended option and why it fits.'} Be honest about the date: if meetsTargetDate is false, reachesGoal is false or towardGoalPerMonth is 0, say plainly that it reaches the goal later than the date (or not yet), and never say "on track", "in time" or "you\'ll make it".${isTwoPhase(input.facts) ? TWO_PHASE_REPLY : ''}`,
    validate: (text) => planReplyClaim(text, input.facts),
  });
}

/** Monthly "how did it go": neutral, never scolding. */
export function checkInNote(provider: AiProvider, input: PlanNoteInput): Promise<AiText> {
  return planNote(provider, input, {
    task: 'plan_checkin', maxChars: PLAN_NOTE_MAX_CHARS,
    instructions: `Write the monthly check-in for the user's goal plan: how last month went, then (only if behind) one small next step taken from FACTS. Neutral and kind; never scold or blame. If status is behind, say so gently and never say "on track" or "ahead".${input.facts.phase === 'free_up' ? FREE_UP_CHECKIN : ''}`,
    validate: (text) => (SCOLDING.test(text) ? 'scolding' : checkInClaim(text, input.facts)),
  });
}

/** End-of-plan review note. */
export function reviewNote(provider: AiProvider, input: PlanNoteInput): Promise<AiText> {
  return planNote(provider, input, {
    task: 'plan_review', maxChars: PLAN_NOTE_MAX_CHARS,
    instructions: 'Write the end-of-plan review: the outcome first, then what helped most. Celebrate real progress; if the goal was missed, stay neutral and kind. If outcome is missed or reached_late, say so plainly and never say "on time" or "early"; if missed, never say the goal was reached.',
    validate: (text) => (SCOLDING.test(text) ? 'scolding' : reviewClaim(text, input.facts)),
  });
}

