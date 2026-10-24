import type { ReactNode } from 'react';
import type { CategoryTrendBlock } from '@shared/scout';
import { money, signedPct } from '../../lib/format';
import { LineChart } from '../charts/LineChart';
import { monthShort } from '../charts/util';
import { Pill } from '../ui';
import { BlockCard } from './BlockCard';

export interface CategoryTrendBlockViewProps {
  block: CategoryTrendBlock;
}

/** One line over the months with the change chip; prices are named in the supporting line. */
export function CategoryTrendBlockView({ block }: CategoryTrendBlockViewProps): ReactNode {
  const pts = block.points;
  const change = block.changePct;
  const chip = change === null ? null : (
    <Pill tone={change >= 10 ? 'caution' : change <= -10 ? 'positive' : 'muted'} icon={change > 0 ? 'trending-up' : change < 0 ? 'trending-down' : undefined}>
      {signedPct(change)}
    </Pill>
  );
  const line = change !== null && block.priceChangePct !== null
    ? `Up ${Math.abs(change).toFixed(0)}% vs the 3 months before; prices moved ${signedPct(block.priceChangePct)}.`
    : change !== null ? `${signedPct(change)} vs the 3 months before.` : undefined;
  return (
    <BlockCard title={block.title} aside={chip} footnote={line}>
      <LineChart
        series={[{ key: 'amount', label: block.title, points: pts.map((p, i) => ({ x: i, y: p.amount })), style: 'solid' }]}
        xLabel={(x) => monthShort(pts[x]?.month ?? '')}
        xLabelLong={(x) => `${monthShort(pts[x]?.month ?? '')} ${(pts[x]?.month ?? '').slice(0, 4)}`}
        formatY={money}
        height={150}
        ariaLabel={`${block.title}: ${pts.map((p) => `${monthShort(p.month)} ${money(p.amount)}`).join(', ')}`}
      />
    </BlockCard>
  );
}
