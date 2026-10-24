import { useMemo, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { ChartTooltip } from './ChartTooltip';
import type { TooltipRow } from './ChartTooltip';
import { Legend } from './Legend';
import type { LegendItem, MarkStyle } from './Legend';
import { SrTable } from './SrTable';
import { compactMoney, niceTicks, useElementWidth } from './util';

export interface LinePoint {
  x: number;
  y: number;
}

export interface LineSeries {
  key: string;
  label: string;
  points: LinePoint[];
  style: Extract<MarkStyle, 'solid' | 'dashed' | 'muted' | 'mutedDashed'>;
}

export interface LineBandSpec {
  key: string;
  label: string;
  points: { x: number; low: number; high: number }[];
}

export interface LineMilestone {
  x: number;
  y: number;
  label: string;
}

export interface LineChartProps {
  series: LineSeries[];
  bands?: LineBandSpec[];
  target?: { value: number; label: string } | null;
  milestones?: LineMilestone[];
  /** Compact x label ("Jan"). */
  xLabel: (x: number) => string;
  /** Longer x label for the tooltip and table; defaults to xLabel. */
  xLabelLong?: (x: number) => string;
  formatY?: (y: number) => string;
  formatTick?: (y: number) => string;
  ariaLabel: string;
  height?: number;
  /** Force the y axis to start at 0 (default true). */
  zeroBased?: boolean;
  /** Max y: pins the axis top (e.g. 1 for shares). */
  yMax?: number;
}

const PAD = { top: 18, right: 12, bottom: 28, left: 40 };
const DASH: Record<LineSeries['style'], { dash?: string; cls: string }> = {
  solid: { cls: 'stroke-ink' },
  dashed: { dash: '6 5', cls: 'stroke-ink' },
  muted: { cls: 'stroke-bar-2' },
  mutedDashed: { dash: '6 5', cls: 'stroke-bar-2' },
};

function path(points: { px: number; py: number }[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.px.toFixed(1)} ${p.py.toFixed(1)}`).join(' ');
}

/** 1–3 series, optional range bands, target line and milestone dots; tap/hover/arrow keys read values. */
export function LineChart({
  series, bands = [], target = null, milestones = [], xLabel, xLabelLong, formatY = compactMoney, formatTick,
  ariaLabel, height = 190, zeroBased = true, yMax,
}: LineChartProps): ReactNode {
  const [ref, width] = useElementWidth<HTMLDivElement>(340);
  const [activeX, setActiveX] = useState<number | null>(null);
  const fmtTick = formatTick ?? compactMoney;
  const longLabel = xLabelLong ?? xLabel;

  const geo = useMemo(() => {
    const xs = new Set<number>();
    series.forEach((s) => s.points.forEach((p) => xs.add(p.x)));
    const xList = [...xs].sort((a, b) => a - b);
    const ys: number[] = [];
    series.forEach((s) => s.points.forEach((p) => ys.push(p.y)));
    bands.forEach((b) => b.points.forEach((p) => ys.push(p.low, p.high)));
    if (target) ys.push(target.value);
    milestones.forEach((m) => ys.push(m.y));
    const rawMin = Math.min(...ys, 0);
    const rawMax = yMax ?? Math.max(...ys, 1);
    const yMin = zeroBased ? Math.min(rawMin, 0) : rawMin;
    const ticks = yMax !== undefined ? niceTicks(yMin, yMax, 4) : niceTicks(yMin, rawMax * 1.04, 4);
    const top = ticks[ticks.length - 1] ?? rawMax;
    const bottom = ticks[0] ?? yMin;
    return { xList, xMin: xList[0] ?? 0, xMax: xList[xList.length - 1] ?? 1, yTop: top, yBottom: bottom, ticks };
  }, [series, bands, target, milestones, yMax, zeroBased]);

  const iw = width - PAD.left - PAD.right;
  const ih = height - PAD.top - PAD.bottom;
  const sx = (x: number): number => PAD.left + (geo.xMax === geo.xMin ? iw / 2 : ((x - geo.xMin) / (geo.xMax - geo.xMin)) * iw);
  const sy = (y: number): number => PAD.top + ih - ((y - geo.yBottom) / Math.max(geo.yTop - geo.yBottom, 1e-9)) * ih;

  // ~5 x labels at most, always integers present in the data.
  const xTickEvery = Math.max(1, Math.ceil(geo.xList.length / 6));
  const xTicks = geo.xList.filter((_, i) => i % xTickEvery === 0 || i === geo.xList.length - 1).filter((x, i, arr) => {
    const prev = arr[i - 1];
    return prev === undefined || sx(x) - sx(prev) > 30;
  });

  const nearest = (clientX: number, el: HTMLElement): number | null => {
    if (geo.xList.length === 0) return null;
    const r = el.getBoundingClientRect();
    const px = clientX - r.left;
    let best = geo.xList[0] ?? 0;
    let bd = Infinity;
    for (const x of geo.xList) {
      const d = Math.abs(sx(x) - px);
      if (d < bd) { bd = d; best = x; }
    }
    return best;
  };
  const onPointer = (e: PointerEvent<HTMLDivElement>): void => setActiveX(nearest(e.clientX, e.currentTarget));
  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const i = activeX === null ? (e.key === 'ArrowRight' ? -1 : geo.xList.length) : geo.xList.indexOf(activeX);
    const n = Math.min(Math.max(i + (e.key === 'ArrowRight' ? 1 : -1), 0), geo.xList.length - 1);
    setActiveX(geo.xList[n] ?? null);
  };

  const valueAt = (s: LineSeries, x: number): number | null => s.points.find((p) => p.x === x)?.y ?? null;

  const tipRows: TooltipRow[] = activeX === null ? [] : series.flatMap((s): TooltipRow[] => {
    const v = valueAt(s, activeX);
    if (v === null) return [];
    return [{ key: s.key, label: s.label, value: formatY(v), dash: s.style === 'dashed' || s.style === 'mutedDashed' ? 'dashed' : 'solid', muted: s.style === 'muted' || s.style === 'mutedDashed' }];
  });

  const legend: LegendItem[] = [
    ...series.map((s): LegendItem => ({ key: s.key, label: s.label, mark: s.style })),
    ...bands.map((b): LegendItem => ({ key: b.key, label: b.label, mark: 'band' })),
  ];

  const targetY = target ? sy(target.value) : null;

  return (
    <figure className="m-0 space-y-2">
      <div
        ref={ref} className="relative touch-pan-y select-none outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-2xl"
        tabIndex={0} onPointerMove={onPointer} onPointerDown={onPointer} onPointerLeave={() => setActiveX(null)}
        onKeyDown={onKey} onBlur={() => setActiveX(null)}
      >
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block">
          {geo.ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={width - PAD.right} y1={sy(t)} y2={sy(t)} strokeWidth="1" className="stroke-border" />
              <text x={PAD.left - 8} y={sy(t)} dy="0.32em" textAnchor="end" className="money fill-muted text-xs">{fmtTick(t)}</text>
            </g>
          ))}
          {xTicks.map((x) => (
            <text key={x} x={sx(x)} y={height - 8} textAnchor={sx(x) > width - PAD.right - 18 ? 'end' : 'middle'} className="fill-muted text-xs">{xLabel(x)}</text>
          ))}
          {bands.map((b) => {
            const pts = b.points;
            if (pts.length < 2) return null;
            const d = `${path(pts.map((p) => ({ px: sx(p.x), py: sy(p.high) })))} ${[...pts].reverse().map((p) => `L${sx(p.x).toFixed(1)} ${sy(p.low).toFixed(1)}`).join(' ')} Z`;
            return <path key={b.key} d={d} className="fill-ink/10" />;
          })}
          {target && targetY !== null ? (
            <g>
              <line x1={PAD.left} x2={width - PAD.right} y1={targetY} y2={targetY} strokeWidth="1.5" strokeDasharray="2 4" strokeLinecap="round" className="stroke-ink" />
              {milestones.some((m) => m.y === target.value) ? null : (
                <text x={PAD.left + 4} y={targetY - 5} textAnchor="start" className="fill-ink text-xs font-semibold">{target.label}</text>
              )}
            </g>
          ) : null}
          {series.map((s) => (
            <path
              key={s.key} d={path(s.points.map((p) => ({ px: sx(p.x), py: sy(p.y) })))} fill="none" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" strokeDasharray={DASH[s.style].dash} className={DASH[s.style].cls}
            />
          ))}
          {milestones.map((m) => {
            const px = sx(m.x);
            const anchor = px > width - 90 ? 'end' : px < PAD.left + 50 ? 'start' : 'middle';
            return (
              <g key={`${m.x}-${m.label}`}>
                <circle cx={px} cy={sy(m.y)} r="5" strokeWidth="2" className="fill-ink stroke-card" />
                <text x={px} y={sy(m.y) - 10} textAnchor={anchor} className="fill-ink stroke-card text-xs font-semibold" paintOrder="stroke" strokeWidth="3" strokeLinejoin="round">
                  {m.label}
                </text>
              </g>
            );
          })}
          {activeX !== null ? (
            <g>
              <line x1={sx(activeX)} x2={sx(activeX)} y1={PAD.top} y2={PAD.top + ih} strokeWidth="1" className="stroke-border-strong" />
              {series.map((s) => {
                const v = valueAt(s, activeX);
                return v === null ? null : <circle key={s.key} cx={sx(activeX)} cy={sy(v)} r="4.5" strokeWidth="2" className={`stroke-card ${s.style.startsWith('muted') ? 'fill-bar-2' : 'fill-ink'}`} />;
              })}
            </g>
          ) : null}
        </svg>
        {activeX !== null && tipRows.length > 0 ? <ChartTooltip x={sx(activeX)} width={width} title={longLabel(activeX)} rows={tipRows} top={-6} /> : null}
      </div>
      {series.length + bands.length >= 2 ? <Legend items={legend} /> : null}
      <SrTable
        caption={ariaLabel}
        columns={['Period', ...series.map((s) => s.label)]}
        rows={geo.xList.map((x) => [longLabel(x), ...series.map((s) => { const v = valueAt(s, x); return v === null ? '' : formatY(v); })])}
      />
    </figure>
  );
}
