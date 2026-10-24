import type { ReactNode } from 'react';
import type { ScoutBlock } from '@shared/scout';
import type { NoReason, SuggestionStatus } from '@shared/types';
import { AffordBlockView } from './AffordBlockView';
import { CashflowBlockView } from './CashflowBlockView';
import { CategoryTrendBlockView } from './CategoryTrendBlockView';
import { CompareBlockView } from './CompareBlockView';
import { EconomyBlockView } from './EconomyBlockView';
import { GoalProgressBlockView } from './GoalProgressBlockView';
import { ProjectionBlockView } from './ProjectionBlockView';
import { SpendingBreakdownBlockView } from './SpendingBreakdownBlockView';
import { SuggestionBlockView } from './SuggestionBlockView';
import { TransactionsBlockView } from './TransactionsBlockView';

export interface ScoutBlockViewProps {
  block: ScoutBlock;
  /** `afford` blocks: re-run the check when the extras are edited. */
  userId?: string;
  /** `afford` blocks: a way forward asks Luca the next question. */
  onAsk?: (text: string) => void;
  /** Only used by `suggestion` blocks. */
  onRespondSuggestion?: (suggestionId: string, status: Exclude<SuggestionStatus, 'pending'>, noReason: NoReason | null) => void;
}

export function ScoutBlockView({ block, userId, onAsk, onRespondSuggestion }: ScoutBlockViewProps): ReactNode {
  switch (block.type) {
    case 'spending_breakdown': return <SpendingBreakdownBlockView block={block} />;
    case 'category_trend': return <CategoryTrendBlockView block={block} />;
    case 'cashflow': return <CashflowBlockView block={block} />;
    case 'projection': return <ProjectionBlockView block={block} />;
    case 'afford': return <AffordBlockView block={block} userId={userId} onAsk={onAsk} />;
    case 'goal_progress': return <GoalProgressBlockView block={block} />;
    case 'compare': return <CompareBlockView block={block} />;
    case 'transactions': return <TransactionsBlockView block={block} />;
    case 'economy': return <EconomyBlockView block={block} />;
    case 'suggestion':
      return (
        <SuggestionBlockView
          block={block}
          disabled={!onRespondSuggestion}
          onRespond={(status, noReason) => onRespondSuggestion?.(block.suggestion.id, status, noReason)}
        />
      );
    default: {
      const _exhaustive: never = block;
      return _exhaustive;
    }
  }
}
