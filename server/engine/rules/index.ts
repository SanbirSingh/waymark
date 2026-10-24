import type { RuleMeta } from '../../../shared/types.ts';
import type { Rule } from '../types.ts';
import { ACCOUNT_RULES } from './accounts.ts';
import { DEBT_RULES } from './debt.ts';
import { FOUNDATION_RULES } from './foundation.ts';
import { meta } from './helpers.ts';
import { SPENDING_RULES } from './spending.ts';

export const RULES: Rule[] = [...FOUNDATION_RULES, ...DEBT_RULES, ...SPENDING_RULES, ...ACCOUNT_RULES];

/** Used only by checkAffordability (not a suggestion rule). */
export const PURCHASE_IMPACT_META: RuleMeta = meta(
  'purchase_impact', 'Keep the cushion above target after buying', '"Can I afford it?"',
  'Derived from the emergency fund rule (FCAC guidance) + starter buffer',
);

export const RULE_METAS: RuleMeta[] = [...RULES.map((r) => r.meta), PURCHASE_IMPACT_META];

export function ruleById(id: string): Rule | undefined {
  return RULES.find((r) => r.meta.id === id);
}
