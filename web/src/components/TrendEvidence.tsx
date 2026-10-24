import type { ReactNode } from 'react';
import type { TrendSignal } from '@shared/insights';
import { isBadTrend } from '../lib/trends';
import { signedPct } from '../lib/format';
import { Icon } from './icons';
import { Sparkline } from './Sparkline';

/** One-line evidence for a suggestion: label + headline, sparkline, and the price change when known. */
export function TrendEvidence({ signal }: { signal: TrendSignal }): ReactNode {
  const bad = isBadTrend(signal);
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-sunken px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{signal.subject.label}</p>
        <p className={`flex items-center gap-1 text-sm ${bad ? 'font-semibold text-caution' : 'text-muted'}`}>
          {bad ? <Icon name="alert" size={14} /> : null}
          <span className="truncate">{signal.headline}</span>
        </p>
        {signal.priceChangePct !== null ? <p className="money text-xs text-muted">prices {signedPct(signal.priceChangePct)}</p> : null}
      </div>
      <Sparkline values={signal.points.map((p) => p.value)} bad={bad} label={`${signal.subject.label} by month. ${signal.headline}`} />
    </div>
  );
}
