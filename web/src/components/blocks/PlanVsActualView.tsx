import type { ReactNode } from 'react';
import type { SeriesPoint, StrategyDetailResponse } from '@shared/insights';
import { money, monthYear } from '../../lib/format';
import { LineChart } from '../charts/LineChart';
import type { LineSeries } from '../charts/LineChart';
import { compactMoney, monthFromOffset } from '../charts/util';
import { Icon } from '../icons';
import type { IconName } from '../icons';

export interface PlanVsActualViewProps {
  planned: SeriesPoint[];
  actual: SeriesPoint[];
  projected: SeriesPoint[];
  finishEstimate: StrategyDetailResponse['finishEstimate'];
  checkpoints: StrategyDetailResponse['checkpoints'];
  /** YYYY-MM-DD; month labels fall back to "M3" without it. */
  startDate?: string;
  height?: number;
}

const toPts = (s: SeriesPoint[]): { x: number; y: number }[] => s.map((p) => ({ x: p.month, y: p.value }));

function finishLine(f: StrategyDetailResponse['finishEstimate']): { icon: IconName; text: string; cls: string } {
  if (f.date === null) return { icon: 'clock', text: 'At this pace it won’t finish yet. A little more each month changes that.', cls: 'text-caution' };
  const late = f.monthsLate ?? 0;
  if (late <= 0) return { icon: 'check', text: `On pace to finish ${monthYear(f.date)}.`, cls: 'text-positive' };
  return { icon: 'clock', text: `On pace to finish ${monthYear(f.date)}, about ${late} ${late === 1 ? 'month' : 'months'} later than planned.`, cls: 'text-caution' };
}

/** Planned vs actual vs projected cumulative, checkpoints as chips, and a finish estimate line. */
export function PlanVsActualView({ planned, actual, projected, finishEstimate, checkpoints, startDate, height = 190 }: PlanVsActualViewProps): ReactNode {
  const series: LineSeries[] = [
    { key: 'plan', label: 'Planned', points: toPts(planned), style: 'muted' },
    { key: 'actual', label: 'Actual', points: toPts(actual), style: 'solid' },
    { key: 'proj', label: 'At this pace', points: toPts(projected), style: 'dashed' },
  ];
  const label = (x: number): string => (startDate ? monthFromOffset(startDate, x) : `M${x}`);
  const f = finishLine(finishEstimate);
  const lastActual = actual[actual.length - 1];
  return (
    <div className="space-y-3">
      <LineChart
        series={series} xLabel={label} xLabelLong={(x) => `${label(x)} (month ${x})`} formatY={money} formatTick={compactMoney} height={height}
        ariaLabel={`Planned, actual and projected savings by month.${lastActual ? ` Saved so far ${money(lastActual.value)}.` : ''}`}
      />
      <p className={`flex items-start gap-2 text-sm font-medium ${f.cls}`}><Icon name={f.icon} size={16} className="mt-0.5" />{f.text}</p>
      {checkpoints.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {checkpoints.map((c) => {
            const icon: IconName = c.met === true ? 'check' : c.met === false ? 'clock' : 'circle-dashed';
            const cls = c.met === true ? 'text-positive' : c.met === false ? 'text-caution' : 'text-muted';
            const word = c.met === true ? 'met' : c.met === false ? 'a bit behind' : 'coming up';
            return (
              <li key={`${c.month}-${c.label}`} className={`inline-flex items-center gap-1.5 rounded-pill border border-border px-3 py-1 text-xs font-semibold ${cls}`}>
                <Icon name={icon} size={14} />
                <span className="sr-only">{word}: </span><span className="text-ink">{c.label}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
