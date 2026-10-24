import type { ReactNode } from 'react';

export interface TooltipRow {
  key: string;
  label: string;
  value: string;
  /** Line key style next to the row. */
  dash?: 'solid' | 'dashed' | 'none';
  muted?: boolean;
}

export interface ChartTooltipProps {
  /** Pixel x of the anchor inside the chart wrapper. */
  x: number;
  /** Wrapper width, used to flip/clamp. */
  width: number;
  title: string;
  rows: TooltipRow[];
  top?: number;
}

const W = 208;

/** One readout listing every series at the active x. Values lead, labels follow. */
export function ChartTooltip({ x, width, title, rows, top = 0 }: ChartTooltipProps): ReactNode {
  const left = Math.min(Math.max(x - W / 2, 0), Math.max(width - W, 0));
  return (
    <div
      className="pointer-events-none absolute z-10 rounded-2xl bg-card px-3 py-2 text-xs shadow-pop ring-1 ring-border"
      style={{ left, top, width: W }}
      aria-hidden="true"
    >
      <div className="mb-1 font-semibold text-muted">{title}</div>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2">
            {r.dash && r.dash !== 'none' ? (
              <svg width="14" height="4" aria-hidden="true" className="shrink-0">
                <line x1="0" y1="2" x2="14" y2="2" strokeWidth="2" strokeLinecap="round" strokeDasharray={r.dash === 'dashed' ? '3 3' : undefined} className={r.muted ? 'stroke-bar-2' : 'stroke-ink'} />
              </svg>
            ) : null}
            <span className="money text-sm font-bold text-ink">{r.value}</span>
            <span className="min-w-0 truncate text-muted">{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
