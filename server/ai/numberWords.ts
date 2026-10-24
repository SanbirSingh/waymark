// English number-word parser shared by the guard and the parse tasks.
// "twenty-two" → 22, "a hundred" → 100, "fifteen hundred" → 1500, "one and a half" → 1.5,
// "half" → 0.5, "two point five" → 2.5. Sequences that don't form a valid number ("five six",
// "nineteen ninety") come back with value null so callers can reject them.

const SMALL: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Readonly<Record<string, number>> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES: Readonly<Record<string, number>> = { thousand: 1e3, million: 1e6, billion: 1e9 };

const ARTICLES = new Set(['a', 'an']);
const FRACTION_WORDS = new Set(['half', 'quarter', 'quarters']);

const has = (rec: Readonly<Record<string, number>>, w: string | undefined): w is string =>
  w !== undefined && Object.prototype.hasOwnProperty.call(rec, w);
const isCardinal = (w: string | undefined): boolean => has(SMALL, w) || has(TENS, w);
const isMultiplier = (w: string | undefined): boolean => w === 'hundred' || has(SCALES, w);
const isDigitWord = (w: string | undefined): boolean => has(SMALL, w) && (SMALL[w] ?? 99) <= 9;

const isNumberish = (w: string): boolean =>
  isCardinal(w) || isMultiplier(w) || FRACTION_WORDS.has(w) || w === 'point' || w === 'and' || ARTICLES.has(w);
/** Words that carry a value on their own (connectors like "and"/"a"/"point" do not). */
const isValueWord = (w: string): boolean => isCardinal(w) || isMultiplier(w) || FRACTION_WORDS.has(w);

interface Word { w: string; start: number; end: number }

export interface NumberRun {
  /** The matched words as written. */
  text: string;
  start: number;
  end: number;
  /** Parsed value, or null when the words don't form a valid number. */
  value: number | null;
  /** True for a bare fraction ("half", "a quarter"): may stand for 50% / 25%. */
  fraction: boolean;
  /** True when the run is just the word "one" (usually a pronoun: "one thing"). */
  loneOne: boolean;
}

type Prev = 'none' | 'small' | 'teen' | 'tens' | 'hundred' | 'scale' | 'and';

/** Integer part: "two hundred and five thousand three" etc. Returns null on any ungrammatical sequence. */
function parseInteger(ws: string[]): number | null {
  if (ws.length === 0) return null;
  if (ws.includes('zero')) return ws.length === 1 ? 0 : null;
  let total = 0;
  let group = 0;
  let groupHasHundred = false;
  let lastScale = Number.POSITIVE_INFINITY;
  let prev: Prev = 'none';
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const next = ws[i + 1];
    if (w === undefined) return null;
    if (ARTICLES.has(w)) {
      if (prev !== 'none' || !isMultiplier(next)) return null;
      group = 1;
      prev = 'small';
    } else if (w === 'and') {
      if ((prev !== 'hundred' && prev !== 'scale') || !isCardinal(next)) return null;
      prev = 'and';
    } else if (has(SMALL, w)) {
      const v = SMALL[w] ?? 0;
      if (prev === 'small' || prev === 'teen') return null;
      if (prev === 'tens' && (v < 1 || v > 9)) return null;
      group += v;
      prev = v >= 10 ? 'teen' : 'small';
    } else if (has(TENS, w)) {
      if (prev === 'small' || prev === 'teen' || prev === 'tens') return null;
      group += TENS[w] ?? 0;
      prev = 'tens';
    } else if (w === 'hundred') {
      if (groupHasHundred || prev === 'scale' || prev === 'and' || group >= 100) return null;
      group = (group === 0 ? 1 : group) * 100;
      groupHasHundred = true;
      prev = 'hundred';
    } else if (has(SCALES, w)) {
      const scale = SCALES[w] ?? 1;
      if (prev === 'and' || scale >= lastScale) return null;
      total += (group === 0 ? 1 : group) * scale;
      group = 0;
      groupHasHundred = false;
      lastScale = scale;
      prev = 'scale';
    } else {
      return null;
    }
  }
  if (prev === 'and') return null;
  return total + group;
}

interface SegValue { value: number | null; fraction: boolean }

/** Value of one segment, including fractional tails ("and a half") and "point" decimals. */
function segmentValue(ws: string[]): SegValue {
  const n = ws.length;
  const last = ws[n - 1];
  let head = ws;
  let frac = 0;
  const unitArticle = (w: string | undefined): boolean => w === 'a' || w === 'an' || w === 'one';

  if (last === 'half' || last === 'quarter' || last === 'quarters') {
    const fracValue = last === 'half' ? 0.5 : last === 'quarter' ? 0.25 : 0.75;
    const lead = ws[n - 2];
    const leadOk = last === 'quarters' ? lead === 'three' : unitArticle(lead);
    if (n === 1 && last === 'half') {
      head = [];
    } else if (n === 2 && leadOk) {
      head = [];
    } else if (n >= 4 && leadOk && ws[n - 3] === 'and') {
      head = ws.slice(0, n - 3);
    } else {
      return { value: null, fraction: false };
    }
    frac = fracValue;
  }
  if (head.some((w) => FRACTION_WORDS.has(w))) return { value: null, fraction: false };

  const pointAt = head.indexOf('point');
  if (pointAt >= 0) {
    if (frac !== 0) return { value: null, fraction: false };
    const decimals = head.slice(pointAt + 1);
    if (decimals.length === 0 || !decimals.every((d) => isDigitWord(d))) return { value: null, fraction: false };
    frac = Number(`0.${decimals.map((d) => String(SMALL[d] ?? 0)).join('')}`);
    head = head.slice(0, pointAt);
    if (head.length === 0) return { value: null, fraction: false };
  }

  if (head.length === 0) return { value: frac > 0 ? frac : null, fraction: frac > 0 };
  const int = parseInteger(head);
  if (int === null) return { value: null, fraction: false };
  return { value: int + frac, fraction: false };
}

/** Split a raw run of number-ish words at connectors that join two separate numbers ("two and three"). */
function segmentRun(run: Word[]): Word[][] {
  const segs: Word[][] = [];
  let cur: Word[] = [];
  const cut = (): void => {
    if (cur.some((x) => isValueWord(x.w))) segs.push(cur);
    cur = [];
  };
  for (let i = 0; i < run.length; i++) {
    const x = run[i];
    if (x === undefined) continue;
    const next = run[i + 1]?.w;
    const next2 = run[i + 2]?.w;
    const prev = cur[cur.length - 1]?.w;
    if (x.w === 'and') {
      const fracTail = ((next === 'a' || next === 'an' || next === 'one') && (next2 === 'half' || next2 === 'quarter'))
        || (next === 'three' && next2 === 'quarters');
      const joinsInteger = isMultiplier(prev) && isCardinal(next);
      if (prev !== undefined && prev !== 'and' && (fracTail || joinsInteger)) cur.push(x);
      else cut();
      continue;
    }
    if (ARTICLES.has(x.w)) {
      if (isMultiplier(next) || next === 'half' || next === 'quarter') {
        if (prev !== undefined && prev !== 'and') cut();
        cur.push(x);
      } else {
        cut();
      }
      continue;
    }
    if (x.w === 'point') {
      if (prev !== undefined && isValueWord(prev) && isDigitWord(next)) cur.push(x);
      else cut();
      continue;
    }
    cur.push(x);
  }
  cut();
  // Drop leading connectors that can't start a number, and a lone "quarter(s)" ("next quarter").
  return segs
    .map((s) => {
      let k = 0;
      while (k < s.length && (s[k]?.w === 'and' || s[k]?.w === 'point')) k++;
      return s.slice(k);
    })
    .filter((s) => s.length > 0 && !(s.length === 1 && (s[0]?.w === 'quarter' || s[0]?.w === 'quarters')));
}

/** Find every number-word sequence in `text` and parse it. */
export function scanNumberWords(text: string): NumberRun[] {
  const words: Word[] = [];
  for (const m of text.matchAll(/[a-z]+/gi)) {
    words.push({ w: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length });
  }
  const runs: Word[][] = [];
  let cur: Word[] = [];
  for (const x of words) {
    const prev = cur[cur.length - 1];
    const adjacent = prev !== undefined && /^[\s\-‐‑]+$/.test(text.slice(prev.end, x.start));
    if (!adjacent && cur.length > 0) {
      runs.push(cur);
      cur = [];
    }
    if (isNumberish(x.w)) cur.push(x);
    else if (cur.length > 0) {
      runs.push(cur);
      cur = [];
    }
  }
  if (cur.length > 0) runs.push(cur);

  const out: NumberRun[] = [];
  for (const run of runs) {
    for (let seg of segmentRun(run)) {
      // "3 hundred", "1.5 million": the digit parser owns the multiplier.
      const first = seg[0];
      if (first && isMultiplier(first.w) && /\d\s*$/.test(text.slice(0, first.start))) seg = seg.slice(1);
      const head = seg[0];
      const tail = seg[seg.length - 1];
      if (!head || !tail || !seg.some((x) => isValueWord(x.w))) continue;
      const { value, fraction } = segmentValue(seg.map((x) => x.w));
      out.push({
        text: text.slice(head.start, tail.end),
        start: head.start,
        end: tail.end,
        value,
        fraction,
        loneOne: seg.length === 1 && head.w === 'one',
      });
    }
  }
  return out;
}

/** Parse a whole phrase as one number ("twenty-two", "a hundred"); null if it isn't exactly one valid number. */
export function wordsToNumber(phrase: string): number | null {
  const runs = scanNumberWords(phrase);
  if (runs.length !== 1) return null;
  const r = runs[0];
  if (!r || phrase.slice(0, r.start).trim() !== '' || phrase.slice(r.end).trim() !== '') return null;
  return r.value;
}
