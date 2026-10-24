import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Account } from '@shared/types';
import { CATEGORIES, GROUPS, categoriesInGroup } from '@shared/categories';
import type { CategoryGroup, TxCategory } from '@shared/categories';
import { Icon } from './icons';
import { Chip } from './ui';
import { money } from '../lib/format';

export interface CategoryPickerProps {
  value: TxCategory | null;
  onChange: (c: TxCategory) => void;
  /** Money in shows only income categories; money out shows the rest. */
  direction?: 'in' | 'out';
}

/** Group tabs + round icon tiles with labels beneath. */
export function CategoryPicker({ value, onChange, direction = 'out' }: CategoryPickerProps): ReactNode {
  const groups = GROUPS.filter((g) => (direction === 'in' ? g.id === 'income' : g.id !== 'income'));
  const valueGroup = value ? CATEGORIES[value]?.group : undefined;
  const initial: CategoryGroup = valueGroup && groups.some((g) => g.id === valueGroup) ? valueGroup : (groups[0]?.id ?? 'other');
  const [group, setGroup] = useState<CategoryGroup>(initial);
  const active: CategoryGroup = groups.some((g) => g.id === group) ? group : (groups[0]?.id ?? 'other');
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (el && listRef.current) listRef.current.scrollLeft = Math.max(0, el.offsetLeft - 24);
  }, [active]);
  return (
    <div className="space-y-3">
      {groups.length > 1 ? (
        <div ref={listRef} role="tablist" aria-label="Category groups" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          {groups.map((g) => (
            <button key={g.id} type="button" role="tab" aria-selected={active === g.id} onClick={() => setGroup(g.id)}
              className={`min-h-10 shrink-0 rounded-pill px-4 text-sm font-semibold ${active === g.id ? 'bg-brand text-on-brand' : 'bg-sunken text-ink'}`}>
              {g.label}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="grid grid-cols-4 gap-x-2 gap-y-3" role="tabpanel">
        {categoriesInGroup(active).map((c) => (
          <li key={c}>
            <button type="button" aria-pressed={value === c} onClick={() => onChange(c)} className="flex w-full flex-col items-center gap-1.5">
              <span className={`flex size-14 items-center justify-center rounded-pill ${value === c ? 'bg-brand text-on-brand' : 'bg-sunken text-ink'}`}><Icon name={CATEGORIES[c].icon} size={22} /></span>
              <span className="text-center text-xs font-medium leading-tight">{CATEGORIES[c].label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const DEBT_ACCOUNT_TYPES: readonly Account['type'][] = ['credit_card', 'car_loan', 'student_loan', 'line_of_credit', 'mortgage'];

export function debtAccounts(accounts: Account[] | null): Account[] {
  return (accounts ?? []).filter((a) => DEBT_ACCOUNT_TYPES.includes(a.type));
}

/** Which loan a payment went to. Shown only for loan_payment when there is more than one debt account. */
export function AccountPicker({ accounts, value, onChange }: { accounts: Account[]; value: string | null; onChange: (id: string) => void }): ReactNode {
  return (
    <div className="space-y-2">
      <p className="text-sm font-semibold text-muted">Which loan?</p>
      <div className="flex flex-wrap gap-2">
        {accounts.map((a) => <Chip key={a.id} selected={value === a.id} onClick={() => onChange(a.id)}>{a.name} · {money(a.balance)}</Chip>)}
      </div>
    </div>
  );
}
