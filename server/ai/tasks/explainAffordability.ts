import type { AiText } from '../../../shared/api.ts';
import type { AffordResult, NudgeStyle, PathToYes } from '../../../shared/types.ts';
import type { AiProvider } from '../provider.ts';
import { factsBlock, system, toneLine } from '../prompts.ts';
import { fmt1, fmtMoney, generateText } from './common.ts';

export interface ExplainAffordabilityInput {
  nudgeStyle: NudgeStyle;
  result: AffordResult;
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}

const pathText = (p: PathToYes): string => {
  if (p.kind === 'save_monthly') return `Setting aside ${fmtMoney(p.monthlyAmount)} a month gets you there in ${p.months} months without touching your safety net.`;
  if (p.kind === 'cheaper_option') return `An option around ${fmtMoney(p.price)} would be easier on your cushion.`;
  if (p.kind === 'free_up') return `Freeing up about ${fmtMoney(p.monthlyAmount)} a month first would let you start saving for it.`;
  return `Waiting about ${p.months} months would help.`;
};
const pathNumbers = (p: PathToYes): number[] => {
  switch (p.kind) {
    case 'save_monthly': return [p.monthlyAmount, p.months];
    case 'cheaper_option': return [p.price];
    case 'free_up': return [p.monthlyAmount];
    case 'wait': return [p.months];
  }
};

export function fallbackAffordability(i: ExplainAffordabilityInput): string {
  const r = i.result;
  const direct = i.nudgeStyle === 'direct';
  const path = r.pathsToYes[0] ? ` ${pathText(r.pathsToYes[0])}` : '';
  // Small purchases are judged against the month (and true costs/monthly costs are in the engine's first
  // reason): lead with that reason instead of cushion months.
  const smallOrTrueCost = r.why.expected[0]?.label === 'Paid from' || (r.trueCost !== null && r.reasons[0]?.includes(' really cost'));
  if (smallOrTrueCost && r.reasons[0]) {
    const word = r.verdict === 'comfortable' ? (direct ? 'Yes.' : 'Good news.')
      : r.verdict === 'stretch' ? 'This is a stretch.' : direct ? 'This would hurt.' : 'This one would be tough right now.';
    return `${word} ${r.reasons[0]}${path}`;
  }
  const lead = r.verdict === 'comfortable'
    ? `${direct ? 'Yes.' : 'Good news.'} ${r.item} at ${fmtMoney(r.price)} fits your plan, and your cushion stays at about ${fmt1(r.monthsOfEssentialsAfter)} months of essentials.`
    : r.verdict === 'stretch'
      ? `This is a stretch. Buying ${r.item} for ${fmtMoney(r.price)} is doable, but it leaves your cushion at about ${fmt1(r.monthsOfEssentialsAfter)} months of essentials.`
      : `${direct ? 'This would hurt.' : 'This one would be tough right now.'} Paying ${fmtMoney(r.price)} for ${r.item} would leave your cushion at about ${fmt1(r.monthsOfEssentialsAfter)} months of essentials.`;
  return `${lead}${path}`;
}

export function explainAffordability(provider: AiProvider, input: ExplainAffordabilityInput): Promise<AiText> {
  const r = input.result;
  const facts = {
    item: r.item, price: r.price, verdict: r.verdict, cushionBefore: r.cushionBefore, cushionAfter: r.cushionAfter,
    cushionTargetLow: r.cushionTargetLow, cushionTargetHigh: r.cushionTargetHigh,
    monthsOfEssentialsAfter: r.monthsOfEssentialsAfter, goalDelayMonths: r.goalDelayMonths,
    reasons: r.reasons, pathsToYes: r.pathsToYes,
  };
  const mustMention = r.pathsToYes.flatMap(pathNumbers);
  return generateText({
    provider, task: 'explain_affordability', facts, signal: input.signal,
    guard: { maxChars: 260, maxSentences: 2, extraAllowed: [3, 6] },
    fallback: fallbackAffordability(input),
    system: system(`Explain the affordability verdict in everyday words: start with the verdict (comfortable = "This looks comfortable", stretch = "This is a stretch", would_hurt = "This would hurt"), give the main reason using the given numbers, then give at least one path to yes taken from pathsToYes. Say "a safe cushion is usually 3 to 6 months of essentials" only if useful. Never use the phrase "can't afford". Max 2 short sentences: the verdict with its main reason, then one path to yes. ${toneLine(input.nudgeStyle)}
Return {"text": "..."}.`),
    prompt: factsBlock(facts),
    validate: (text) => {
      if (r.verdict === 'would_hurt' && /\b(comfortable|no problem|easily)\b/i.test(text) && !/not comfortable/i.test(text)) return 'verdict mismatch';
      if (r.verdict === 'comfortable' && /would hurt/i.test(text)) return 'verdict mismatch';
      if (mustMention.length > 0 && r.verdict !== 'comfortable') {
        const nums = (text.match(/\d[\d,]*(\.\d+)?/g) ?? []).map((s) => Number(s.replace(/,/g, '')));
        const words = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i.test(text);
        if (!mustMention.some((m) => nums.some((n) => Math.abs(n - m) <= 1)) && !words) return 'no path to yes';
      }
      return null;
    },
  });
}
