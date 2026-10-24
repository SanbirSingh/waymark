import type { ReactNode } from 'react';

export interface ProgressLineProps {
  /** Fill, 0–1. */
  value: number;
  /** Optional target tick, 0–1. */
  target?: number | null;
  /** Optional "before" marker, 0–1 (hollow). */
  from?: number | null;
  /** Optional shaded healthy range, 0–1. */
  band?: { from: number; to: number } | null;
  ariaLabel: string;
  className?: string;
}

const clamp = (n: number): number => Math.min(Math.max(n, 0), 1);

/** Thin bar with an optional target tick, "before" marker and shaded range. */
export function ProgressLine({ value, target = null, from = null, band = null, ariaLabel, className = '' }: ProgressLineProps): ReactNode {
  const v = clamp(value);
  return (
    <div
      role="progressbar" aria-label={ariaLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}
      className={`relative h-4 ${className}`}
    >
      <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-pill bg-border" />
      {band ? (
        <div
          className="absolute top-1/2 h-2 -translate-y-1/2 bg-bar-2/40"
          style={{ left: `${clamp(band.from) * 100}%`, width: `${(clamp(band.to) - clamp(band.from)) * 100}%` }}
        />
      ) : null}
      <div
        className="absolute left-0 top-1/2 h-2 -translate-y-1/2 rounded-pill bg-bar-1 transition-[width] duration-[400ms] ease-calm"
        style={{ width: `${v * 100}%` }}
      />
      {from !== null ? (
        <div
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-pill border-2 border-bar-2 bg-card"
          style={{ left: `${clamp(from) * 100}%` }}
        />
      ) : null}
      {target !== null ? (
        <div className="absolute top-0 h-4 w-0.5 -translate-x-1/2 rounded-pill bg-ink" style={{ left: `${clamp(target) * 100}%` }} />
      ) : null}
    </div>
  );
}
