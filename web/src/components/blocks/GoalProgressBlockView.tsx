import type { ReactNode } from 'react';
import type { GoalProgressBlock } from '@shared/scout';
import { money, share } from '../../lib/format';
import { ProgressLine } from '../charts/ProgressLine';
import { TrackPill } from '../status';
import { BigNumber } from './BigNumber';
import { BlockCard } from './BlockCard';

export interface GoalProgressBlockViewProps {
  block: GoalProgressBlock;
}

export function GoalProgressBlockView({ block }: GoalProgressBlockViewProps): ReactNode {
  const { goal, current, target, monthlyNeeded, onTrack } = block;
  const frac = target !== null && target > 0 ? current / target : 0;
  const line = monthlyNeeded !== null ? `About ${money(monthlyNeeded)} a month keeps you on pace.` : undefined;
  return (
    <BlockCard
      title={goal.label}
      aside={onTrack === null ? null : <TrackPill status={onTrack ? 'on_track' : 'behind'} />}
      footnote={line}
    >
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <BigNumber value={current} />
          {target !== null ? <span className="money text-sm text-muted">of {money(target)} · {share(frac)}</span> : null}
        </div>
        {target !== null ? <ProgressLine value={frac} ariaLabel={`${goal.label}: ${money(current)} of ${money(target)}`} /> : null}
      </div>
    </BlockCard>
  );
}
