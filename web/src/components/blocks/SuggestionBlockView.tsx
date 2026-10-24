import type { ReactNode } from 'react';
import type { SuggestionBlock } from '@shared/scout';
import type { NoReason, SuggestionStatus } from '@shared/types';
import { RiskPill } from '../status';
import { WhyBreakdownView } from '../WhyBreakdownView';
import { TrendEvidence } from '../TrendEvidence';
import { BlockCard } from './BlockCard';

export interface SuggestionBlockViewProps {
  block: SuggestionBlock;
  onRespond: (status: Exclude<SuggestionStatus, 'pending'>, noReason: NoReason | null) => void;
  disabled?: boolean;
}

const DONE: Record<Exclude<SuggestionStatus, 'pending'>, string> = { yes: 'Started.', no: 'Got it.', later: 'Back in a week.' };

/** Yes / No / Later: same size, same row; only Yes is filled. */
export function SuggestionBlockView({ block, onRespond, disabled = false }: SuggestionBlockViewProps): ReactNode {
  const s = block.suggestion;
  const evidence = s.evidence && Array.isArray(s.evidence.points) ? s.evidence : null;
  const base = 'inline-flex min-h-12 flex-1 items-center justify-center rounded-pill px-4 text-base font-semibold disabled:opacity-40';
  return (
    <BlockCard title={s.title} aside={<RiskPill risk={s.riskTag} />}>
      <p className="truncate text-sm text-muted">{s.reason}</p>
      {evidence ? <TrendEvidence signal={evidence} /> : null}
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Why?</summary>
        <div className="pb-1"><WhyBreakdownView why={s.why} fallback={s.explanation?.text ?? s.reason} /></div>
      </details>
      {s.status === 'pending' ? (
        <div className="flex gap-2">
          <button type="button" disabled={disabled} onClick={() => onRespond('yes', null)} className={`${base} border border-brand bg-brand text-on-brand`}>Yes</button>
          <button type="button" disabled={disabled} onClick={() => onRespond('no', null)} className={`${base} border border-border-strong bg-card text-ink`}>No</button>
          <button type="button" disabled={disabled} onClick={() => onRespond('later', null)} className={`${base} border border-border-strong bg-card text-ink`}>Later</button>
        </div>
      ) : (
        <p className="text-sm font-semibold text-ink">{DONE[s.status]}</p>
      )}
    </BlockCard>
  );
}
