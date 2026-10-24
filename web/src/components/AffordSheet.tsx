import { useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { AffordApiResponse } from '@shared/api';
import type { PathToYes } from '@shared/types';
import { api } from '../api/client';
import type { ApiError } from '../api/client';
import { toApiError } from '../hooks/useApi';
import { money, parseMoney } from '../lib/format';
import { Sheet } from './Sheet';
import { Button, MoneyInput, Chip, inputClass } from './ui';
import { VerdictPill } from './status';
import { WhyBreakdownView } from './WhyBreakdownView';
import { CushionMeter } from './CushionMeter';
import { Icon } from './icons';
import type { IconName } from './icons';
import { ErrorState } from './States';
import { TrueCostPanel } from './TrueCostPanel';
import type { PurchaseContext, TrueCostOverride } from '@shared/trueCost';

function pathLabel(p: PathToYes): { icon: IconName; text: string } {
  switch (p.kind) {
    case 'save_monthly': return { icon: 'calendar-clock', text: `${money(p.monthlyAmount)} a month for ${p.months} months` };
    case 'cheaper_option': return { icon: 'tag', text: `A ${money(p.price)} option` };
    case 'wait': return { icon: 'hourglass', text: `Wait ${p.months} months` };
    case 'free_up': return { icon: 'trending-up', text: `Free up ${money(p.monthlyAmount)}/mo first` };
  }
}

export function AffordSheet({ userId, onClose }: { userId: string; onClose: () => void }): ReactNode {
  const [item, setItem] = useState<string>('');
  const [price, setPrice] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [res, setRes] = useState<AffordApiResponse | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [overrides, setOverrides] = useState<Record<string, TrueCostOverride>>({});
  const [ctx, setCtx] = useState<Partial<PurchaseContext> | null>(null);
  const [rechecking, setRechecking] = useState<boolean>(false);
  const checkSeq = useRef<number>(0);

  const priceNum = parseMoney(price);
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (item.trim().length === 0) { setFormError('Add what you’re buying.'); document.getElementById('afford-item')?.focus(); return; }
    if (priceNum === null || priceNum <= 0) { setFormError('Enter a price.'); document.getElementById('afford-price')?.focus(); return; }
    setFormError(null);
    setOverrides({}); setCtx(null); checkSeq.current++; setRechecking(false);
    setBusy(true); setError(null); setPicked(null);
    try { setRes(await api.afford(userId, { item: item.trim(), price: priceNum, context: null, overrides: null })); } catch (err) { setError(toApiError(err)); } finally { setBusy(false); }
  };

  const recheck = async (nextOverrides: Record<string, TrueCostOverride>, nextCtx: Partial<PurchaseContext> | null): Promise<void> => {
    if (priceNum === null) return;
    const seq = ++checkSeq.current;   // rechecks can overlap (each takes seconds); only the newest may land
    setRechecking(true);
    try {
      const next = await api.afford(userId, { item: item.trim(), price: priceNum, context: nextCtx, overrides: Object.values(nextOverrides) });
      if (seq === checkSeq.current) setRes(next);
    } catch (err) { if (seq === checkSeq.current) setError(toApiError(err)); } finally { if (seq === checkSeq.current) setRechecking(false); }
  };
  const onOverride = (o: TrueCostOverride): void => { const next = { ...overrides, [o.id]: o }; setOverrides(next); void recheck(next, ctx); };
  const onContext = (c: Partial<PurchaseContext>): void => { const next = { ...(ctx ?? {}), ...c }; setCtx(next); void recheck(overrides, next); };
  const r = res?.result;
  const after = r ? Math.max(0, r.cushionAfter) : 0;
  const usesAll = r ? r.cushionAfter <= 0 : false;
  // Small purchases: a cushion meter or a "free up $355/mo" path would be noise, so keep them for real money only.
  const spend = r ? (r.trueCost ? r.trueCost.oneTimeTotal + r.trueCost.monthlyAdded : r.price) : 0;
  const small = r ? spend < 100 || (r.cushionBefore > 0 && r.cushionBefore - r.cushionAfter < r.cushionBefore * 0.02) : false;
  const shownPaths: PathToYes[] = r ? (small ? r.pathsToYes.filter((p) => p.kind !== 'free_up' && p.kind !== 'wait') : r.pathsToYes) : [];
  const meterTone = r?.verdict === 'would_hurt' ? 'negative' : r?.verdict === 'stretch' ? 'caution' : 'ink';

  return (
    <Sheet title="Can I afford it?" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <div>
          <label htmlFor="afford-item" className="mb-1 block text-sm font-medium text-muted">Item</label>
          <input id="afford-item" className={inputClass} placeholder="New laptop" value={item} onChange={(e) => { setItem(e.target.value); setFormError(null); }} autoComplete="off" aria-invalid={formError !== null && item.trim() === '' ? true : undefined} />
        </div>
        <MoneyInput id="afford-price" label="Price" value={price} onChange={(v) => { setPrice(v); setFormError(null); }} large invalid={formError === 'Enter a price.'} />
        {formError ? <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-negative"><Icon name="alert" size={16} />{formError}</p> : null}
        <Button type="submit" full disabled={busy}>{busy ? '…' : 'Check'}</Button>
      </form>

      {error ? <div className="mt-4"><ErrorState error={error} onRetry={() => setError(null)} /></div> : null}

      {r && res ? (
        <div className="mt-6 space-y-4 border-t border-border pt-5" aria-live="polite">
          <VerdictPill verdict={r.verdict} />
          <p className={r.trueCost ? 'text-base font-medium leading-snug' : 'text-2xl font-semibold leading-snug tracking-tight'}>
            {usesAll ? 'This would use all of your cushion.' : (r.reasons[0] ?? 'Here’s how it looks.')}
          </p>

          {r.trueCost ? <TrueCostPanel tc={r.trueCost} busy={rechecking} onOverride={onOverride} onContext={onContext} /> : null}

          {small ? null : <div className="space-y-2">
            <p className="money flex justify-between text-base"><span>Now <strong className="font-semibold">{money(r.cushionBefore)}</strong></span><span>After <strong className="font-semibold">{money(after)}</strong></span></p>
            <CushionMeter value={after} ghostTo={r.cushionBefore} max={Math.max(r.cushionTargetHigh, r.cushionBefore)} bandFrom={r.cushionTargetLow} bandTo={r.cushionTargetHigh} tone={meterTone === 'ink' ? 'ink' : 'caution'}
              ariaLabel={`Cushion goes from ${money(r.cushionBefore)} to ${money(after)}`} />
          </div>}

          {shownPaths.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {shownPaths.map((p, i) => {
                const l = pathLabel(p);
                return <Chip key={l.text} selected={picked === i} onClick={() => setPicked(i)}><Icon name={l.icon} size={16} />{l.text}</Chip>;
              })}
            </div>
          ) : r.verdict === 'comfortable' ? <p className="text-base">Fits your plan.</p> : null}

          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Why?</summary>
            <div className="pb-1"><WhyBreakdownView why={r.why} fallback={res.explanation.text} /></div>
          </details>
        </div>
      ) : null}
    </Sheet>
  );
}
