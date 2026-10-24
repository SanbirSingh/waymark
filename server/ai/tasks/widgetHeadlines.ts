import { z } from 'zod';
import type { AiText } from '../../../shared/api.ts';
import type { NudgeStyle, WidgetKind } from '../../../shared/types.ts';
import { guardText } from '../guard.ts';
import type { AiProvider } from '../provider.ts';
import { factsBlock, system, toneLine } from '../prompts.ts';

export interface WidgetHeadlineInput {
  nudgeStyle: NudgeStyle;
  widgets: { kind: WidgetKind; headline: string; facts: Record<string, number | string | boolean> }[];
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}

const KINDS = ['savings_goal', 'emergency_fund', 'spending_insight', 'tfsa_fhsa', 'peer_comparison', 'economy_context'] as const;
const schema = z.object({ items: z.array(z.object({ kind: z.enum(KINDS), text: z.string() })) });

/** Returns an entry for each requested widget kind (AI text, or the deterministic headline as fallback). */
export async function widgetHeadlines(provider: AiProvider, input: WidgetHeadlineInput): Promise<Partial<Record<WidgetKind, AiText>>> {
  const out: Partial<Record<WidgetKind, AiText>> = {};
  for (const w of input.widgets) out[w.kind] = { text: w.headline, source: 'fallback' };
  if (input.widgets.length === 0) return out;
  try {
    const res = await provider.complete({
      task: 'widget_headlines',
      system: system(`For each widget write ONE headline of at most 60 characters that says what the widget's numbers mean for the person, in everyday words. Each widget's "headline" field is a plain deterministic version you may reword. ${toneLine(input.nudgeStyle)}
Return {"items":[{"kind":"<widget kind>","text":"<headline>"}]} with one item per widget.`),
      prompt: factsBlock(input.widgets),
      schema,
      signal: input.signal,
    });
    if (!res.ok) return out;
    for (const row of res.value.items) {
      const w = input.widgets.find((x) => x.kind === row.kind);
      if (!w) continue;
      const text = row.text.trim();
      if (guardText(text, [w.facts, w.headline], { maxChars: 60 }).ok) out[w.kind] = { text, source: res.source };
    }
  } catch {
    // keep fallbacks
  }
  return out;
}
