import { useState } from 'react';
import type { ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import type { AccountMove } from '@shared/accounts';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { ACCOUNT_ICONS, ACCOUNT_LABELS, isDebtType } from '../lib/accounts';
import { categoryLabel, money, shortDate, signedMoney } from '../lib/format';
import { Button, Card, Skeleton } from '../components/ui';
import { Icon, categoryIcon } from '../components/icons';
import type { IconName } from '../components/icons';
import { BigMoney, ListRow } from '../components/visual';
import { LineChart } from '../components/charts';
import { WhyBreakdownView } from '../components/WhyBreakdownView';
import { MoveSheet } from '../components/MoveSheet';
import { ErrorState } from '../components/States';
import { useToast } from '../components/Toast';
import { BackHeader } from './StrategyDetail';

const MOVE_ICON: Record<AccountMove['status'], IconName> = { planned: 'clock', done: 'check', cancelled: 'x' };
const MOVE_LABEL: Record<AccountMove['status'], string> = { planned: 'Planned', done: 'Done', cancelled: 'Cancelled' };

export function AccountPage(): ReactNode {
  const userId = useRequiredUserId();
  const { accountId = '' } = useParams<{ accountId: string }>();
  const toast = useToast();
  const detail = useApi(() => api.getAccountDetail(userId, accountId), [userId, accountId]);
  const accounts = useApi(() => api.listAccounts(userId), [userId]);
  const [moving, setMoving] = useState<boolean>(false);
  const [doing, setDoing] = useState<AccountMove | null>(null);
  const d = detail.data;
  const nameOf = (id: string): string => accounts.data?.find((a) => a.id === id)?.name ?? 'Account';
  const reload = (): void => { detail.reload(); accounts.reload(); };

  const markDone = async (m: AccountMove): Promise<void> => {
    try { await api.completeMove(userId, m.id, { amount: null }); toast.show({ message: 'Balances updated.' }); reload(); }
    catch (e) { toast.show({ message: toApiError(e).message }); }
  };

  const a = d?.view.account;
  const debt = a ? isDebtType(a.type) : false;
  return (
    <div className="space-y-4">
      <BackHeader to="/" label="Home" />
      {detail.loading && !d ? <div className="space-y-3"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-48 rounded-3xl" /></div> : null}
      {detail.error ? <ErrorState error={detail.error} onRetry={detail.reload} /> : null}
      {d && a ? (
        <>
          <header className="space-y-1">
            <p className="flex items-center gap-2 text-sm font-medium text-muted"><Icon name={ACCOUNT_ICONS[a.type]} size={16} />{ACCOUNT_LABELS[a.type]}</p>
            <h1 className="text-3xl font-bold leading-tight tracking-tight">{a.name}</h1>
            <p className="flex items-baseline gap-2"><BigMoney value={debt ? -d.view.balance : d.view.balance} className="text-5xl" />{d.view.isEstimate ? <span className="text-sm text-muted">est.</span> : null}</p>
            {debt ? <p className="text-sm text-muted">owed{a.interestRate !== null ? ` · ${a.interestRate}%` : ''}{d.view.monthlyInterest !== null ? ` · ~${money(d.view.monthlyInterest)}/mo interest` : ''}</p> : null}
            {!debt && d.view.roomLeft !== null ? <p className="text-sm text-muted">Room ~{money(d.view.roomLeft)}</p> : null}
          </header>

          <Card as="div" className="space-y-3">
            <h2 className="text-base font-bold">Balance</h2>
            <LineChart
              height={160}
              series={[{ key: 'b', label: 'Balance', points: d.history.map((h, i) => ({ x: i, y: h.balance })), style: 'solid' }]}
              xLabel={(x) => shortDate(d.history[x]?.date ?? '')}
              ariaLabel={`${a.name} balance over time`}
            />
          </Card>

          {d.why ? <Card as="div"><h2 className="mb-3 text-base font-bold">{debt ? 'Paying it off' : 'Why'}</h2><WhyBreakdownView why={d.why} /></Card> : null}

          <Button full icon="arrow-right" onClick={() => setMoving(true)}>Move money</Button>

          {d.moves.length > 0 ? (
            <Card as="section" aria-labelledby="mv-title" className="space-y-1">
              <h2 id="mv-title" className="text-base font-bold">Moves</h2>
              <ul className="divide-y divide-border">
                {d.moves.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 py-2">
                    <button type="button" disabled={m.status !== 'planned'} onClick={() => setDoing(m)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sunken"><Icon name={MOVE_ICON[m.status]} size={20} /></span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{nameOf(m.fromAccountId)} → {nameOf(m.toAccountId)}</span><span className="block text-xs text-muted">{MOVE_LABEL[m.status]} · {shortDate(m.date)}{m.repeat ? ' · repeats' : ''}</span></span>
                      <span className="money shrink-0 text-sm font-bold">{money(m.amount)}</span>
                    </button>
                    {m.status === 'planned' ? <button type="button" onClick={() => void markDone(m)} className="min-h-11 shrink-0 rounded-pill bg-brand px-4 text-sm font-semibold text-on-brand">Done</button> : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {d.transactions.length > 0 ? (
            <Card as="section" aria-labelledby="tx-title" className="space-y-1">
              <h2 id="tx-title" className="text-base font-bold">Payments and transfers</h2>
              <ul className="divide-y divide-border">
                {d.transactions.map((t) => <ListRow key={t.id} icon={categoryIcon(t.category)} title={t.merchant} sub={`${categoryLabel(t.category)} · ${shortDate(t.date)}`} right={signedMoney(t.amount, t.direction)} />)}
              </ul>
            </Card>
          ) : null}
        </>
      ) : null}

      {moving && accounts.data && a ? (
        <MoveSheet userId={userId} accounts={accounts.data} initial={debt ? { toAccountId: a.id } : { fromAccountId: a.id }} onClose={() => setMoving(false)} onChanged={reload} />
      ) : null}
      {doing && accounts.data ? <MoveSheet userId={userId} accounts={accounts.data} move={doing} onClose={() => setDoing(null)} onChanged={reload} /> : null}
    </div>
  );
}
