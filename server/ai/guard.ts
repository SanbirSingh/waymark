// Anti-hallucination guard for free-text AI output. Any failure => caller uses its deterministic fallback.
import { scanNumberWords } from './numberWords.ts';

export interface GuardOptions {
  maxChars: number;
  maxSentences?: number;
  /** Extra numbers allowed in addition to those found in the facts (e.g. 3 and 6 for the cushion guideline). */
  extraAllowed?: number[];
  /** Allow line breaks (default false). */
  multiline?: boolean;
}

export type GuardResult = { ok: true } | { ok: false; reason: string };

const UNIT_AFTER_RE = /^[\s-]+(?:days?|weeks?|months?|years?|dollars?|bucks|percent|per\s?cent)\b/i;
const PERCENT_AFTER_RE = /^\s*(?:%|percent\b|per\s?cent\b)/i;
// Digits with optional $, thousands commas, decimals and a suffix (%, k, "percent", "thousand", ...).
const NUM_RE = /(\$)?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(%|k\b|K\b|percent\b|per\s?cent\b)|\s+(hundred|thousand|million|billion)\b)?/gi;
const DIGIT_SCALE: Readonly<Record<string, number>> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };

const BANNED: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(FCAC|CRA|CMHC|OSFI|StatCan|Statistics Canada|Canada Revenue Agency)\b/i, reason: 'source citation' },
  { re: /\baccording to\b/i, reason: 'source citation ("according to")' },
  { re: /\b(XEQT|VEQT|VFV|VGRO|XGRO|ZEQT|XIU|VCN|HISA|Wealthsimple|Questrade|Tangerine|EQ Bank|Bitcoin|Dogecoin|Tesla|TSLA|AAPL|S&P\s?500)\b/i, reason: 'product name or ticker' },
  { re: /\byou (can'?t|cannot|can not) afford\b/i, reason: 'imperative "you can\'t afford"' },
  { re: /\byou (must|have to|need to) (buy|sell|invest)\b/i, reason: 'imperative investment advice' },
  { re: /\b(guaranteed|risk[- ]free)\b/i, reason: 'guarantee language' },
  { re: /\b(stupid|irresponsible|lazy|reckless)\b/i, reason: 'shaming language' },
];
const ALLOWED_ACRONYMS = new Set(['TFSA', 'FHSA', 'RRSP', 'RESP', 'CAD', 'APR', 'CPI', 'CPP', 'OAS', 'GST', 'HST', 'ETA']);
const ACRONYM_RE = /\b[A-Z]{3,5}\b/g;

export interface Token {
  value: number;
  percent: boolean;
  /** A bare fraction word ("half", "a quarter"): may also stand for 50% / 25%. */
  fraction?: boolean;
}

export interface NumberScan {
  tokens: Token[];
  /** Number-word sequences that could not be mapped to a value (e.g. "five six", "nineteen ninety"). */
  unparsed: string[];
}

/** Every number in `text`: digits ("$1,600", "22%", "1.5k", "2 million") and English number words. */
export function scanNumbers(text: string): NumberScan {
  const tokens: Token[] = [];
  const unparsed: string[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const whole = (m[2] ?? '').replace(/,/g, '');
    const n = Number(`${whole}${m[3] ?? ''}`);
    if (!Number.isFinite(n)) continue;
    const suffix = (m[4] ?? '').toLowerCase();
    const scale = DIGIT_SCALE[(m[5] ?? '').toLowerCase()];
    if (suffix === 'k') tokens.push({ value: n * 1000, percent: false });
    else if (scale !== undefined) tokens.push({ value: n * scale, percent: false });
    else tokens.push({ value: n, percent: suffix !== '' });
  }
  for (const run of scanNumberWords(text)) {
    const after = text.slice(run.end);
    // A lone "one" is usually a pronoun ("one thing"); only count it as a number before a unit.
    if (run.loneOne && !UNIT_AFTER_RE.test(after)) continue;
    if (run.value === null) {
      unparsed.push(run.text);
      continue;
    }
    tokens.push({ value: run.value, percent: PERCENT_AFTER_RE.test(after), fraction: run.fraction });
  }
  return { tokens, unparsed };
}

export function extractNumbers(text: string): Token[] {
  return scanNumbers(text).tokens;
}

/** Collect every number mentioned anywhere in the facts (numbers and numbers inside strings). */
export function collectFactNumbers(facts: unknown, acc: number[] = []): number[] {
  if (typeof facts === 'number') {
    if (Number.isFinite(facts)) acc.push(facts);
  } else if (typeof facts === 'string') {
    for (const t of extractNumbers(facts)) acc.push(t.value);
  } else if (Array.isArray(facts)) {
    for (const f of facts) collectFactNumbers(f, acc);
  } else if (typeof facts === 'object' && facts !== null) {
    for (const f of Object.values(facts)) collectFactNumbers(f, acc);
  }
  return acc;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

function close(n: number, f: number): boolean {
  const a = Math.abs(n);
  const b = Math.abs(f);
  const tol = b >= 100 ? 1 : 0.1;
  if (Math.abs(a - b) <= tol + 1e-9) return true;
  if (Math.round(b) === a) return true;
  return Math.abs(round1(b) - a) < 1e-9;
}

export function numberAllowed(token: Token, allowed: number[]): boolean {
  return allowed.some((f) => close(token.value, f)
    || (token.percent && close(token.value, f * 100))
    || (token.fraction === true && close(token.value * 100, f)));
}

/** Sentence split used by the guard's sentence cap. */
export function splitSentences(text: string): string[] {
  return text.trim().split(/(?<=[.!?])\s+(?=[A-Z"'$])/).filter((s) => s.trim().length > 0);
}

export function guardText(text: string, facts: unknown, opts: GuardOptions): GuardResult {
  const t = text.trim();
  if (t.length === 0) return { ok: false, reason: 'empty' };
  if (t.length > opts.maxChars) return { ok: false, reason: `too long (${t.length} > ${opts.maxChars})` };
  if (!opts.multiline && /[\r\n]/.test(t)) return { ok: false, reason: 'contains line breaks' };
  if (/[*#`]|^\s*[-•]\s/m.test(t)) return { ok: false, reason: 'contains markdown' };
  if (opts.maxSentences !== undefined) {
    const sentences = splitSentences(t);
    if (sentences.length > opts.maxSentences) return { ok: false, reason: `too many sentences (${sentences.length})` };
  }
  for (const b of BANNED) if (b.re.test(t)) return { ok: false, reason: b.reason };
  for (const m of t.matchAll(ACRONYM_RE)) {
    if (!ALLOWED_ACRONYMS.has(m[0])) return { ok: false, reason: `unknown acronym or ticker "${m[0]}"` };
  }
  const allowed = [...collectFactNumbers(facts), ...(opts.extraAllowed ?? [])];
  const scan = scanNumbers(t);
  if (scan.unparsed.length > 0) return { ok: false, reason: `unrecognised number words: "${scan.unparsed[0] ?? ''}"` };
  for (const token of scan.tokens) {
    if (!numberAllowed(token, allowed)) return { ok: false, reason: `number not in facts: ${token.value}` };
  }
  return { ok: true };
}
