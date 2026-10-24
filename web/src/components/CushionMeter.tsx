import type { ReactNode } from 'react';

export type MeterTone = 'ink' | 'caution' | 'positive';

export interface CushionMeterProps {
  value: number;
  /** Optional earlier value; the gap between `value` and `ghostTo` is outlined ("what this would use"). */
  ghostTo?: number;
  max: number;
  bandFrom: number;
  bandTo: number;
  tone?: MeterTone;
  ariaLabel: string;
}

const FILL: Record<MeterTone, string> = { ink: 'bg-bar-1', caution: 'bg-caution', positive: 'bg-positive' };

/** Thin meter: grey track, a lighter band for the common target range, fill in ink (status colour only when it matters). */
export function CushionMeter({ value, ghostTo, max, bandFrom, bandTo, tone = 'ink', ariaLabel }: CushionMeterProps): ReactNode {
  const p = (n: number): number => Math.max(0, Math.min(1, n / max)) * 100;
  const ghost = ghostTo !== undefined && ghostTo > value;
  return (
    <div role="img" aria-label={ariaLabel} className="relative h-3 w-full overflow-hidden rounded-pill bg-border">
      <div className="absolute inset-y-0 bg-bar-3 opacity-70" style={{ left: `${p(bandFrom)}%`, width: `${p(bandTo) - p(bandFrom)}%` }} />
      {ghost ? <div className="absolute inset-y-0 rounded-pill border border-dashed border-ink" style={{ left: `${p(value)}%`, width: `${p(ghostTo) - p(value)}%` }} /> : null}
      <div className={`absolute inset-y-0 left-0 rounded-pill ${FILL[tone]}`} style={{ width: `${p(value)}%`, transition: 'width 400ms var(--ease-calm)' }} />
    </div>
  );
}
