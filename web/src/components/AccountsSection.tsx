import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AccountMove, AccountView, MissingAccount } from '@shared/accounts';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { ACCOUNT_ICONS, ACCOUNT_LABELS, MISSING_EXPLAINERS, isDebtType } from '../lib/accounts';
import { money, shortDate } from '../lib/format';
import { Card, Skeleton } from './ui';
import { Icon } from './icons';
import { BigMoney, ListRow } from './visual';
import { Sparkline } from './Sparkline';
import { Sheet } from './Sheet';
import { MoveSheet } from './MoveSheet';
import { ErrorState } from './States';
import { useToast } from './Toast';

function sublabel(v: AccountView): string {
  const a = v.account;
  if (isDebtType(a.type)) {
    const parts: string[] = [];
    if (a.interestRate !== null) parts.push(`${a.interestRate}%`);
    if (v.monthlyInterest !== null) parts.push(`~${money(Math.round(v.monthlyInterest))}/mo interest`);
    return parts.length > 0 ? parts.join(' · ') : ACCOUNT_LABELS[a.type];
  }
  if (v.roomLeft !== null) return `Room ~${money(v.roomLeft)}`;
  return ACCOUNT_LABELS[a.type];
}

const OPEN_KEY = 'waymark.accounts.open';

/** Which account groups the viewer expanded last time (per-browser convenience; safe to lose). */
function readOpenGroups(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null) return {};
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'));
  } catch {
    return {};
  }
}

function writeOpenGroups(open: Record<string, boolean>): void {
  try { localStorage.setItem(OPEN_KEY, JSON.stringify(open)); } catch { /* storage unavailable: keep in memory only */ }
}

/** Home: net worth, then collapsible Cash / Registered / Debt groups, "open a TFSA" prompts and planned moves. */
export function AccountsSection({ userId }: { userId: string }): ReactNode {
  const navigate = useNavigate();
  const toast = useToast();
  const overview = useApi(() => api.getAccountsOverview(userId), [userId]);
  const accountsList = useApi(() => api.listAccounts(userId), [userId]);
  const [explain, setExplain] = useState<MissingAccount | null>(null);
  const [doing, setDoing] = useState<AccountMove | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(readOpenGroups);
  const toggleGroup = (group: string): void => {
    setOpenGroups((prev) => { const next = { ...prev, [group]: !prev[group] }; writeOpenGroups(next); return next; });
  };
  const o = overview.data;

  const markDone = async (m: AccountMove): Promise<void> => {
    try { await api.completeMove(userId, m.id, { amount: null }); toast.show({ message: 'Balances updated.' }); overview.reload(); accountsList.reload(); }
    catch (e) { toast.show({ message: toApiError(e).message }); }
  };
  const nameOf = (id: string): string => accountsList.data?.find((a) => a.id === id)?.name ?? 'Account';

  return (
    <section aria-labelledby="acc-title" className="space-y-3">
      <h2 id="acc-title" className="text-xl font-bold tracking-tight">Accounts</h2>
      {overview.loading && !o ? <Skeleton className="h-64 rounded-3xl" /> : null}
      {overview.error ? <ErrorState error={overview.error} onRetry={overview.reload} /> : null}
      {o ? (
        <Card as="div" className="space-y-4">
          <div className="flex items-end justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-medium text-muted">Net worth</p>
              <BigMoney value={Math.round(o.netWorth)} className="text-4xl" />
              {o.netWorthChange30d !== null ? (
                <p className={`inline-flex items-center gap-1 text-sm font-semibold ${o.netWorthChange30d >= 0 ? 'text-positive' : 'text-caution'}`}>
                  <Icon name={o.netWorthChange30d >= 0 ? 'trending-up' : 'trending-down'} size={14} />
                  {o.netWorthChange30d >= 0 ? '+' : '−'}{money(Math.abs(o.netWorthChange30d))} <span className="font-normal text-muted">30 days</span>
                </p>
              ) : null}
            </div>
            <Sparkline values={o.netWorthHistory.map((h) => h.value)} width={96} height={36} label="Net worth by month" />
          </div>

          <div className="divide-y divide-border border-t border-border">
            {o.groups.map((g) => {
              const open = openGroups[g.group] === true;
              const panelId = `acc-group-${g.group}`;
              return (
                <div key={g.group}>
                  <button type="button" onClick={() => toggleGroup(g.group)} aria-expanded={open} aria-controls={panelId}
                    className="flex min-h-14 w-full items-center gap-3 py-2 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold">{g.label}</span>
                      <span className="block text-sm text-muted">{g.accounts.length} {g.accounts.length === 1 ? 'account' : 'accounts'}</span>
                    </span>
                    <span className="money shrink-0 text-base font-bold">{g.group === 'debt' ? '−' : ''}{money(Math.round(g.total))}</span>
                    <Icon name="chevron-right" size={18} className={`shrink-0 text-muted transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
                  </button>
                  {open ? (
                    <ul id={panelId} className="divide-y divide-border pb-2 pl-2">
                      {g.accounts.map((v) => (
                        <ListRow key={v.account.id} icon={ACCOUNT_ICONS[v.account.type]} title={v.account.name} sub={sublabel(v)}
                          right={`${v.group === 'debt' ? '−' : ''}${money(Math.round(v.balance))}`} rightSub={v.isEstimate ? 'est.' : undefined}
                          onClick={() => navigate(`/accounts/${v.account.id}`)} />
                      ))}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>

          {o.missing.map((m) => (
            <button key={m.type} type="button" onClick={() => setExplain(m)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-dashed border-border-strong px-4 py-3 text-left">
              <Icon name="plus" size={18} className="shrink-0" />
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{m.label}</span><span className="block text-xs text-muted">{m.note}</span></span>
            </button>
          ))}

          {o.plannedMoves.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Planned moves</p>
              <ul className="divide-y divide-border">
                {o.plannedMoves.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 py-2">
                    <button type="button" onClick={() => setDoing(m)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sunken"><Icon name="arrow-right" size={20} /></span>
                      <span className="min-w-0 flex-1"><span className="block truncate text-base font-semibold">{nameOf(m.fromAccountId)} → {nameOf(m.toAccountId)}</span><span className="block text-sm text-muted">{shortDate(m.date)}</span></span>
                      <span className="money shrink-0 text-base font-bold">{money(m.amount)}</span>
                    </button>
                    <button type="button" onClick={() => void markDone(m)} className="min-h-11 shrink-0 rounded-pill bg-brand px-4 text-sm font-semibold text-on-brand">Done</button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
      ) : null}

      {explain ? (
        <Sheet title={explain.label} onClose={() => setExplain(null)}>
          <p className="text-base">{MISSING_EXPLAINERS[explain.type] ?? explain.note}</p>
          <p className="mt-3 text-sm text-muted">{explain.note}. Education, not advice.</p>
        </Sheet>
      ) : null}
      {doing && accountsList.data ? <MoveSheet userId={userId} accounts={accountsList.data} move={doing} onClose={() => setDoing(null)} onChanged={() => { overview.reload(); accountsList.reload(); }} /> : null}
    </section>
  );
}

