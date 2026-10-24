import type { PulseCard } from '@shared/pulse';

export type PulseFilter = 'for_you' | 'spending' | 'debt' | 'saving' | 'home' | 'family' | 'income';

export const PULSE_FILTERS: { value: PulseFilter; label: string }[] = [
  { value: 'for_you', label: 'For you' }, { value: 'spending', label: 'Spending' }, { value: 'debt', label: 'Debt' },
  { value: 'saving', label: 'Saving' }, { value: 'home', label: 'Home' }, { value: 'family', label: 'Family' }, { value: 'income', label: 'Income' },
];

/** Tag keywords per filter (tags are short free text from the library, e.g. "Delivery", "Credit card"). */
const KEYWORDS: Record<Exclude<PulseFilter, 'for_you'>, string[]> = {
  spending: ['delivery', 'spending', 'groceries', 'restaurant', 'food', 'shopping', 'subscription', 'transit', 'gas', 'bills', 'phone'],
  debt: ['debt', 'credit card', 'loan', 'student', 'line of credit', 'mortgage', 'interest'],
  saving: ['saving', 'buffer', 'emergency', 'cushion', 'tfsa', 'rrsp', 'invest', 'idle cash', 'round-up', 'payday'],
  home: ['home', 'rent', 'fhsa', 'down payment', 'mortgage'],
  family: ['family', 'kids', 'child', 'baby', 'dependents', 'parent'],
  income: ['income', 'freelance', 'gig', 'irregular', 'side', 'raise', 'tax'],
};

export function matchesFilter(c: PulseCard, f: PulseFilter): boolean {
  if (f === 'for_you') return true;
  const hay = (c.tags ?? []).map((t) => t.toLowerCase());
  return KEYWORDS[f].some((k) => hay.some((t) => t.includes(k)));
}

export const FOR_YOU_MIN = 0.5;
export function isForYou(c: PulseCard): boolean {
  return (c.fit?.score ?? 0) >= FOR_YOU_MIN;
}

/** TODO(shared/insights.ts): read `detail.card` directly once PulseDetailResponse has it (backend adds it). */
export function cardOfDetail(detail: object): PulseCard | null {
  const c: unknown = Reflect.get(detail, 'card');
  return typeof c === 'object' && c !== null && typeof (c as { id?: unknown }).id === 'string' ? (c as PulseCard) : null;
}
