import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AffordBlock } from '@shared/scout';
import type { AffordResult } from '@shared/types';
import type { PurchaseContext, TrueCostOverride } from '@shared/trueCost';
import { pathQuestion } from '@shared/affordQuestions';
import { api } from '../../api/client';
import { money } from '../../lib/format';
import { AffordResultView } from '../AffordResultView';
import { BlockCard } from './BlockCard';

export interface AffordBlockViewProps {
  block: AffordBlock;
  /** With a user, editing the extras re-runs the check in place (not saved to the conversation). */
  userId?: string;
  /** A way forward was tapped: ask it as the next question. */
  onAsk?: (text: string) => void;
}

/** Luca's "Can I afford it?" answer, in the same format as the afford sheet. */
export function AffordBlockView({ block, userId, onAsk }: AffordBlockViewProps): ReactNode {
  const [result, setResult] = useState<AffordResult>(block.result);
  const [busy, setBusy] = useState<boolean>(false);
  const [overrides, setOverrides] = useState<Record<string, TrueCostOverride>>({});
  const [ctx, setCtx] = useState<Partial<PurchaseContext> | null>(null);
  const seq = useRef<number>(0);
  const r = result;

  const recheck = async (nextOverrides: Record<string, TrueCostOverride>, nextCtx: Partial<PurchaseContext> | null): Promise<void> => {
    if (!userId) return;
    const mine = ++seq.current;   // only the newest recheck may land
    setBusy(true);
    try {
      const next = await api.afford(userId, { item: r.item, price: r.price, context: nextCtx, overrides: Object.values(nextOverrides) });
      if (mine === seq.current) setResult(next.result);
    } catch { /* keep the last result; the chat stays usable */ } finally { if (mine === seq.current) setBusy(false); }
  };
  const editable = userId !== undefined;
  return (
    <BlockCard title={`${r.item} · ${money(r.price)}`}>
      <AffordResultView
        result={r} busy={busy} hideHeadline
        onOverride={editable ? (o) => { const next = { ...overrides, [o.id]: o }; setOverrides(next); void recheck(next, ctx); } : undefined}
        onContext={editable ? (c) => { const next = { ...(ctx ?? {}), ...c }; setCtx(next); void recheck(overrides, next); } : undefined}
        onPath={onAsk ? (p) => onAsk(pathQuestion(p, r.item)) : undefined}
      />
    </BlockCard>
  );
}
