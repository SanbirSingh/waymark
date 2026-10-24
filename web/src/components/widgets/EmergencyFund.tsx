import type { ReactNode } from 'react';
import type { EmergencyFundWidget } from '@shared/types';
import type { AiText } from '@shared/api';
import { money } from '../../lib/format';
import { ProgressRing } from '../visual';

export interface SafetyNetHeroProps {
  cushionMonths: number;
  targetMonths: number;
  cushionBalance: number;
  targetAmount: number;
}

/** The dark hero card: big months number with a dimmed unit, a progress ring toward the target, one line. */
export function SafetyNetHero({ cushionMonths, targetMonths, cushionBalance, targetAmount }: SafetyNetHeroProps): ReactNode {
  const enough = cushionMonths >= targetMonths;
  const ratio = targetMonths > 0 ? cushionMonths / targetMonths : 0;
  const status = enough
    ? <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-hero-positive"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>Covered</span>
    : <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-hero-caution"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></svg>Building</span>;
  return (
    <section aria-label="Safety net" className="hero-surface animate-rise space-y-4 rounded-3xl p-6 shadow-pop">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-hero-muted">Safety net</h2>
        {status}
      </div>
      <div className="flex items-center justify-between gap-4">
        <p className="money leading-none">
          <span className="text-6xl font-bold tracking-tighter">{cushionMonths.toFixed(1)}</span>
          <span className="ml-2 text-xl font-semibold text-hero-muted">months</span>
        </p>
        <ProgressRing value={ratio} size={80} stroke={8} tone={enough ? 'hero-positive' : 'hero-caution'} label={`${Math.round(Math.min(1, ratio) * 100)}% of your ${targetMonths} month goal`}>
          <span className="money text-sm font-bold">{Math.round(Math.min(1, ratio) * 100)}%</span>
        </ProgressRing>
      </div>
      <p className="money text-sm text-hero-muted">{money(cushionBalance)} of {money(targetAmount)} goal</p>
    </section>
  );
}

export function EmergencyFund({ data }: { data: EmergencyFundWidget; headline: AiText | string }): ReactNode {
  return <SafetyNetHero cushionMonths={data.cushionMonths} targetMonths={data.targetMonths} cushionBalance={data.cushionBalance} targetAmount={data.targetAmount} />;
}
