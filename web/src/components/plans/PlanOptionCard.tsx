import type { ReactNode } from 'react';
import type { PlanOption } from '@shared/plans';
import { money, monthYear } from '../../lib/format';
import { Button, Pill } from '../ui';
import { Icon, categoryIcon } from '../icons';
import { WhyBreakdownView } from '../WhyBreakdownView';
import { FitCheckBadge } from '../blocks';

export interface PlanOptionCardProps {
  option: PlanOption;
  busy: boolean;
  onStart: () => void;
}

/** One way to reach the goal: label, monthly total, finish date, fit, components, "Why?", Start. */
function Stepper({ o }: { o: PlanOption }): ReactNode {
  const p = o.phaseOne ?? null;
  if (!p) return null;
  return (
    <ol className="space-y-3 rounded-2xl bg-sunken p-4" aria-label="Two steps">
      <li className="space-y-1.5">
        <p className="text-sm font-bold">Step 1 · Free up <span className="money">{money(p.freesPerMonth)}</span>/mo</p>
        <ul className="space-y-1">
          {(p.components ?? []).map((c) => (
            <li key={c.title} className="flex items-center gap-2 text-sm">
              <Icon name={c.category ? categoryIcon(c.category) : 'piggy'} size={16} className="text-muted" />
              <span className="min-w-0 flex-1 truncate">{c.title}</span><span className="money shrink-0 font-semibold">{money(c.monthlyAmount)}</span>
            </li>
          ))}
        </ul>
        <p className={`flex items-center gap-1.5 text-sm font-semibold ${p.closesGap ? 'text-positive' : 'text-caution'}`}>
          <Icon name={p.closesGap ? 'check' : 'clock'} size={16} />
          {p.closesGap ? `Closes your ${money(p.shortfall)} gap` : `Gets you ${money(p.freesPerMonth)} closer to closing your ${money(p.shortfall)} gap`}
        </p>
      </li>
      <li className="border-t border-border pt-3">
        <p className="text-sm font-bold">Step 2 · {p.step2Monthly > 0 ? <><span className="money">{money(p.step2Monthly)}</span>/mo to your goal</> : 'To your goal'}</p>
        {p.step2Monthly <= 0 || !p.closesGap ? <p className="text-sm text-muted">Starts once Step 1 holds.</p> : null}
      </li>
    </ol>
  );
}

/** One way to reach the goal: label, monthly total, finish date, fit, steps/components, "Why?", Start. */
export function PlanOptionCard({ option: o, busy, onStart }: PlanOptionCardProps): ReactNode {
  const p = o.phaseOne ?? null;
  const freed = o.components.filter((c) => c.template === 'category_cap').reduce((s, c) => s + c.monthlyAmount, 0);
  const monthly = p ? p.step2Monthly : o.monthlyTotal;
  const zero = !p && o.monthlyTotal <= 0 && o.useSavings === null;
  const showFinish = p ? p.step2Monthly > 0 : !zero;
  return (
    <article aria-label={`${o.label} plan`} className={`animate-rise space-y-3 rounded-3xl bg-card p-5 shadow-soft ${o.recommended ? 'ring-2 ring-ink' : ''}`}>
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-base font-bold">{o.label}</h3>
        {o.recommended ? <span className="rounded-pill bg-brand px-3 py-1 text-xs font-semibold text-on-brand">Recommended</span> : null}
      </header>
      <p className="money"><span className="text-4xl font-bold tracking-tight">{money(monthly)}</span><span className="ml-1 text-base text-muted">{p ? 'a month after Step 1' : zero ? 'a month toward the goal' : 'a month'}</span></p>
      {o.surpriseBuffer ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-semibold"><Icon name="shield-half" size={16} className="text-muted" /><span>Includes <span className="money">{money(o.surpriseBuffer.monthly)}</span>/mo surprise buffer</span></summary>
          <p className="pb-1 text-sm text-muted">{o.surpriseBuffer.basis}</p>
        </details>
      ) : null}
      <Stepper o={o} />
      {zero ? (
        <p className="flex items-start gap-1.5 text-base font-medium text-caution"><Icon name="clock" size={18} className="mt-0.5" />{freed > 0 ? `Frees ${money(freed)} a month first. Nothing reaches the goal until spending is below income.` : 'Nothing reaches the goal until spending is below income.'}</p>
      ) : null}
      {showFinish ? (
        <p className="flex items-center gap-1.5 text-base font-medium">
          {o.finishDate ? (
            <>
              {o.meetsTargetDate === true ? <Icon name="check" size={18} className="text-positive" /> : o.meetsTargetDate === false ? <Icon name="clock" size={18} className="text-caution" /> : null}
              <span>Done by {monthYear(o.finishDate)}</span>
              {o.meetsTargetDate === false ? <Pill tone="caution">After your date</Pill> : null}
            </>
          ) : <span className="text-muted">Not within 3 years</span>}
        </p>
      ) : null}
      <FitCheckBadge fit={o.fit} showNote={false} compact />
      {!p ? (
        <ul className="divide-y divide-border">
          {o.components.map((c) => (
            <li key={c.title} className="flex items-center gap-3 py-2">
              <Icon name={c.category ? categoryIcon(c.category) : 'piggy'} size={18} className="text-muted" />
              <span className="min-w-0 flex-1 truncate text-sm">{c.title}</span>
              <span className="money shrink-0 text-sm font-semibold">{money(c.monthlyAmount)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Why?</summary>
        <div className="pb-1"><WhyBreakdownView why={o.why} /></div>
      </details>
      <Button full variant={o.recommended ? 'primary' : 'secondary'} disabled={busy} onClick={onStart}>Start this plan</Button>
    </article>
  );
}
