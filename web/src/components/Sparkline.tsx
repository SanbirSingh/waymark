import type { ReactNode } from 'react';

export interface SparklineProps {
  values: number[];
  width?: number;
  height?: number;
  /** Bad-direction trends colour the last point (and only it) with the caution colour. */
  bad?: boolean;
  label: string;
  /** Stretch to the container's width (keeps proportions; width/height then set the drawing's aspect ratio). */
  fluid?: boolean;
}

/** Tiny line: black stroke, dot on the last point. */
export function Sparkline({ values, width = 88, height = 28, bad = false, label, fluid = false }: SparklineProps): ReactNode {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 4;
  const pts = values.map((v, i) => ({ x: pad + (i / (values.length - 1)) * (width - pad * 2), y: pad + (1 - (v - min) / span) * (height - pad * 2) }));
  const last = pts[pts.length - 1];
  return (
    <svg width={fluid ? undefined : width} height={fluid ? undefined : height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}
      className={fluid ? 'block h-auto w-full' : 'shrink-0'}>
      <polyline points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} fill="none" className="stroke-ink" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      {last ? <circle cx={last.x} cy={last.y} r="3.2" className={bad ? 'fill-caution' : 'fill-ink'} /> : null}
    </svg>
  );
}
