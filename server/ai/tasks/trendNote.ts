// Weekly "Scout noticed" note on Home, from the engine's detected trends (trendNoteFacts(signals)).
import type { AiText } from '../../../shared/api.ts';
import type { AiProvider } from '../provider.ts';
import { planNote } from './planChat.ts';
import type { PlanNoteInput } from './planChat.ts';

export const TREND_NOTE_MAX_CHARS = 160;
const PRICE_TALK = /\b(prices?|inflation|cost of living|costs? more|more expensive)\b/i;

export function trendNote(provider: AiProvider, input: PlanNoteInput): Promise<AiText> {
  const hasPrice = Object.keys(input.facts).some((k) => /PriceChangePct$/.test(k));
  return planNote(provider, input, {
    task: 'trend_note', maxChars: TREND_NOTE_MAX_CHARS,
    instructions: `Write the weekly "Scout noticed" note from the detected trends (trend1 is the most important; trend2 and trend3 are optional). Lead with the most important change in plain words.${hasPrice
      ? ' Where a trendNPriceChangePct is given, say whether the change looks mostly like prices or mostly like habit by comparing it with trendNChangePct, using only those numbers.'
      : ' Do not mention prices or inflation.'} Neutral: just what changed, no scolding and no advice.`,
    validate: (text) => (!hasPrice && PRICE_TALK.test(text) ? 'price talk without price facts' : null),
  });
}
