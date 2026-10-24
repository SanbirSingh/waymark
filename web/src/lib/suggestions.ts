import type { StrategyTemplateId, SuggestionAction } from '@shared/types';

/** Small, one-time actions that free or move money right away. */
const QUICK_TEMPLATES: readonly StrategyTemplateId[] = ['category_cap', 'move_idle_cash', 'round_up'];

/** Home section title for the top suggestion: "Quick win" for low-effort actions, else "Your next step". */
export function suggestionHeading(action: SuggestionAction): 'Quick win' | 'Your next step' {
  if (action.kind === 'review') return 'Quick win';
  if (action.kind === 'create_strategy' && QUICK_TEMPLATES.includes(action.template)) return 'Quick win';
  return 'Your next step';
}
