import type { ReactNode } from 'react';
import type { StrategyStep } from '@shared/insights';

const CADENCE: Record<StrategyStep['cadence'], string> = { once: 'Once', payday: 'Every payday', weekly: 'Weekly', monthly: 'Monthly' };

export interface StrategyStepsProps {
  steps: StrategyStep[];
}

/** Numbered steps with a cadence tag. */
export function StrategySteps({ steps }: StrategyStepsProps): ReactNode {
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={s.title} className="flex items-start gap-3">
          <span className="money flex size-7 shrink-0 items-center justify-center rounded-pill bg-sunken text-sm font-bold text-ink" aria-hidden="true">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <p className="text-base font-medium text-ink">{s.title}</p>
            <p className="text-xs text-muted">{CADENCE[s.cadence]}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
