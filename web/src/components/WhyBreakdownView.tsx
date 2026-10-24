import type { ReactNode } from 'react';
import type { WhyBreakdown, WhyRow } from '@shared/types';
import { Icon } from './icons';

const TONE_TEXT: Record<NonNullable<WhyRow['tone']>, string> = { positive: 'text-positive', caution: 'text-caution', negative: 'text-negative' };

/** Label/value rows without a heading (e.g. a prediction's basis). */
export function WhyRowList({ rows }: { rows: WhyRow[] }): ReactNode {
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={`${r.label}-${r.value}`} className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate text-muted">{r.label}</span>
          <span className={`money flex shrink-0 items-center gap-1 font-semibold ${r.tone ? TONE_TEXT[r.tone] : 'text-ink'}`}>
            {r.tone === 'caution' ? <Icon name="alert" size={14} /> : null}
            {r.tone === 'negative' ? <Icon name="shield-half" size={14} /> : null}
            {r.value}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Rows({ label, rows }: { label: string; rows: WhyRow[] }): ReactNode {
  if (rows.length === 0) return null;
  return (
    <section className="space-y-1.5" aria-label={label}>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</h4>
      <WhyRowList rows={rows} />
    </section>
  );
}

export interface WhyBreakdownViewProps {
  why?: WhyBreakdown | null;
  /** Shown as plain muted text when `why` is missing or empty (older data). */
  fallback?: string;
}

/** "Now / Expected" rows plus one short reason. Tone colours the value only; caution and negative also get an icon. */
export function WhyBreakdownView({ why, fallback }: WhyBreakdownViewProps): ReactNode {
  const hasRows = Boolean(why && ((why.now ?? []).length > 0 || (why.expected ?? []).length > 0));
  if (!why || !hasRows) return fallback ? <p className="text-sm text-muted">{fallback}</p> : null;
  return (
    <div className="space-y-3">
      <Rows label="Now" rows={why.now ?? []} />
      {(why.now ?? []).length > 0 && (why.expected ?? []).length > 0 ? <hr className="border-border" /> : null}
      <Rows label="Expected" rows={why.expected ?? []} />
      {why.because ? <p className="text-sm text-muted">{why.because}</p> : null}
    </div>
  );
}
