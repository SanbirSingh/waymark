// "Can I afford it?" → the next questions to ask Luca, in the user's voice. Used by the afford sheet (each way
// forward hands off to Luca) and by Luca's chat (follow-up chips under an afford answer), so both say the same.
// Every question is one the Luca router can answer: a cheaper price re-runs the afford check, a monthly amount
// shows a savings projection, "free up" shows where the money can come from.

import type { AffordResult, PathToYes } from './types.ts';

const CAD = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const cad = (n: number): string => CAD.format(Math.round(n));

/** "new laptop" → "the new laptop"; keeps the user's own words, never a category name. */
function the(item: string): string {
  const name = item.trim().toLowerCase();
  return /^(a|an|the|my)\s/.test(name) ? name : `the ${name}`;
}

/** First question: hand the whole check to Luca. */
export function affordQuestion(item: string, price: number): string {
  const name = item.trim().toLowerCase();
  return `Can I afford ${/^(a|an|the|my)\s/.test(name) ? name : `a ${name}`} for ${cad(price)}?`;
}

export function pathQuestion(p: PathToYes, item: string): string {
  switch (p.kind) {
    case 'cheaper_option': return affordQuestion(item, p.price);
    case 'save_monthly': return `What if I save ${cad(p.monthlyAmount)} a month for ${the(item)}?`;
    case 'free_up': return `How can I free up ${cad(p.monthlyAmount)} a month?`;
    case 'wait': return `How do I save up for ${the(item)}?`;
  }
}

/** Up to 3 follow-ups after an afford answer: its ways forward, then a cheaper version if none was offered. */
export function affordFollowUps(r: AffordResult): string[] {
  const out = [...new Set(r.pathsToYes.map((p) => pathQuestion(p, r.item)))];
  if (r.verdict !== 'comfortable' && !r.pathsToYes.some((p) => p.kind === 'cheaper_option') && r.price >= 100) {
    out.push(affordQuestion(r.item, Math.floor((r.price * 0.6) / 50) * 50));
  }
  return out.slice(0, 3);
}
