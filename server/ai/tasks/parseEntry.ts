import { z } from 'zod';
import type { ParseEntryResponse } from '../../../shared/api.ts';
import type { TxCategory } from '../../../shared/categories.ts';
import { guardText } from '../guard.ts';
import type { AiProvider } from '../provider.ts';
import { system, wrapUser } from '../prompts.ts';
import {
  addDays, categoryLabel, categoryMenu, clarifyOptions, fmtMoney, isIncomeCategory, parseIso, txCategorySchema,
  weekdayOf, WEEKDAYS,
} from './common.ts';
import { amountStated, findAmount } from './userNumbers.ts';

export interface ParseEntryInput {
  text: string;
  today: string;
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}

export const entrySchema = z.object({
  amount: z.number(),
  direction: z.enum(['in', 'out']),
  merchant: z.string(),
  category: txCategorySchema,
  date: z.string().describe('YYYY-MM-DD'),
  note: z.string().nullable(),
  confidence: z.enum(['high', 'low']),
  question: z.string().nullable(),
  options: z.array(txCategorySchema),
});
type EntryOut = z.infer<typeof entrySchema>;

// ---------------- deterministic fallback ----------------
interface MerchantRule { re: RegExp; merchant: string; category: TxCategory; ambiguous?: TxCategory[] }
// First match wins, so specific names come before generic ones (Uber Eats before Uber).
const MERCHANTS: MerchantRule[] = [
  { re: /\buber\s?eats\b/, merchant: 'Uber Eats', category: 'food_delivery' },
  { re: /\bdoor\s?dash\b/, merchant: 'DoorDash', category: 'food_delivery' },
  { re: /\bskip( the dishes)?\b/, merchant: 'SkipTheDishes', category: 'food_delivery' },
  { re: /\buber\b/, merchant: 'Uber', category: 'rideshare' },
  { re: /\blyft\b/, merchant: 'Lyft', category: 'rideshare' },
  { re: /\bcostco\b/, merchant: 'Costco', category: 'groceries', ambiguous: ['groceries', 'household', 'shopping'] },
  { re: /\bwalmart\b/, merchant: 'Walmart', category: 'groceries', ambiguous: ['groceries', 'household', 'shopping'] },
  { re: /\bamazon\b/, merchant: 'Amazon', category: 'shopping', ambiguous: ['shopping', 'household', 'entertainment'] },
  { re: /\bcanadian tire\b/, merchant: 'Canadian Tire', category: 'shopping', ambiguous: ['shopping', 'car_maintenance', 'household'] },
  { re: /\bshoppers\b/, merchant: 'Shoppers Drug Mart', category: 'health', ambiguous: ['health', 'personal_care', 'household'] },
  { re: /\bdollarama\b/, merchant: 'Dollarama', category: 'household', ambiguous: ['household', 'shopping'] },
  { re: /\bikea\b/, merchant: 'IKEA', category: 'shopping', ambiguous: ['shopping', 'household', 'home_maintenance'] },
  { re: /\bhome depot\b|\brona\b|\blowe'?s\b/, merchant: 'Hardware store', category: 'home_maintenance' },
  { re: /\bpetsmart\b|\bpet valu\b/, merchant: 'Pet store', category: 'pets' },
  { re: /\bstarbucks\b/, merchant: 'Starbucks', category: 'restaurants' },
  { re: /\btim hortons\b|\btims\b/, merchant: 'Tim Hortons', category: 'restaurants' },
  { re: /\bnetflix\b/, merchant: 'Netflix', category: 'subscriptions' },
  { re: /\bspotify\b/, merchant: 'Spotify', category: 'subscriptions' },
  { re: /\bdisney\s?(\+|plus)|\bcrave\b|\bapple music\b|\byoutube premium\b/, merchant: 'Streaming', category: 'subscriptions' },
  { re: /\bloblaws\b|\bsobeys\b|\bno frills\b|\bfreshco\b|\bsafeway\b|\bfood basics\b|\bsuperstore\b|\bfarm boy\b|\bt ?& ?t\b/, merchant: 'Grocery store', category: 'groceries' },
  { re: /\bpresto\b|\bttc\b|\bcompass card\b|\bopus\b|\bgo transit\b|\boc transpo\b/, merchant: 'Transit', category: 'transit' },
  { re: /\bpetro[- ]?canada\b|\bshell\b|\besso\b|\bultramar\b|\bpioneer\b/, merchant: 'Gas station', category: 'gas' },
  { re: /\brogers\b|\bbell\b|\btelus\b|\bfido\b|\bkoodo\b|\bfreedom mobile\b|\bvideotron\b/, merchant: 'Phone/Internet', category: 'phone_internet' },
  { re: /\benbridge\b|\bhydro one\b|\bbc hydro\b|\bfortis\b/, merchant: 'Utilities', category: 'utilities' },
  { re: /\bosap\b|\bnslsc\b/, merchant: 'Student loan', category: 'loan_payment' },
];
// Spending keywords, first match wins (so "property tax" beats "taxes", "gas bill" beats "gas").
const KEYWORDS: Array<{ re: RegExp; category: TxCategory }> = [
  { re: /\bproperty tax(es)?\b/, category: 'property_tax' },
  { re: /\b(bank|atm|overdraft|nsf|service|monthly|annual|late|account|foreign transaction) (fee|fees|charge)\b|\binterest charged?\b|\boverdraft\b/, category: 'fees' },
  { re: /\b(taxes|income tax|tax bill|tax payment|tax owing|owed tax)\b/, category: 'taxes' },
  { re: /\b(car payment|car loan|loan payment|credit card payment|card payment|student loan|line of credit|loc payment|debt payment|debt)\b/, category: 'loan_payment' },
  { re: /\b(mortgage)\b/, category: 'mortgage' },
  { re: /\b(rent)\b/, category: 'rent' },
  { re: /\b(gas bill|natural gas|hydro|electric|electricity|water bill|utilities|heating)\b/, category: 'utilities' },
  { re: /\b(groceries|grocery)\b/, category: 'groceries' },
  { re: /\b(paper towels?|toilet paper|detergent|cleaning (supplies|products)|household|dish soap|laundry|trash bags|garbage bags)\b/, category: 'household' },
  { re: /\b(oil change|car wash|tires?|mechanic|car repairs?|parking|tune[- ]?up)\b/, category: 'car_maintenance' },
  { re: /\b(plumber|electrician|handyman|repairs?|renovation|contractor|furnace|appliance)\b/, category: 'home_maintenance' },
  { re: /\b(delivery)\b/, category: 'food_delivery' },
  { re: /\b(restaurant|lunch|dinner|breakfast|brunch|coffee|cafe|pizza|burger|takeout|sushi|drinks)\b/, category: 'restaurants' },
  { re: /\b(haircut|salon|barber|spa|nails|makeup|cosmetics)\b/, category: 'personal_care' },
  { re: /\b(gas|fuel|gasoline|fill(ed)? up)\b/, category: 'gas' },
  { re: /\b(taxi|cab|rideshare|ride share)\b/, category: 'rideshare' },
  { re: /\b(bus|transit|subway|train|metro pass|streetcar|fare|transit pass)\b/, category: 'transit' },
  { re: /\b(phone|internet|wifi|cell)\b/, category: 'phone_internet' },
  { re: /\b(insurance)\b/, category: 'insurance' },
  { re: /\b(pharmacy|doctor|dentist|prescription|physio|medication|vitamins|glasses|contacts|therapy|optometrist)\b/, category: 'health' },
  { re: /\b(vet|pet food|dog food|cat food|pets?|dog|cat|kibble|litter)\b/, category: 'pets' },
  { re: /\b(daycare|childcare|babysitter|nanny|day camp)\b/, category: 'childcare' },
  { re: /\b(tuition|textbooks?|course|courses|class|classes|school|college|university|workshop)\b/, category: 'education' },
  { re: /\b(donation|donated|donate|charity|church|tithe|gofundme)\b/, category: 'donations' },
  { re: /\b(gift|present|birthday)\b/, category: 'gifts' },
  { re: /\b(flight|hotel|airbnb|vacation|trip)\b/, category: 'travel' },
  { re: /\b(movie|movies|cinema|concert|game|games|tickets)\b/, category: 'entertainment' },
  { re: /\b(subscription)\b/, category: 'subscriptions' },
  { re: /\b(invest|investing|investment|etf|stocks?|index fund|tfsa|rrsp|fhsa|resp)\b/, category: 'investments' },
  { re: /\b(savings|emergency fund|put away)\b/, category: 'transfer_savings' },
  { re: /\b(clothes|clothing|shoes|shopping|jacket)\b/, category: 'shopping' },
];
/** Money coming in. */
const INCOME_RE = /\b(got paid|paycheque|paycheck|salary|payroll|wages|direct deposit|deposit(ed)?|received|got back|refund(ed)?|reimburs\w*|cash ?back|income|ccb|child benefit|(gst|hst|gst\/hst) credit|ei payment|employment insurance|carbon rebate|freelance (payment|income|gig)|side hustle|client paid|invoice paid|sold|e-?transfer from)\b/;
const INCOME_KEYWORDS: Array<{ re: RegExp; category: TxCategory }> = [
  { re: /\b(ccb|child benefit|(gst|hst|gst\/hst) credit|ei\b|employment insurance|cerb|oas|cpp|carbon rebate|climate action|benefits?)\b/, category: 'benefits' },
  { re: /\b(refund(ed)?|reimburs\w*|cash ?back|got back|returned|rebate)\b/, category: 'refund' },
  { re: /\b(freelance|gig|side hustle|client|invoice|commission|tips|etsy|payout)\b/, category: 'gig_income' },
  { re: /\b(got paid|paycheque|paycheck|salary|payroll|wages|direct deposit)\b/, category: 'salary' },
];
const FILLER = new Set(['spent', 'spend', 'paid', 'pay', 'on', 'at', 'for', 'cash', 'bought', 'buy', 'a', 'an', 'the', 'my', 'some', 'dollars', 'bucks', 'cad', 'and', 'of', 'to', 'with', 'got', 'i', 'yesterday', 'today', 'last', 'night', 'this', 'morning', 'ago', 'day', 'days', 'before', 'card', 'debit', 'credit']);
const capitalize = (s: string): string => (s.length > 0 ? s[0]?.toUpperCase() + s.slice(1) : s);

export { amountStated };

export function incomeCategory(lower: string): TxCategory {
  return INCOME_KEYWORDS.find((r) => r.re.test(lower))?.category ?? 'other_income';
}

export function resolveDate(lower: string, today: string): string {
  if (/\bday before yesterday\b/.test(lower)) return addDays(today, -2);
  if (/\b(yesterday|last night)\b/.test(lower)) return addDays(today, -1);
  const ago = /\b(\d{1,2}) days? ago\b/.exec(lower);
  if (ago?.[1]) return addDays(today, -Number(ago[1]));
  for (const wd of WEEKDAYS) {
    if (new RegExp(`\\b(on |last )?${wd}\\b`).test(lower)) {
      const todayIdx = WEEKDAYS.indexOf(weekdayOf(today) as (typeof WEEKDAYS)[number]);
      let diff = todayIdx - WEEKDAYS.indexOf(wd);
      if (diff <= 0) diff += 7;
      return addDays(today, -diff);
    }
  }
  return today;
}

export function fallbackParseEntry(text: string, today: string): ParseEntryResponse {
  const lower = text.toLowerCase();
  const amount = findAmount(lower);
  const date = resolveDate(lower, today);
  const direction: 'in' | 'out' = INCOME_RE.test(lower) ? 'in' : 'out';
  const merchantRule = MERCHANTS.find((r) => r.re.test(lower));
  const keyword = KEYWORDS.find((r) => r.re.test(lower));

  let category: TxCategory = 'other';
  let merchant = merchantRule?.merchant ?? '';
  let confident = true;
  let options: TxCategory[] = [];
  if (direction === 'in') {
    category = incomeCategory(lower);
  } else if (keyword) {
    category = keyword.category;
  } else if (merchantRule) {
    category = merchantRule.category;
    if (merchantRule.ambiguous) { confident = false; options = merchantRule.ambiguous; }
  } else {
    confident = false;
    options = ['groceries', 'restaurants', 'shopping'];
  }
  if (!merchant) {
    const words = lower.replace(/[$,]/g, ' ').replace(/\d+(\.\d+)?/g, ' ').split(/\s+/)
      .filter((w) => w.length > 0 && !FILLER.has(w) && !/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|on)$/.test(w));
    merchant = words.length > 0 ? capitalize(words.slice(0, 3).join(' ')) : categoryLabel(category);
  }
  let question: string | null = null;
  if (amount === null) {
    confident = false;
    question = 'How much was it?';
  } else if (!confident) {
    question = `Which category fits ${merchant} best?`;
  }
  if (!confident && options.length > 0 && !options.includes(category) && category !== 'other') options = [category, ...options].slice(0, 3);
  if (!confident && options.length < 2) options = clarifyOptions(category, options);
  return {
    draft: { date, amount: amount ?? 0, direction, merchant, category, accountId: null, note: null },
    confidence: confident ? 'high' : 'low',
    question: confident ? null : question,
    options: confident ? [] : options.slice(0, 3),
    source: 'fallback',
  };
}

// ---------------- AI path ----------------
export interface EntryFromAiOptions {
  /** Require the AI amount to be a number (or sum) from the user's text. Off for receipts (no text). */
  checkAmount: boolean;
}

const defaultQuestion = (options: TxCategory[]): string => {
  const labels = options.slice(0, 3).map(categoryLabel);
  if (labels.length <= 1) return 'Which category fits best?';
  return `${labels.slice(0, -1).join(', ')} or ${(labels[labels.length - 1] ?? '').toLowerCase()}?`;
};

export function entryFromAi(v: EntryOut, today: string, text: string, opts: EntryFromAiOptions = { checkAmount: true }): ParseEntryResponse | null {
  if (!Number.isFinite(v.amount) || v.amount <= 0 || v.amount > 1_000_000) return null;
  const lower = text.toLowerCase();
  let date = parseIso(v.date) ? v.date : null;
  if (date === null || date > today) date = resolveDate(lower, today);

  // Income must use an income category and spending must not.
  let category: TxCategory = v.category;
  if (v.direction === 'in' && !isIncomeCategory(category)) category = incomeCategory(lower);
  if (v.direction === 'out' && isIncomeCategory(category)) return null;

  const merchant = v.merchant.trim().slice(0, 60) || categoryLabel(category);
  let amount = Math.round(v.amount * 100) / 100;
  let amountOk = true;
  if (opts.checkAmount && !amountStated(amount, text)) {
    amountOk = false;
    amount = findAmount(lower) ?? 0;
  }
  const lowCategory = v.confidence === 'low';
  const low = lowCategory || !amountOk;
  const options = low ? clarifyOptions(category, v.options) : [];

  let question: string | null = null;
  if (!amountOk) {
    question = amount > 0 ? `Is ${fmtMoney(amount)} right?` : 'How much was it?';
  } else if (lowCategory) {
    const q = v.question?.trim() ?? '';
    question = q.length > 0 && q.endsWith('?') && guardText(q, [text], { maxChars: 80, maxSentences: 1 }).ok ? q : defaultQuestion(options);
  }
  return {
    draft: {
      date, amount, direction: v.direction, merchant, category, accountId: null,
      note: v.note?.trim().slice(0, 100) || null,
    },
    confidence: low ? 'low' : 'high',
    question,
    options,
    source: 'ai',
  };
}

export const ENTRY_RULES = `Resolve the date relative to TODAY ("yesterday", "last night" = the day before, weekday names = the most recent such day before today, no date = today). Dates must be YYYY-MM-DD and never in the future.
direction: "in" for money received (pay, freelance income, benefits, refunds, things sold); otherwise "out".
category: the single best key from this list, written as key (label), by group:
${categoryMenu()}
Money in must use an Income category; money out must not. Payments on a car loan, student loan, credit card or line of credit are loan_payment. Taxi, Uber and Lyft rides are rideshare; bus, subway, train and transit passes are transit; parking and car repairs are car_maintenance.
amount: a positive number in CAD exactly as stated (convert words like "forty" to 40; if several prices for one purchase are listed, use their sum). Never guess an amount.
merchant: a short clean name (e.g. "Costco", "Uber Eats", "Haircut"). note: null unless extra detail is useful.
If the category is genuinely ambiguous (a store that sells many kinds of things, e.g. Costco, Walmart, Amazon, Shoppers, with no hint), set confidence "low", ask ONE very short question naming the choices (e.g. "Groceries or household supplies?") and give 2-3 close alternatives in options, best guess first and equal to category. Otherwise confidence "high", question null, options [].`;

export async function parseEntry(provider: AiProvider, input: ParseEntryInput): Promise<ParseEntryResponse> {
  try {
    const res = await provider.complete({
      task: 'parse_entry',
      system: system(`Turn one short expense/income message into a structured draft transaction.\n${ENTRY_RULES}`),
      prompt: `TODAY: ${input.today} (${weekdayOf(input.today)})\nMessage: ${wrapUser(input.text)}`,
      schema: entrySchema,
      signal: input.signal,
    });
    if (res.ok) {
      const mapped = entryFromAi(res.value, input.today, input.text, { checkAmount: true });
      if (mapped) return mapped;
    }
  } catch {
    // fall through
  }
  return fallbackParseEntry(input.text, input.today);
}
