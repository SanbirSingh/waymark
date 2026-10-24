import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { PulseCard } from '@shared/pulse';
import { money } from '../lib/format';
import { Icon } from './icons';
import { ExamplePill } from './status';

/** What the viewer would do: cap, or monthly amount. */
function amountText(card: PulseCard): string {
  const f = card.fit?.forYou;
  if (!f) return '';
  if (f.capAmount !== null) return `Cap ${money(f.capAmount)}/mo`;
  return f.durationMonths <= 1 ? money(f.monthlyAmount) : `${money(f.monthlyAmount)}/mo`;
}

function peerAmountText(card: PulseCard): string {
  return card.durationMonths <= 1 ? money(card.monthlyAmount) : `${money(card.monthlyAmount)}/mo`;
}

export function PulseCardView({ card, emphasise }: { card: PulseCard; emphasise: boolean }): ReactNode {
  const f = card.fit;
  const forYou = f?.forYou ?? null;
  const rate = card.triedCount > 0 ? Math.round((card.completedCount / card.triedCount) * 100) : 0;
  const reasons = (f?.reasons ?? []).slice(0, forYou ? 2 : 1);
  const tags = card.tags ?? [];
  return (
    <li>
      <Link to={`/pulse/${card.id}`} className={`block space-y-3 rounded-3xl bg-card p-5 shadow-soft animate-rise ${emphasise && forYou ? 'ring-1 ring-ink' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm text-muted">{card.username} · {card.ageBand} · {card.incomeBand}</p>
          <ExamplePill />
        </div>
        <h3 className="text-lg font-bold leading-snug tracking-tight">{card.title}</h3>
        {f?.peer === 'one_step_ahead' || tags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {f?.peer === 'one_step_ahead' ? <span className="rounded-pill bg-brand px-2.5 py-0.5 text-xs font-semibold text-on-brand">One step ahead of you</span> : null}
            {tags.map((t) => <span key={t} className="rounded-pill border border-border px-2.5 py-0.5 text-xs font-medium text-muted">{t}</span>)}
          </div>
        ) : null}
        {reasons.length > 0 ? (
          <ul className={`space-y-1 text-sm ${forYou ? '' : 'text-muted'}`}>
            {reasons.map((r) => <li key={r} className="flex items-start gap-2"><Icon name={forYou ? 'check' : 'info'} size={16} className="mt-0.5 shrink-0 text-muted" /><span>{r}</span></li>)}
          </ul>
        ) : null}
        <div className={`grid gap-2 ${forYou ? 'grid-cols-2' : 'grid-cols-1'}`}>
          <div className="space-y-0.5 rounded-2xl bg-sunken p-3">
            <p className="text-xs font-semibold text-muted">They did</p>
            <p className="money text-base font-bold">{peerAmountText(card)}</p>
            <p className="text-xs text-muted">{card.resultText}</p>
          </div>
          {forYou ? (
            <div className="space-y-0.5 rounded-2xl bg-brand p-3 text-on-brand">
              <p className="text-xs font-semibold opacity-80">For you</p>
              <p className="money text-base font-bold">{amountText(card)}</p>
              <p className="text-xs opacity-90">{forYou.outcome}</p>
            </div>
          ) : null}
        </div>
        <p className="money flex items-center justify-between text-sm text-muted"><span>{rate}% of {card.triedCount} finished</span><Icon name="chevron-right" size={16} /></p>
      </Link>
    </li>
  );
}
