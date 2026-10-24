import type { ReactNode } from 'react';
import type { EconomyContextWidget } from '@shared/types';
import type { AiText } from '@shared/api';
import { monthYear, pct } from '../../lib/format';
import { WidgetCard } from './WidgetCard';

export function EconomyContext({ data, headline }: { data: EconomyContextWidget; headline: AiText | string }): ReactNode {
  const stat = data.headlineStat;
  return (
    <WidgetCard icon="info" title={stat.label} headline={headline}
      details={<p className="text-sm text-muted">{data.personalLink}</p>}
      footnote={`Statistics Canada / Bank of Canada · as of ${monthYear(data.asOf)}`}>
      <p className="money text-4xl font-bold tracking-tight">{stat.unit === '%' ? pct(stat.value) : `${stat.value} pp`}</p>
    </WidgetCard>
  );
}
