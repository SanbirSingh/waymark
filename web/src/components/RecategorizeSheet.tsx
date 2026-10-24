import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Transaction } from '@shared/types';
import type { TxCategory } from '@shared/categories';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { money } from '../lib/format';
import { Sheet } from './Sheet';
import { AccountPicker, CategoryPicker, debtAccounts } from './CategoryPicker';
import { Button } from './ui';
import { Icon, categoryIcon } from './icons';
import { useToast } from './Toast';

/** Tap a transaction to change its category (teaches Scout the merchant). */
export function RecategorizeSheet({ userId, tx, onClose, onSaved }: { userId: string; tx: Transaction; onClose: () => void; onSaved: (t: Transaction) => void }): ReactNode {
  const toast = useToast();
  const accounts = useApi(() => api.listAccounts(userId), [userId]);
  const [category, setCategory] = useState<TxCategory>(tx.category);
  const [accountId, setAccountId] = useState<string | null>(tx.accountId);
  const [busy, setBusy] = useState<boolean>(false);
  const debts = debtAccounts(accounts.data);
  const needsLoan = category === 'loan_payment' && debts.length > 1;
  const changed = category !== tx.category || accountId !== tx.accountId;

  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      const updated = await api.updateTransaction(userId, tx.id, { category, accountId: category === 'loan_payment' ? accountId : null });
      onSaved(updated);
      onClose();
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  return (
    <Sheet title="Change category" onClose={onClose}>
      <div className="space-y-5">
        <p className="flex items-center gap-3 text-base">
          <span className="flex size-11 items-center justify-center rounded-pill bg-sunken"><Icon name={categoryIcon(category)} size={20} /></span>
          <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{tx.merchant}</span><span className="money block text-sm text-muted">{money(tx.amount, true)}</span></span>
        </p>
        <CategoryPicker value={category} onChange={setCategory} direction={tx.direction} />
        {needsLoan ? <AccountPicker accounts={debts} value={accountId} onChange={setAccountId} /> : null}
        <Button full disabled={!changed || busy || (needsLoan && accountId === null)} onClick={() => void save()}>{busy ? '…' : 'Save'}</Button>
      </div>
    </Sheet>
  );
}
