// Ask Scout, AI call 2: one or two short sentences that frame the engine-built blocks.
import type { AiText } from '../../../shared/api.ts';
import type { ScoutBlockType } from '../../../shared/scout.ts';
import type { NudgeStyle } from '../../../shared/types.ts';
import { scanNumbers, splitSentences } from '../guard.ts';
import type { AiProvider } from '../provider.ts';
import { factsBlock, system, toneLine, wrapUser } from '../prompts.ts';
import { generateText } from './common.ts';

export interface FrameScoutInput {
  question: string;
  nudgeStyle: NudgeStyle;
  facts: Record<string, number | string | boolean>;
  blockTypes: ScoutBlockType[];
  fallback: string;
  signal?: AbortSignal;
}

export const FRAME_MAX_CHARS = 220;

/** Persona slips the guard does not cover: Scout never claims to be a person or an advisor. */
export const PERSONA_SLIP = /\b(as (your|a) (financial )?(advisor|adviser|planner)|i('| a)m (a |an )?(licensed|certified|human|person|real person|financial (advisor|adviser|planner))|my (client|clients))\b/i;
/** Words that point at the visuals instead of saying something. */
const VISUAL_REF = /\b(chart|graph|card|cards|below|above|breakdown below|list below|transactions below)\b/i;
/** A trailing clause that only points at the visuals: ", and the chart below shows the details." */
const VISUAL_CLAUSE = /[,;]\s*(?:and|so)?\s*(?:the|this|that)\s+(?:chart|graph|card|breakdown|list|transactions)(?:\s+and\s+(?:the\s+)?[a-z]+)?\s+(?:below|above)\b[^.!?]*([.!?])$/i;

/**
 * Remove filler that only points at the visuals, before guarding: trailing sentences that mention the
 * chart/card/below and carry no numbers, and a trailing ", and the chart below shows ..." clause.
 */
export function stripVisualReferences(text: string): string {
  const sentences = splitSentences(text.trim());
  while (sentences.length > 1) {
    const last = sentences[sentences.length - 1] ?? '';
    const scan = scanNumbers(last);
    if (!VISUAL_REF.test(last) || scan.tokens.length > 0 || scan.unparsed.length > 0) break;
    sentences.pop();
  }
  let out = sentences.join(' ');
  const lastSentence = sentences[sentences.length - 1] ?? '';
  const clause = VISUAL_CLAUSE.exec(lastSentence);
  if (clause && scanNumbers(clause[0]).tokens.length === 0) {
    out = `${out.slice(0, out.length - clause[0].length)}${clause[1] ?? '.'}`;
  }
  return out.trim();
}

export function frameScout(provider: AiProvider, input: FrameScoutInput): Promise<AiText> {
  return generateText({
    provider, task: 'scout_frame', facts: input.facts, signal: input.signal,
    guard: { maxChars: FRAME_MAX_CHARS, maxSentences: 2 },
    fallback: input.fallback,
    system: system(`Answer the user's question in AT MOST 2 short sentences (max ${FRAME_MAX_CHARS} characters total). Lead with the direct answer. Use only numbers from FACTS, and only the one or two that matter most; never restate every number. Visual blocks with the details appear next to your answer automatically, so never mention them: no "chart", "graph", "card", "below" or "above". This is education about the user's own money, not advice. ${toneLine(input.nudgeStyle)}
Example: "Eating out is up 18% lately, to about $412 a month. Most of the jump is recent."
Return {"text": "..."}.`),
    prompt: `Question: ${wrapUser(input.question)}\n${factsBlock(input.facts)}`,
    preprocess: stripVisualReferences,
    validate: (text) => (PERSONA_SLIP.test(text) ? 'persona slip' : null),
  });
}
