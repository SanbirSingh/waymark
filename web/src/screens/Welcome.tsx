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
      {/* Brand-sheet hero: Royal Blue, a big Marigold pill from the top-right corner and a Cloud Grey dot. */}
      <section className="hero-surface animate-rise relative flex min-h-96 flex-col justify-between overflow-hidden rounded-3xl bg-none p-6 shadow-pop">
        <div aria-hidden="true" className="absolute -right-20 -top-28 h-96 w-44 -rotate-30 rounded-pill bg-marigold" />
        <div aria-hidden="true" className="absolute right-[36%] top-28 size-8 rounded-pill bg-hero-muted" />
        <LucaLogo reversed className="relative" />
        <div className="relative space-y-3">
          <p className="eyebrow text-marigold">Your money concierge</p>
          <h1 className="max-w-[85%] text-3xl font-bold leading-tight tracking-tight">Make sense of your money, one conversation at a time.</h1>
          <p className="text-base text-hero-muted">Private, judgement-free guidance for young professionals and young families.</p>
        </div>
      </section>
      <Link to="/onboarding" className="flex min-h-14 items-center justify-center rounded-pill bg-brand text-lg font-semibold text-on-brand">Get started</Link>
      <Button variant="secondary" full className="min-h-14 text-lg" onClick={() => setExploring(true)}>Explore a demo person</Button>
    </div>
  );
}
