import { useState } from 'react';
import type { ReactNode } from 'react';
import { SrTable } from './SrTable';
import { tone } from './util';

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
}

export interface DonutProps {
  segments: DonutSegment[];
  /** Key of the one highlighted segment (drawn in ink). Defaults to the largest. */
  highlightKey?: string | null;
  /** Centre text when nothing is active. */
  centerPrimary: string;
  centerSecondary: string;
  formatValue: (value: number) => string;
  ariaLabel: string;
  size?: number;
}

const MAX_SEGMENTS = 6;
const ramp: number[] = [58, 44, 34, 26, 20, 16];

/** Folds everything past the 5th largest into "Other" so there are never more than 6 segments. */
export function foldSegments(segments: DonutSegment[]): DonutSegment[] {
  const sorted = [...segments].filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= MAX_SEGMENTS) return sorted;
  const head = sorted.slice(0, MAX_SEGMENTS - 1);
  const rest = sorted.slice(MAX_SEGMENTS - 1);
  return [...head, { key: 'other-folded', label: 'Other', value: rest.reduce((s, r) => s + r.value, 0) }];
}

/** Share by group as a ring with a legend. Greys plus one ink highlight; the centre reads the active segment. */
export function Donut({ segments, highlightKey, centerPrimary, centerSecondary, formatValue, ariaLabel, size = 132 }: DonutProps): ReactNode {
  const [active, setActive] = useState<string | null>(null);
  const segs = foldSegments(segments);
  const total = segs.reduce((s, x) => s + x.value, 0);
  const hl = highlightKey ?? segs[0]?.key ?? null;
  const R = 42;
  const C = 2 * Math.PI * R;
  const gap = segs.length > 1 ? 2.2 : 0;
  let offset = 0;
  let greyIdx = 0;
  const colored = segs.map((s) => {
    const isHl = s.key === hl;
    const fill = isHl ? 'var(--c-ink)' : tone(ramp[Math.min(greyIdx++, ramp.length - 1)] ?? 16);
    const len = (s.value / total) * C;
    const dash = Math.max(len - gap, 0.5);
    const seg = { ...s, fill, dash, start: offset, share: s.value / total, isHl };
    offset += len;
    return seg;
  });
  const act = colored.find((c) => c.key === active) ?? null;

  return (
    <figure className="m-0 flex items-center gap-4">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={ariaLabel}>
          <circle cx="50" cy="50" r={R} fill="none" strokeWidth="13" className="stroke-border" />
          <g transform="rotate(-90 50 50)">
            {colored.map((c) => (
              <circle
                key={c.key} cx="50" cy="50" r={R} fill="none" strokeWidth={active === c.key ? 15 : 13}
                stroke={c.fill} strokeDasharray={`${c.dash} ${C - c.dash}`} strokeDashoffset={-c.start}
                className="cursor-pointer transition-[stroke-width] duration-150 outline-none"
                tabIndex={0} aria-label={`${c.label} ${formatValue(c.value)}, ${Math.round(c.share * 100)}%`}
                onPointerEnter={() => setActive(c.key)} onPointerLeave={() => setActive(null)}
                onPointerDown={() => setActive(c.key)} onFocus={() => setActive(c.key)} onBlur={() => setActive(null)}
              />
            ))}
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-5 text-center" aria-hidden="true">
          <span className="money text-xl font-bold tracking-tight text-ink">{act ? formatValue(act.value) : centerPrimary}</span>
          <span className="max-w-full truncate text-xs text-muted">{act ? act.label : centerSecondary}</span>
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-1.5">
        {colored.map((c) => (
          <li key={c.key}>
            <button
              type="button" onClick={() => setActive(active === c.key ? null : c.key)}
              className="flex min-h-6 w-full items-center gap-2 text-left text-sm"
            >
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: c.fill }} aria-hidden="true" />
              <span className={`min-w-0 flex-1 truncate ${c.isHl ? 'font-bold text-ink' : 'text-ink'}`}>{c.label}</span>
              <span className="money shrink-0 text-xs text-muted">{Math.round(c.share * 100)}%</span>
            </button>
          </li>
        ))}
      </ul>
      <SrTable caption={ariaLabel} columns={['Segment', 'Amount', 'Share']} rows={colored.map((c) => [c.label, formatValue(c.value), `${Math.round(c.share * 100)}%`])} />
    </figure>
  );
}
