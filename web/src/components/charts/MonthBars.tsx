import { useState } from 'react';
import type { ReactNode } from 'react';
import { ChartTooltip } from './ChartTooltip';
import { Legend } from './Legend';
import { SrTable } from './SrTable';
import { compactMoney, monthShort, niceTicks, useElementWidth } from './util';

export interface MonthBarPoint {
  /** YYYY-MM */
  month: string;
  income: number;
  spend: number;
}

export interface MonthBarsProps {
  points: MonthBarPoint[];
  formatValue: (value: number) => string;
  ariaLabel: string;
  height?: number;
}

const PAD = { top: 10, right: 6, bottom: 40, left: 40 };
const BAR_MAX = 18;

/** Rounded data end, square at the baseline. */
function barPath(x: number, y: number, w: number, h: number, r: number): string {
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  return `M${x} ${y + h} V${y + rr} Q${x} ${y} ${x + rr} ${y} H${x + w - rr} Q${x + w} ${y} ${x + w} ${y + rr} V${y + h} Z`;
}

/** Income vs spend per month as paired bars; hover/focus a month for the left-over. */
export function MonthBars({ points, formatValue, ariaLabel, height = 170 }: MonthBarsProps): ReactNode {
  const [ref, width] = useElementWidth<HTMLDivElement>(340);
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...points.flatMap((p) => [p.income, p.spend]), 1);
  const ticks = niceTicks(0, max * 1.04);
  const top = ticks[ticks.length - 1] ?? max;
  const iw = width - PAD.left - PAD.right;
  const ih = height - PAD.top - PAD.bottom;
  const slot = iw / Math.max(points.length, 1);
  const bw = Math.min(BAR_MAX, (slot - 8) / 2 - 1);
  const sy = (v: number): number => PAD.top + ih - (v / top) * ih;
  const a = active !== null ? points[active] : undefined;

  return (
    <figure className="m-0 space-y-2">
      <div ref={ref} className="relative" onPointerLeave={() => setActive(null)}>
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={sy(t)} y2={sy(t)} strokeWidth="1" className="stroke-border" />
              <text x={PAD.left - 8} y={sy(t)} dy="0.32em" textAnchor="end" className="money fill-muted text-xs">{compactMoney(t)}</text>
            </g>
          ))}
          {points.map((p, i) => {
            const cx = PAD.left + slot * i + slot / 2;
            return (
              <g key={p.month}>
                {active === i ? <rect x={cx - slot / 2 + 2} y={PAD.top} width={slot - 4} height={ih} rx="8" className="fill-ink/5" /> : null}
                <path d={barPath(cx - bw - 1, sy(p.income), bw, PAD.top + ih - sy(p.income), 4)} className="fill-bar-2" />
                <path d={barPath(cx + 1, sy(p.spend), bw, PAD.top + ih - sy(p.spend), 4)} className="fill-bar-1" />
                <text x={cx} y={height - 24} textAnchor="middle" className="fill-muted text-xs">{monthShort(p.month)}</text>
                <text x={cx} y={height - 6} textAnchor="middle" className="money fill-ink text-xs font-semibold">{formatValue(p.income - p.spend)}</text>
                <rect
                  x={cx - slot / 2} y={PAD.top} width={slot} height={ih + PAD.bottom - 4} fill="transparent" tabIndex={0} className="outline-none"
                  aria-label={`${monthShort(p.month)}: income ${formatValue(p.income)}, spend ${formatValue(p.spend)}`}
                  onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                />
              </g>
            );
          })}
        </svg>
        {a && active !== null ? (
          <ChartTooltip
            x={PAD.left + slot * active + slot / 2} width={width} title={`${monthShort(a.month)} · left over ${formatValue(a.income - a.spend)}`} top={-4}
            rows={[
              { key: 'in', label: 'Income', value: formatValue(a.income), dash: 'solid', muted: true },
              { key: 'out', label: 'Spend', value: formatValue(a.spend), dash: 'solid' },
            ]}
          />
        ) : null}
      </div>
      <Legend items={[{ key: 'in', label: 'Income', mark: 'barMuted' }, { key: 'out', label: 'Spend', mark: 'bar' }, { key: 'left', label: 'Left over, under each month', mark: 'dot' }]} />
      <SrTable
        caption={ariaLabel} columns={['Month', 'Income', 'Spend', 'Left over']}
        rows={points.map((p) => [monthShort(p.month), formatValue(p.income), formatValue(p.spend), formatValue(p.income - p.spend)])}
      />
    </figure>
  );
}
