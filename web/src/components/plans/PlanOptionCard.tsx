import type { ReactNode } from 'react';
import type { PlanComponent, PlanOption } from '@shared/plans';
import { money, monthYear } from '../../lib/format';
import { Button, Pill } from '../ui';
import { Icon, categoryIcon } from '../icons';
import { WhyBreakdownView } from '../WhyBreakdownView';
import { FitCheckBadge } from '../blocks';
import { LineChart, monthFromOffset } from '../charts';

export interface PlanOptionCardProps {
  option: PlanOption;
  busy: boolean;
  onStart: () => void;
}

function ActionRow({ n, c }: { n: number; c: PlanComponent }): ReactNode {
  const isCap = c.template === 'category_cap';
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="money flex size-7 shrink-0 items-center justify-center rounded-pill bg-sunken text-xs font-bold">{n}</span>
      <Icon name={c.category ? categoryIcon(c.category) : 'piggy'} size={18} className="shrink-0 text-muted" />
      <span className="min-w-0 flex-1 text-sm">{c.title}</span>
      <span className={`money shrink-0 text-sm font-semibold ${isCap ? 'text-positive' : ''}`}>{isCap ? `+${money(c.monthlyAmount)}` : money(c.monthlyAmount)}</span>
    </li>
  );
}

/**
 * The one plan the user picked: money to the goal, the finish, then numbered actions.
 * Everything else (surprise buffer, fit, chart, why) waits behind "Details".
 */
export function PlanOptionCard({ option: o, busy, onStart }: PlanOptionCardProps): ReactNode {
  const p = o.phaseOne ?? null;
  const monthly = p ? p.step2Monthly : o.monthlyTotal;
  const actions = [...(p?.components ?? []), ...o.components.filter((c) => !p || !p.components.some((x) => x.title === c.title))];
  const reaches = monthly > 0 || o.useSavings !== null;
  // Caps only free money; when no transfer is in the plan, the last step is moving it to the goal.
  const sweep = monthly > 0 && !o.useSavings && actions.every((c) => c.template === 'category_cap');
  return (
    <article aria-label={`${o.label} plan`} className="animate-rise space-y-4 rounded-3xl bg-card p-5 shadow-soft ring-2 ring-brand">
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-base font-bold">{o.label} plan</h3>
        {o.recommended ? <span className="rounded-pill bg-brand px-3 py-1 text-xs font-semibold text-on-brand">Recommended</span> : null}
      </header>

      <div className="space-y-1">
        <p className="money"><span className="text-4xl font-bold tracking-tight">{money(o.useSavings ? o.useSavings.amount : monthly)}</span><span className="ml-1 text-base text-muted">{o.useSavings ? 'once, from savings' : 'a month to your goal'}</span></p>
        <p className="flex items-center gap-1.5 text-base font-medium">
          {o.finishDate ? (
            <>
              <Icon name={o.meetsTargetDate === false ? 'clock' : 'check'} size={18} className={o.meetsTargetDate === false ? 'text-caution' : 'text-positive'} />
              <span>Done by {monthYear(o.finishDate)}</span>
              {o.meetsTargetDate === false ? <Pill tone="caution">After your date</Pill> : null}
            </>
          ) : <span className="text-muted">{reaches ? 'Takes more than 3 years' : 'Nothing reaches the goal until spending is below income'}</span>}
        </p>
      </div>

      {actions.length > 0 ? (
        <div>
          <p className="eyebrow text-muted">What you'll do</p>
          <ol className="divide-y divide-border">
            {actions.map((c, i) => <ActionRow key={c.title} n={i + 1} c={c} />)}
            {sweep ? (
              <li className="flex items-center gap-3 py-2.5">
                <span className="money flex size-7 shrink-0 items-center justify-center rounded-pill bg-sunken text-xs font-bold">{actions.length + 1}</span>
                <Icon name="piggy" size={18} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 text-sm">Move what's freed to your goal each month</span>
                <span className="money shrink-0 text-sm font-semibold">{money(monthly)}</span>
              </li>
            ) : null}
          </ol>
          {p ? (
            <p className={`flex items-center gap-1.5 pt-1 text-sm font-semibold ${p.closesGap ? 'text-positive' : 'text-caution'}`}>
              <Icon name={p.closesGap ? 'check' : 'clock'} size={16} />
              {p.closesGap ? `Covers your ${money(Math.round(p.shortfall))}/mo shortfall first` : `Not enough yet to cover your ${money(Math.round(p.shortfall))}/mo shortfall`}
            </p>
          ) : null}
        </div>
      ) : null}

      <Button full disabled={busy} onClick={onStart}>Start this plan</Button>

      <details className="group">
        <summary className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 text-sm font-semibold text-brand">
          Details<Icon name="chevron-right" size={16} className="transition-transform group-open:rotate-90" />
        </summary>
        <div className="space-y-4 pt-2">
          {o.projection.withPlan.length > 1 ? (
            <LineChart
              height={150}
              series={[{ key: o.id, label: o.label, points: o.projection.withPlan.map((pt) => ({ x: pt.month, y: pt.value })), style: 'solid' as const }]}
              target={o.projection.target !== null ? { value: o.projection.target, label: `Goal ${money(o.projection.target)}` } : null}
              xLabel={(x) => monthFromOffset(o.projection.startDate, x)}
              ariaLabel={`${o.projection.label}: ${o.label} plan`}
            />
          ) : null}
          {o.surpriseBuffer ? (
            <p className="flex items-start gap-1.5 text-sm"><Icon name="shield-half" size={16} className="mt-0.5 text-muted" /><span>Includes a <span className="money font-semibold">{money(o.surpriseBuffer.monthly)}</span>/mo surprise buffer. {o.surpriseBuffer.basis}</span></p>
          ) : null}
          <FitCheckBadge fit={o.fit} showNote={false} compact />
          <WhyBreakdownView why={o.why} />
        </div>
      </details>
    </article>
  );
}
