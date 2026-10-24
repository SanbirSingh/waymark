import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

const MINUS = '−';

/** Compact CAD for axes: $0, $500, $1K, $1.5K, $2M. */
export function compactMoney(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? MINUS : '';
  if (abs >= 1_000_000) return `${sign}$${trim(abs / 1_000_000)}M`;
  if (abs >= 1_000) return `${sign}$${trim(abs / 1_000)}K`;
  return `${sign}$${Math.round(abs)}`;
}

function trim(n: number): string {
  return n.toFixed(1).replace(/\.0$/, '');
}

export function percentLabel(value: number): string {
  return `${Math.round(value * 100)}%`;
}

const MONTH_FMT = new Intl.DateTimeFormat('en-CA', { month: 'short' });

/** "2026-09" or "2026-09-01" to "Sep". */
export function monthShort(iso: string): string {
  const d = new Date(iso.length === 7 ? `${iso}-01T12:00:00` : `${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : MONTH_FMT.format(d);
}

/** Month label for an offset from a YYYY-MM-DD start date ("Jan", "Feb", ...). */
export function monthFromOffset(startDate: string, offset: number): string {
  const d = new Date(`${startDate.slice(0, 7)}-01T12:00:00`);
  if (Number.isNaN(d.getTime())) return `M${offset}`;
  d.setMonth(d.getMonth() + offset);
  const newYear = offset > 0 && (d.getMonth() === 0 || offset % 12 === 0);
  return newYear ? `${MONTH_FMT.format(d)} ’${String(d.getFullYear()).slice(2)}` : MONTH_FMT.format(d);
}

/** Round the top of an axis up to a clean number and return 3 ticks (0, mid, top) or more. */
export function niceTicks(min: number, max: number, count = 3): number[] {
  const span = Math.max(max - min, 1);
  const rough = span / (count - 1);
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v < max + step * 0.999; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}

/** Measures an element's width with ResizeObserver; `fallback` is used before the first measurement. */
export function useElementWidth<T extends HTMLElement>(fallback: number): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState<number>(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = (): void => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(Math.round(w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** Tonal grey for the nth non-highlight mark; derived from ink so it flips in dark mode. */
export function tone(percentOfInk: number): string {
  return `color-mix(in srgb, var(--c-ink) ${percentOfInk}%, var(--c-card))`;
}
