import { useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { PULSE_FILTERS, isForYou, matchesFilter } from '../lib/pulse';
import type { PulseFilter } from '../lib/pulse';
import { Chip, SectionTitle, Skeleton } from '../components/ui';
import { PulseCardView } from '../components/PulseCardView';
import { EmptyState, ErrorState } from '../components/States';

export function Pulse(): ReactNode {
  const userId = useRequiredUserId();
  const list = useApi(() => api.getPulse(userId), [userId]);
  const [filter, setFilter] = useState<PulseFilter>('for_you');
  const all = list.data ?? [];
  const filtered = all.filter((c) => matchesFilter(c, filter));
  const forYou = filter === 'for_you' ? filtered.filter(isForYou) : [];
  const rest = filter === 'for_you' ? filtered.filter((c) => !isForYou(c)) : filtered;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Pulse</h1>
        <p className="mt-1 text-base text-muted">Examples from people your age.</p>
      </div>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="group" aria-label="Filter">
        {PULSE_FILTERS.map((f) => <Chip key={f.value} selected={filter === f.value} className="shrink-0" onClick={() => setFilter(f.value)}>{f.label}</Chip>)}
      </div>
      {list.loading && !list.data ? <div className="space-y-3"><Skeleton className="h-64 rounded-3xl" /><Skeleton className="h-64 rounded-3xl" /></div> : null}
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : null}
      {list.data && filtered.length === 0 ? <EmptyState icon="users" title="Nothing here yet." /> : null}
      {forYou.length > 0 ? (
        <section className="space-y-3" aria-labelledby="fy-title">
          <SectionTitle id="fy-title">For you</SectionTitle>
          <ul className="space-y-3">{forYou.map((c) => <PulseCardView key={c.id} card={c} emphasise />)}</ul>
        </section>
      ) : null}
      {rest.length > 0 ? (
        <section className="space-y-3" aria-labelledby="more-title">
          {filter === 'for_you' ? <SectionTitle id="more-title">More ideas</SectionTitle> : null}
          <ul className="space-y-3">{rest.map((c) => <PulseCardView key={c.id} card={c} emphasise={false} />)}</ul>
        </section>
      ) : null}
    </div>
  );
}
