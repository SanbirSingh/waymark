import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Account, AccountType, NudgeStyle, RiskComfort } from '@shared/types';
import { ACCOUNT_ICONS, ACCOUNT_LABELS, ALL_ACCOUNT_TYPES } from '../lib/accounts';
import { ONBOARDING_QUESTIONS } from '@shared/onboarding';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { useCurrentUser, useRequiredUserId } from '../hooks/useCurrentUser';
import { useTheme } from '../hooks/useTheme';
import type { ThemeChoice } from '../hooks/useTheme';
import { lifeStageLabel, money, parseMoney, shortDate } from '../lib/format';
import { Block, Button, Chip, MoneyInput, Pill, Skeleton } from '../components/ui';
import { Avatar, ListRow, Segmented } from '../components/visual';
import { Sheet } from '../components/Sheet';
import { MoveSheet } from '../components/MoveSheet';
import { DEBT_ACCOUNT_TYPES } from '../components/CategoryPicker';
import { ErrorState } from '../components/States';
import { Icon } from '../components/icons';
import type { IconName } from '../components/icons';
import { useFramed } from '../components/PhoneFrame';
import { useToast } from '../components/Toast';

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'Auto' },
];
const TONES: { value: NudgeStyle; label: string }[] = [{ value: 'gentle', label: 'Gentle' }, { value: 'direct', label: 'Direct' }];
const RISKS: { value: RiskComfort; label: string }[] = [{ value: 'safety_first', label: 'Safe' }, { value: 'balanced', label: 'Balanced' }, { value: 'growth', label: 'Grow' }];

const STALE_DAYS = 30;

function provinceName(code: string): string {
  const q = ONBOARDING_QUESTIONS.find((x) => x.input === 'single' && x.field === 'province');
  if (q && q.input === 'single' && q.field === 'province') return q.choices.find((c) => c.value === code)?.label ?? code;
  return code;
}

function daysSince(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

interface AccountSheetProps {
  userId: string;
  account: Account | null;     // null = add a new one
  onClose: () => void;
  onSaved: () => void;
}

function AccountSheet({ userId, account, onClose, onSaved }: AccountSheetProps): ReactNode {
  const toast = useToast();
  const [type, setType] = useState<AccountType>(account?.type ?? 'savings');
  const [balance, setBalance] = useState<string>(account ? String(account.balance) : '');
  const [rate, setRate] = useState<string>(account?.interestRate != null ? String(account.interestRate) : '');
  const [busy, setBusy] = useState<boolean>(false);
  const isDebt = DEBT_ACCOUNT_TYPES.includes(type);
  const bal = parseMoney(balance);
  const rateNum = rate.trim() === '' ? null : parseMoney(rate);

  const save = async (): Promise<void> => {
    if (bal === null) return;
    setBusy(true);
    try {
      if (account) await api.updateAccount(userId, account.id, { balance: bal, interestRate: isDebt ? rateNum : undefined });
      else await api.createAccount(userId, { type, balance: bal, interestRate: isDebt ? rateNum : null });
      toast.show({ message: account ? 'Balance updated.' : 'Account added.' });
      onSaved();
      onClose();
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  return (
    <Sheet title={account ? account.name : 'Add account'} onClose={onClose}>
      <div className="space-y-4">
        {account ? null : (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Account type">
            {ALL_ACCOUNT_TYPES.map((t) => <Chip key={t} selected={type === t} onClick={() => setType(t)}>{ACCOUNT_LABELS[t]}</Chip>)}
          </div>
        )}
        <MoneyInput id="acc-balance" label={isDebt ? 'Amount owed' : 'Balance'} value={balance} onChange={setBalance} large autoFocus />
        {isDebt ? (
          <div>
            <label htmlFor="acc-rate" className="mb-1 block text-sm font-semibold text-muted">Interest rate (optional)</label>
            <div className="flex items-center gap-1 rounded-2xl border border-border-strong bg-card px-4">
              <input id="acc-rate" inputMode="decimal" placeholder="19.99" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} className="money min-h-12 w-full bg-transparent text-lg outline-none" />
              <span className="text-muted" aria-hidden="true">%</span>
            </div>
          </div>
        ) : null}
        <Button full disabled={bal === null || busy} onClick={() => void save()}>{busy ? '…' : 'Save'}</Button>
      </div>
    </Sheet>
  );
}

function GoalSheet({ userId, current, onClose, onSaved }: { userId: string; current: string; onClose: () => void; onSaved: () => void }): ReactNode {
  const toast = useToast();
  const [text, setText] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const save = async (): Promise<void> => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const r = await api.setGoal(userId, { text: text.trim() });
      toast.show({ message: r.message });
      if (r.goal) { onSaved(); onClose(); }
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Your goal" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-4">
        {current ? <p className="text-sm text-muted">Now: {current}</p> : null}
        <div>
          <label htmlFor="goal-text" className="mb-1 block text-sm font-semibold text-muted">What do you want to do?</label>
          <input id="goal-text" className="min-h-12 w-full rounded-2xl border border-border-strong bg-card px-4 text-base" placeholder="Save $3,000 by June" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoFocus />
        </div>
        <Button type="submit" full disabled={busy || !text.trim()}>{busy ? '…' : 'Save goal'}</Button>
      </form>
    </Sheet>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }): ReactNode {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`relative h-8 w-14 shrink-0 rounded-pill ${checked ? 'bg-brand' : 'bg-border'}`}>
      <span className={`absolute top-1 size-6 rounded-pill bg-card shadow-soft transition-all ${checked ? 'left-7' : 'left-1'}`} />
    </button>
  );
}

export function Me(): ReactNode {
  const userId = useRequiredUserId();
  const { setUserId } = useCurrentUser();
  const navigate = useNavigate();
  const toast = useToast();
  const framed = useFramed();
  const { theme, setTheme } = useTheme();
  const profile = useApi(() => api.getProfile(userId), [userId]);
  const users = useApi(() => api.listUsers(), []);
  const accounts = useApi(() => api.listAccounts(userId), [userId]);
  const [editing, setEditing] = useState<Account | null>(null);
  const [adding, setAdding] = useState<boolean>(false);
  const [goalOpen, setGoalOpen] = useState<boolean>(false);
  const [moveOpen, setMoveOpen] = useState<boolean>(false);
  const [takeHome, setTakeHome] = useState<string | null>(null);
  const [essentials, setEssentials] = useState<string | null>(null);

  const p = profile.data;
  const stage = users.data?.find((u) => u.id === userId)?.lifeStage;
  const oldest = accounts.data && accounts.data.length > 0 ? Math.max(...accounts.data.map((a) => daysSince(a.updatedAt))) : 0;
  const lastUpdated = accounts.data && accounts.data.length > 0 ? accounts.data.map((a) => a.updatedAt).sort().at(-1) : undefined;

  const patch = async (req: Parameters<typeof api.updateProfile>[1]): Promise<void> => {
    try { profile.setData(await api.updateProfile(userId, req)); toast.show({ message: 'Saved.' }); }
    catch (e) { toast.show({ message: toApiError(e).message }); }
  };
  const saveNumber = (field: 'monthlyTakeHome' | 'monthlyEssentials', value: string | null): void => {
    if (value === null || !p) return;
    const n = parseMoney(value);
    if (n !== null && n !== p[field]) void patch({ [field]: n });
  };

  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">Me</h1>

      <Block aria-label="Profile">
        {profile.loading && !p ? <Skeleton className="h-16 w-full" /> : null}
        {profile.error ? <ErrorState error={profile.error} onRetry={profile.reload} /> : null}
        {p ? (
          <div className="flex items-center gap-4">
            <Avatar name={p.displayName} size="size-16" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="truncate text-2xl font-bold tracking-tight">{p.displayName}</p>
              <p className="text-sm text-muted">{p.age} · {provinceName(p.province)}</p>
              {stage ? <Pill tone="muted">{lifeStageLabel(stage)}</Pill> : null}
            </div>
          </div>
        ) : null}
      </Block>

      <Block aria-labelledby="acc-title">
        <div className="flex items-center justify-between">
          <h2 id="acc-title" className="text-xl font-bold tracking-tight">Accounts</h2>
          <button type="button" onClick={() => setAdding(true)} className="flex min-h-11 items-center gap-1 rounded-pill bg-sunken px-4 text-sm font-semibold"><Icon name="plus" size={16} />Add</button>
        </div>
        {accounts.loading && !accounts.data ? <Skeleton className="h-24 w-full" /> : null}
        {accounts.error ? <ErrorState error={accounts.error} onRetry={accounts.reload} /> : null}
        {accounts.data && oldest > STALE_DAYS ? (
          <button type="button" onClick={() => setEditing(accounts.data?.[0] ?? null)} className="flex min-h-12 w-full items-center gap-2 rounded-2xl bg-sunken px-4 text-left text-sm font-semibold text-caution">
            <Icon name="clock" size={18} />Update your balances
          </button>
        ) : null}
        {accounts.data ? (
          <ul className="divide-y divide-border">
            {accounts.data.map((a) => (
              <ListRow key={a.id} icon={ACCOUNT_ICONS[a.type]} title={a.name}
                sub={DEBT_ACCOUNT_TYPES.includes(a.type) && a.interestRate !== null ? `${a.interestRate}% interest` : ACCOUNT_LABELS[a.type]}
                right={money(a.balance)} onClick={() => setEditing(a)} />
            ))}
          </ul>
        ) : null}
        {accounts.data && accounts.data.length > 1 ? <Button variant="secondary" full icon="arrow-right" onClick={() => setMoveOpen(true)}>Move money</Button> : null}
        {lastUpdated ? <p className="text-xs text-muted">Last updated {shortDate(lastUpdated.slice(0, 10))}</p> : null}
      </Block>

      <Block aria-labelledby="goal-title">
        <h2 id="goal-title" className="text-xl font-bold tracking-tight">Goal</h2>
        <p className="text-base">{p?.goalText ? p.goalText : <span className="text-muted">No goal yet.</span>}</p>
        <Button variant="secondary" onClick={() => setGoalOpen(true)}>Change</Button>
      </Block>

      {p ? (
        <Block aria-labelledby="pref-title">
          <h2 id="pref-title" className="text-xl font-bold tracking-tight">Preferences</h2>
          <div className="space-y-1.5"><p className="text-sm font-semibold text-muted">Tone</p><Segmented label="Tone" value={p.nudgeStyle} onChange={(v) => void patch({ nudgeStyle: v })} options={TONES} /></div>
          <div className="space-y-1.5"><p className="text-sm font-semibold text-muted">Risk comfort</p><Segmented label="Risk comfort" value={p.riskComfort} onChange={(v) => void patch({ riskComfort: v })} options={RISKS} /></div>
          <div className="flex min-h-12 items-center justify-between gap-3">
            <span className="text-base font-semibold">Compare with people like me</span>
            <Toggle checked={p.peerComparisonOptIn} onChange={(v) => void patch({ peerComparisonOptIn: v })} label="Compare with people like me" />
          </div>
          <div onBlur={() => saveNumber('monthlyTakeHome', takeHome)}><MoneyInput id="pref-takehome" label="Monthly take-home" value={takeHome ?? String(p.monthlyTakeHome)} onChange={setTakeHome} suffix="/ month" /></div>
          <div onBlur={() => saveNumber('monthlyEssentials', essentials)}><MoneyInput id="pref-essentials" label="Monthly essentials" value={essentials ?? String(p.monthlyEssentials)} onChange={setEssentials} suffix="/ month" /></div>
        </Block>
      ) : null}

      {framed ? null : (
        <Block aria-labelledby="theme-title">
          <h2 id="theme-title" className="text-xl font-bold tracking-tight">Appearance</h2>
          <Segmented label="Appearance" value={theme} onChange={setTheme} options={THEMES} />
        </Block>
      )}

      <p className="px-2 text-center text-xs text-muted">About the numbers: Canadian data from Statistics Canada and the Bank of Canada.</p>
      {framed ? null : <Button variant="secondary" full onClick={() => { setUserId(null); navigate('/welcome'); }}>Switch demo person</Button>}

      {moveOpen && accounts.data ? <MoveSheet userId={userId} accounts={accounts.data} onClose={() => setMoveOpen(false)} onChanged={accounts.reload} /> : null}
      {goalOpen ? <GoalSheet userId={userId} current={p?.goalText ?? ''} onClose={() => setGoalOpen(false)} onSaved={profile.reload} /> : null}
      {editing ? <AccountSheet userId={userId} account={editing} onClose={() => setEditing(null)} onSaved={accounts.reload} /> : null}
      {adding ? <AccountSheet userId={userId} account={null} onClose={() => setAdding(false)} onSaved={accounts.reload} /> : null}
    </div>
  );
}
