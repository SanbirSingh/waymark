// Strategy Pulse: ranked, personalised example cards; card detail sized to the viewer; "Try this".
import type { PulseDetailResponse } from '../../shared/insights.ts';
import type { PulseCard } from '../../shared/pulse.ts';
import type { Account, Strategy, StrategyTemplateId } from '../../shared/types.ts';
import {
  avalancheTarget, computeFeatures, debtTargetFor, detectTrends, fitCheck, fitForOne, peerOutcomes, primaryActiveGoal,
  projectPlan, pulseCard, pulseStrategyOf, rankPulseCards, strategyFromPulse, strategySteps,
  type EngineInput, type PulseFitContext, type PulseSource,
} from '../engine/index.ts';
import { duplicatesActive } from '../engine/pulseFit.ts';
import { createStrategy, getPulseRecord, listPulseRecords, listStrategies } from '../repo/suggestions.ts';
import { HttpError } from '../errors.ts';
import { loadEngineInput, requireUser, today } from './context.ts';

const SAVINGS_TEMPLATES: readonly StrategyTemplateId[] = ['auto_transfer_payday', 'starter_buffer', 'fhsa_contribution', 'round_up'];

interface PulseViewer {
  input: EngineInput;
  ctx: PulseFitContext;
}

export function pulseViewer(userId: string): PulseViewer {
  const input = loadEngineInput(userId);
  const features = computeFeatures(input);
  const signals = detectTrends(input, features);
  return {
    input,
    ctx: {
      profile: input.profile, features, accounts: input.accounts, goals: input.goals, signals, today: input.today,
      transactions: input.transactions, strategies: listStrategies(userId),
    },
  };
}

function requirePulse(pulseId: string): PulseSource {
  const record = getPulseRecord(pulseId);
  if (!record) throw new HttpError(404, 'Strategy not found');
  return record;
}

/** Example strategies ranked by fit to the viewer (then completion rate); without a viewer, by completion rate. */
export function pulseFor(userId: string | null): PulseCard[] {
  const sources = listPulseRecords();
  return rankPulseCards(sources, userId ? pulseViewer(userId).ctx : null);
}

/** "Try this strategy": copies the example sized to the viewer (falls back to the peer's amounts when it can't be sized). */
export function tryPulse(userId: string, pulseId: string): Strategy {
  requireUser(userId);
  const source = requirePulse(pulseId);
  const { ctx } = pulseViewer(userId);
  if (duplicatesActive(source, ctx.strategies)) throw new HttpError(409, 'You already have a similar plan running');
  const fit = fitForOne(source, ctx, listPulseRecords());
  return createStrategy(userId, strategyFromPulse(userId, source, today(), fit.forYou), 'pulse_try');
}

/** Debt the projection and steps should target, plus the accounts to project on (all when it is the avalanche pick). */
function debtScope(source: PulseSource, accounts: Account[]): { debt: Account | null; accounts: Account[] } {
  if (source.template !== 'debt_avalanche') return { debt: avalancheTarget(accounts), accounts };
  const debt = debtTargetFor(source, source.conditions, accounts);
  if (!debt || avalancheTarget(accounts)?.id === debt.id) return { debt, accounts };
  return { debt, accounts: [debt] };
}

/**
 * Pulse example detail. Peer outcomes stay the peer's; with a viewer, steps / projection / fit use the
 * forYou amounts (the peer's when the strategy can't be sized for them).
 */
export function pulseDetail(pulseId: string, userId: string | null): PulseDetailResponse {
  const source = requirePulse(pulseId);
  const pulse = pulseStrategyOf(source);
  const peers = peerOutcomes(pulse);
  const day = today();
  if (!userId) {
    const draft = strategyFromPulse('preview', source, day);
    const steps = strategySteps(source.template, draft.monthlyAmount, {
      payPattern: 'biweekly', category: draft.category, title: pulse.title, debt: null,
    });
    return { pulse, steps, peers, projection: null, fit: null, card: pulseCard(source, null) };
  }

  const { input, ctx } = pulseViewer(userId);
  const fit = fitForOne(source, ctx, listPulseRecords());
  const draft = strategyFromPulse(userId, source, day, fit.forYou);
  const scope = debtScope(source, input.accounts);
  const steps = strategySteps(source.template, draft.monthlyAmount, {
    payPattern: input.profile.payPattern, category: draft.category, title: draft.title, debt: scope.debt,
  });
  const projection = projectPlan(
    { template: source.template, monthlyAmount: draft.monthlyAmount, targetAmount: draft.targetAmount, category: draft.category, startDate: day },
    { features: ctx.features, accounts: scope.accounts, goal: primaryActiveGoal(input.goals), transactions: input.transactions },
  );
  // A savings strategy that also caps a category ("transfer + cap") only needs the transfer part from left-over.
  const cap = fit.forYou?.capAmount ?? null;
  const freed = SAVINGS_TEMPLATES.includes(source.template) && cap !== null && draft.category
    ? Math.max(0, (ctx.features.categoryMonthly[draft.category] ?? 0) - cap)
    : 0;
  const fitResult = fitCheck(Math.max(0, draft.monthlyAmount - freed), ctx.features, { template: source.template, category: draft.category });
  return { pulse, steps, peers, projection, fit: fitResult, card: pulseCard(source, fit) };
}
