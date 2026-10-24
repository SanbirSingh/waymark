import { useState } from 'react';
import type { ReactNode } from 'react';
import type { PurchaseContext, TrueCost, TrueCostExtra, TrueCostOverride } from '@shared/trueCost';
import { money, parseMoney } from '../lib/format';
import { Button, Chip } from './ui';
import { Icon } from './icons';
import { Segmented } from './visual';

export interface TrueCostPanelProps {
  tc: TrueCost;
  /** Read-only (e.g. inside a Scout answer) when no handlers are given. */
  onOverride?: (o: TrueCostOverride) => void;
  onContext?: (c: Partial<PurchaseContext>) => void;
  busy?: boolean;
}

function Headline({ tc }: { tc: TrueCost }): ReactNode {
  const subOnly = tc.oneTimeTotal <= 0 && tc.monthlyAdded > 0;
  return (
    <div className="space-y-1">
      {subOnly ? (
        <p className="money flex flex-wrap items-baseline gap-x-2"><span className="text-sm text-muted">Sticker {money(tc.basePrice, true)}/mo</span><span className="text-3xl font-bold tracking-tight">~{money(tc.firstYearCost)}</span><span className="text-sm text-muted">a year</span></p>
      ) : (
        <p className="money flex flex-wrap items-baseline gap-x-2"><span className="text-sm text-muted">Sticker {money(tc.basePrice)}</span><Icon name="arrow-right" size={14} className="text-muted" /><span className="text-sm text-muted">True cost</span><span className="text-3xl font-bold tracking-tight">~{money(tc.oneTimeTotal)}</span></p>
      )}
      {!subOnly && tc.monthlyAdded > 0 ? <p className="money text-sm text-muted">+{money(tc.monthlyAdded)}/mo · {money(tc.monthlyAdded * 12)}/yr more</p> : null}
    </div>
  );
}

function ExtraRow({ x, editable, onOverride }: { x: TrueCostExtra; editable: boolean; onOverride?: (o: TrueCostOverride) => void }): ReactNode {
  const [editing, setEditing] = useState<boolean>(false);
  const [val, setVal] = useState<string>(String(x.amount));
  const commit = (): void => {
    const n = parseMoney(val);
    setEditing(false);
    if (n !== null && n !== x.amount) onOverride?.({ id: x.id, label: x.label, timing: x.timing, included: true, amount: n });
  };
  const amountText = x.timing === 'monthly' ? `+${money(x.amount, true)}/mo · ${money(x.amount * 12)}/yr` : money(x.amount, true);
  return (
    <li className={`flex items-start gap-3 py-2 ${x.included ? '' : 'opacity-60'}`}>
      {editable ? (
        <button type="button" role="switch" aria-checked={x.included} aria-label={`Include ${x.label}`} onClick={() => onOverride?.({ id: x.id, label: x.label, timing: x.timing, included: !x.included, amount: x.userEdited ? x.amount : null })}
          className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border ${x.included ? 'border-brand bg-brand text-on-brand' : 'border-border-strong bg-card'}`}>
          {x.included ? <Icon name="check" size={14} /> : null}
        </button>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{x.label}</span>
        <span className="block text-xs text-muted">{x.userEdited ? 'Your estimate' : x.basis}</span>
      </span>
      {editing ? (
        <span className="flex shrink-0 items-center gap-1">
          <label htmlFor={`tc-${x.id}`} className="sr-only">Amount for {x.label}</label>
          <input id={`tc-${x.id}`} inputMode="decimal" autoFocus value={val} onChange={(e) => setVal(e.target.value.replace(/[^0-9.]/g, ''))} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
            className="money min-h-10 w-20 rounded-xl border border-border-strong bg-card px-2 text-right text-sm font-semibold" />
        </span>
      ) : editable ? (
        <button type="button" onClick={() => { setVal(String(x.amount)); setEditing(true); }} className="money min-h-10 shrink-0 text-right text-sm font-bold underline decoration-dotted underline-offset-4">{amountText}</button>
      ) : <span className="money shrink-0 text-sm font-bold">{amountText}</span>}
    </li>
  );
}

function ContextEditor({ ctx, onContext }: { ctx: PurchaseContext; onContext: (c: Partial<PurchaseContext>) => void }): ReactNode {
  const [open, setOpen] = useState<'distance' | 'trip' | null>(null);
  const [km, setKm] = useState<string>(String(ctx.distanceKm ?? ''));
  const [nights, setNights] = useState<string>(String(ctx.nights ?? ''));
  const [people, setPeople] = useState<string>(String(ctx.people ?? ''));
  const chips: ReactNode[] = [];
  if (ctx.distanceKm !== null) chips.push(<Chip key="d" selected={open === 'distance'} onClick={() => setOpen(open === 'distance' ? null : 'distance')}>{ctx.distanceKm} km each way</Chip>);
  if (ctx.nights !== null) chips.push(<Chip key="t" selected={open === 'trip'} onClick={() => setOpen(open === 'trip' ? null : 'trip')}>{ctx.nights} nights · {ctx.people ?? 1} {ctx.people === 1 ? 'person' : 'people'}</Chip>);
  if (chips.length === 0) return null;
  const num = (s: string): number | null => { const n = parseMoney(s); return n !== null && n > 0 ? n : null; };
  const field = 'money min-h-11 w-20 rounded-xl border border-border-strong bg-card px-3 text-base';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">{chips}</div>
      {open === 'distance' ? (
        <div className="flex items-center gap-2"><label htmlFor="ctx-km" className="text-sm text-muted">km one way</label><input id="ctx-km" inputMode="decimal" autoFocus className={field} value={km} onChange={(e) => setKm(e.target.value.replace(/[^0-9.]/g, ''))} /><Button className="min-h-11" onClick={() => { const n = num(km); if (n) { onContext({ distanceKm: n }); setOpen(null); } }}>Update</Button></div>
      ) : null}
      {open === 'trip' ? (
        <div className="flex flex-wrap items-center gap-2"><label htmlFor="ctx-n" className="text-sm text-muted">nights</label><input id="ctx-n" inputMode="numeric" autoFocus className={field} value={nights} onChange={(e) => setNights(e.target.value.replace(/[^0-9]/g, ''))} /><label htmlFor="ctx-p" className="text-sm text-muted">people</label><input id="ctx-p" inputMode="numeric" className={field} value={people} onChange={(e) => setPeople(e.target.value.replace(/[^0-9]/g, ''))} /><Button className="min-h-11" onClick={() => { const n = num(nights); const p = num(people); if (n && p) { onContext({ nights: n, people: p }); setOpen(null); } }}>Update</Button></div>
      ) : null}
    </div>
  );
}

function AddCost({ onAdd }: { onAdd: (o: TrueCostOverride) => void }): ReactNode {
  const [open, setOpen] = useState<boolean>(false);
  const [label, setLabel] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [timing, setTiming] = useState<'one_time' | 'monthly'>('one_time');
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4"><Icon name="plus" size={16} />Add a cost I’m missing</button>;
  const n = parseMoney(amount);
  return (
    <div className="space-y-2 rounded-2xl bg-sunken p-3">
      <label htmlFor="tc-custom-label" className="sr-only">What is the cost?</label>
      <input id="tc-custom-label" autoFocus placeholder="What is it?" value={label} onChange={(e) => setLabel(e.target.value)} className="min-h-11 w-full rounded-xl border border-border-strong bg-card px-3 text-base" />
      <div className="flex items-center gap-2">
        <label htmlFor="tc-custom-amount" className="sr-only">Amount</label>
        <input id="tc-custom-amount" inputMode="decimal" placeholder="$0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} className="money min-h-11 w-24 rounded-xl border border-border-strong bg-card px-3 text-base" />
        <div className="flex-1"><Segmented label="How often" value={timing} onChange={setTiming} options={[{ value: 'one_time', label: 'Once' }, { value: 'monthly', label: 'Monthly' }]} /></div>
      </div>
      <Button full disabled={!label.trim() || n === null || n <= 0} onClick={() => { onAdd({ id: `custom-${Date.now()}`, label: label.trim(), timing, included: true, amount: n }); setOpen(false); setLabel(''); setAmount(''); }}>Add</Button>
    </div>
  );
}

/** "Sticker $10 → True cost ~$30", the extras behind it, and a way to fix them. All amounts are estimates. */
export function TrueCostPanel({ tc, onOverride, onContext, busy }: TrueCostPanelProps): ReactNode {
  const [all, setAll] = useState<boolean>(false);
  const editable = Boolean(onOverride);
  const extras = all ? tc.extras : tc.extras.slice(0, 3);
  return (
    <div className={`space-y-3 transition-opacity ${busy ? 'opacity-60' : ''}`} aria-busy={busy}>
      <Headline tc={tc} />
      {onContext ? <ContextEditor ctx={tc.context} onContext={onContext} /> : null}
      <ul className="divide-y divide-border">{extras.map((x) => <ExtraRow key={x.id} x={x} editable={editable} onOverride={onOverride} />)}</ul>
      {tc.extras.length > 3 ? <button type="button" onClick={() => setAll((v) => !v)} className="min-h-11 text-sm font-semibold underline underline-offset-4">{all ? 'Show fewer' : `Show all ${tc.extras.length}`}</button> : null}
      {onOverride ? <AddCost onAdd={onOverride} /> : null}
      <p className="text-xs text-muted">{editable ? 'Typical costs. Edit to match yours.' : 'Typical costs. Open “Can I afford it?” to edit them.'}</p>
    </div>
  );
}
