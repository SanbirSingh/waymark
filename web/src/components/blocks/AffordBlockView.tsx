import type { ReactNode } from 'react';
import type { AffordBlock } from '@shared/scout';
import type { PathToYes } from '@shared/types';
import { money } from '../../lib/format';
import { ProgressLine } from '../charts/ProgressLine';
import { VerdictPill } from '../status';
import { WhyBreakdownView } from '../WhyBreakdownView';
import { BlockCard } from './BlockCard';
import { TrueCostPanel } from '../TrueCostPanel';

export interface AffordBlockViewProps {
  block: AffordBlock;
}

function pathText(p: PathToYes): string {
  if (p.kind === 'save_monthly') return `Saving ${money(p.monthlyAmount)} a month gets you there in ${p.months} ${p.months === 1 ? 'month' : 'months'}.`;
  if (p.kind === 'cheaper_option') return `A version around ${money(p.price)} would fit.`;
  if (p.kind === 'free_up') return `Free up ${money(p.monthlyAmount)} a month first, then save for it.`;
  return `Waiting ${p.months} ${p.months === 1 ? 'month' : 'months'} makes it fit.`;
}

/** Cushion before and after against the 3 to 6 month range, with one way forward. */
export function AffordBlockView({ block }: AffordBlockViewProps): ReactNode {
  const r = block.result;
  const scale = Math.max(r.cushionTargetHigh, r.cushionBefore, r.cushionAfter, 1) * 1.05;
  const f = (n: number): number => Math.max(n, 0) / scale;
  const first = r.pathsToYes[0];
  const line = first ? pathText(first) : undefined;
  return (
    <BlockCard title={`${r.item} · ${money(r.price)}`} aside={<VerdictPill verdict={r.verdict} />} footnote={line}>
      {r.trueCost ? <TrueCostPanel tc={r.trueCost} /> : null}
      <div className="space-y-2">
        <ProgressLine
          value={f(r.cushionAfter)} from={f(r.cushionBefore)} band={{ from: f(r.cushionTargetLow), to: f(r.cushionTargetHigh) }}
          ariaLabel={`Safety cushion after buying: ${money(r.cushionAfter)}, from ${money(r.cushionBefore)} now`}
        />
        <div className="flex items-baseline justify-between gap-3 text-xs text-muted">
          <span>Now <span className="money text-sm font-bold text-ink">{money(r.cushionBefore)}</span></span>
          <span>After <span className="money text-sm font-bold text-ink">{money(r.cushionAfter)}</span> · {r.monthsOfEssentialsAfter.toFixed(1)} months</span>
        </div>
        <p className="text-xs text-muted">Shaded: 3 to 6 months of essentials</p>
      </div>
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Why?</summary>
        <div className="pb-1"><WhyBreakdownView why={r.why} fallback={r.reasons[0]} /></div>
      </details>
    </BlockCard>
  );
}
