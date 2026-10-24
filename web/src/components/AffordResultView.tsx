import type { ReactNode } from 'react';
import type { AffordResult, PathToYes } from '@shared/types';
import type { PurchaseContext, TrueCostOverride } from '@shared/trueCost';
import { money } from '../lib/format';
import { Chip } from './ui';
import { VerdictPill } from './status';
import { WhyBreakdownView } from './WhyBreakdownView';
import { CushionMeter } from './CushionMeter';
import { Icon } from './icons';
import type { IconName } from './icons';
import { TrueCostPanel } from './TrueCostPanel';

function pathLabel(p: PathToYes): { icon: IconName; text: string } {
  switch (p.kind) {
    case 'save_monthly': return { icon: 'calendar-clock', text: `${money(p.monthlyAmount)} a month for ${p.months} months` };
    case 'cheaper_option': return { icon: 'tag', text: `A ${money(p.price)} option` };
    case 'wait': return { icon: 'hourglass', text: `Wait ${p.months} months` };
    case 'free_up': return { icon: 'trending-up', text: `Free up ${money(p.monthlyAmount)}/mo first` };
  }
}

export interface AffordResultViewProps {
  result: AffordResult;
  /** Shown under "Why?" when the why rows are empty. */
  explanation?: string;
  /** True-cost edits re-run the check; without these handlers the extras are read-only. */
  busy?: boolean;
  onOverride?: (o: TrueCostOverride) => void;
  onContext?: (c: Partial<PurchaseContext>) => void;
  /** A way forward was tapped (the sheet hands it to Luca; the chat asks it as the next question). */
  onPath?: (p: PathToYes) => void;
}

/** "Can I afford it?" answer: verdict, one line, the true cost, cushion now → after, ways forward, Why?. */
export function AffordResultView({ result: r, explanation, busy = false, onOverride, onContext, onPath }: AffordResultViewProps): ReactNode {
  const after = Math.max(0, r.cushionAfter);
  const usesAll = r.cushionAfter <= 0;
  // Small purchases: a cushion meter or a "free up $355/mo" path would be noise, so keep them for real money only.
  const spend = r.trueCost ? r.trueCost.oneTimeTotal + r.trueCost.monthlyAdded : r.price;
  const small = spend < 100 || (r.cushionBefore > 0 && r.cushionBefore - r.cushionAfter < r.cushionBefore * 0.02);
  const paths = small ? r.pathsToYes.filter((p) => p.kind !== 'free_up' && p.kind !== 'wait') : r.pathsToYes;
  const tone = r.verdict === 'comfortable' ? 'ink' : 'caution';
  return (
    <div className="space-y-4">
      <VerdictPill verdict={r.verdict} />
      <p className={r.trueCost ? 'text-base font-medium leading-snug' : 'text-2xl font-semibold leading-snug tracking-tight'}>
        {usesAll ? 'This would use all of your cushion.' : (r.reasons[0] ?? 'Here’s how it looks.')}
      </p>

      {r.trueCost ? <TrueCostPanel tc={r.trueCost} busy={busy} onOverride={onOverride} onContext={onContext} /> : null}

      {small ? null : (
        <div className="space-y-2">
          <p className="money flex justify-between text-base"><span>Now <strong className="font-semibold">{money(r.cushionBefore)}</strong></span><span>After <strong className="font-semibold">{money(after)}</strong></span></p>
          <CushionMeter value={after} ghostTo={r.cushionBefore} max={Math.max(r.cushionTargetHigh, r.cushionBefore)} bandFrom={r.cushionTargetLow} bandTo={r.cushionTargetHigh} tone={tone}
            ariaLabel={`Cushion goes from ${money(r.cushionBefore)} to ${money(after)}`} />
        </div>
      )}

      {paths.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {paths.map((p) => {
            const l = pathLabel(p);
            return <Chip key={l.text} onClick={onPath ? () => onPath(p) : undefined} disabled={!onPath}><Icon name={l.icon} size={16} />{l.text}</Chip>;
          })}
        </div>
      ) : r.verdict === 'comfortable' ? <p className="text-base">Fits your plan.</p> : null}

      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Why?</summary>
        <div className="pb-1"><WhyBreakdownView why={r.why} fallback={explanation ?? r.reasons[0]} /></div>
      </details>
    </div>
  );
}
