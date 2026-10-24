import { useState } from 'react';
import type { ReactNode } from 'react';
import type { AccountMove, CreateMoveRequest } from '@shared/accounts';
import type { RecurringFrequency } from '@shared/recurring';
import type { Account } from '@shared/types';
import { api } from '../api/client';
import { toApiError } from '../hooks/useApi';
import { REPEAT_OPTIONS, isDebtType } from '../lib/accounts';
import { money, parseMoney, todayIso } from '../lib/format';
import { Sheet } from './Sheet';
import { Button, Chip, MoneyInput } from './ui';
import { Icon } from './icons';
import { Segmented } from './visual';
import { useToast } from './Toast';

export interface MoveInitial {
  fromAccountId?: string;
  toAccountId?: string;
  amount?: number;
  repeat?: RecurringFrequency | null;
  source?: AccountMove['source'];
  suggestionId?: string | null;
  strategyId?: string | null;
}

export interface MoveSheetProps {
  userId: string;
  accounts: Account[];
  initial?: MoveInitial;
  /** Open straight on the "do this in your bank" step for an existing planned move. */
  move?: AccountMove;
  onClose: () => void;
  onChanged: () => void;
}

function AccountChips({ label, accounts, value, onChange, disabledId }: { label: string; accounts: Account[]; value: string | null; onChange: (id: string) => void; disabledId: string | null }): ReactNode {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold text-muted">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {accounts.map((a) => (
          <Chip key={a.id} selected={value === a.id} disabled={disabledId === a.id} onClick={() => onChange(a.id)} className="disabled:opacity-30">
            {a.name} · {isDebtType(a.type) ? '−' : ''}{money(a.balance)}
          </Chip>
        ))}
      </div>
    </fieldset>
  );
}

/** Guided move: pick accounts and amount, then "do this in your bank" and tap Done. Ask Luca never moves money itself. */
export function MoveSheet({ userId, accounts, initial, move, onClose, onChanged }: MoveSheetProps): ReactNode {
  const toast = useToast();
  const [created, setCreated] = useState<AccountMove | null>(move ?? null);
  const [from, setFrom] = useState<string | null>(initial?.fromAccountId ?? null);
  const [to, setTo] = useState<string | null>(initial?.toAccountId ?? null);
  const [amount, setAmount] = useState<string>(initial?.amount ? String(initial.amount) : '');
  const [repeating, setRepeating] = useState<'once' | 'repeat'>(initial?.repeat ? 'repeat' : 'once');
  const [freq, setFreq] = useState<RecurringFrequency>(initial?.repeat ?? 'monthly');
  const [date, setDate] = useState<string>(todayIso());
  const [other, setOther] = useState<boolean>(false);
  const [doneAmount, setDoneAmount] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  const amt = parseMoney(amount);
  const valid = from !== null && to !== null && from !== to && amt !== null && amt > 0;

  const save = async (): Promise<void> => {
    if (!valid || from === null || to === null || amt === null) return;
    setBusy(true);
    const req: CreateMoveRequest = {
      fromAccountId: from, toAccountId: to, amount: amt, date, repeat: repeating === 'repeat' ? freq : null,
      source: initial?.source ?? 'manual', suggestionId: initial?.suggestionId ?? null, strategyId: initial?.strategyId ?? null, note: null,
    };
    try { setCreated(await api.createMove(userId, req)); onChanged(); } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  const done = async (): Promise<void> => {
    if (!created) return;
    setBusy(true);
    try {
      await api.completeMove(userId, created.id, { amount: other ? parseMoney(doneAmount) : null });
      toast.show({ message: 'Balances updated.' });
      onChanged(); onClose();
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  if (created) {
    return (
      <Sheet title="Do this in your bank" onClose={onClose}>
        <div className="space-y-4">
          <div className="space-y-2 rounded-2xl bg-sunken p-4">
            <p className="money text-3xl font-bold tracking-tight">{money(created.amount)}</p>
            <p className="text-base">{created.howTo}</p>
          </div>
          <p className="flex items-start gap-2 text-sm text-muted"><Icon name="info" size={16} className="mt-0.5" />Ask Luca doesn’t move money. You do it in your bank, then tap Done.</p>
          {other ? <MoneyInput id="move-done-amount" label="Amount you moved" value={doneAmount} onChange={setDoneAmount} autoFocus /> : (
            <button type="button" onClick={() => { setOther(true); setDoneAmount(String(created.amount)); }} className="min-h-11 text-sm font-semibold underline underline-offset-4">Moved a different amount?</button>
          )}
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => void done()}>Done</Button>
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={onClose}>Not now</Button>
          </div>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Move money" onClose={onClose}>
      <div className="space-y-5">
        <AccountChips label="From" accounts={accounts.filter((a) => !isDebtType(a.type))} value={from} onChange={setFrom} disabledId={to} />
        <AccountChips label="To" accounts={accounts} value={to} onChange={setTo} disabledId={from} />
        <MoneyInput id="move-amount" label="Amount" value={amount} onChange={setAmount} large />
        <Segmented label="How often" value={repeating} onChange={setRepeating} options={[{ value: 'once', label: 'Once' }, { value: 'repeat', label: 'Repeat' }]} />
        {repeating === 'repeat' ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Repeat">{REPEAT_OPTIONS.map((o) => <Chip key={o.value} selected={freq === o.value} onClick={() => setFreq(o.value)}>{o.label}</Chip>)}</div>
        ) : null}
        <div className="space-y-2">
          <label htmlFor="move-date" className="text-sm font-semibold text-muted">{repeating === 'repeat' ? 'Starting' : 'On'}</label>
          <input id="move-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="min-h-12 w-full rounded-2xl border border-border-strong bg-card px-4 text-base" />
        </div>
        <Button full disabled={!valid || busy} onClick={() => void save()}>{busy ? '…' : 'Save'}</Button>
      </div>
    </Sheet>
  );
}
