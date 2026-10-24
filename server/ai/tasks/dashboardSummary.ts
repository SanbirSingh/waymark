import type { AiText } from '../../../shared/api.ts';
import type { Features, UserProfile } from '../../../shared/types.ts';
import type { AiProvider } from '../provider.ts';
import { factsBlock, system, toneLine } from '../prompts.ts';
import { fmt1, fmtMoney, generateText } from './common.ts';

export type DashboardFeatures = Pick<Features,
  'lifeStage' | 'monthlyIncome' | 'monthlySpend' | 'savingsRate' | 'cushionMonths' | 'emergencyTargetMonths' | 'totalDebt' | 'highInterestDebt'>;

export interface DashboardSummaryInput {
  profile: Pick<UserProfile, 'displayName' | 'nudgeStyle'>;
  features: DashboardFeatures;
  widgetHeadlines: string[];
  suggestionTitles: string[];
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}

export function summaryFacts(f: DashboardFeatures): Record<string, number | string> {
  return {
    lifeStage: f.lifeStage,
    monthlyIncome: Math.round(f.monthlyIncome),
    monthlySpend: Math.round(f.monthlySpend),
    savingsRatePercent: Math.round(f.savingsRate * 1000) / 10,
    cushionMonths: Math.round(f.cushionMonths * 10) / 10,
    emergencyTargetMonths: f.emergencyTargetMonths,
    totalDebt: Math.round(f.totalDebt),
    highInterestDebt: Math.round(f.highInterestDebt),
  };
}

export function fallbackSummary(i: DashboardSummaryInput): string {
  const f = i.features;
  let good: string;
  if (f.savingsRate >= 0.1) good = `You're setting aside about ${fmt1(f.savingsRate * 100)}% of your income, which is a solid habit.`;
  else if (f.cushionMonths >= f.emergencyTargetMonths) good = `Your cushion covers about ${fmt1(f.cushionMonths)} months of essentials, which is a strong base.`;
  else if (f.highInterestDebt <= 0) good = 'You have no high-interest debt weighing on you, which is a good place to be.';
  else good = `You're keeping a close eye on your money, and that's the first step.`;
  const next = i.suggestionTitles[0] ? `A good next step: ${i.suggestionTitles[0]}.` : (i.widgetHeadlines[0] ?? '');
  const extra = f.highInterestDebt > 0 && f.savingsRate >= 0.1 ? ` Your ${fmtMoney(f.highInterestDebt)} of high-interest debt is worth a look.` : '';
  return `${good}${extra} ${next}`.trim();
}

export function dashboardSummary(provider: AiProvider, input: DashboardSummaryInput): Promise<AiText> {
  const facts = { ...summaryFacts(input.features), widgetHeadlines: input.widgetHeadlines, suggestionTitles: input.suggestionTitles };
  return generateText({
    provider, task: 'dashboard_summary', facts, signal: input.signal,
    guard: { maxChars: 160, maxSentences: 2 },
    fallback: fallbackSummary(input),
    system: system(`Write at most 2 very short sentences (max 160 characters total) on what matters right now: one thing going well, then the single most useful next focus from the suggestion titles. ${toneLine(input.profile.nudgeStyle)}
Return {"text": "..."}.`),
    prompt: `User first name: ${input.profile.displayName}\n${factsBlock(facts)}`,
  });
}
