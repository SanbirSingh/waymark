import type { ReactNode } from 'react';
import type { MoneyInsight, PlanOption, PlanReality } from '@shared/plans';
import { money, monthYear } from '../../lib/format';
import { Icon, categoryIcon } from '../icons';

/** Where you stand: what the goal needs per month next to what is free today, as two bars. */
export function RealityCard({ reality: r }: { reality: PlanReality }): ReactNode {
  const needs = r.neededMonthly;
  const free = Math.max(0, r.freeNow);
  const scale = Math.max(needs ?? 0, free, r.fastestMonthly, 1);
  const bar = (value: number, tone: string): ReactNode => (
    <div className="h-2.5 w-full overflow-hidden rounded-pill bg-sunken" aria-hidden="true">
      <div className={`h-full rounded-pill ${tone}`} style={{ width: `${Math.max(2, (value / scale) * 100)}%` }} />
    </div>
  );
  return (
    <section aria-label="Where you stand" className="animate-rise space-y-4 rounded-3xl bg-card p-5 shadow-soft">
      <div className="flex items-baseline justify-between gap-3">
        <p className="eyebrow text-muted">Where you stand</p>
        {r.target !== null ? <p className="money text-sm font-semibold">{money(r.target)}{r.targetDate ? ` by ${monthYear(r.targetDate)}` : ''}</p> : null}
      </div>
      {needs !== null ? (
        <div className="space-y-1.5">
          <div className="flex justify-between text-sm"><span>Your date needs</span><span className="money font-bold">{money(needs)}/mo</span></div>
          {bar(needs, 'bg-brand')}
        </div>
      ) : null}
      <div className="space-y-1.5">
        <div className="flex justify-between text-sm">
          <span>Free each month today</span>
          <span className={`money font-bold ${r.freeNow < 0 ? 'text-caution' : ''}`}>{r.freeNow < 0 ? `${money(-r.freeNow)} short` : `${money(r.freeNow)}/mo`}</span>
        </div>
        {bar(free, 'bg-marigold')}
      </div>
      <p className="flex items-start gap-1.5 text-sm text-muted">
        <Icon name={r.meetsDate === false ? 'clock' : 'check'} size={16} className={`mt-0.5 ${r.meetsDate === false ? 'text-caution' : 'text-positive'}`} />
        {r.fastestFinish ? `Fastest pace gets there by ${monthYear(r.fastestFinish)}.` : 'Takes more than 3 years at every pace.'}
        {r.meetsDate === false && r.reachableByDate !== null && r.targetDate ? ` By ${monthYear(r.targetDate)} you could have about ${money(r.reachableByDate)}.` : ''}
      </p>
    </section>
  );
}

/** Where money can come from: up to three plain insights, each with the money it frees. */
export function InsightsCard({ insights }: { insights: MoneyInsight[] }): ReactNode {
  if (insights.length === 0) return null;
  return (
    <section aria-label="Where money can come from" className="animate-rise space-y-3 rounded-3xl bg-card p-5 shadow-soft">
      <p className="eyebrow text-muted">Where money can come from</p>
      <ul className="divide-y divide-border">
        {insights.map((i) => (
          <li key={i.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-sunken"><Icon name={categoryIcon(i.category)} size={18} /></span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-base font-bold">{i.title}</p>
              <p className="text-sm text-muted">{i.detail}</p>
              {i.merchants.length > 0 ? <p className="truncate text-xs text-muted">{i.merchants.join(' · ')}</p> : null}
            </div>
            <span className="money shrink-0 rounded-pill bg-sunken px-2.5 py-1 text-sm font-bold text-positive">+{money(i.frees)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function paceLine(o: PlanOption): string {
  if (o.useSavings) return `Move ${money(o.useSavings.amount)} once · done now`;
  const toward = o.phaseOne ? o.phaseOne.step2Monthly : o.monthlyTotal;
  if (toward <= 0) return 'Frees money first, nothing to the goal yet';
  return `${money(toward)}/mo · ${o.finishDate ? `done ${monthYear(o.finishDate)}` : 'more than 3 years'}`;
}

/** "How fast do you want to go?": one row per option; picking one shows only that plan. */
export function PacePicker({ options, onPick }: { options: PlanOption[]; onPick: (id: string) => void }): ReactNode {
  return (
    <section aria-labelledby="pace-title" className="space-y-3">
      <h2 id="pace-title" className="text-xl font-bold tracking-tight">How fast do you want to go?</h2>
      <ul className="space-y-2">
        {options.map((o) => (
          <li key={o.id}>
            <button type="button" onClick={() => onPick(o.id)}
              className={`flex min-h-16 w-full items-center gap-3 rounded-3xl bg-card px-5 py-3 text-left shadow-soft ${o.recommended ? 'ring-2 ring-brand' : ''}`}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="text-base font-bold">{o.label}</span>
                  {o.recommended ? <span className="rounded-pill bg-brand px-2 py-0.5 text-xs font-semibold text-on-brand">Recommended</span> : null}
                </span>
                <span className="money block text-sm text-muted">{paceLine(o)}</span>
              </span>
              {o.meetsTargetDate === true ? <Icon name="check" size={18} className="text-positive" /> : null}
              <Icon name="chevron-right" size={18} className="text-muted" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
