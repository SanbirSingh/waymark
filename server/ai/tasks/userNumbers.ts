// Numbers the user actually wrote: shared by every task that must not invent amounts.
import { scanNumberWords } from '../numberWords.ts';

const AGO_RE = /\b\d{1,2} (days?|weeks?) ago\b/g;
const DIGIT_AMOUNT_RE = /(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(\s?k\b|\s+thousand\b)?/g;

export interface StatedNumber { n: number; dollar: boolean }

/** Every number the user wrote (digits, "1.2k", "forty"), excluding "3 days ago"-style offsets. */
export function statedNumbers(lower: string): StatedNumber[] {
  const cleaned = lower.replace(AGO_RE, ' ');
  const found: StatedNumber[] = [];
  for (const m of cleaned.matchAll(DIGIT_AMOUNT_RE)) {
    const base = Number(`${(m[2] ?? '').replace(/,/g, '')}${m[3] ?? ''}`);
    found.push({ n: m[4] ? base * 1000 : base, dollar: Boolean(m[1]) });
  }
  for (const run of scanNumberWords(cleaned)) {
    if (run.value === null || run.value <= 0) continue;
    if (run.loneOne && !/^[\s-]+(dollars?|bucks)\b/.test(cleaned.slice(run.end))) continue;
    found.push({ n: run.value, dollar: false });
  }
  return found.filter((f) => Number.isFinite(f.n));
}

export function findAmount(lower: string): number | null {
  const found = statedNumbers(lower);
  const pick = found.find((f) => f.dollar) ?? found[0];
  return pick && pick.n > 0 ? Math.round(pick.n * 100) / 100 : null;
}

/** True when `amount` is a number the user wrote, or a sum of several numbers they wrote. */
export function amountStated(amount: number, text: string): boolean {
  const nums = statedNumbers(text.toLowerCase()).map((f) => f.n).filter((n) => n > 0);
  const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;
  if (nums.some((n) => same(n, amount))) return true;
  if (nums.length < 2 || nums.length > 6) return nums.length > 6 && same(nums.reduce((a, b) => a + b, 0), amount);
  for (let mask = 1; mask < 1 << nums.length; mask++) {
    let sum = 0;
    let count = 0;
    nums.forEach((n, i) => {
      if (mask & (1 << i)) { sum += n; count += 1; }
    });
    if (count >= 2 && same(sum, amount)) return true;
  }
  return false;
}

/** True when `n` is exactly one of the numbers in the user's text (no sums). */
export function numberInText(n: number, text: string): boolean {
  return statedNumbers(text.toLowerCase()).some((f) => Math.abs(f.n - n) < 0.005);
}

/** The first dollar-marked number in the text, else the first number; null if none. */
export function firstAmount(text: string): number | null {
  return findAmount(text.toLowerCase());
}
