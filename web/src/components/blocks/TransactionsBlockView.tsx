import type { ReactNode } from 'react';
import type { TransactionsBlock } from '@shared/scout';
import { categoryLabel, money, shortDate, signedMoney } from '../../lib/format';
import { Icon, categoryIcon } from '../icons';
import { BlockCard } from './BlockCard';

export interface TransactionsBlockViewProps {
  block: TransactionsBlock;
}

export function TransactionsBlockView({ block }: TransactionsBlockViewProps): ReactNode {
  return (
    <BlockCard title={block.title} aside={<span className="money text-sm font-bold text-ink">{money(block.total)}</span>}>
      <ul className="divide-y divide-border">
        {block.items.slice(0, 10).map((t) => (
          <li key={t.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-pill bg-sunken text-ink"><Icon name={categoryIcon(t.category)} size={18} /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink">{t.merchant}</p>
              <p className="truncate text-xs text-muted">{shortDate(t.date)} · {categoryLabel(t.category)}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="money text-sm font-bold text-ink">{signedMoney(t.amount, t.direction)}</p>
              {t.direction === 'in' ? <p className="text-xs font-semibold text-positive">Received</p> : null}
            </div>
          </li>
        ))}
      </ul>
    </BlockCard>
  );
}
