import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Transaction } from '@shared/types';
import { CATEGORIES } from '@shared/categories';
import type { TxCategory } from '@shared/categories';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { categoryLabel, parseMoney, timeIfToday, todayIso } from '../lib/format';
import { Sheet } from './Sheet';
import { AccountPicker, CategoryPicker, debtAccounts } from './CategoryPicker';
import { Button, Chip, MoneyInput, inputClass } from './ui';
import { Segmented } from './visual';
import { Icon } from './icons';
import { useToast } from './Toast';

function isoDaysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export interface ManualEntrySheetProps {
  userId: string;
  onClose: () => void;
  onSaved: (t: Transaction) => void;
}

/** Manual entry: amount, in/out, grouped category, optional merchant, date chips, optional note. */
export function ManualEntrySheet({ userId, onClose, onSaved }: ManualEntrySheetProps): ReactNode {
  const toast = useToast();
  const accounts = useApi(() => api.listAccounts(userId), [userId]);
  const recent = useApi(() => api.listTransactions(userId, 40), [userId]);
  const [amount, setAmount] = useState<string>('');
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [category, setCategory] = useState<TxCategory | null>(null);
  const [merchant, setMerchant] = useState<string>('');
  const [date, setDate] = useState<string>(todayIso());
  const [note, setNote] = useState<string>('');
  const [noteOpen, setNoteOpen] = useState<boolean>(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  const merchants = useMemo<string[]>(() => {
    const seen = new Set<string>();
    for (const t of recent.data ?? []) { if (t.direction === direction && t.merchant.trim()) seen.add(t.merchant); if (seen.size >= 6) break; }
    return [...seen];
  }, [recent.data, direction]);

  const debts = debtAccounts(accounts.data);
  const needsLoan = category === 'loan_payment' && debts.length > 1;
  const amt = parseMoney(amount);
  const valid = amt !== null && amt > 0 && category !== null && (!needsLoan || accountId !== null);

  const changeDirection = (d: 'in' | 'out'): void => {
    setDirection(d);
    if (category && (CATEGORIES[category].group === 'income') !== (d === 'in')) setCategory(null);
  };

  const save = async (): Promise<void> => {
    if (!valid || amt === null || category === null) return;
    setBusy(true);
    try {
      const tx = await api.createTransaction(userId, {
        date, amount: amt, direction, merchant: merchant.trim() || categoryLabel(category), category,
        accountId: category === 'loan_payment' ? (accountId ?? debts[0]?.id ?? null) : null, time: timeIfToday(date), source: 'manual', note: note.trim() || null,
      });
      onSaved(tx);
      onClose();
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  return (
    <Sheet title="Add manually" onClose={onClose}>
      <div className="space-y-5">
        <Segmented label="Money in or out" value={direction} onChange={changeDirection} options={[{ value: 'out', label: 'Out' }, { value: 'in', label: 'In' }]} />
        <MoneyInput id="manual-amount" label="Amount" value={amount} onChange={setAmount} large autoFocus />
        <div className="space-y-2">
          <p className="text-sm font-semibold text-muted">Category</p>
          <CategoryPicker key={direction} value={category} onChange={setCategory} direction={direction} />
        </div>
        {needsLoan ? <AccountPicker accounts={debts} value={accountId} onChange={setAccountId} /> : null}
        <div className="space-y-2">
          <label htmlFor="manual-merchant" className="text-sm font-semibold text-muted">Where or from whom (optional)</label>
          <input id="manual-merchant" className={inputClass} value={merchant} onChange={(e) => setMerchant(e.target.value)} autoComplete="off" />
          {merchants.length > 0 ? <div className="flex flex-wrap gap-2">{merchants.map((m) => <Chip key={m} selected={merchant === m} onClick={() => setMerchant(m)}>{m}</Chip>)}</div> : null}
        </div>
        <div className="space-y-2">
          <p className="text-sm font-semibold text-muted">Date</p>
          <div className="flex flex-wrap items-center gap-2">
            <Chip selected={date === todayIso()} onClick={() => setDate(todayIso())}>Today</Chip>
            <Chip selected={date === isoDaysAgo(1)} onClick={() => setDate(isoDaysAgo(1))}>Yesterday</Chip>
            <label htmlFor="manual-date" className="sr-only">Date</label>
            <input id="manual-date" type="date" className="min-h-11 rounded-pill border border-border-strong bg-card px-4 text-sm" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        {noteOpen ? (
          <div>
            <label htmlFor="manual-note" className="mb-1 block text-sm font-semibold text-muted">Note</label>
            <input id="manual-note" className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          </div>
        ) : <button type="button" onClick={() => setNoteOpen(true)} className="flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4"><Icon name="plus" size={16} />Add a note</button>}
        <Button full disabled={!valid || busy} onClick={() => void save()}>{busy ? '…' : 'Save'}</Button>
      </div>
    </Sheet>
  );
}
