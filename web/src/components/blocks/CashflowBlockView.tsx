import type { ReactNode } from 'react';
import type { CashflowBlock } from '@shared/scout';
import { money } from '../../lib/format';
import { MonthBars } from '../charts/MonthBars';
import { BlockCard } from './BlockCard';

export interface CashflowBlockViewProps {
  block: CashflowBlock;
}

export function CashflowBlockView({ block }: CashflowBlockViewProps): ReactNode {
  const left = block.avgLeftOver;
  return (
    <BlockCard
      title={block.title}
      footnote={left >= 0 ? `About ${money(left)} left over each month.` : `About ${money(Math.abs(left))} more goes out than comes in each month.`}
    >
      <MonthBars points={block.points} formatValue={money} ariaLabel={`Income and spending by month; average left over ${money(left)}`} />
    </BlockCard>
  );
}
