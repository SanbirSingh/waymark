import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { GoalSummary } from '@shared/plans';
import { money, monthYear } from '../../lib/format';
import { TrackPill } from '../status';
import { ProgressRing } from '../visual';

/** Goal on the Goals tab (Marigold card): ring with percent, label, "$1,180 of $3,000", status, likely month. */
export function GoalSummaryCard({ g }: { g: GoalSummary }): ReactNode {
  const pct = Math.round(Math.min(1, g.pct) * 100);
  return (
    <li>
      <Link to={`/plan/goal/${g.goal.id}`} className="marigold-surface flex items-center gap-4 rounded-3xl p-4 animate-rise">
        <ProgressRing value={g.pct} size={68} stroke={7} tone="ink" onDark={false} label={`${g.goal.label}: ${pct}% there`}>
          <span className="money text-sm font-bold">{pct}%</span>
        </ProgressRing>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="eyebrow">Goal</p>
          <h3 className="truncate text-lg font-bold tracking-tight">{g.goal.label}</h3>
          {g.target !== null ? <p className="money text-sm text-muted">{money(g.current)} of {money(g.target)}</p> : null}
          <div className="flex items-center gap-3"><TrackPill status={g.status} />{g.likelyDate ? <span className="text-sm text-muted">Likely {monthYear(g.likelyDate)}</span> : null}</div>
        </div>
      </Link>
    </li>
  );
}
