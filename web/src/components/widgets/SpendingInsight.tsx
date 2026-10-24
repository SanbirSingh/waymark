import type { ReactNode } from 'react';
import type { SpendingInsightWidget } from '@shared/types';
import type { AiText } from '@shared/api';
import { api } from '../../api/client';
import { useApi } from '../../hooks/useApi';
import { useRequiredUserId } from '../../hooks/useCurrentUser';
import { categoryLabel, money, signedPct } from '../../lib/format';
import { Icon, categoryIcon } from '../icons';
import { Skeleton } from '../ui';
import { BigMoney } from '../visual';
import { WidgetCard } from './WidgetCard';

/** Monthly average by group (tap a group for its categories) plus loans with balances. */
function SpendingBreakdown(): ReactNode {
  const userId = useRequiredUserId();
  const spending = useApi(() => api.getSpending(userId, 3), [userId]);
  if (spending.loading) return <Skeleton className="h-24 w-full" />;
  if (spending.error || !spending.data) return <p className="text-sm text-muted">Couldn’t load the breakdown.</p>;
  const s = spending.data;
  const max = Math.max(1, ...s.groups.map((g) => g.monthly));
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Average a month, last {s.months} months</p>
      <ul className="divide-y divide-border">
        {s.groups.map((g) => (
          <li key={g.group}>
            <details className="group">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between text-sm"><span className="font-semibold">{g.label}</span><span className="money font-semibold">{money(g.monthly)}</span></span>
                  <span className="mt-1.5 block h-1.5 rounded-pill bg-border"><span className="block h-full rounded-pill bg-bar-1" style={{ width: `${(g.monthly / max) * 100}%` }} /></span>
                </span>
                <Icon name="chevron-right" size={16} className="text-muted transition-transform group-open:rotate-90" />
              </summary>
              <ul className="space-y-1.5 pb-3 pl-1">
                {g.categories.map((c) => (
                  <li key={c.category} className="flex items-center gap-2 text-sm">
                    <Icon name={categoryIcon(c.category)} size={16} className="text-muted" />
                    <span className="flex-1">{c.label}</span>
                    <span className="money text-muted">{money(c.monthly)}</span>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
      {s.loans.length > 0 ? (
        <div className="space-y-1.5">
          <p className="text-sm font-semibold">Loans</p>
          <ul className="space-y-1.5">
            {s.loans.map((l) => (
              <li key={l.accountId} className="flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate">{l.name}</span>
                <span className="money shrink-0 text-muted">{money(l.monthly)} a month · owes {money(l.balance)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function SpendingInsight({ data, headline }: { data: SpendingInsightWidget; headline: AiText | string }): ReactNode {
  const label = categoryLabel(data.category);
  return (
    <WidgetCard icon={categoryIcon(data.category)} title={label} headline={headline}
      details={(
        <>
          {data.trendPct !== null ? (
            <p className="money text-sm">You {signedPct(data.trendPct)}{data.priceChangePct !== null ? ` · prices ${signedPct(data.priceChangePct)}` : ''}</p>
          ) : null}
          <SpendingBreakdown />
        </>
      )}>
      <p className="flex items-baseline gap-2">
        <BigMoney value={data.monthlyAvg} />
        <span className="text-base text-muted">a month{data.trendPct !== null ? ` · ${signedPct(data.trendPct)}` : ''}</span>
      </p>
    </WidgetCard>
  );
}
