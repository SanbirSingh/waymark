import type { ReactNode } from 'react';
import type { SpendingBreakdownBlock } from '@shared/scout';
import { money, signedPct } from '../../lib/format';
import { BarList } from '../charts/BarList';
import type { BarListRow } from '../charts/BarList';
import { Donut } from '../charts/Donut';
import { categoryIcon } from '../icons';
import { BlockCard } from './BlockCard';

export interface SpendingBreakdownBlockViewProps {
  block: SpendingBreakdownBlock;
}

/** Ring of shares by group; if Scout focused a group, its categories are listed as bars underneath. */
export function SpendingBreakdownBlockView({ block }: SpendingBreakdownBlockViewProps): ReactNode {
  const groups = block.groups.filter((g) => g.monthly > 0);
  const focusKey = block.focus?.group ?? null;
  const biggestRise = groups.filter((g) => g.changePct !== null && g.changePct >= 10).sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0))[0];
  const highlight = focusKey ?? biggestRise?.group ?? groups[0]?.group ?? null;
  const focusLabel = block.focus ? groups.find((g) => g.group === block.focus?.group)?.label ?? '' : '';
  const focusRows: BarListRow[] = (block.focus?.categories ?? []).map((c, i) => ({
    key: c.category, label: c.label, value: c.monthly, icon: categoryIcon(c.category), highlight: i === 0,
  }));

  return (
    <BlockCard
      title={block.title}
      footnote={biggestRise && biggestRise.changePct !== null ? `${biggestRise.label} is ${signedPct(biggestRise.changePct)} lately. Average over ${block.months} months.` : `Monthly average over ${block.months} months.`}
    >
      <Donut
        segments={groups.map((g) => ({ key: g.group, label: g.label, value: g.monthly }))}
        highlightKey={highlight}
        centerPrimary={money(block.total)}
        centerSecondary="a month"
        formatValue={money}
        ariaLabel={`Monthly spending ${money(block.total)}: ${groups.map((g) => `${g.label} ${money(g.monthly)}`).join(', ')}`}
      />
      {block.focus ? (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-sm font-semibold text-muted">Inside {focusLabel}</p>
          <BarList rows={focusRows} formatValue={money} ariaLabel={`${focusLabel} by category`} />
        </div>
      ) : null}
    </BlockCard>
  );
}
