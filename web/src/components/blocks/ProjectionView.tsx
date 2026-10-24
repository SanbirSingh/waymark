import type { ReactNode } from 'react';
import type { Projection } from '@shared/insights';
import { money } from '../../lib/format';
import { LineChart } from '../charts/LineChart';
import type { LineMilestone, LineSeries } from '../charts/LineChart';
import { compactMoney, monthFromOffset } from '../charts/util';

export interface ProjectionViewProps {
  projection: Projection;
  height?: number;
}

/** Baseline vs with-plan vs 70% line, target line, milestone dots and up to 3 small assumptions. */
export function ProjectionView({ projection: p, height = 200 }: ProjectionViewProps): ReactNode {
  const toPts = (s: { month: number; value: number }[]): { x: number; y: number }[] => s.map((q) => ({ x: q.month, y: q.value }));
  const series: LineSeries[] = [
    { key: 'base', label: 'Current pace', points: toPts(p.baseline), style: 'muted' },
    { key: 'low', label: 'About 70% of plan', points: toPts(p.withPlanLow), style: 'dashed' },
    { key: 'plan', label: 'With the plan', points: toPts(p.withPlan), style: 'solid' },
  ];
  const milestones: LineMilestone[] = p.milestones.map((m) => ({ x: m.month, y: m.value, label: m.label }));
  const end = p.withPlan[p.withPlan.length - 1];
  return (
    <div className="space-y-2">
      <LineChart
        series={series}
        target={p.target !== null ? { value: p.target, label: `Target ${compactMoney(p.target)}` } : null}
        milestones={milestones}
        xLabel={(x) => monthFromOffset(p.startDate, x)}
        xLabelLong={(x) => `${monthFromOffset(p.startDate, x)} (month ${x})`}
        formatY={money}
        formatTick={compactMoney}
        height={height}
        ariaLabel={`${p.label} over ${p.horizonMonths} months. With the plan it reaches ${end ? money(end.value) : 'its goal'}; at the current pace ${money(p.baseline[p.baseline.length - 1]?.value ?? 0)}.`}
      />
      {p.assumptions.length > 0 ? (
        <ul className="space-y-0.5 text-xs text-muted">
          {p.assumptions.slice(0, 3).map((a) => <li key={a}>{a}</li>)}
        </ul>
      ) : null}
    </div>
  );
}
