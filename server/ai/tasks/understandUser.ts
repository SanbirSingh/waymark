import type { AiText } from '../../../shared/api.ts';
import type { LifeStage, UserProfile } from '../../../shared/types.ts';
import type { AiProvider } from '../provider.ts';
import { factsBlock, system, toneLine } from '../prompts.ts';
import { generateText } from './common.ts';

export interface UnderstandUserInput {
  profile: Pick<UserProfile, 'displayName' | 'nudgeStyle' | 'goalText'>;
  lifeStage: LifeStage;
  keyFacts: { label: string; value: string }[];
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}

const STAGE_LABEL: Record<LifeStage, string> = {
  starting_out: 'starting out', building: 'building your foundation', first_home: 'saving toward a first home',
  family: 'supporting a family', established: 'well established', pre_retirement: 'planning for retirement',
};

/** Facts worth repeating in one short line; the life stage is already said in words. */
const SUMMARY_FACT_LABELS = ['Safety cushion', 'Biggest flexible cost'];

export function fallbackUnderstanding(i: UnderstandUserInput): string {
  const preferred = i.keyFacts.filter((f) => SUMMARY_FACT_LABELS.includes(f.label));
  const chosen = preferred.length > 0 ? preferred : i.keyFacts.filter((f) => f.label !== 'Life stage').slice(0, 2);
  const bits = chosen.map((f) => `${f.label.toLowerCase()}: ${f.value}`);
  const stage = STAGE_LABEL[i.lifeStage];
  const lead = i.profile.nudgeStyle === 'direct' ? `You're ${stage}.` : `Thanks, ${i.profile.displayName}. You're ${stage}.`;
  return bits.length > 0 ? `${lead} ${capitalize(bits.join(' · '))}.` : lead;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function understandUser(provider: AiProvider, input: UnderstandUserInput): Promise<AiText> {
  const facts = { name: input.profile.displayName, lifeStage: input.lifeStage, keyFacts: input.keyFacts };
  return generateText({
    provider, task: 'understand_user', facts, signal: input.signal,
    guard: { maxChars: 200, maxSentences: 2 },
    fallback: fallbackUnderstanding(input),
    system: system(`Write the "Here's what I understood about you" summary: at most 2 short warm sentences (max 200 characters) in the second person, mentioning their life stage and one or two of the key facts. ${toneLine(input.profile.nudgeStyle)}
Return {"text": "..."}.`),
    prompt: factsBlock(facts),
  });
}
