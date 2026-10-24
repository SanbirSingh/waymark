import type { ReactNode } from 'react';
import { Icon } from '../icons';
import type { IconName } from '../icons';
import { SrTable } from './SrTable';

export type ChangeTone = 'muted' | 'caution' | 'positive';

export interface BarListRow {
  key: string;
  label: string;
  /** Drives bar length. */
  value: number;
  /** Text at the right; defaults to the value as CAD supplied by `formatValue`. */
  valueText?: string;
  /** Muted share text next to the amount, e.g. "31%". */
  shareText?: string;
  icon?: IconName;
  highlight?: boolean;
  /** Optional change chip: icon + text, colour only when it carries meaning. */
  change?: { text: string; direction: 'up' | 'down' | 'flat'; tone?: ChangeTone } | null;
  /** Hides the bar (e.g. "Not reached"). */
  noBar?: boolean;
  /** Short muted line under the label. */
  note?: ReactNode;
}

export interface BarListProps {
  rows: BarListRow[];
  /** Shared scale; defaults to the largest value. */
  max?: number;
  ariaLabel: string;
  formatValue: (value: number) => string;
  /** Right-aligned extra node per row (e.g. a status). */
  trailing?: (row: BarListRow) => ReactNode;
}

const CHANGE_COLOR: Record<ChangeTone, string> = { muted: 'text-muted', caution: 'text-caution', positive: 'text-positive' };
const CHANGE_ICON: Record<'up' | 'down' | 'flat', IconName> = { up: 'trending-up', down: 'trending-down', flat: 'arrow-right' };

/** Horizontal bars: label, amount, share; one highlighted row in ink, the rest grey. */
export function BarList({ rows, max, ariaLabel, formatValue, trailing }: BarListProps): ReactNode {
  const scale = max ?? Math.max(...rows.map((r) => r.value), 1);
  return (
    <figure className="m-0">
      <ul role="img" aria-label={ariaLabel} className="space-y-3">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="flex items-center gap-2">
              {r.icon ? <Icon name={r.icon} size={16} className="text-muted" /> : null}
              <span className={`min-w-0 flex-1 truncate text-sm ${r.highlight ? 'font-bold text-ink' : 'font-medium text-ink'}`}>{r.label}</span>
              {r.change ? (
                <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${CHANGE_COLOR[r.change.tone ?? 'muted']}`}>
                  <Icon name={CHANGE_ICON[r.change.direction]} size={14} />
                  {r.change.text}
                </span>
              ) : null}
              <span className="money shrink-0 text-sm font-bold text-ink">{r.valueText ?? formatValue(r.value)}</span>
              {r.shareText ? <span className="money w-9 shrink-0 text-right text-xs text-muted">{r.shareText}</span> : null}
              {trailing ? trailing(r) : null}
            </div>
            {r.note ? <div className="mt-0.5 text-xs text-muted">{r.note}</div> : null}
            {r.noBar ? null : (
              <div className="mt-1.5 h-2 overflow-hidden rounded-pill bg-border" aria-hidden="true">
                <div
                  className={`h-full rounded-pill transition-[width] duration-[400ms] ease-calm ${r.highlight ? 'bg-bar-1' : 'bg-bar-2'}`}
                  style={{ width: `${Math.max((Math.max(r.value, 0) / scale) * 100, r.value > 0 ? 2 : 0)}%` }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <SrTable
        caption={ariaLabel}
        columns={['Item', 'Value', 'Share']}
        rows={rows.map((r) => [r.label, r.valueText ?? formatValue(r.value), r.shareText ?? ''])}
      />
    </figure>
  );
}
