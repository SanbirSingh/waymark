import type { ReactNode } from 'react';

export type MarkStyle = 'solid' | 'dashed' | 'muted' | 'mutedDashed' | 'band' | 'bar' | 'barMuted' | 'dot';

export interface LegendItem {
  key: string;
  label: string;
  mark: MarkStyle;
}

export function LegendMark({ mark }: { mark: MarkStyle }): ReactNode {
  if (mark === 'band') return <span className="inline-block h-2.5 w-4 shrink-0 rounded-sm bg-ink/10" aria-hidden="true" />;
  if (mark === 'bar') return <span className="inline-block size-2.5 shrink-0 rounded-sm bg-bar-1" aria-hidden="true" />;
  if (mark === 'barMuted') return <span className="inline-block size-2.5 shrink-0 rounded-sm bg-bar-2" aria-hidden="true" />;
  if (mark === 'dot') return <span className="inline-block size-2 shrink-0 rounded-pill bg-bar-1" aria-hidden="true" />;
  const dashed = mark === 'dashed' || mark === 'mutedDashed';
  const muted = mark === 'muted' || mark === 'mutedDashed';
  return (
    <svg width="18" height="4" aria-hidden="true" className="shrink-0">
      <line x1="1" y1="2" x2="17" y2="2" strokeWidth="2" strokeLinecap="round" strokeDasharray={dashed ? '4 3' : undefined} className={muted ? 'stroke-bar-2' : 'stroke-ink'} />
    </svg>
  );
}

/** Always shown for two or more series; labels wear text tokens, a mark beside them carries identity. */
export function Legend({ items }: { items: LegendItem[] }): ReactNode {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((i) => (
        <li key={i.key} className="inline-flex items-center gap-1.5">
          <LegendMark mark={i.mark} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}
