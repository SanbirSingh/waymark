import type { ReactNode } from 'react';
import type { PlanBend } from '@shared/plans';
import { money } from '../../lib/format';
import { Button, Card } from '../ui';
import { Icon } from '../icons';
import { WhyBreakdownView } from '../WhyBreakdownView';

function lateText(days: number | null): string {
  if (days === null || days <= 0) return '';
  return days >= 14 ? ` · about ${Math.round(days / 7)} weeks late` : ` · about ${days} ${days === 1 ? 'day' : 'days'} late`;
}

/** A surprise landed: calm card with the impact and 2–4 ways to adjust (recommended first, filled). */
export function BendCard({ bend, busy, onApply }: { bend: PlanBend; busy: boolean; onApply: (optionId: string) => void }): ReactNode {
  const s = bend.surprise;
  const options = [...bend.options].sort((a, b) => Number(b.recommended) - Number(a.recommended));
  return (
    <Card as="section" aria-label="Plan needs a small change" className="space-y-4 ring-2 ring-ink">
      <div className="space-y-1">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-caution"><Icon name="clock" size={16} />Plan adjusts</p>
        <h2 className="text-2xl font-bold leading-tight tracking-tight">A {money(s.amount)} {s.label.toLowerCase()} came up</h2>
        <p className="money text-base text-muted">Puts you {money(s.uncovered)} behind{lateText(bend.impact.daysLate)}</p>
        {s.coveredByBuffer > 0 ? <p className="money text-sm text-muted">Your buffer covered {money(s.coveredByBuffer)}.</p> : null}
      </div>
      <ul className="space-y-3">
        {options.map((o) => (
          <li key={o.id} className="space-y-1.5">
            <Button full variant={o.recommended ? 'primary' : 'secondary'} disabled={busy} onClick={() => onApply(o.id)}>{o.label}</Button>
            <p className="px-2 text-sm text-muted">{o.detail}</p>
            <details className="px-2">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Why?</summary>
              <div className="pb-1"><WhyBreakdownView why={o.why} /></div>
            </details>
          </li>
        ))}
      </ul>
    </Card>
  );
}
