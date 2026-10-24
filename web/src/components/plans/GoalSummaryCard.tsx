import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { GoalSummary } from '@shared/plans';
import { money, monthYear } from '../../lib/format';
import { TrackPill } from '../status';
import { ProgressRing } from '../visual';

/** Goal on the Plan tab: ring with percent, label, "$1,180 of $3,000", status, likely month. */
export function GoalSummaryCard({ g }: { g: GoalSummary }): ReactNode {
  const pct = Math.round(Math.min(1, g.pct) * 100);
  const tone = g.status === 'behind' ? 'caution' : g.status === 'ahead' ? 'positive' : 'ink';
  return (
    <li>
      <Link to={`/plan/goal/${g.goal.id}`} className="flex items-center gap-4 rounded-3xl bg-card p-4 shadow-soft animate-rise">
        <ProgressRing value={g.pct} size={68} stroke={7} tone={tone} onDark={false} label={`${g.goal.label}: ${pct}% there`}>
          <span className="money text-sm font-bold">{pct}%</span>
        </ProgressRing>
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="truncate text-lg font-bold tracking-tight">{g.goal.label}</h3>
          {g.target !== null ? <p className="money text-sm text-muted">{money(g.current)} of {money(g.target)}</p> : null}
          <div className="flex items-center gap-3"><TrackPill status={g.status} />{g.likelyDate ? <span className="text-sm text-muted">Likely {monthYear(g.likelyDate)}</span> : null}</div>
        </div>
      </Link>
    </li>
  );
}
