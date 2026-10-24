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

/** "< 2 weeks", "< 1 month", "2.4 months" (of essentials). */
function monthsText(m: number): string {
  if (m < 0.5) return '< 2 weeks';
  if (m < 1) return '< 1 month';
  return `${m.toFixed(1)} months`;
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }): ReactNode {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-xs text-muted">{label}</p>
      <p className={`money text-lg font-bold leading-tight tracking-tight ${tone ?? ''}`}>{value}</p>
      <p className="text-xs text-muted">{sub}</p>
    </div>
  );
}

/** The evidence in numbers: cushion now → after next to the safe range, then the meter. */
function CushionEvidence({ r }: { r: AffordResult }): ReactNode {
  const after = Math.max(0, r.cushionAfter);
  const essentials = r.cushionTargetHigh / 6;
  const nowMonths = essentials > 0 ? r.cushionBefore / essentials : 0;
  const lowMonths = essentials > 0 ? Math.round(r.cushionTargetLow / essentials) : 3;
  const afterTone = r.verdict === 'would_hurt' ? 'text-negative' : r.verdict === 'stretch' ? 'text-caution' : '';
  return (
    <div className="space-y-3 rounded-2xl bg-sunken p-4">
      <p className="eyebrow text-muted">Your cushion</p>
      <div className="grid grid-cols-3 gap-3">
        <Stat label="Now" value={money(r.cushionBefore)} sub={`${monthsText(nowMonths)} of essentials`} />
        <Stat label="After" value={money(after)} sub={`${monthsText(Math.max(0, r.monthsOfEssentialsAfter))} of essentials`} tone={afterTone} />
        <Stat label="Safe range" value={`${money(r.cushionTargetLow)}+`} sub={`${lowMonths < 6 ? `${lowMonths}–6` : '6'} months`} />
      </div>
      <CushionMeter value={after} ghostTo={r.cushionBefore} max={Math.max(r.cushionTargetHigh, r.cushionBefore)} bandFrom={r.cushionTargetLow} bandTo={r.cushionTargetHigh}
        tone={r.verdict === 'comfortable' ? 'ink' : 'caution'} ariaLabel={`Cushion goes from ${money(r.cushionBefore)} to ${money(after)}; safe range ${money(r.cushionTargetLow)} to ${money(r.cushionTargetHigh)}`} />
    </div>
  );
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
  /** Luca's chat already says the headline in its bubble. */
  hideHeadline?: boolean;
}

/** "Can I afford it?" answer: verdict + one line, the cushion in numbers, the true cost, ways forward, Why?. */
export function AffordResultView({ result: r, explanation, busy = false, onOverride, onContext, onPath, hideHeadline = false }: AffordResultViewProps): ReactNode {
  // Small purchases: a cushion meter or a "free up $355/mo" path would be noise, so keep them for real money only.
  const spend = r.trueCost ? r.trueCost.oneTimeTotal + r.trueCost.monthlyAdded : r.price;
  const small = spend < 100 || (r.cushionBefore > 0 && r.cushionBefore - r.cushionAfter < r.cushionBefore * 0.02);
  const paths = small ? r.pathsToYes.filter((p) => p.kind !== 'free_up' && p.kind !== 'wait') : r.pathsToYes;
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <VerdictPill verdict={r.verdict} />
        {hideHeadline ? null : <p className="text-2xl font-bold leading-tight tracking-tight">{r.headline}</p>}
      </div>

      {small ? null : <CushionEvidence r={r} />}

      {r.trueCost ? <TrueCostPanel tc={r.trueCost} busy={busy} onOverride={onOverride} onContext={onContext} /> : null}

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
        <div className="space-y-3 pb-1">
          <WhyBreakdownView why={r.why} fallback={explanation ?? r.reasons[0]} />
          {r.reasons.length > 0 ? <p className="text-sm text-muted">{r.reasons.join(' ')}</p> : null}
        </div>
      </details>
    </div>
  );
}
