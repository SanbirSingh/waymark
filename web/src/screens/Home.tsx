import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { money } from '../lib/format';
import { suggestionHeading } from '../lib/suggestions';
import { SpendingSection } from '../components/SpendingSection';
import { AccountsSection } from '../components/AccountsSection';
import { ScoutNoticed } from '../components/ScoutNoticed';
import { AffordSheet } from '../components/AffordSheet';
import { SuggestionCard } from '../components/SuggestionCard';
import { Widget } from '../components/widgets';
import { SafetyNetHero } from '../components/widgets/EmergencyFund';
import { SectionTitle, Skeleton } from '../components/ui';
import { Avatar, StatTile } from '../components/visual';
import { EmptyState, ErrorState } from '../components/States';
import { Icon } from '../components/icons';
import { useToast } from '../components/Toast';

function HomeSkeleton(): ReactNode {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading your home screen">
      <div className="flex items-center justify-between"><div className="space-y-2"><Skeleton className="h-3 w-28" /><Skeleton className="h-7 w-36" /></div><Skeleton className="size-11 rounded-pill" /></div>
      <div className="hero-surface space-y-5 rounded-3xl p-6 shadow-pop">
        <div className="h-3 w-24 rounded-pill bg-on-hero/20" />
        <div className="flex items-center justify-between"><div className="h-14 w-40 rounded-xl bg-on-hero/15" /><div className="size-20 rounded-pill border-8 border-on-hero/15" /></div>
        <div className="h-3 w-44 rounded-pill bg-on-hero/15" />
      </div>
      <div className="grid grid-cols-2 gap-3"><Skeleton className="h-28 rounded-3xl" /><Skeleton className="h-28 rounded-3xl" /></div>
      <Skeleton className="h-44 rounded-3xl" />
    </div>
  );
}

const longDate = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });

export function Home(): ReactNode {
  const userId = useRequiredUserId();
  const navigate = useNavigate();
  const toast = useToast();
  const dash = useApi(() => api.getDashboard(userId), [userId]);
  const [afford, setAfford] = useState<boolean>(false);

  if (dash.loading && !dash.data) return <div className="pt-1"><HomeSkeleton /></div>;
  if (dash.error || !dash.data) return <div className="pt-4"><ErrorState error={dash.error ?? new Error('No data')} onRetry={dash.reload} /></div>;
  const d = dash.data;
  const f = d.features;
  const widgets = [...d.widgets].sort((a, b) => b.priority - a.priority).filter((w) => w.kind !== 'emergency_fund').slice(0, 2);
  const one = d.suggestions.find((s) => s.status === 'pending');
  const rate = Math.round(f.savingsRate * 100);

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3 pb-1">
        <div>
          <p className="text-sm text-muted">{longDate.format(new Date())}</p>
          <h1 className="text-2xl font-bold tracking-tight">Hi, {d.user.displayName}</h1>
        </div>
        <Link to="/me" aria-label="Your profile"><Avatar name={d.user.displayName} /></Link>
      </header>

      <SafetyNetHero cushionMonths={f.cushionMonths} targetMonths={f.emergencyTargetMonths} cushionBalance={f.cushionBalance} targetAmount={f.monthlyEssentials * f.emergencyTargetMonths} />

      <div className="grid grid-cols-2 gap-3">
        <StatTile label="Left over" icon="piggy" value={money(f.monthlyIncome - f.monthlySpend)}
          chip={<span className={`inline-flex items-center gap-1 font-semibold ${rate >= 0 ? 'text-positive' : 'text-caution'}`}><Icon name={rate >= 0 ? 'trending-up' : 'trending-down'} size={14} />{rate >= 0 ? `${rate}%` : 'Short'}</span>} sub="a month · 3-mo avg" />
        <StatTile label="Spent" icon="wallet" value={money(f.monthlySpend)} sub="a month · 3-mo avg" />
      </div>

      <section className="space-y-3 pt-2" aria-labelledby="one-title">
        <SectionTitle id="one-title">{one ? suggestionHeading(one.action) : 'Your next step'}</SectionTitle>
        {one ? (
          <SuggestionCard key={one.id} userId={userId} suggestion={one}
            onStrategyCreated={(st) => toast.show({ message: `Plan started: ${st.title}`, actionLabel: 'See plan', onAction: () => navigate(`/plan/${st.id}`) })} />
        ) : <EmptyState icon="check" title="You’re all caught up." />}
      </section>

      <ScoutNoticed note={d.trendNote ?? null} trends={d.topTrends ?? []} />

      <AccountsSection userId={userId} />

      <SpendingSection userId={userId} />

      {widgets.map((w) => <Widget key={w.kind} widget={w} />)}

      <button type="button" onClick={() => setAfford(true)} className="flex min-h-16 w-full items-center gap-3 rounded-3xl bg-card px-5 text-left shadow-soft">
        <span className="flex size-11 items-center justify-center rounded-pill bg-sunken"><Icon name="gauge" size={20} /></span>
        <span className="flex-1 text-base font-bold">Can I afford it?</span>
        <Icon name="chevron-right" className="text-muted" />
      </button>

      {afford ? <AffordSheet userId={userId} onClose={() => setAfford(false)} /> : null}
    </div>
  );
}
