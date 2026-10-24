import { useState } from 'react';
import type { ReactNode } from 'react';
import type { CloseGoalRequest, PlanReview } from '@shared/plans';
import { money } from '../../lib/format';
import { Button, Card } from '../ui';
import { BarList } from '../charts';
import { WhyBreakdownView } from '../WhyBreakdownView';

function span(days: number): string {
  const n = Math.abs(days);
  return n >= 14 ? `${Math.round(n / 7)} weeks` : `${n} ${n === 1 ? 'day' : 'days'}`;
}

export function reviewHeadline(r: PlanReview): string {
  const when = r.daysEarlyOrLate === null || r.daysEarlyOrLate === 0 ? '' : ` · ${span(r.daysEarlyOrLate)} ${r.daysEarlyOrLate < 0 ? 'early' : 'late'}`;
  if (r.outcome === 'reached' || r.outcome === 'reached_late') return `Reached ${money(r.finalAmount)}${when}`;
  if (r.outcome === 'missed') return `Ended at ${money(r.finalAmount)}${r.target !== null ? ` of ${money(r.target)}` : ''}`;
  return `Stopped at ${money(r.finalAmount)}`;
}

/** Final review: outcome headline, what contributed, why, note, then Close / Extend / Restart. */
export function ReviewCard({ review: r, busy, onAction }: { review: PlanReview; busy: boolean; onAction: (req: CloseGoalRequest) => void }): ReactNode {
  const [extending, setExtending] = useState<boolean>(false);
  return (
    <Card as="div" className="space-y-4 ring-2 ring-ink" aria-label="Plan review">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-muted">How it went</p>
        <h2 className="text-2xl font-bold leading-tight tracking-tight">{reviewHeadline(r)}</h2>
      </div>
      {(r.contributions ?? []).length > 0 ? (
        <BarList
          ariaLabel="What contributed" formatValue={money}
          rows={(r.contributions ?? []).map((c, i) => ({ key: c.title, label: c.title, value: c.amount, shareText: `${Math.round(c.share * 100)}%`, highlight: i === 0 }))}
        />
      ) : null}
      <WhyBreakdownView why={r.why} />
      {r.note ? <p className="text-base">{r.note.text}</p> : null}
      {extending ? (
        <div className="flex gap-2" role="group" aria-label="Extend by">
          {[1, 2, 3].map((n) => <Button key={n} variant="secondary" className="flex-1" disabled={busy} onClick={() => onAction({ action: 'extend', months: n })}>+{n} mo</Button>)}
        </div>
      ) : (
        <div className="flex gap-2">
          <Button className="flex-1" disabled={busy} onClick={() => onAction({ action: 'close' })}>Close</Button>
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => setExtending(true)}>Extend</Button>
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => onAction({ action: 'restart' })}>Restart</Button>
        </div>
      )}
    </Card>
  );
}
