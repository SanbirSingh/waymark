// Public surface of the deterministic decision engine. Code decides every number; the AI layer only rewords.

export type { EngineInput, SuggestionHistoryItem, Rule, RuleContext, AgeHoldings } from './types.ts';
export {
  computeFeatures, monthlySurplus, primaryActiveGoal, hasObservedHistory, hasHomeIntent, emergencyTargetAmount,
  STARTER_BUFFER, MONTHS_CAP,
} from './features.ts';
export { deriveLifeStage, ageBand, type LifeStageSignals } from './lifeStage.ts';
export {
  buildEconomySnapshot, parseBenchmarks, parseHoldings, loadEconomy, benchmarkForAge, cpiForCategory,
  priceVsVolumeSentence, type LoadedEconomy,
} from './economy.ts';
export {
  TFSA_ANNUAL_LIMIT, TFSA_LIMIT_HISTORY, FHSA_ANNUAL_LIMIT, FHSA_LIFETIME_LIMIT, RRSP_DOLLAR_LIMIT,
  RRSP_EARNED_INCOME_RATE, LIMITS_YEAR, estimateTfsaRoom, rrspRoomFromEarnedIncome, type AccountLimit,
} from './limits.ts';
export { RULES, RULE_METAS, PURCHASE_IMPACT_META, ruleById } from './rules/index.ts';
export { recommend, evaluateAll, MAX_SUGGESTIONS } from './recommend.ts';
export { checkAffordability, CHEQUING_FLOAT_MONTHS } from './afford.ts';
export { selectWidgets } from './widgets.ts';
export {
  strategyFromAction, strategyFromPulse, strategyProgress, type CreateStrategyAction, type NewStrategy,
} from './strategy.ts';
export { keyFacts, homeLine, type KeyFact } from './understanding.ts';
export { formatCad, formatPct, formatShare, formatMonths } from './format.ts';
export { CATEGORY_LABEL, LIFE_STAGE_LABEL } from './labels.ts';
export { merchantKey, displayMerchant } from './merchants.ts';
export { learnQuickAdd, quickAddContext, daypart, MAX_QUICK_ADD, type QuickAddContext, type Daypart } from './quickAdd.ts';
export { spendingSummary } from './spending.ts';
export { loanPaymentsByAccount, paymentAccountId } from './features.ts';
export { payoffMonths, paymentFor, rateForPayoff, ASSUMED_CARD_RATE } from './finance.ts';
export { localDate } from './dates.ts';
export { strategySteps, perPayday, type StepOptions } from './steps.ts';
export { peerOutcomes } from './peerOutcomes.ts';
export {
  projectPlan, fitCheck, avalancheTarget, type ProjectionInput, type ProjectionContext, type FitOptions,
} from './projection.ts';
export { strategyDetail } from './strategyDetail.ts';
export { buildScoutBlock, blockFacts, blockSummary, scoutStarters, type ScoutBlockContext } from './scoutBlocks.ts';
export { economyForStat, goalSnapshot, type EconomyStat, type GoalSnapshot } from './widgets.ts';
export {
  detectTrends, trendForCategory, trendForGroup, trendNoteFacts, fallbackTrendNote, lastFullMonth, trendMonths,
} from './trends.ts';
export {
  buildPlanOptions, planContext, capCandidates, alreadySaved, planTarget, PLAN_SHARES, type PlanOptionsContext, type CapCandidate,
} from './goalPlans.ts';
export { moneyInsights, subscriptionNames, MAX_INSIGHTS } from './planInsights.ts';
export {
  goalProgress, predictPlan, planSeries, monthlyCheckIn, planReview, fullPlanMonths, plannedMonthly, planPhase,
  type GoalProgress, type PlanSeries, type PlanBasis, type PlanPhaseInfo,
} from './planTracking.ts';
export {
  pulseFit, rankPulseCards, fitForOne, pulseCard, pulseStrategyOf, resizePulse, checkConditions, debtTargetFor,
  peerRelation, viewerIncomeBand, REASON_MAX, type PulseSource, type PulseFitContext, type PulseFitOptions,
} from './pulseFit.ts';
export {
  estimateTrueCost, inferPurchaseContext, completeContext, trueCostIsMaterial, purchaseName, SALES_TAX, ASSUMPTIONS as TRUE_COST_ASSUMPTIONS,
  TRUE_COST_REVIEWED_AT, type TrueCostContext,
} from './trueCost.ts';
export {
  irregularHistory, bufferSize, bufferBasis, detectSurprises, bendPlan, surpriseKey, surpriseNoun, loweredTarget, delayDays,
  knownBillMatcher, IRREGULAR_CATEGORIES, type IrregularHistory, type BufferPlan, type BendContext,
} from './surprises.ts';
export {
  planSurprises, bufferNow, surprisesSince, type HandledSurprise, type PlanSurprises,
} from './planTracking.ts';
