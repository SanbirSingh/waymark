import { z } from 'zod';
import type { GoalKind } from '../../../shared/types.ts';
import { guardText } from '../guard.ts';
import { scanNumberWords } from '../numberWords.ts';
import type { AiProvider } from '../provider.ts';
import { system, wrapUser } from '../prompts.ts';
import { addDays, addMonths, parseIso } from './common.ts';

export interface ParseGoalInput {
  text: string;
  today: string;
  monthlyTakeHome: number;
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}
export interface ParsedGoal { kind: GoalKind; label: string; targetAmount: number | null; targetDate: string | null }

export const GOAL_KINDS = ['emergency_fund', 'save_for_home', 'pay_off_debt', 'cut_spending', 'big_purchase', 'start_investing', 'get_organized'] as const;
const goalSchema = z.object({
  kind: z.enum(GOAL_KINDS),
  label: z.string(),
  targetAmount: z.number().nullable(),
  targetDate: z.string().nullable().describe('YYYY-MM-DD or null'),
});

// ---------------- time frames ("in 18 months", "in two and a half years", "by 2028") ----------------
interface Span { start: number; end: number }
export interface Timeframe extends Span {
  date: string;
  /** Range an AI-computed date may fall in and still count as the same time frame. */
  min: string;
  max: string;
}

const UNIT_RE = /\b(days?|weeks?|months?|years?|yrs?)\b/gi;
const YEAR_RE = /\b(?:(in|by|before|until|for)\s+)?((?:19|20)\d{2})\b(?!\s*(?:k\b|thousand|dollars|bucks))/gi;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const MONTH_TF_RE = /\b(?:(by|in|until|before|end of|by the end of|next)\s+)?(january|february|march|april|may|june|july|august|september|october|november|december|sept)\b(?:\s+((?:19|20)\d{2}))?(\s+(?:is fine|works|is ok(?:ay)?|would work|is good))?/gi;
/**
 * Seasons and named days. Rule: a season means its START (people say "by next summer" for a trip
 * before the summer): spring Mar 20, summer Jun 21, fall/autumn Sep 22, winter Dec 21 — the next such
 * date after today, for "this" and "next" alike. "end of the year" = Dec 31, "end of next year" = Dec 31
 * next year, "by Christmas" = Dec 25 (next one), "in the new year" = Jan 31 next year. "by my birthday"
 * and other personal dates give no date.
 */
const SEASON_START: Readonly<Record<string, string>> = { spring: '03-20', summer: '06-21', fall: '09-22', autumn: '09-22', winter: '12-21' };
const SEASON_RE = /\b(?:by|before|until|for|in|this|next|over|during)\s+(?:the\s+)?(?:(this|next)\s+)?(spring|summer|fall|autumn|winter)\b/gi;
const YEAR_END_RE = /\b(?:(?:by|before|until|at|for)\s+)?(?:the\s+)?(?:end of (?:the |this )?year|year[- ]end|end of (next) year)\b/gi;
const CHRISTMAS_RE = /\b(?:by|before|until|for|at|over)\s+(?:the\s+)?(christmas|xmas|the holidays)\b/gi;
const NEW_YEAR_RE = /\bin the new year\b/gi;

function namedDates(text: string, today: string): Timeframe[] {
  const year = Number(today.slice(0, 4));
  const nextOccurrence = (mmdd: string): string => (`${year}-${mmdd}` > today ? `${year}-${mmdd}` : `${year + 1}-${mmdd}`);
  const out: Timeframe[] = [];
  const push = (date: string, start: number, end: number, min: string, max: string): void => {
    if (date > today) out.push({ date, start, end, min, max });
  };
  for (const m of text.matchAll(SEASON_RE)) {
    const mmdd = SEASON_START[(m[2] ?? '').toLowerCase()];
    if (!mmdd) continue;
    const date = nextOccurrence(mmdd);
    push(date, m.index, m.index + m[0].length, addMonths(date, -1), addMonths(date, 3)); // anywhere in that season is fine
  }
  for (const m of text.matchAll(YEAR_END_RE)) {
    const date = m[1] ? `${year + 1}-12-31` : `${year}-12-31`;
    push(date, m.index, m.index + m[0].length, addMonths(date, -1), addMonths(date, 1));
  }
  for (const m of text.matchAll(CHRISTMAS_RE)) {
    const date = nextOccurrence('12-25');
    push(date, m.index, m.index + m[0].length, addMonths(date, -1), addMonths(date, 1));
  }
  for (const m of text.matchAll(NEW_YEAR_RE)) {
    const date = `${year + 1}-01-31`;
    push(date, m.index, m.index + m[0].length, addMonths(date, -1), addMonths(date, 1));
  }
  return out;
}

const RATE_ARTICLE_LEAD = /\b(in|within|over|for|by|about|than|next|after)\s+$/i;

function dateAfter(today: string, n: number, unit: string): string {
  const u = unit.toLowerCase();
  if (u.startsWith('day')) return addDays(today, Math.round(n));
  if (u.startsWith('week')) return addDays(today, Math.round(n * 7));
  const months = u.startsWith('month') ? n : n * 12;
  return Number.isInteger(months) ? addMonths(today, months) : addDays(today, Math.round(months * 30.44));
}

/** The quantity written right before a unit word: digits, number words, or "a"/"an" after "in"/"within"/... */
function quantityBefore(text: string, unitStart: number): { n: number; start: number } | null {
  const before = text.slice(0, unitStart);
  const digits = /(\d+(?:\.\d+)?)\s*-?\s*$/.exec(before);
  if (digits) return { n: Number(digits[1]), start: digits.index };
  const words = scanNumberWords(before).filter((r) => r.value !== null && /^[\s-]*$/.test(before.slice(r.end)));
  const run = words[words.length - 1];
  if (run && run.value !== null) return { n: run.value, start: run.start };
  const article = /\b(an?)\s+$/i.exec(before);
  if (article && RATE_ARTICLE_LEAD.test(before.slice(0, article.index))) return { n: 1, start: article.index };
  return null;
}

/** Every time frame in the text, in order of appearance. "$500 a month" is a rate, not a time frame. */
export function findTimeframes(text: string, today: string): Timeframe[] {
  const out: Timeframe[] = [];
  const tolerance = (date: string): Pick<Timeframe, 'min' | 'max'> => ({ min: addMonths(date, -1), max: addMonths(date, 1) });
  const halfYear = /\b(?:a|one)\s+(year|month)\s+and\s+a\s+half\b/gi;
  for (const m of text.matchAll(halfYear)) {
    const date = dateAfter(today, 1.5, m[1] ?? 'year');
    out.push({ date, start: m.index, end: m.index + m[0].length, ...tolerance(date) });
  }
  for (const m of text.matchAll(UNIT_RE)) {
    if (out.some((t) => m.index >= t.start && m.index < t.end)) continue;
    const q = quantityBefore(text, m.index);
    if (!q || !(q.n > 0)) continue;
    const date = dateAfter(today, q.n, m[1] ?? 'month');
    out.push({ date, start: q.start, end: m.index + m[0].length, ...tolerance(date) });
  }
  out.push(...namedDates(text, today).filter((n) => !out.some((t) => n.start < t.end && n.end > t.start)));
  const nextYear = /\b(next|this) year\b/i.exec(text);
  if (nextYear && !out.some((t) => nextYear.index >= t.start && nextYear.index < t.end)) {
    const date = addMonths(today, 12);
    out.push({ date, start: nextYear.index, end: nextYear.index + nextYear[0].length, ...tolerance(date) });
  }
  const thisYear = Number(today.slice(0, 4));
  // Month names: "by July", "July is fine", "end of March 2027" → last day of the next such month (or that year's).
  for (const m of text.matchAll(MONTH_TF_RE)) {
    const lead = m[1];
    const name = (m[2] ?? '').toLowerCase();
    const yearText = m[3];
    const tail = m[4];
    if (!lead && !tail && !yearText) continue; // a bare month name is too vague ("march" the verb, "may")
    if (name === 'may' && !lead) continue;
    const monthIdx = MONTHS.findIndex((mm) => name.startsWith(mm)) + 1;
    if (monthIdx <= 0) continue;
    const nowMonth = Number(today.slice(5, 7));
    const year = yearText ? Number(yearText) : monthIdx > nowMonth ? thisYear : thisYear + 1;
    const last = new Date(Date.UTC(year, monthIdx, 0)).getUTCDate();
    const date = `${year}-${String(monthIdx).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
    if (date <= today) continue;
    out.push({ date, start: m.index, end: m.index + m[0].length, min: addMonths(date, -1), max: addMonths(date, 1) });
  }
  for (const m of text.matchAll(YEAR_RE)) {
    if (out.some((t) => m.index >= t.start && m.index < t.end)) continue;
    const yearAt = m.index + m[0].length - 4;
    if (text.slice(0, yearAt).trimEnd().endsWith('$')) continue;
    const year = Number(m[2]);
    if (!(year >= thisYear && year <= thisYear + 60)) continue;
    const by = /^(by|before|until)$/i.test(m[1] ?? '');
    const date = by ? `${year}-01-01` : `${year}-12-31`;
    if (date <= today) continue;
    out.push({ date, start: m.index, end: m.index + m[0].length, min: addMonths(`${year}-01-01`, -1), max: addMonths(`${year}-12-31`, 1) });
  }
  return out.sort((a, b) => a.start - b.start);
}

const blank = (text: string, spans: Span[]): string =>
  spans.reduce((t, s) => t.slice(0, s.start) + ' '.repeat(s.end - s.start) + t.slice(s.end), text);

/** Every dollar amount the user actually wrote (digits, "3k", "three thousand"), excluding durations and years. */
export function userAmounts(text: string, today: string = new Date().toISOString().slice(0, 10)): number[] {
  const lower = blank(text.toLowerCase(), findTimeframes(text, today));
  const out: number[] = [];
  for (const m of lower.matchAll(/(\$\s?)?(\d{1,3}(?:[, ]\d{3}(?!\d))+|\d+)(\.\d+)?(\s?k\b|\s?thousand\b)?/g)) {
    const raw = (m[2] ?? '').replace(/[, ]/g, '');
    const n = Number(`${raw}${m[3] ?? ''}`) * (m[4] ? 1000 : 1);
    if (!Number.isFinite(n)) continue;
    // A bare 4-digit 1900-2100 number is a year ("buy a car in 2028"), not an amount — unless $/k/thousand/dollars mark it.
    const moneyAfter = /^\s*(dollars?|bucks|cad)\b/.test(lower.slice(m.index + m[0].length));
    const looksLikeYear = !m[1] && !m[4] && !m[3] && !moneyAfter && /^\d{4}$/.test(raw) && n >= 1900 && n <= 2100;
    if (looksLikeYear) continue;
    if (m[1] || m[4] || n >= 100) out.push(n);
  }
  for (const run of scanNumberWords(lower)) {
    if (run.value === null || run.value <= 0) continue;
    const dollars = /^[\s-]+(dollars?|bucks)\b/.test(lower.slice(run.end));
    if (run.value >= 100 || dollars) out.push(run.value);
  }
  return out;
}

export const KIND_RULES: Array<{ re: RegExp; kind: GoalKind }> = [
  { re: /\b(pay(ing)? off|debt|credit card|loan|line of credit|owe)\b/i, kind: 'pay_off_debt' },
  { re: /\b(house|home|condo|down ?payment|fhsa|first home|apartment)\b/i, kind: 'save_for_home' },
  { re: /\b(emergency|rainy day|cushion|safety net|buffer)\b/i, kind: 'emergency_fund' },
  { re: /\b(invest(ing|ment|ments)?|tfsa|rrsp|stocks|retire|retirement)\b/i, kind: 'start_investing' },
  { re: /\b(cut|reduce|spend less|spending less|overspend|stop spending)\b/i, kind: 'cut_spending' },
  { re: /\b(organi[sz]e|get a handle|track(ing)?|budget)\b/i, kind: 'get_organized' },
  { re: /\b(buy|purchase|car|vacation|trip|laptop|wedding|iphone|travel)\b/i, kind: 'big_purchase' },
  { re: /\bsave|saving\b/i, kind: 'emergency_fund' },
];

export const makeLabel = (text: string): string => {
  const t = text.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 60);
};

export function fallbackParseGoal(text: string, today: string): ParsedGoal | null {
  if (text.trim().length === 0) return null;
  const kind = KIND_RULES.find((r) => r.re.test(text))?.kind;
  if (!kind) return null;
  const amounts = userAmounts(text, today);
  return { kind, label: makeLabel(text), targetAmount: amounts[0] ?? null, targetDate: findTimeframes(text, today)[0]?.date ?? null };
}

/** The AI date only stands when the user gave a time frame and the date matches it (±1 month); else the parsed one. */
function checkTargetDate(aiDate: string | null, text: string, today: string): string | null {
  const tf = findTimeframes(text, today)[0];
  if (!tf) return null;
  if (aiDate && parseIso(aiDate) && aiDate > today && aiDate >= tf.min && aiDate <= tf.max) return aiDate;
  return tf.date;
}

export function sanitizeGoal(g: z.infer<typeof goalSchema>, text: string, today: string): ParsedGoal | null {
  const aiLabel = g.label.trim().replace(/\s+/g, ' ');
  if (aiLabel.length === 0) return null;
  // Numbers in the label must come from the user's own words; otherwise use their sentence.
  const label = guardText(aiLabel, [text], { maxChars: 60, maxSentences: 1 }).ok ? aiLabel : makeLabel(text);
  const stated = userAmounts(text, today);
  let amount: number | null = g.targetAmount;
  if (amount !== null && !(amount > 0 && stated.some((s) => Math.abs(s - (amount ?? 0)) < 1))) amount = null; // never invent
  return { kind: g.kind, label, targetAmount: amount, targetDate: checkTargetDate(g.targetDate, text, today) };
}

export async function parseGoal(provider: AiProvider, input: ParseGoalInput): Promise<ParsedGoal | null> {
  if (input.text.trim().length === 0) return null;
  try {
    const res = await provider.complete({
      task: 'parse_goal',
      system: system(`Turn the user's goal sentence into a structured goal.
kind is one of: ${GOAL_KINDS.join(', ')}.
label: short friendly restatement (max 60 chars) using the user's own words; only numbers the user wrote.
targetAmount: ONLY a dollar amount the user explicitly wrote; otherwise null. A year like 2028 is a date, not an amount. Never derive an amount from income or guess one.
targetDate: only if the user gave a time frame; compute it from TODAY as YYYY-MM-DD (e.g. "in six months"); otherwise null.`),
      prompt: `TODAY: ${input.today}\nGoal sentence: ${wrapUser(input.text)}`,
      schema: goalSchema,
      signal: input.signal,
    });
    if (res.ok) {
      const g = sanitizeGoal(res.value, input.text, input.today);
      if (g) return g;
    }
  } catch {
    // fall through
  }
  return fallbackParseGoal(input.text, input.today);
}
