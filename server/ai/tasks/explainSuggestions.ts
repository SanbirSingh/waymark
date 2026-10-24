import type { AiText } from '../../../shared/api.ts';
import type { NudgeStyle } from '../../../shared/types.ts';
import type { AiProvider } from '../provider.ts';
import { factsBlock, system, toneLine } from '../prompts.ts';
import { generateBatch } from './common.ts';

export interface ExplainSuggestionsInput {
  nudgeStyle: NudgeStyle;
  items: { id: string; title: string; reason: string; facts: Record<string, number | string | boolean> }[];
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}

export async function explainSuggestions(provider: AiProvider, input: ExplainSuggestionsInput): Promise<Record<string, AiText>> {
  return generateBatch({
    provider, task: 'explain_suggestions', signal: input.signal,
    guard: { maxChars: 140, maxSentences: 1 },
    items: input.items.map((i) => ({ key: i.id, facts: [i.facts, i.reason, i.title], fallback: i.reason })),
    system: system(`For each suggestion write ONE short sentence (max 140 characters) explaining why it fits this person, using only numbers from that item's facts/reason. Don't repeat the title. ${toneLine(input.nudgeStyle)}
Return {"items":[{"key":"<id>","text":"<explanation>"}]} with one item per suggestion, using the id as key.`),
    prompt: factsBlock(input.items),
  });
}
