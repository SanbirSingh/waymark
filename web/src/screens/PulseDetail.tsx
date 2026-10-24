import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { Button, Skeleton } from '../components/ui';
import { ExamplePill } from '../components/status';
import { ErrorState } from '../components/States';
import { FitCheckBadge, PeerOutcomesView, ProjectionView, StrategySteps } from '../components/blocks';
import { BlockCard } from '../components/blocks/BlockCard';
import { useToast } from '../components/Toast';
import { BackHeader } from './StrategyDetail';
import { cardOfDetail } from '../lib/pulse';
import { money } from '../lib/format';

export function PulseDetail(): ReactNode {
  const userId = useRequiredUserId();
  const { pulseId = '' } = useParams<{ pulseId: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const detail = useApi(() => api.getPulseDetail(pulseId, userId), [pulseId, userId]);
  const [busy, setBusy] = useState<boolean>(false);
  const d = detail.data;
  const forYou = d ? (cardOfDetail(d)?.fit?.forYou ?? null) : null;
  const rate = d && d.pulse.triedCount > 0 ? Math.round((d.pulse.completedCount / d.pulse.triedCount) * 100) : 0;

  const tryIt = async (): Promise<void> => {
    setBusy(true);
    try {
      const res = await api.tryPulse(userId, pulseId);
      toast.show({ message: 'Added to your plan.' });
      navigate(`/plan/${res.strategy.id}`);
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <BackHeader to="/pulse" label="Pulse" />
      {detail.loading && !d ? <div className="space-y-3"><Skeleton className="h-10 w-3/4" /><Skeleton className="h-48 rounded-3xl" /></div> : null}
      {detail.error ? <ErrorState error={detail.error} onRetry={detail.reload} /> : null}
      {d ? (
        <>
          <header className="space-y-2">
            <div className="flex items-center justify-between gap-2"><p className="truncate text-sm text-muted">{d.pulse.username} · {d.pulse.ageBand} · {d.pulse.incomeBand}</p><ExamplePill /></div>
            {forYou ? (
              <>
                <p className="text-sm font-semibold text-muted">For you</p>
                <h1 className="text-3xl font-bold leading-tight tracking-tight">{forYou.title}</h1>
                <p className="text-base font-medium">{forYou.outcome}</p>
                <p className="money text-sm text-muted">{money(forYou.monthlyAmount)}{forYou.durationMonths > 1 ? ' a month' : ''} · {forYou.durationMonths} {forYou.durationMonths === 1 ? 'month' : 'months'} · they did “{d.pulse.title}” · {rate}% finished</p>
              </>
            ) : (
              <>
                <h1 className="text-3xl font-bold leading-tight tracking-tight">{d.pulse.title}</h1>
                <p className="money text-xl font-bold">{rate}% finished</p>
              </>
            )}
          </header>
          <BlockCard title="How it works"><StrategySteps steps={d.steps} /></BlockCard>
          <BlockCard title="What happened for people like you"><PeerOutcomesView peers={d.peers} /></BlockCard>
          {d.projection ? (
            <BlockCard title="If you try it" aside={d.fit ? <FitCheckBadge fit={d.fit} showNote={false} compact /> : undefined}>
              <ProjectionView projection={d.projection} />
              {d.fit ? <FitCheckBadge fit={d.fit} /> : null}
            </BlockCard>
          ) : null}
          <div className="sticky bottom-24 z-10 pt-2">
            <Button full className="min-h-14 text-lg shadow-pop" disabled={busy} onClick={() => void tryIt()}>{busy ? '…' : 'Try this strategy'}</Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
