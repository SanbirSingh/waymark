import type { ReactNode } from 'react';
import type { PeerOutcomes } from '@shared/insights';
import { share } from '../../lib/format';
import { LineChart } from '../charts/LineChart';
import { percentLabel } from '../charts/util';
import { Icon } from '../icons';
import { Pill } from '../ui';

export interface PeerOutcomesViewProps {
  peers: PeerOutcomes;
  height?: number;
}

function summary(peers: PeerOutcomes): string {
  const parts: string[] = [`${share(peers.finishRate)} finished`];
  if (peers.medianMonthsToFinish !== null) parts.push(`usually ${Math.round(peers.medianMonthsToFinish)} months`);
  if (peers.typicalDropOffMonth !== null) parts.push(`most who stopped did so in month ${peers.typicalDropOffMonth}`);
  return parts.join(' · ');
}

/** Median progress line with the middle-half band, one summary line, and what finishers did. */
export function PeerOutcomesView({ peers, height = 170 }: PeerOutcomesViewProps): ReactNode {
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="money text-3xl font-bold tracking-tighter text-ink">{share(peers.finishRate)}<span className="text-muted"> finished</span></p>
          <p className="text-sm text-muted">{summary(peers).split(' · ').slice(1).join(' · ')}</p>
        </div>
        {peers.isExample ? <Pill tone="muted">Example data</Pill> : <span className="shrink-0 text-xs text-muted">{peers.sampleSize} people</span>}
      </div>
      <LineChart
        series={[{ key: 'median', label: 'Typical progress', points: peers.progressMedian.map((p) => ({ x: p.month, y: p.value })), style: 'solid' }]}
        bands={[{ key: 'band', label: 'Middle half of people', points: peers.progressBand.map((b) => ({ x: b.month, low: b.low, high: b.high })) }]}
        xLabel={(x) => (x === 0 ? 'Start' : `M${x}`)}
        xLabelLong={(x) => (x === 0 ? 'Start' : `Month ${x}`)}
        formatY={percentLabel}
        formatTick={percentLabel}
        yMax={1}
        height={height}
        ariaLabel={`Share of the goal reached by month. ${summary(peers)}.${peers.isExample ? ' Example data.' : ''}`}
      />
      {peers.whatFinishersDid.length > 0 ? (
        <div className="space-y-1.5 border-t border-border pt-3">
          <p className="text-sm font-semibold text-ink">What finishers did</p>
          <ul className="space-y-1">
            {peers.whatFinishersDid.slice(0, 3).map((t) => (
              <li key={t} className="flex items-start gap-2 text-sm text-muted"><Icon name="check" size={16} className="mt-0.5 text-ink" />{t}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
