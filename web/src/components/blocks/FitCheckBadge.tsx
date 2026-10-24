import type { ReactNode } from 'react';
import type { FitCheck } from '@shared/insights';
import { money, share } from '../../lib/format';
import { Pill } from '../ui';
import type { Tone } from '../ui';
import type { IconName } from '../icons';

const FIT: Record<FitCheck['verdict'], { icon: IconName; label: string; tone: Tone }> = {
  fits: { icon: 'circle-check', label: 'Fits your budget', tone: 'positive' },
  stretch: { icon: 'gauge', label: 'A stretch', tone: 'caution' },
  too_much: { icon: 'shield-half', label: 'Too much for now', tone: 'negative' },
};

export interface FitCheckBadgeProps {
  fit: FitCheck;
  /** Show the note and left-over line under the badge. */
  showNote?: boolean;
  /** Only the status icon + label. */
  compact?: boolean;
}

/** Status icon + label (never colour alone), with the share of left-over it takes. */
export function FitCheckBadge({ fit, showNote = true, compact = false }: FitCheckBadgeProps): ReactNode {
  // A cap plan that frees money but not enough is not "too expensive" — it just doesn't close the gap yet.
  const gapNotClosed = fit.verdict === 'too_much' && /close the gap/i.test(fit.note);
  const f = gapNotClosed ? { ...FIT.too_much, icon: 'clock' as const, label: 'Doesn’t close the gap yet', tone: 'caution' as const } : FIT[fit.verdict];
  if (compact) return <Pill tone={f.tone} icon={f.icon}>{f.label}</Pill>;
  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <Pill tone={f.tone} icon={f.icon}>{f.label}</Pill>
        <span className="money text-xs text-muted">
          {money(fit.monthlyAmount)}/mo{fit.shareOfLeftOver !== null ? ` · ${share(fit.shareOfLeftOver)} of your ${money(fit.monthlyLeftOver)} left over` : ''}
        </span>
      </div>
      {showNote ? <p className="text-sm text-muted">{fit.note}</p> : null}
    </div>
  );
}
