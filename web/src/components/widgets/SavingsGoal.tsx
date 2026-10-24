import type { ReactNode } from 'react';
import type { SavingsGoalWidget } from '@shared/types';
import type { AiText } from '@shared/api';
import { money } from '../../lib/format';
import { ProgressBar } from '../ui';
import { BigMoney } from '../visual';
import { TrackPill } from '../status';
import { WidgetCard } from './WidgetCard';

export function SavingsGoal({ data, headline }: { data: SavingsGoalWidget; headline: AiText | string }): ReactNode {
  const ratio = data.target > 0 ? data.current / data.target : 0;
  const tone = data.status === 'behind' ? 'caution' : data.status === 'ahead' ? 'positive' : 'ink';
  return (
    <WidgetCard icon="target" title={data.goalLabel} headline={headline} status={<TrackPill status={data.status} />}>
      <p className="flex items-baseline gap-2">
        <BigMoney value={data.current} />
        <span className="money text-base text-muted">of {money(data.target)}</span>
      </p>
      <ProgressBar value={ratio} tone={tone} label={`${data.goalLabel}: ${Math.round(ratio * 100)}% saved`} />
    </WidgetCard>
  );
}
