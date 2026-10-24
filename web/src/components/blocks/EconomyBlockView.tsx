import type { ReactNode } from 'react';
import type { EconomyBlock } from '@shared/scout';
import { monthYear } from '../../lib/format';
import { Icon } from '../icons';
import { BlockCard } from './BlockCard';

export interface EconomyBlockViewProps {
  block: EconomyBlock;
}

export function EconomyBlockView({ block }: EconomyBlockViewProps): ReactNode {
  return (
    <BlockCard title={block.label} aside={<Icon name="landmark" size={18} className="text-muted" />} footnote={block.personalLink}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="money text-4xl font-bold tracking-tighter text-ink">
          {block.value.toFixed(1)}<span className="text-muted">{block.unit === '%' ? '%' : ' pp'}</span>
        </span>
        <span className="text-xs text-muted">Statistics Canada, {monthYear(block.asOf)}</span>
      </div>
    </BlockCard>
  );
}
