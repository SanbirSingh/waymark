import type { ReactNode } from 'react';
import type { AffordVerdict, RiskTag, TrackStatus } from '@shared/types';
import { Pill } from './ui';
import type { Tone } from './ui';
import type { IconName } from './icons';

export const VERDICT: Record<AffordVerdict, { icon: IconName; label: string; tone: Tone }> = {
  comfortable: { icon: 'circle-check', label: 'Comfortable', tone: 'positive' },
  stretch: { icon: 'gauge', label: 'A stretch', tone: 'caution' },
  would_hurt: { icon: 'shield-half', label: 'Would hurt', tone: 'negative' },
};

export const TRACK: Record<TrackStatus, { icon: IconName; label: string; tone: Tone }> = {
  ahead: { icon: 'trending-up', label: 'Ahead', tone: 'positive' },
  on_track: { icon: 'check', label: 'On track', tone: 'positive' },
  behind: { icon: 'clock', label: 'A bit behind', tone: 'caution' },
  not_started: { icon: 'circle-dashed', label: 'Not started', tone: 'muted' },
};

export function VerdictPill({ verdict }: { verdict: AffordVerdict }): ReactNode {
  const v = VERDICT[verdict];
  return <Pill tone={v.tone} icon={v.icon}>{v.label}</Pill>;
}

export function TrackPill({ status }: { status: TrackStatus }): ReactNode {
  const t = TRACK[status];
  if (t.tone === 'muted') return <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-muted">{t.label}</span>;
  return <Pill tone={t.tone} icon={t.icon}>{t.label}</Pill>;
}

const RISK: Record<RiskTag, { label: string; dot: string | null }> = {
  low: { label: 'Low risk', dot: null },
  medium: { label: 'Medium risk', dot: 'bg-caution' },
  high: { label: 'Higher risk', dot: 'bg-negative' },
};

/** Plain muted text; a small dot appears only when the risk is above low. The label always carries the meaning. */
export function RiskPill({ risk }: { risk: RiskTag }): ReactNode {
  if (risk === 'low') return null;
  const r = RISK[risk];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-muted">
      {r.dot ? <span className={`size-1.5 rounded-pill ${r.dot}`} aria-hidden="true" /> : null}
      {r.label}
    </span>
  );
}

export function ExamplePill(): ReactNode {
  return <Pill tone="muted">Example</Pill>;
}
