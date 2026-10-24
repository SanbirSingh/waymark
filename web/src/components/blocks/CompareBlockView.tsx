import type { ReactNode } from 'react';
import type { CompareBlock } from '@shared/scout';
import { money } from '../../lib/format';
import { BarList } from '../charts/BarList';
import type { BarListRow } from '../charts/BarList';
import { FitCheckBadge } from './FitCheckBadge';
import { BlockCard } from './BlockCard';

export interface CompareBlockViewProps {
  block: CompareBlock;
}

/** Months to target per option (shorter bar = sooner), with the fit under each. */
export function CompareBlockView({ block }: CompareBlockViewProps): ReactNode {
  const reachable = block.options.filter((o) => o.monthsToTarget !== null);
  const fastest = reachable.length > 0 ? Math.min(...reachable.map((o) => o.monthsToTarget ?? Infinity)) : null;
  const rows: BarListRow[] = block.options.map((o) => ({
    key: o.label,
    label: o.label,
    value: o.monthsToTarget ?? 0,
    valueText: o.monthsToTarget === null ? 'Not reached' : `${o.monthsToTarget} ${o.monthsToTarget === 1 ? 'month' : 'months'}`,
    noBar: o.monthsToTarget === null,
    highlight: fastest !== null && o.monthsToTarget === fastest,
    note: (
      <span className="inline-flex flex-wrap items-center gap-x-3">
        <span className="money">{money(o.monthlyAmount)} a month</span>
        <FitCheckBadge fit={o.fit} compact />
      </span>
    ),
  }));
  return (
    <BlockCard title={block.title}>
      <BarList rows={rows} formatValue={String} ariaLabel={`${block.title}: ${block.options.map((o) => `${o.label} ${o.monthsToTarget ?? 'never'} months`).join(', ')}`} />
    </BlockCard>
  );
}
