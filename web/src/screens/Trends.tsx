import type { ReactNode } from 'react';
import type { TrendSignal } from '@shared/insights';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { isBadTrend } from '../lib/trends';
import { monthYear, signedPct, money } from '../lib/format';
import { Icon } from '../components/icons';
import { Skeleton } from '../components/ui';
import { LineChart, monthShort } from '../components/charts';
import { BlockCard } from '../components/blocks/BlockCard';
import { EmptyState, ErrorState } from '../components/States';
import { BackHeader } from './StrategyDetail';

function Change({ t }: { t: TrendSignal }): ReactNode {
  if (t.changePct === null) return null;
  const bad = isBadTrend(t);
  const icon = t.direction === 'up' ? 'trending-up' : t.direction === 'down' ? 'trending-down' : 'arrow-right';
  return <span className={`inline-flex items-center gap-1 text-sm font-semibold ${bad ? 'text-caution' : 'text-muted'}`}><Icon name={icon} size={14} />{signedPct(t.changePct)}</span>;
}

function TrendCard({ t }: { t: TrendSignal }): ReactNode {
  const bad = isBadTrend(t);
  const spikeIdx = t.spike ? t.points.findIndex((p) => p.month === t.spike?.month) : -1;
  return (
    <BlockCard title={t.subject.label} aside={<Change t={t} />}>
      <p className={`flex items-center gap-1.5 text-base font-semibold ${bad ? 'text-caution' : 'text-ink'}`}>{bad ? <Icon name="alert" size={16} /> : null}{t.headline}</p>
      <LineChart
        height={150}
        series={[{ key: 'v', label: t.subject.label, points: t.points.map((p, i) => ({ x: i, y: p.value })), style: 'solid' }]}
        milestones={spikeIdx >= 0 && t.spike ? [{ x: spikeIdx, y: t.spike.value, label: `One-off ${money(t.spike.value)}` }] : []}
        xLabel={(x) => monthShort(t.points[x]?.month ?? '')}
        xLabelLong={(x) => monthYear(t.points[x]?.month ?? '')}
        zeroBased={!t.points.some((p) => p.value < 0)}
        ariaLabel={`${t.subject.label} by month. ${t.headline}`}
      />
      {t.priceChangePct !== null && t.changePct !== null ? (
        <p className="money text-sm text-muted">Prices {signedPct(t.priceChangePct)} a year · yours {signedPct(t.changePct)} in 3 months</p>
      ) : null}
    </BlockCard>
  );
}

export function Trends(): ReactNode {
  const userId = useRequiredUserId();
  const trends = useApi(() => api.getTrends(userId), [userId]);
  const d = trends.data;
  const attention = d?.signals.filter(isBadTrend).sort((a, b) => b.severity - a.severity) ?? [];
  const good = d?.signals.filter((s) => !isBadTrend(s)) ?? [];
  return (
    <div className="space-y-4">
      <BackHeader to="/" label="Home" />
      <h1 className="text-3xl font-bold tracking-tight">Trends</h1>
      {trends.loading && !d ? <div className="space-y-3"><Skeleton className="h-52 rounded-3xl" /><Skeleton className="h-52 rounded-3xl" /></div> : null}
      {trends.error ? <ErrorState error={trends.error} onRetry={trends.reload} /> : null}
      {d && d.signals.length === 0 ? <EmptyState icon="chart" title="Not enough history yet." body="Trends show up after a few months of spending." /> : null}
      {attention.length > 0 ? (
        <section className="space-y-3" aria-labelledby="attn-title">
          <h2 id="attn-title" className="text-xl font-bold tracking-tight">Needs attention</h2>
          {attention.map((t) => <TrendCard key={t.id} t={t} />)}
        </section>
      ) : null}
      {good.length > 0 ? (
        <section className="space-y-3" aria-labelledby="good-title">
          <h2 id="good-title" className="text-xl font-bold tracking-tight">Going well</h2>
          {good.map((t) => <TrendCard key={t.id} t={t} />)}
        </section>
      ) : null}
    </div>
  );
}
