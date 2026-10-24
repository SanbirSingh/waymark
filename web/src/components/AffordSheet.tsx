import { useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { AffordApiResponse } from '@shared/api';
import { useNavigate } from 'react-router-dom';
import { affordQuestion, pathQuestion } from '@shared/affordQuestions';
import { api } from '../api/client';
import type { ApiError } from '../api/client';
import { toApiError } from '../hooks/useApi';
import { money, parseMoney } from '../lib/format';
import { Sheet } from './Sheet';
import { Button, MoneyInput, inputClass } from './ui';
import { Icon } from './icons';
import { ErrorState } from './States';
import { AffordResultView } from './AffordResultView';
import { ScoutMark } from './scout/ScoutMark';
import type { PurchaseContext, TrueCostOverride } from '@shared/trueCost';

export function AffordSheet({ userId, onClose }: { userId: string; onClose: () => void }): ReactNode {
  const [item, setItem] = useState<string>('');
  const [price, setPrice] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [res, setRes] = useState<AffordApiResponse | null>(null);
  const navigate = useNavigate();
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
    setBusy(true); setError(null);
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
  /** Hand the conversation to Luca: same check, same format, plus back-and-forth. */
  const talk = (question: string): void => { onClose(); navigate('/scout', { state: { prefill: question } }); };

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
          <AffordResultView result={r} explanation={res.explanation.text} busy={rechecking} onOverride={onOverride} onContext={onContext}
            onPath={(p) => talk(pathQuestion(p, item.trim()))} />
          <Button variant="secondary" full onClick={() => talk(affordQuestion(item.trim(), priceNum ?? r.price))}>
            <ScoutMark size="size-5" />Talk it through with Luca
          </Button>
        </div>
      ) : null}
    </Sheet>
  );
}
