import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { lifeStageLabel } from '../lib/format';
import { Button, Skeleton } from '../components/ui';
import { Avatar } from '../components/visual';
import { Icon } from '../components/icons';
import { LucaLogo } from '../components/scout/ScoutMark';
import { ErrorState } from '../components/States';

export function Welcome(): ReactNode {
  const [exploring, setExploring] = useState<boolean>(false);
  const { setUserId } = useCurrentUser();
  const navigate = useNavigate();
  const users = useApi(() => api.listUsers(), []);

  if (exploring) {
    return (
      <div className="space-y-4 pt-2">
        <h1 className="text-3xl font-bold tracking-tight">Pick a person</h1>
        {users.loading ? <div className="space-y-3"><Skeleton className="h-20 rounded-3xl" /><Skeleton className="h-20 rounded-3xl" /></div> : null}
        {users.error ? <ErrorState error={users.error} onRetry={users.reload} /> : null}
        <ul className="space-y-3">
          {users.data?.map((u) => (
            <li key={u.id}>
              <button type="button" onClick={() => { setUserId(u.id); navigate('/'); }}
                className="flex min-h-20 w-full items-center gap-4 rounded-3xl bg-card p-4 text-left shadow-soft">
                <Avatar name={u.displayName} size="size-12" />
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-bold">{u.displayName}, {u.age}</span>
                  <span className="block truncate text-sm text-muted">{u.tagline ?? lifeStageLabel(u.lifeStage)}</span>
                </span>
                <span className="text-xs font-semibold text-muted">{lifeStageLabel(u.lifeStage)}</span>
                <Icon name="chevron-right" className="text-muted" />
              </button>
            </li>
          ))}
        </ul>
        <Button variant="ghost" onClick={() => setExploring(false)}>Back</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 pt-2">
      <section className="hero-surface animate-rise flex min-h-96 flex-col justify-between rounded-3xl bg-position-[right_-36px_top_-64px] p-6 shadow-pop">
        <div className="space-y-2">
          <LucaLogo reversed />
          <p className="eyebrow text-hero-muted">Your money concierge</p>
        </div>
        <div className="space-y-3">
          <h1 className="text-4xl font-bold leading-tight tracking-tighter">Know what to do next with your money.</h1>
          <p className="text-base text-hero-muted">One small step at a time. No bank login.</p>
        </div>
      </section>
      <Link to="/onboarding" className="flex min-h-14 items-center justify-center rounded-pill bg-brand text-lg font-semibold text-on-brand">Get started</Link>
      <Button variant="secondary" full className="min-h-14 text-lg" onClick={() => setExploring(true)}>Explore a demo person</Button>
    </div>
  );
}
