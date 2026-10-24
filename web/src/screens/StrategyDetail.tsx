import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { money } from '../lib/format';
import { Skeleton } from '../components/ui';
import { Icon } from '../components/icons';
import { TrackPill } from '../components/status';
import { ErrorState } from '../components/States';
import { WhyBreakdownView } from '../components/WhyBreakdownView';
import { PeerOutcomesView, PlanVsActualView, StrategySteps } from '../components/blocks';
import { BlockCard } from '../components/blocks/BlockCard';

export function BackHeader({ to, label }: { to: string; label: string }): ReactNode {
  return (
    <Link to={to} className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-pill px-2 text-sm font-semibold text-muted"><Icon name="chevron-left" />{label}</Link>
  );
}

export function StrategyDetail(): ReactNode {
  const userId = useRequiredUserId();
  const { strategyId = '' } = useParams<{ strategyId: string }>();
  const detail = useApi(() => api.getStrategy(userId, strategyId), [userId, strategyId]);
  const d = detail.data;

  return (
    <div className="space-y-4">
      <BackHeader to="/plan" label="Goals" />
      {detail.loading && !d ? <div className="space-y-3"><Skeleton className="h-10 w-3/4" /><Skeleton className="h-56 rounded-3xl" /></div> : null}
      {detail.error ? <ErrorState error={detail.error} onRetry={detail.reload} /> : null}
      {d ? (
        <>
          <header className="space-y-2">
            <h1 className="text-3xl font-bold leading-tight tracking-tight">{d.strategy.title}</h1>
            <div className="flex items-center gap-3"><TrackPill status={d.progress.status} /><span className="money text-sm text-muted">{money(d.strategy.monthlyAmount)} a month</span></div>
          </header>
          <BlockCard title="Plan vs actual">
            <PlanVsActualView planned={d.planned} actual={d.actual} projected={d.projected} finishEstimate={d.finishEstimate} checkpoints={d.checkpoints} startDate={d.strategy.startDate} />
          </BlockCard>
          <BlockCard title="How it works"><StrategySteps steps={d.steps} /></BlockCard>
          {d.peers ? <BlockCard title="What happened for people like you"><PeerOutcomesView peers={d.peers} /></BlockCard> : null}
          <details className="rounded-3xl bg-card px-5 shadow-soft">
            <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">Why</summary>
            <div className="pb-4"><WhyBreakdownView why={d.progress.why} fallback={d.progress.drivers.join(' ')} /></div>
          </details>
        </>
      ) : null}
    </div>
  );
}
