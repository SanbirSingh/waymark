import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { StrategyView } from '@shared/api';
import type { StrategyStatus } from '@shared/types';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { money } from '../lib/format';
import { Card, ProgressBar, SectionTitle, Skeleton } from '../components/ui';
import { Icon } from '../components/icons';
import { Segmented } from '../components/visual';
import { TrackPill } from '../components/status';
import { SuggestionCard } from '../components/SuggestionCard';
import { GoalSummaryCard } from '../components/plans/GoalSummaryCard';
import { EmptyState, ErrorState } from '../components/States';
import { useToast } from '../components/Toast';

const GROUPS: { value: StrategyStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Done' },
  { value: 'paused', label: 'Paused' },
];

function StrategyCard({ v }: { v: StrategyView }): ReactNode {
  const { strategy: s, progress: p } = v;
  return (
    <li>
      <Link to={`/plan/${s.id}`} className="block rounded-3xl bg-card p-5 shadow-soft animate-rise">
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-lg font-bold leading-snug tracking-tight">{s.title}</h3>
            <TrackPill status={p.status} />
          </div>
          <ProgressBar value={p.pctComplete} tone={p.status === 'behind' ? 'caution' : 'ink'} label={`${s.title}: ${Math.round(p.pctComplete * 100)}% done`} />
          <p className="money flex items-center justify-between text-sm text-muted"><span>{Math.round(p.pctComplete * 100)}% · {money(s.monthlyAmount)} a month</span><Icon name="chevron-right" size={16} /></p>
        </div>
      </Link>
    </li>
  );
}

export function Plan(): ReactNode {
  const userId = useRequiredUserId();
  const navigate = useNavigate();
  const toast = useToast();
  const list = useApi(() => api.listStrategies(userId), [userId]);
  const ideas = useApi(() => api.listSuggestions(userId), [userId]);
  const goals = useApi(() => api.listGoals(userId), [userId]);
  const [tab, setTab] = useState<StrategyStatus>('active');
  const all = list.data;
  const items = all?.filter((v) => v.strategy.status === tab) ?? [];
  const none = all ? !all.some((v) => GROUPS.some((g) => g.value === v.strategy.status)) : false;
  const more = ideas.data?.filter((s) => s.status === 'pending') ?? [];

  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">Goals</h1>

      <section className="space-y-3" aria-labelledby="goals-title">
        <SectionTitle id="goals-title">Your goals</SectionTitle>
        {goals.loading && !goals.data ? <Skeleton className="h-24 rounded-3xl" /> : null}
        {goals.data && goals.data.length > 0 ? <ul className="space-y-3">{goals.data.map((g) => <GoalSummaryCard key={g.goal.id} g={g} />)}</ul> : null}
        <Link to="/plan/new" className="flex min-h-14 items-center justify-center gap-2 rounded-pill bg-brand text-lg font-semibold text-on-brand"><Icon name="plus" size={20} />New goal</Link>
      </section>

      <SectionTitle>Your strategies</SectionTitle>
      {list.loading && !all ? <div className="space-y-3"><Skeleton className="h-12 rounded-pill" /><Skeleton className="h-32 rounded-3xl" /></div> : null}
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {none ? <EmptyState icon="target" title="No plans yet." body="Pick an idea below to start one." /> : null}
      {all && !none ? (
        <>
          <Segmented label="Plan status" value={tab} onChange={setTab} options={GROUPS.map((g) => ({ value: g.value, label: `${g.label} ${all.filter((v) => v.strategy.status === g.value).length}` }))} />
          {items.length === 0 ? <EmptyState icon="target" title={`Nothing ${tab === 'active' ? 'active' : tab === 'completed' ? 'done' : 'paused'}.`} /> : <ul className="space-y-3">{items.map((v) => <StrategyCard key={v.strategy.id} v={v} />)}</ul>}
        </>
      ) : null}

      {more.length > 0 ? (
        <section className="space-y-3 pt-2" aria-labelledby="ideas-title">
          <SectionTitle id="ideas-title">More ideas</SectionTitle>
          {more.map((s) => (
            <SuggestionCard key={s.id} userId={userId} suggestion={s}
              onStrategyCreated={(st) => { list.reload(); toast.show({ message: `Plan started: ${st.title}`, actionLabel: 'See plan', onAction: () => navigate(`/plan/${st.id}`) }); }} />
          ))}
        </section>
      ) : null}
    </div>
  );
}
