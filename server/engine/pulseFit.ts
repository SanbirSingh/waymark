// Personal Strategy Pulse: does an example strategy fit THIS viewer, why (with their own numbers),
// and the same strategy resized to them ("For you"). Deterministic; the AI never touches these numbers.
//
// Scoring (ranking only, reviewable):
// - Conditions (shared/pulse.ts PulseConditions) are hard: if any present field fails, score ≤ 0.15 and
//   no forYou (unless the caller asks to size anyway because nothing at all fits).
// - Matching: BASE 0.3 + 0.03 per condition field that applies (max 0.12) + relevance boosts:
//   rising/large spending in the strategy's category, high-rate debt for debt templates, idle chequing,
//   goal served, struggle served, irregular pay, dependents, mortgage, age 50+, peer band (one step
//   ahead 0.08 > same band 0.05 > other 0). Minus a penalty when it can't be sized for the viewer.
//
// Resizing (reuses existing rules, no new formulas):
// - Savings templates: min(peer amount × income ratio, 50% of left-over) rounded down to $5 (RESP/FHSA
//   tags also stay under the yearly grant / contribution limits), worded per payday from the pay pattern.
// - category_cap: goalPlans.capLevel (pre-rise level for a rising category, else a 20% trim, never
//   below 60% of today); monthly = the money it frees.
// - debt_avalanche: rules/helpers.sizeMonthly (half the surplus, ideal = balance / 12) on the targeted
//   debt (highest rate; smallest balance for "Snowball"); payoff month from projection amortization.
// - move_idle_cash: features.idleChequing (chequing above one month of essentials), rounded down to $100.
// - Left-over ≤ 0 and the template needs savings → forYou null, reason "Needs money left over first".
import type {
  Account, AccountType, AgeBand, Features, Goal, GoalKind, PulseStrategy, Strategy, StrategyTemplateId,
  Struggle, Transaction, TxCategory, UserProfile,
} from '../../shared/types.ts';
import type { TrendSignal } from '../../shared/insights.ts';
import type { PulseCard, PulseConditions, PulseFit, PulseForYou } from '../../shared/pulse.ts';
import { addMonths } from './dates.ts';
import { emergencyTargetAmount, monthlySurplus, STARTER_BUFFER } from './features.ts';
import { rateForPayoff } from './finance.ts';
import { clamp, formatCad, formatPct, round, roundDownTo, safeDiv } from './format.ts';
import { capLevel, isRising, roundUpFrom } from './goalPlans.ts';
import { ageBand } from './lifeStage.ts';
import { FHSA_ANNUAL_LIMIT } from './limits.ts';
import { avalancheTarget, projectPlan } from './projection.ts';
import { perPayday } from './steps.ts';
import { sizeMonthly } from './rules/helpers.ts';
import { monthYear } from './why.ts';

/** A Pulse row plus what the server stores about when it fits. */
export interface PulseSource extends PulseStrategy {
  conditions: PulseConditions;
  tags: string[];
  category: TxCategory | null;
}

export interface PulseFitContext {
  profile: UserProfile;
  features: Features;
  accounts: Account[];
  goals: Goal[];
  signals: TrendSignal[];
  today: string;
  /** Optional: round-up estimate and observed debt payments. */
  transactions?: readonly Transaction[];
  /** Optional: the viewer's strategies; an ACTIVE one with the same template + category marks a duplicate. */
  strategies?: readonly Strategy[];
}

export interface PulseFitOptions {
  /** Size forYou even when a hard condition fails (used when nothing fits at all). */
  sizeWhenUnfit?: boolean;
}

export const REASON_MAX = 60;
export const MAX_REASONS = 2;
export const UNFIT_MAX_SCORE = 0.15;
const BASE = 0.3;
const PER_CONDITION = 0.03;
const MAX_SPECIFICITY = 0.12;
const NO_SIZE_PENALTY = 0.12;
const NO_SIZE_PENALTY_DEBT = 0.06;
const PEER_BOOST: Record<PulseFit['peer'], number> = { one_step_ahead: 0.08, same_band: 0.05, other: 0 };
/** Leftover share a savings strategy may use (same as rules/helpers MAX_SURPLUS_SHARE). */
const SAVINGS_SHARE = 0.5;
const MIN_FOR_YOU = 10;
const MIN_CAP_SPEND = 30;
const MIN_FREED = 10;
const MIN_IDLE_MOVE = 500;
const MEANINGFUL_SPEND = 50;
const MEANINGFUL_SHARE = 0.03;
const BIG_SHARE = 0.08;
const MAX_TARGET_MONTHS = 60;
/** Rough gross → take-home factor used only to compare a peer's income band with the viewer's income. */
const TAKE_HOME_SHARE = 0.75;
/** RESP: the basic federal grant is 20% of the first $2,500 a year per child (education figure). */
const RESP_GRANT_BASE = 2500;
const RESP_GRANT_RATE = 0.2;

const SAVINGS_TEMPLATES: readonly StrategyTemplateId[] = ['auto_transfer_payday', 'starter_buffer', 'fhsa_contribution', 'round_up'];
const PAYOFF_TYPES: readonly AccountType[] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit'];

// ---------------------------------------------------------------------------
// Bands
// ---------------------------------------------------------------------------

const AGE_BANDS: readonly AgeBand[] = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+'];
/** Peer income bands (gross, yearly) and their midpoints. */
export const INCOME_BANDS: readonly { label: string; min: number; max: number; mid: number }[] = [
  { label: 'Under $30k', min: 0, max: 30000, mid: 25000 },
  { label: '$30–50k', min: 30000, max: 50000, mid: 40000 },
  { label: '$50–75k', min: 50000, max: 75000, mid: 62500 },
  { label: '$75–100k', min: 75000, max: 100000, mid: 87500 },
  { label: '$100–150k', min: 100000, max: 150000, mid: 125000 },
  { label: '$150k+', min: 150000, max: Infinity, mid: 175000 },
];

function incomeBandIndex(label: string): number {
  return INCOME_BANDS.findIndex((b) => b.label === label);
}

/** The viewer's band from monthly take-home (grossed up with the same rough factor). */
export function viewerIncomeBand(monthlyIncome: number): number {
  const gross = (Math.max(0, monthlyIncome) * 12) / TAKE_HOME_SHARE;
  const i = INCOME_BANDS.findIndex((b) => gross >= b.min && gross < b.max);
  return i < 0 ? 0 : i;
}

/** "One step ahead": same age band and the next income band up, or the next age band with the same or next income band. */
export function peerRelation(peerAge: AgeBand, peerIncome: string, viewerAge: number, viewerMonthlyIncome: number): PulseFit['peer'] {
  const a = AGE_BANDS.indexOf(peerAge) - AGE_BANDS.indexOf(ageBand(viewerAge));
  const pi = incomeBandIndex(peerIncome);
  if (pi < 0) return a === 0 ? 'same_band' : 'other';
  const i = pi - viewerIncomeBand(viewerMonthlyIncome);
  if ((a === 0 && i === 1) || (a === 1 && (i === 0 || i === 1))) return 'one_step_ahead';
  if (a === 0 && (i === 0 || i === -1)) return 'same_band';
  return 'other';
}

/** Viewer income / the peer band's typical take-home, clamped to 0.3–3. */
function incomeRatio(peerIncome: string, monthlyIncome: number): number {
  const band = INCOME_BANDS[incomeBandIndex(peerIncome)];
  if (!band || monthlyIncome <= 0) return 1;
  return clamp(monthlyIncome / ((band.mid * TAKE_HOME_SHARE) / 12), 0.3, 3);
}

// ---------------------------------------------------------------------------
// Wording helpers
// ---------------------------------------------------------------------------

const SHORT_CATEGORY: Partial<Record<TxCategory, string>> = {
  food_delivery: 'delivery', restaurants: 'eating out', groceries: 'groceries', subscriptions: 'subscriptions',
  transit: 'transit', phone_internet: 'phone & internet', shopping: 'shopping', entertainment: 'entertainment',
  rideshare: 'rideshare', gas: 'gas', gifts: 'gifts', personal_care: 'personal care', travel: 'travel',
};

function short(category: TxCategory): string {
  return SHORT_CATEGORY[category] ?? category.replace(/_/g, ' ');
}

const DEBT_NOUN: Partial<Record<AccountType, string>> = {
  credit_card: 'card', car_loan: 'car loan', student_loan: 'student loan', line_of_credit: 'line of credit', mortgage: 'mortgage',
};

const GOAL_PHRASE: Record<GoalKind, string> = {
  emergency_fund: 'build a cushion', save_for_home: 'buy a home', pay_off_debt: 'pay off debt', cut_spending: 'cut spending',
  big_purchase: 'save for something big', start_investing: 'start investing', get_organized: 'get organized',
};

const GOAL_FOR: Record<GoalKind, string> = {
  emergency_fund: 'building a cushion', save_for_home: 'saving for a home', pay_off_debt: 'paying off debt',
  cut_spending: 'cutting spending', big_purchase: 'saving for something big', start_investing: 'starting to invest',
  get_organized: 'getting organized',
};

const STRUGGLE_REASON: Record<Struggle, string> = {
  overspend_food: 'You said food spending gets away from you',
  dont_know_where_it_goes: 'You said money seems to vanish each month',
  irregular_income: 'Your pay varies month to month',
  debt_stuck: 'You said your debt feels stuck',
  dont_know_next_step: 'A clear next step for money you already have',
  saving_feels_impossible: 'Starts small, for when saving feels hard',
};

function clip(text: string, max: number = REASON_MAX): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** First text that fits, else the last one clipped. */
function fitting(...texts: string[]): string {
  return texts.find((t) => t.length <= REASON_MAX) ?? clip(texts[texts.length - 1] ?? '');
}

const cad = (n: number): string => formatCad(n);
const rateText = (r: number): string => formatPct(r, 2);
const hasTag = (pulse: PulseInput, ...tags: string[]): boolean => (pulse.tags ?? []).some((t) => tags.includes(t));

type PulseInput = PulseStrategy & { category?: TxCategory | null; tags?: string[] };

interface Reason {
  text: string;
  priority: number;
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

function activeGoalKinds(goals: Goal[]): GoalKind[] {
  return goals.filter((g) => g.status === 'active').map((g) => g.kind);
}

/** The viewer's active goal the strategy serves (most recent first), if any. */
function servedGoal(pulse: PulseInput, conditions: PulseConditions, goals: Goal[]): Goal | null {
  const served = servedGoalKinds(pulse, conditions);
  const active = goals.filter((g) => g.status === 'active' && served.has(g.kind));
  active.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return active[0] ?? null;
}

function isIrregular(ctx: PulseFitContext): boolean {
  return ctx.profile.payPattern === 'irregular' || ctx.features.incomeVolatility > 0.25;
}

function debtsOf(ctx: PulseFitContext, types: readonly AccountType[]): Account[] {
  return ctx.accounts.filter((a) => types.includes(a.type) && a.balance > 0);
}

/** Spends meaningfully on a category: ≥ $50/mo or ≥ 3% of income, or the category is rising. */
export function spendsOn(category: TxCategory, ctx: PulseFitContext): boolean {
  const m = ctx.features.categoryMonthly[category] ?? 0;
  if (m >= MEANINGFUL_SPEND || (ctx.features.monthlyIncome > 0 && m >= ctx.features.monthlyIncome * MEANINGFUL_SHARE)) return true;
  return m > 0 && isRising(category, ctx.features, ctx.signals).rising;
}

type ConditionKey = keyof PulseConditions;

interface ConditionCheck {
  ok: boolean;
  applied: number;
  failed: ConditionKey[];
}

export function checkConditions(c: PulseConditions, ctx: PulseFitContext): ConditionCheck {
  const f = ctx.features;
  const leftOver = monthlySurplus(f);
  const tests: [ConditionKey, () => boolean][] = [
    ['lifeStages', () => (c.lifeStages ?? []).includes(f.lifeStage)],
    ['goalKinds', () => activeGoalKinds(ctx.goals).some((k) => (c.goalKinds ?? []).includes(k))],
    ['struggles', () => ctx.profile.struggles.some((s) => (c.struggles ?? []).includes(s))],
    ['debts', () => debtsOf(ctx, c.debts ?? []).length > 0],
    ['categories', () => (c.categories ?? []).some((cat) => spendsOn(cat, ctx))],
    ['minLeftOver', () => leftOver >= (c.minLeftOver ?? 0)],
    ['maxLeftOver', () => leftOver <= (c.maxLeftOver ?? 0)],
    ['minCushionMonths', () => f.cushionMonths >= (c.minCushionMonths ?? 0)],
    ['maxCushionMonths', () => f.cushionMonths <= (c.maxCushionMonths ?? 0)],
    ['payPatterns', () => (c.payPatterns ?? []).includes(ctx.profile.payPattern)
      || ((c.payPatterns ?? []).includes('irregular') && f.incomeVolatility > 0.25)],
    ['housing', () => (c.housing ?? []).includes(ctx.profile.housing)],
    ['minAge', () => ctx.profile.age >= (c.minAge ?? 0)],
    ['maxAge', () => ctx.profile.age <= (c.maxAge ?? 0)],
    ['hasDependents', () => (ctx.profile.dependents > 0) === c.hasDependents],
  ];
  let applied = 0;
  const failed: ConditionKey[] = [];
  for (const [key, test] of tests) {
    if (c[key] === undefined) continue;
    const value = c[key];
    if (Array.isArray(value) && value.length === 0) continue;
    applied += 1;
    if (!test()) failed.push(key);
  }
  return { ok: failed.length === 0, applied, failed };
}

const HOUSING_FOR: Record<string, string> = {
  rent: 'For renters', own_mortgage: 'For homeowners with a mortgage', own_outright: 'For homeowners',
  with_family: 'For people living with family',
};

/** One short line saying why a failed condition rules the strategy out, with the viewer's number when useful. */
function failReason(key: ConditionKey, c: PulseConditions, ctx: PulseFitContext): string {
  const f = ctx.features;
  const leftOver = monthlySurplus(f);
  switch (key) {
    case 'lifeStages': return 'Made for a different stage of life';
    case 'goalKinds': return `Made for people ${GOAL_FOR[c.goalKinds?.[0] ?? 'get_organized']}`;
    case 'struggles': return 'Made for a different money struggle';
    case 'debts': return `For people with a ${DEBT_NOUN[c.debts?.[0] ?? 'credit_card'] ?? 'debt'} balance`;
    case 'categories': {
      const cat = c.categories?.[0];
      return cat ? `You spend little on ${short(cat)}` : 'You spend little here';
    }
    case 'minLeftOver':
      return leftOver <= 0 ? 'Needs money left over first' : `Needs about ${cad(c.minLeftOver ?? 0)}/mo left over`;
    case 'maxLeftOver': return 'Made for tighter months than yours';
    case 'minCushionMonths': return `Needs a ${c.minCushionMonths ?? 0}-month cushion first`;
    case 'maxCushionMonths': return `You already have ${cad(f.cushionBalance)} set aside`;
    case 'payPatterns': return (c.payPatterns ?? []).includes('irregular') ? 'Made for pay that varies month to month' : 'Made for a regular paycheque';
    case 'housing': return HOUSING_FOR[c.housing?.[0] ?? 'rent'] ?? 'Made for a different home situation';
    case 'minAge': return `For people ${c.minAge ?? 0} and older`;
    case 'maxAge': return `For people under ${(c.maxAge ?? 0) + 1}`;
    case 'hasDependents': return c.hasDependents ? 'For parents and caregivers' : 'For people without kids';
  }
}

// ---------------------------------------------------------------------------
// What a strategy serves (goal kinds / struggles), from its template, tags and conditions
// ---------------------------------------------------------------------------

const TAG_GOALS: Record<string, GoalKind[]> = {
  'Emergency fund': ['emergency_fund'], Buffer: ['emergency_fund'], 'Starter buffer': ['emergency_fund'],
  Travel: ['big_purchase'], 'Sinking fund': ['big_purchase'], Saving: ['big_purchase'],
  'First home': ['save_for_home'], FHSA: ['save_for_home'], 'Down payment': ['save_for_home'],
  TFSA: ['start_investing'], Investing: ['start_investing'], RRSP: ['start_investing'], 'Idle cash': ['start_investing'],
  Payday: ['get_organized', 'emergency_fund'], Envelope: ['get_organized', 'cut_spending'],
};

const TEMPLATE_GOALS: Record<StrategyTemplateId, GoalKind[]> = {
  auto_transfer_payday: [], starter_buffer: ['emergency_fund'], round_up: [], move_idle_cash: ['start_investing'],
  fhsa_contribution: ['save_for_home'], category_cap: ['cut_spending', 'get_organized'], debt_avalanche: ['pay_off_debt'],
};

export function servedGoalKinds(pulse: PulseInput, conditions: PulseConditions): Set<GoalKind> {
  const out = new Set<GoalKind>([...(conditions.goalKinds ?? []), ...TEMPLATE_GOALS[pulse.template]]);
  for (const t of pulse.tags ?? []) for (const k of TAG_GOALS[t] ?? []) out.add(k);
  return out;
}

const FOOD: readonly TxCategory[] = ['food_delivery', 'restaurants', 'groceries'];

export function servedStruggles(pulse: PulseInput, conditions: PulseConditions): Set<Struggle> {
  const out = new Set<Struggle>(conditions.struggles ?? []);
  const cats = [pulse.category, ...(conditions.categories ?? [])].filter((c): c is TxCategory => !!c);
  if (cats.some((c) => FOOD.includes(c))) out.add('overspend_food');
  if (pulse.template === 'category_cap' || hasTag(pulse, 'Payday', 'Envelope', 'Subscriptions')) out.add('dont_know_where_it_goes');
  if ((conditions.payPatterns ?? []).includes('irregular') || hasTag(pulse, 'Irregular income', 'Gig income', 'Buffer')) out.add('irregular_income');
  if (pulse.template === 'debt_avalanche') out.add('debt_stuck');
  if (pulse.template === 'round_up' || pulse.template === 'starter_buffer' || hasTag(pulse, 'Starter buffer')) out.add('saving_feels_impossible');
  if (pulse.template === 'move_idle_cash' || pulse.template === 'fhsa_contribution'
    || hasTag(pulse, 'TFSA', 'RRSP', 'Investing', 'Retirement', 'Idle cash')) out.add('dont_know_next_step');
  return out;
}

// ---------------------------------------------------------------------------
// Debt target
// ---------------------------------------------------------------------------

/** The debt a debt strategy targets: the listed debt types if any (else all non-mortgage debts); highest rate, or smallest balance for "Snowball". */
export function debtTargetFor(pulse: PulseInput, conditions: PulseConditions, accounts: Account[]): Account | null {
  const all = accounts.filter((a) => PAYOFF_TYPES.includes(a.type) && a.balance > 0);
  const listed = (conditions.debts ?? []).filter((d) => d !== 'mortgage');
  const isListed = (a: Account): boolean => listed.some((d) => d === a.type);
  const pool = listed.length > 0 && all.some(isListed) ? all.filter(isListed) : all;
  if (pool.length === 0) return null;
  if (hasTag(pulse, 'Snowball')) {
    return [...pool].sort((a, b) => a.balance - b.balance || a.id.localeCompare(b.id))[0] ?? null;
  }
  return avalancheTarget(pool);
}

function debtName(a: Account): string {
  return DEBT_NOUN[a.type] ?? 'debt';
}

// ---------------------------------------------------------------------------
// Relevance
// ---------------------------------------------------------------------------

interface Relevance {
  boost: number;
  reasons: Reason[];
}

const CATEGORY_WORDS: [RegExp, TxCategory][] = [
  [/deliver/i, 'food_delivery'], [/grocer/i, 'groceries'], [/restaurant|eating out|dining|coffee|caf[eé]|lunch/i, 'restaurants'],
  [/subscription|streaming/i, 'subscriptions'], [/transit|bus pass|presto|compass|opus/i, 'transit'], [/phone|internet/i, 'phone_internet'],
  [/rideshare|taxi/i, 'rideshare'], [/shopping|clothes|online order/i, 'shopping'], [/entertainment/i, 'entertainment'],
  [/\bgas\b|fuel/i, 'gas'], [/gift/i, 'gifts'], [/travel/i, 'travel'],
];

/** Category for rows stored without one (older libraries): read from the title/description. */
export function inferCategory(pulse: Pick<PulseStrategy, 'title' | 'description'>): TxCategory | null {
  const text = `${pulse.title} ${pulse.description}`;
  return CATEGORY_WORDS.find(([re]) => re.test(text))?.[1] ?? null;
}

function primaryCategory(pulse: PulseInput, conditions: PulseConditions): TxCategory | null {
  return pulse.category ?? conditions.categories?.[0] ?? (pulse.template === 'category_cap' ? inferCategory(pulse) : null);
}

function spendReason(category: TxCategory, ctx: PulseFitContext): { boost: number; reason: Reason | null } {
  const f = ctx.features;
  const m = f.categoryMonthly[category] ?? 0;
  if (m <= 0) return { boost: 0, reason: null };
  const trend = isRising(category, f, ctx.signals);
  const label = short(category);
  if (trend.rising && trend.pct !== null && trend.pct > 0) {
    const pct = Math.round(trend.pct);
    return {
      boost: 0.2 + Math.min(0.1, pct / 400),
      reason: { text: fitting(`You spend ${cad(m)}/mo on ${label}, up ${pct}%`, `${cad(m)}/mo on ${label}, up ${pct}%`), priority: 10 },
    };
  }
  const share = safeDiv(m, f.monthlyIncome);
  const text = fitting(`You spend ${cad(m)}/mo on ${label}`, `${cad(m)}/mo on ${label}`);
  if (share >= BIG_SHARE) return { boost: 0.12, reason: { text, priority: 7 } };
  if (spendsOn(category, ctx)) return { boost: 0.05, reason: { text, priority: 4 } };
  return { boost: 0, reason: null };
}

function relevance(pulse: PulseInput, conditions: PulseConditions, ctx: PulseFitContext): Relevance {
  const f = ctx.features;
  const reasons: Reason[] = [];
  let boost = 0;
  const add = (b: number, reason: Reason | null): void => {
    boost += b;
    if (reason) reasons.push({ ...reason, text: clip(reason.text) });
  };
  const leftOver = monthlySurplus(f);

  const category = primaryCategory(pulse, conditions);
  if (category) {
    const s = spendReason(category, ctx);
    add(s.boost, s.reason);
  }
  // Generic boosts for a cap (goal, struggle, running short) count fully only when the category is a real
  // part of the budget (≥ 5% of income); a small category gets 30–100% of them.
  const capWeight = pulse.template === 'category_cap' && category
    ? clamp(safeDiv(f.categoryMonthly[category] ?? 0, f.monthlyIncome) / 0.05, 0.3, 1)
    : 1;
  if (pulse.template === 'category_cap' && leftOver < 0) {
    add(0.08 * capWeight, { text: `Spending runs ${cad(-leftOver)}/mo over income`, priority: 8 });
  }

  if (pulse.template === 'debt_avalanche' || (conditions.debts ?? []).length > 0) {
    const target = debtTargetFor(pulse, conditions, ctx.accounts);
    const rate = target ? rateForPayoff(target) : null;
    if (target && rate !== null) {
      const weight = pulse.template === 'debt_avalanche' ? 1 : 0.4;
      // A high-rate balance whose interest is a real monthly cost (≥ 1% of income) counts extra.
      const costly = rate >= 15 && safeDiv((target.balance * rate) / 1200, f.monthlyIncome) >= 0.01 ? 0.12 : 0;
      const b = (rate >= 15 ? 0.22 : rate >= 7 ? 0.12 : 0.05) + costly;
      const assumed = target.interestRate === null ? ' (typical)' : '';
      add(b * weight, {
        text: fitting(`Your ${target.name} is at ${rateText(rate)}${assumed}`, `Your ${debtName(target)} is at ${rateText(rate)}${assumed}`),
        priority: rate >= 15 ? 9 : 6,
      });
    }
  }

  if (pulse.template === 'move_idle_cash' || hasTag(pulse, 'Idle cash')) {
    const idle = f.idleChequing;
    const text = `${cad(idle)} sits in chequing above your bills`;
    if (idle >= Math.max(MIN_IDLE_MOVE, f.monthlyEssentials)) add(0.25, { text, priority: 9 });
    else if (idle >= MIN_IDLE_MOVE) add(0.1, { text, priority: 6 });
  }

  const goal = servedGoal(pulse, conditions, ctx.goals);
  if (goal) add(0.12 * capWeight, { text: `Fits your goal to ${GOAL_PHRASE[goal.kind]}`, priority: 6 });

  const struggles = servedStruggles(pulse, conditions);
  const struggle = ctx.profile.struggles.find((s) => struggles.has(s));
  if (struggle) add(0.08 * capWeight, { text: STRUGGLE_REASON[struggle], priority: struggle === 'irregular_income' ? 8 : 3 });

  if ((conditions.payPatterns ?? []).includes('irregular') && isIrregular(ctx) && struggle !== 'irregular_income') {
    add(0.12, { text: STRUGGLE_REASON.irregular_income, priority: 8 });
  } else if ((conditions.payPatterns ?? []).includes('irregular') && isIrregular(ctx)) {
    boost += 0.08;
  }

  if (conditions.hasDependents === true && ctx.profile.dependents > 0) {
    const n = ctx.profile.dependents;
    add(0.2, { text: n === 1 ? 'You have a dependant to plan for' : `You have ${n} dependants to plan for`, priority: 5 });
  }

  if ((conditions.housing ?? []).includes('own_mortgage') && f.hasMortgage) {
    const mortgage = ctx.accounts.find((a) => a.type === 'mortgage' && a.balance > 0);
    add(0.08, {
      text: mortgage?.interestRate != null ? `Your mortgage is at ${rateText(mortgage.interestRate)}` : 'You have a mortgage to plan around',
      priority: 6,
    });
  }

  if ((conditions.minAge ?? 0) >= 50 && ctx.profile.age >= (conditions.minAge ?? 0)) {
    add(0.1, { text: `At ${ctx.profile.age}, retirement is getting close`, priority: 7 });
  }

  if ((pulse.template === 'starter_buffer' || hasTag(pulse, 'Starter buffer', 'Buffer', 'Emergency fund')) && f.cushionMonths < 1) {
    add(0.08, { text: `Your cushion is ${cad(f.cushionBalance)} today`, priority: 5 });
  }

  if (SAVINGS_TEMPLATES.includes(pulse.template) && leftOver >= 1000) {
    add(0.03, { text: `You have about ${cad(leftOver)}/mo left over`, priority: 2 });
  }

  return { boost, reasons };
}

// ---------------------------------------------------------------------------
// Resizing ("For you")
// ---------------------------------------------------------------------------

interface Sized {
  forYou: PulseForYou | null;
  blocker: string | null;
}

const none = (blocker: string): Sized => ({ forYou: null, blocker: clip(blocker) });

interface CapSize {
  category: TxCategory;
  usual: number;
  cap: number;
  freed: number;
}

/** Same cap rule as goal plans (pre-rise level when rising, else a 20% trim, floor 60% of today). */
function capSize(category: TxCategory, ctx: PulseFitContext): CapSize | string {
  const usual = ctx.features.categoryMonthly[category] ?? 0;
  if (usual < MIN_CAP_SPEND) return `You spend little on ${short(category)}`;
  const trend = isRising(category, ctx.features, ctx.signals);
  const cap = capLevel(usual, trend.rising, trend.pct);
  const freed = roundDownTo(usual - cap, 5);
  if (freed < MIN_FREED) return `Your ${short(category)} is already near this level`;
  return { category, usual: round(usual), cap, freed };
}

function capTitle(c: CapSize): string {
  const capText = `${cad(c.cap)}/mo`;
  switch (c.category) {
    case 'food_delivery': return `Keep delivery to ${capText}`;
    case 'restaurants': return `Cap eating out at ${capText}`;
    case 'groceries': return `Groceries: ${cad(roundDownTo((c.cap * 12) / 52, 5))}/week (${capText})`;
    case 'subscriptions': return `Trim subscriptions to ${capText}`;
    case 'transit': return `Keep transit at ${capText}`;
    case 'phone_internet': return `Get phone & internet to ${capText}`;
    default: return `Cap ${short(c.category)} at ${capText}`;
  }
}

function capOutcome(c: CapSize, conditions: PulseConditions, ctx: PulseFitContext): string {
  const leftOver = monthlySurplus(ctx.features);
  if (leftOver < 0) {
    const gap = -leftOver;
    return c.freed >= gap ? `Closes your ${cad(gap)}/mo gap` : `Closes ${cad(c.freed)} of your ${cad(gap)}/mo gap`;
  }
  if ((conditions.debts ?? []).includes('credit_card') && debtsOf(ctx, ['credit_card']).length > 0) {
    return `Frees ${cad(c.freed)}/mo for your card`;
  }
  return `Frees ${cad(c.freed)}/mo (${cad(c.freed * 12)} a year)`;
}

function sizeCap(pulse: PulseInput, conditions: PulseConditions, ctx: PulseFitContext): Sized {
  const category = primaryCategory(pulse, conditions);
  if (!category) return none('No category to cap');
  const c = capSize(category, ctx);
  if (typeof c === 'string') return none(c);
  return {
    forYou: {
      title: capTitle(c), monthlyAmount: c.freed, capAmount: c.cap,
      durationMonths: Math.max(1, Math.round(pulse.durationMonths)), outcome: clip(capOutcome(c, conditions, ctx)),
    },
    blocker: null,
  };
}

function sizeDebt(pulse: PulseInput, conditions: PulseConditions, ctx: PulseFitContext): Sized {
  const target = debtTargetFor(pulse, conditions, ctx.accounts);
  if (!target) return none('No debt balance to target');
  const extra = sizeMonthly(ctx.features, target.balance / 12);
  if (extra <= 0) return none('Needs money left over first');
  const rate = rateForPayoff(target);
  // Project on all debts when the target is the avalanche pick (observed payments stay per account), else on it alone.
  const accounts = avalancheTarget(ctx.accounts)?.id === target.id ? ctx.accounts : [target];
  const projection = projectPlan(
    { template: 'debt_avalanche', monthlyAmount: extra, targetAmount: null, startDate: ctx.today },
    { features: ctx.features, accounts, transactions: ctx.transactions ? [...ctx.transactions] : undefined },
  );
  const paidOff = projection.milestones.find((m) => m.label === 'Paid off')?.month ?? null;
  const noun = debtName(target);
  const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);
  const duration = paidOff !== null ? paidOff : Math.max(1, Math.round(pulse.durationMonths));
  const outcome = paidOff !== null
    ? `${Noun} paid off by ${monthYear(addMonths(ctx.today, paidOff))}`
    : `${cad(extra * duration)} extra paid by ${monthYear(addMonths(ctx.today, duration))}`;
  const rateBit = rate !== null ? `${rateText(rate)} ` : '';
  let title = `Pay ${cad(extra)}/mo extra on your ${rateBit}${noun}`;
  if (hasTag(pulse, 'Tax refund')) title = `Refund to your ${noun}, then ${cad(extra)}/mo extra`;
  else if (hasTag(pulse, 'Snowball')) title = `Pay ${cad(extra)}/mo extra on your smallest debt`;
  return {
    forYou: { title: clip(title), monthlyAmount: extra, capAmount: null, durationMonths: duration, outcome: clip(outcome) },
    blocker: null,
  };
}

function sizeIdle(pulse: PulseInput, ctx: PulseFitContext): Sized {
  const amount = roundDownTo(ctx.features.idleChequing, 100);
  if (amount < MIN_IDLE_MOVE) return none('Little sits idle in chequing');
  const where = hasTag(pulse, 'TFSA') ? 'a TFSA' : 'savings';
  return {
    forYou: {
      title: `Move ${cad(amount)} from chequing to ${where}`, monthlyAmount: amount, capAmount: null, durationMonths: 1,
      outcome: clip(`Keeps ${cad(ctx.features.monthlyEssentials)} in chequing for bills`),
    },
    blocker: null,
  };
}

/** Lowest of the last 6 full months of income (from the income trend), else 85% of the average. */
function salaryLevel(ctx: PulseFitContext): number {
  const income = ctx.signals.find((s) => s.subject.kind === 'income');
  const points = (income?.points ?? []).slice(-6).map((p) => p.value).filter((v) => v > 0);
  const low = points.length >= 3 ? Math.min(...points) : ctx.features.monthlyIncome * 0.85;
  return roundDownTo(low, 50);
}

function cadence(monthly: number, ctx: PulseFitContext): string {
  const pattern = ctx.profile.payPattern;
  return pattern === 'irregular' ? `${cad(monthly)} a month` : `${cad(perPayday(monthly, pattern))} every payday`;
}

function savingsTitle(pulse: PulseInput, monthly: number, ctx: PulseFitContext, cap: CapSize | null): string {
  const every = cadence(monthly, ctx);
  const irregular = ctx.profile.payPattern === 'irregular';
  let base = `Auto-transfer ${every}`;
  if (hasTag(pulse, 'Tax set-aside')) {
    const pct = Math.max(1, Math.round(safeDiv(monthly, ctx.features.monthlyIncome) * 100));
    base = irregular ? `Set aside ${pct}% of each deposit for tax` : `Set aside ${every} for tax`;
  } else if (hasTag(pulse, 'Salary')) base = `Pay yourself ${cad(salaryLevel(ctx))}/mo, park ${cad(monthly)}`;
  else if (pulse.template === 'starter_buffer' || hasTag(pulse, 'Starter buffer')) base = `Move ${every} until you have $1,000`;
  else if (hasTag(pulse, 'Buffer')) base = `Build a 2-month buffer: ${every}`;
  else if (pulse.template === 'round_up') base = `Round-ups, about ${cad(monthly)}/mo`;
  else if (pulse.template === 'fhsa_contribution') base = `Put ${cad(monthly)}/mo into an FHSA`;
  else if (hasTag(pulse, 'RESP')) base = `Put ${cad(monthly)}/mo into an RESP`;
  else if (hasTag(pulse, 'Cash bucket')) base = `Build a 1-year cash bucket: ${cad(monthly)}/mo`;
  else if (hasTag(pulse, 'Retirement') && hasTag(pulse, 'RRSP')) base = `Map RRSP-to-RRIF timing, ${cad(monthly)}/mo to cash`;
  else if (hasTag(pulse, 'Retirement')) base = `Bank ${cad(monthly)}/mo, live on retirement pay`;
  else if (hasTag(pulse, 'RRSP')) base = `Add ${cad(monthly)}/mo to your RRSP`;
  else if (hasTag(pulse, 'TFSA', 'Investing')) base = `Add ${cad(monthly)}/mo to your TFSA`;
  else if (hasTag(pulse, 'Down payment')) base = `Save ${every} for a down payment`;
  else if (hasTag(pulse, 'Payday')) {
    const pattern = ctx.profile.payPattern;
    base = pattern === 'irregular' ? `Move ${cad(monthly)} to savings each month` : `Split each payday: ${cad(perPayday(monthly, pattern))} to savings`;
  }
  else if (hasTag(pulse, 'Travel')) base = `Save ${every} for travel`;
  else if (hasTag(pulse, 'Sinking fund')) base = `Save ${every} for school & holidays`;
  else if (hasTag(pulse, 'Mortgage')) base = `Save ${cad(monthly)}/mo for a renewal prepayment`;
  else if (hasTag(pulse, 'Emergency fund')) base = `Auto-transfer ${every} to your cushion`;
  return cap ? `${base} + cap ${short(cap.category)} at ${cad(cap.cap)}` : base;
}

interface Target {
  amount: number;       // remaining to save
  label: string;        // "$1,000 buffer"
}

const GOAL_NOUN: Partial<Record<GoalKind, string>> = {
  emergency_fund: 'cushion', save_for_home: 'down payment', big_purchase: 'goal',
};

/** What the monthly amount is saving toward for this viewer: their own goal when served, else the strategy's own target. */
function savingsTarget(pulse: PulseInput, conditions: PulseConditions, ctx: PulseFitContext): Target | null {
  const f = ctx.features;
  const goal = servedGoal(pulse, conditions, ctx.goals);
  if (goal && goal.targetAmount && goal.targetAmount > 0 && GOAL_NOUN[goal.kind]) {
    const start = goal.kind === 'emergency_fund' ? f.cushionBalance : 0;
    const remaining = goal.targetAmount - start;
    if (remaining > 0) return { amount: remaining, label: `${cad(goal.targetAmount)} ${GOAL_NOUN[goal.kind]}` };
  }
  const fromCushion = (level: number, label: string): Target | null => {
    const remaining = level - f.cushionBalance;
    return remaining > 0 ? { amount: remaining, label } : null;
  };
  if (pulse.template === 'starter_buffer' || hasTag(pulse, 'Starter buffer')) return fromCushion(STARTER_BUFFER, `${cad(STARTER_BUFFER)} buffer`);
  if (hasTag(pulse, 'Buffer') && f.monthlyEssentials > 0) return fromCushion(2 * f.monthlyEssentials, '2-month buffer');
  if (hasTag(pulse, 'Emergency fund') && f.monthlyEssentials > 0) {
    return fromCushion(emergencyTargetAmount(f), `${f.emergencyTargetMonths}-month cushion`);
  }
  if (hasTag(pulse, 'Cash bucket') && f.monthlyEssentials > 0) return fromCushion(12 * f.monthlyEssentials, '1-year cash bucket');
  return null;
}

function savingsOutcome(pulse: PulseInput, conditions: PulseConditions, monthly: number, duration: number, ctx: PulseFitContext): { outcome: string; duration: number } {
  const target = savingsTarget(pulse, conditions, ctx);
  if (target) {
    const months = Math.ceil(target.amount / monthly - 1e-9);
    if (months <= MAX_TARGET_MONTHS) {
      return { outcome: `${target.label} by ${monthYear(addMonths(ctx.today, months))}`, duration: Math.min(months, 36) };
    }
  }
  const total = monthly * duration;
  const by = monthYear(addMonths(ctx.today, duration));
  if (hasTag(pulse, 'RESP')) {
    const yearly = monthly * 12;
    return { outcome: `${cad(yearly)} a year + up to ${cad(Math.min(yearly, RESP_GRANT_BASE) * RESP_GRANT_RATE)} in grants`, duration };
  }
  if (pulse.template === 'fhsa_contribution') return { outcome: `${cad(total)} in your FHSA by ${by}`, duration };
  if (hasTag(pulse, 'TFSA', 'Investing') && !hasTag(pulse, 'RRSP')) return { outcome: `${cad(total)} in your TFSA by ${by}`, duration };
  return { outcome: `${cad(total)} set aside by ${by}`, duration };
}

/** Yearly contribution limits that matter for sizing (education figures). */
function monthlyLimit(pulse: PulseInput): number {
  if (pulse.template === 'fhsa_contribution') return FHSA_ANNUAL_LIMIT.amount / 12;
  if (hasTag(pulse, 'RESP')) return RESP_GRANT_BASE / 12;
  return Infinity;
}

function sizeSavings(pulse: PulseInput, conditions: PulseConditions, ctx: PulseFitContext): Sized {
  const f = ctx.features;
  const category = pulse.category ?? null;
  const cap = category ? capSize(category, ctx) : null;
  const capPart = cap && typeof cap !== 'string' ? cap : null;
  const available = monthlySurplus(f) + (capPart?.freed ?? 0);
  if (available <= 0) return none('Needs money left over first');
  const scaled = pulse.monthlyAmount * incomeRatio(pulse.incomeBand, f.monthlyIncome);
  let ideal = scaled;
  if (pulse.template === 'round_up' && ctx.transactions) {
    const estimate = roundUpFrom(ctx.transactions, ctx.today);
    if (estimate > 0) ideal = estimate;
  }
  const transfer = roundDownTo(Math.min(ideal, available * SAVINGS_SHARE, monthlyLimit(pulse)), 5);
  if (transfer < MIN_FOR_YOU) return none(`Only ${cad(monthlySurplus(f))}/mo left over for now`);
  const monthly = transfer + (capPart?.freed ?? 0);
  const peerDuration = Math.max(1, Math.round(pulse.durationMonths));
  const { outcome, duration } = savingsOutcome(pulse, conditions, monthly, peerDuration, ctx);
  return {
    forYou: {
      title: clip(savingsTitle(pulse, transfer, ctx, capPart), 72), monthlyAmount: monthly, capAmount: capPart?.cap ?? null,
      durationMonths: duration, outcome: clip(outcome),
    },
    blocker: null,
  };
}

export function resizePulse(pulse: PulseInput, conditions: PulseConditions, ctx: PulseFitContext): Sized {
  switch (pulse.template) {
    case 'category_cap': return sizeCap(pulse, conditions, ctx);
    case 'debt_avalanche': return sizeDebt(pulse, conditions, ctx);
    case 'move_idle_cash': return sizeIdle(pulse, ctx);
    default: return sizeSavings(pulse, conditions, ctx);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function topReasons(reasons: Reason[]): string[] {
  const seen = new Set<string>();
  return [...reasons]
    .sort((a, b) => b.priority - a.priority)
    .filter((r) => (seen.has(r.text) ? false : (seen.add(r.text), true)))
    .slice(0, MAX_REASONS)
    .map((r) => clip(r.text));
}

/**
 * A duplicate of an ACTIVE strategy: one started from this same example (pulseId), or the same template on
 * the same non-null category. Duplicates are buried (score ≤ 0.15) and Try refuses them.
 */
export function duplicatesActive(pulse: PulseInput, strategies: readonly Strategy[] = []): boolean {
  const category = pulse.category ?? null;
  return strategies.some((s) => s.status === 'active'
    && (s.pulseId === pulse.id || (category !== null && s.template === pulse.template && s.category === category)));
}

/** A category-less example with the same template as an active strategy from elsewhere: similar, not a duplicate. */
export function similarActive(pulse: PulseInput, strategies: readonly Strategy[] = []): Strategy | null {
  if ((pulse.category ?? null) !== null) return null;
  return strategies.find((s) => s.status === 'active' && s.template === pulse.template && s.pulseId !== pulse.id) ?? null;
}

/** Score taken off a strategy similar to one the viewer already runs. */
export const SIMILAR_PENALTY = 0.15;

function similarReason(title: string): string {
  const head = 'Similar to your ';
  const tail = ' plan';
  const room = REASON_MAX - head.length - tail.length;
  const name = title.length <= room ? title : `${title.slice(0, room - 1).trimEnd()}…`;
  return `${head}${name}${tail}`;
}

/** The strategy's own outcome is already reached (e.g. a $1,000 starter buffer when the cushion holds $3,000). */
export function outcomeAlreadyMet(pulse: PulseInput, ctx: PulseFitContext): string | null {
  const f = ctx.features;
  const have = `You already have ${cad(f.cushionBalance)} set aside`;
  if ((pulse.template === 'starter_buffer' || hasTag(pulse, 'Starter buffer')) && f.cushionBalance >= STARTER_BUFFER) return have;
  if (f.monthlyEssentials <= 0) return null;
  if (hasTag(pulse, 'Buffer') && f.cushionBalance >= 2 * f.monthlyEssentials) return have;
  if (hasTag(pulse, 'Emergency fund') && f.cushionBalance >= emergencyTargetAmount(f)) return have;
  if (hasTag(pulse, 'Cash bucket') && f.cushionBalance >= 12 * f.monthlyEssentials) return have;
  return null;
}

export const DUPLICATE_REASON = 'You already have a similar plan';

export function pulseFit(pulse: PulseInput, conditions: PulseConditions, ctx: PulseFitContext, opts: PulseFitOptions = {}): PulseFit {
  const check = checkConditions(conditions, ctx);
  const peer = peerRelation(pulse.ageBand, pulse.incomeBand, ctx.profile.age, ctx.features.monthlyIncome);
  const rel = relevance(pulse, conditions, ctx);

  // Already done / already running: shown low, never sized.
  const blocked = duplicatesActive(pulse, ctx.strategies) ? DUPLICATE_REASON : outcomeAlreadyMet(pulse, ctx);
  if (blocked) {
    const reasons = topReasons([{ text: blocked, priority: 100 }, ...rel.reasons]);
    return { score: round(Math.min(UNFIT_MAX_SCORE, 0.05 + rel.boost * 0.1), 3), reasons, forYou: null, peer };
  }

  if (!check.ok) {
    const first = check.failed[0];
    const sized: Sized = opts.sizeWhenUnfit ? resizePulse(pulse, conditions, ctx) : { forYou: null, blocker: null };
    const lead: Reason[] = first ? [{ text: failReason(first, conditions, ctx), priority: 100 }] : [];
    const reasons = topReasons([...lead, ...rel.reasons]);
    return { score: round(Math.min(UNFIT_MAX_SCORE, 0.05 + rel.boost * 0.1), 3), reasons, forYou: sized.forYou, peer };
  }

  const sized = resizePulse(pulse, conditions, ctx);
  const specificity = Math.min(MAX_SPECIFICITY, check.applied * PER_CONDITION);
  const penalty = sized.forYou ? 0 : pulse.template === 'debt_avalanche' ? NO_SIZE_PENALTY_DEBT : NO_SIZE_PENALTY;
  let score = clamp(BASE + specificity + rel.boost + PEER_BOOST[peer] - penalty, 0, 1);
  // A saving / cap / idle-cash strategy that can't be sized for the viewer (no left-over, nothing idle, little
  // spending there) ranks with the unfit ones. A debt strategy stays visible: the debt is still worth seeing.
  if (!sized.forYou && pulse.template !== 'debt_avalanche') score = Math.min(UNFIT_MAX_SCORE, 0.05 + rel.boost * 0.1);
  const similar = similarActive(pulse, ctx.strategies);
  if (similar) score = Math.max(0, score - SIMILAR_PENALTY);
  const lead: Reason[] = [
    ...(similar ? [{ text: similarReason(similar.title), priority: 200 }] : []),
    ...(sized.blocker ? [{ text: sized.blocker, priority: 100 }] : []),
  ];
  const reasons = topReasons([...lead, ...rel.reasons]);
  return { score: round(score, 3), reasons, forYou: sized.forYou, peer };
}

const completionRate = (p: PulseStrategy): number => (p.triedCount > 0 ? p.completedCount / p.triedCount : 0);

/** Strip a source row to the public PulseStrategy shape. */
export function pulseStrategyOf(p: PulseSource): PulseStrategy {
  return {
    id: p.id, username: p.username, ageBand: p.ageBand, incomeBand: p.incomeBand, title: p.title, description: p.description,
    template: p.template, monthlyAmount: p.monthlyAmount, durationMonths: p.durationMonths, resultText: p.resultText,
    triedCount: p.triedCount, completedCount: p.completedCount, isExample: true,
  };
}

export function pulseCard(p: PulseSource, fit: PulseFit | null): PulseCard {
  const category = p.category ?? (p.template === 'category_cap' ? inferCategory(p) : null);
  return { ...pulseStrategyOf(p), tags: [...p.tags], category, conditions: p.conditions, fit };
}

/** Near-duplicates for this viewer: caps on the same category, or the same resized action. */
function sameActionKey(c: PulseCard): string | null {
  if (c.template === 'category_cap' && c.category) return `cap:${c.category}`;
  return c.fit?.forYou ? `${c.template}:${c.fit.forYou.title}` : null;
}

/** Score ceiling for a near-duplicate of a better card (keeps it out of the top, under "More ideas"). */
export const DUPLICATE_SCORE_CEILING = 0.45;

/**
 * Cards for a viewer, best fit first (ties: completion rate, then id). Without a viewer: by completion
 * rate, fit null. When no strategy's conditions hold, every card is sized anyway so the viewer still
 * gets numbers.
 */
export function rankPulseCards(sources: PulseSource[], ctx: PulseFitContext | null): PulseCard[] {
  const byRate = (a: PulseCard, b: PulseCard): number => completionRate(b) - completionRate(a) || a.id.localeCompare(b.id);
  if (!ctx) return sources.map((p) => pulseCard(p, null)).sort(byRate);
  let fits = sources.map((p) => pulseFit(p, p.conditions, ctx));
  if (sources.length > 0 && sources.every((p) => !checkConditions(p.conditions, ctx).ok)) {
    fits = sources.map((p) => pulseFit(p, p.conditions, ctx, { sizeWhenUnfit: true }));
  }
  const byFit = (a: PulseCard, b: PulseCard): number => (b.fit?.score ?? 0) - (a.fit?.score ?? 0) || byRate(a, b);
  const ranked = sources.map((p, i) => pulseCard(p, fits[i] ?? null)).sort(byFit);
  // Show the best of near-identical examples on top; the others drop below the "for you" line.
  const seen = new Set<string>();
  const deduped = ranked.map((c) => {
    const key = sameActionKey(c);
    if (!key || !c.fit) return c;
    if (!seen.has(key)) {
      seen.add(key);
      return c;
    }
    return { ...c, fit: { ...c.fit, score: Math.min(c.fit.score, DUPLICATE_SCORE_CEILING) } };
  });
  return deduped.sort(byFit);
}

/** The fit for one card, consistent with the list (same "nothing fits" fallback when `allSources` is given). */
export function fitForOne(source: PulseSource, ctx: PulseFitContext, allSources: PulseSource[] = []): PulseFit {
  const nothingFits = allSources.length > 0 && allSources.every((p) => !checkConditions(p.conditions, ctx).ok);
  return pulseFit(source, source.conditions, ctx, { sizeWhenUnfit: nothingFits });
}
