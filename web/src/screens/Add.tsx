import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { CreateTransactionRequest, ParseEntryResponse, QuickAddButton } from '@shared/api';
import type { Transaction, TxSource } from '@shared/types';
import type { TxCategory } from '@shared/categories';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { categoryLabel, localIsoNow, money, parseMoney, shortDate, signedMoney, timeIfToday, todayIso } from '../lib/format';
import { Button, Card, Chip, MoneyInput, SectionTitle, Skeleton, inputClass } from '../components/ui';
import { ListRow } from '../components/visual';
import { AccountPicker, CategoryPicker, debtAccounts } from '../components/CategoryPicker';
import { ManualEntrySheet } from '../components/ManualEntrySheet';
import { RecategorizeSheet } from '../components/RecategorizeSheet';
import { EmptyState, ErrorState } from '../components/States';
import { Icon, categoryIcon } from '../components/icons';
import { useToast } from '../components/Toast';
import { useSpeechInput } from '../hooks/useSpeechInput';


interface Draft { amount: string; merchant: string; category: TxCategory; direction: 'in' | 'out'; date: string; note: string | null; accountId: string | null }

function toDraft(r: ParseEntryResponse): Draft {
  return { amount: r.draft.amount ? String(r.draft.amount) : '', merchant: r.draft.merchant, category: r.draft.category, direction: r.draft.direction, date: r.draft.date, note: r.draft.note, accountId: r.draft.accountId };
}

interface ConfirmProps {
  userId: string;
  parsed: ParseEntryResponse;
  draft: Draft;
  setDraft: (d: Draft) => void;
  busy: boolean;
  onSave: () => void;
  onCancel: () => void;
}

function ConfirmCard({ userId, parsed, draft, setDraft, busy, onSave, onCancel }: ConfirmProps): ReactNode {
  const accounts = useApi(() => api.listAccounts(userId), [userId]);
  const [picking, setPicking] = useState<boolean>(false);
  const amount = parseMoney(draft.amount);
  const debts = debtAccounts(accounts.data);
  const needsLoan = draft.category === 'loan_payment' && debts.length > 1;
  return (
    <Card className="space-y-4" aria-label="Confirm entry">
      <h2 className="text-xl font-bold tracking-tight">Confirm</h2>
      {parsed.question ? (
        <div className="space-y-2">
          <p className="text-base font-semibold">{parsed.question}</p>
          <div className="flex flex-wrap gap-2">{parsed.options.map((c) => <Chip key={c} selected={draft.category === c} onClick={() => setDraft({ ...draft, category: c })}>{categoryLabel(c)}</Chip>)}</div>
        </div>
      ) : null}
      <MoneyInput id="draft-amount" label="Amount" value={draft.amount} onChange={(v) => setDraft({ ...draft, amount: v })} large />
      <div>
        <label htmlFor="draft-merchant" className="mb-1 block text-sm font-semibold text-muted">Where or what</label>
        <input id="draft-merchant" className={inputClass} value={draft.merchant} onChange={(e) => setDraft({ ...draft, merchant: e.target.value })} />
      </div>
      <div className="space-y-2">
        <button type="button" onClick={() => setPicking((v) => !v)} aria-expanded={picking} className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-sunken px-3 text-left">
          <span className="flex size-10 items-center justify-center rounded-pill bg-card"><Icon name={categoryIcon(draft.category)} size={20} /></span>
          <span className="flex-1 text-base font-semibold">{categoryLabel(draft.category)}</span>
          <span className="text-sm font-semibold underline underline-offset-4">{picking ? 'Done' : 'Change'}</span>
        </button>
        {picking ? <CategoryPicker value={draft.category} direction={draft.direction} onChange={(c) => { setDraft({ ...draft, category: c }); }} /> : null}
      </div>
      {needsLoan ? <AccountPicker accounts={debts} value={draft.accountId} onChange={(id) => setDraft({ ...draft, accountId: id })} /> : null}
      <div>
        <label htmlFor="draft-date" className="mb-1 block text-sm font-semibold text-muted">Date</label>
        <input id="draft-date" type="date" className={inputClass} value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" disabled={busy || amount === null || amount <= 0 || !draft.merchant.trim() || (needsLoan && !draft.accountId)} onClick={onSave}>Save</Button>
        <Button variant="secondary" className="flex-1" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  );
}

function QuickGrid({ buttons, onTap }: { buttons: QuickAddButton[]; onTap: (b: QuickAddButton) => void }): ReactNode {
  return (
    <ul className="grid grid-cols-4 gap-x-2 gap-y-4">
      {buttons.map((b) => (
        <li key={b.id}>
          <button type="button" onClick={() => onTap(b)} className="flex w-full flex-col items-center gap-1.5">
            <span className="flex size-16 items-center justify-center rounded-pill bg-card shadow-soft"><Icon name={categoryIcon(b.category)} size={24} /></span>
            <span className="w-full truncate text-center text-sm font-semibold">{b.label}</span>
            <span className="money text-xs text-muted">{money(b.amount)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Add(): ReactNode {
  const userId = useRequiredUserId();
  const toast = useToast();
  const [at] = useState<string>(localIsoNow);
  const quick = useApi(() => api.getQuickAdd(userId, at), [userId, at]);
  const recent = useApi(() => api.listTransactions(userId, 12), [userId]);
  const [text, setText] = useState<string>('');
  const [parsed, setParsed] = useState<ParseEntryResponse | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [origin, setOrigin] = useState<TxSource>('manual');
  const [busy, setBusy] = useState<boolean>(false);
  const [manualOpen, setManualOpen] = useState<boolean>(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const mounted = useRef<boolean>(true);
  const reloadRecent = recent.reload;

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const showParsed = (r: ParseEntryResponse, source: TxSource): void => { setParsed(r); setDraft(toDraft(r)); setOrigin(source); };

  const parse = async (value: string, source: TxSource): Promise<void> => {
    if (!value.trim()) return;
    setBusy(true);
    try { showParsed(await api.parseEntry(userId, { text: value.trim() }), source); }
    catch { toast.show({ message: 'Couldn’t read that. Try “coffee 5” or tap a button.' }); }
    finally { setBusy(false); }
  };

  const onSubmit = (e: FormEvent): void => { e.preventDefault(); void parse(text, 'manual'); };

  const speech = useSpeechInput({
    onFinal: (heard) => { setText(heard); void parse(heard, 'voice'); },
    onError: (message) => toast.show({ message }),
  });

  const onFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setBusy(true);
    try { showParsed(await api.uploadReceipt(userId, file), 'photo'); }
    catch (e) { toast.show({ message: toApiError(e).message }); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  const undoable = (t: Transaction, message: string): void => {
    toast.show({
      message, actionLabel: 'Undo', durationMs: 5000,
      onAction: () => { void api.deleteTransaction(userId, t.id).then(() => { if (mounted.current) reloadRecent(); }, (e: unknown) => toast.show({ message: toApiError(e).message })); },
    });
  };

  const save = async (): Promise<void> => {
    if (!draft || !parsed) return;
    const amount = parseMoney(draft.amount);
    if (amount === null) return;
    const req: CreateTransactionRequest = {
      date: draft.date, amount, direction: draft.direction, merchant: draft.merchant.trim(), category: draft.category,
      accountId: draft.category === 'loan_payment' ? draft.accountId : null, time: timeIfToday(draft.date), source: origin, note: draft.note,
      learnCategory: draft.category !== parsed.draft.category ? true : undefined,
    };
    setBusy(true);
    try {
      const t = await api.createTransaction(userId, req);
      undoable(t, `${draft.direction === 'in' ? 'Received' : 'Spent'} ${money(amount)}, ${categoryLabel(draft.category)}.`);
      setParsed(null); setDraft(null); setText('');
      reloadRecent();
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setBusy(false); }
  };

  // One-tap quick add: saved immediately; Undo deletes the entry.
  const quickAdd = async (b: QuickAddButton): Promise<void> => {
    const req: CreateTransactionRequest = { date: todayIso(), amount: b.amount, direction: 'out', merchant: b.merchant, category: b.category, accountId: null, time: timeIfToday(todayIso()), source: 'quick_add', note: null };
    try {
      const created = await api.createTransaction(userId, req);
      reloadRecent();
      undoable(created, `Spent ${money(b.amount)}, ${categoryLabel(b.category)}.`);
    } catch (e) { toast.show({ message: toApiError(e).message }); }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-bold tracking-tight">Add</h1>

      <div className="flex gap-2" role="group" aria-label="How to add">
        <Chip selected className="flex-[1.5] justify-center whitespace-nowrap px-3" onClick={() => textRef.current?.focus()}><Icon name="mic" size={16} />Type or say it</Chip>
        <Chip className="flex-1 justify-center whitespace-nowrap px-3" onClick={() => setManualOpen(true)}><Icon name="pencil" size={16} />Manual</Chip>
        <Chip className="flex-1 justify-center whitespace-nowrap px-3" onClick={() => fileRef.current?.click()}><Icon name="camera" size={16} />Photo</Chip>
      </div>

      <section className="space-y-5" aria-label="Quick add">
        {quick.loading ? <div className="grid grid-cols-4 gap-3">{[0, 1, 2, 3].map((n) => <Skeleton key={n} className="h-24 rounded-3xl" />)}</div> : null}
        {quick.error ? <ErrorState error={quick.error} onRetry={quick.reload} /> : null}
        {quick.data && quick.data.length > 0 ? (
          <div className="space-y-3">
            <SectionTitle>Frequent</SectionTitle>
            {/* Server order already puts what you usually buy at this time of day first. */}
            <QuickGrid buttons={quick.data} onTap={(b) => void quickAdd(b)} />
          </div>
        ) : null}
      </section>

      <Card as="div" className="space-y-3">
        <form onSubmit={onSubmit} className="flex items-center gap-2">
          <label htmlFor="entry-text" className="sr-only">Describe the expense</label>
          <input ref={textRef} id="entry-text" className={inputClass}
            placeholder={speech.listening ? 'Listening…' : 'Spent 40 on a haircut'}
            value={speech.listening ? speech.interim : text} readOnly={speech.listening}
            onChange={(e) => setText(e.target.value)} autoComplete="off" />
          {speech.availability !== 'unsupported' ? (
            <button type="button" onClick={speech.toggle} aria-label={speech.listening ? 'Stop listening' : 'Speak your expense'} aria-pressed={speech.listening}
              className={`flex size-12 shrink-0 items-center justify-center rounded-pill ${speech.listening ? 'bg-brand text-on-brand animate-pulse motion-reduce:animate-none' : 'bg-sunken text-ink'}`}>
              <Icon name="mic" />
            </button>
          ) : null}
        </form>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void onFile(e.target.files?.[0])} />
        <Button full disabled={busy || !text.trim()} onClick={() => void parse(text, 'manual')}>{busy ? '…' : 'Read'}</Button>
      </Card>
      {parsed && draft ? <ConfirmCard userId={userId} parsed={parsed} draft={draft} setDraft={setDraft} busy={busy} onSave={() => void save()} onCancel={() => { setParsed(null); setDraft(null); }} /> : null}

      <section className="space-y-3" aria-label="Recent">
        <SectionTitle>Recent</SectionTitle>
        {recent.loading && !recent.data ? <div className="space-y-2">{[0, 1, 2].map((n) => <Skeleton key={n} className="h-14 rounded-2xl" />)}</div> : null}
        {recent.error ? <ErrorState error={recent.error} onRetry={recent.reload} /> : null}
        {recent.data && recent.data.length === 0 ? <EmptyState icon="plus" title="Nothing logged yet." actionLabel="Add manually" onAction={() => setManualOpen(true)} /> : null}
        {recent.data && recent.data.length > 0 ? (
          <Card as="div" className="py-2">
            <ul className="divide-y divide-border">
              {recent.data.map((t) => (
                <ListRow key={t.id} icon={categoryIcon(t.category)} title={t.merchant} sub={`${categoryLabel(t.category)} · ${shortDate(t.date)}`}
                  right={signedMoney(t.amount, t.direction)} rightSub={t.direction === 'in' ? 'Received' : undefined} rightTone={t.direction === 'in' ? 'positive' : undefined}
                  onClick={() => setEditing(t)} />
              ))}
            </ul>
          </Card>
        ) : null}
      </section>

      {manualOpen ? <ManualEntrySheet userId={userId} onClose={() => setManualOpen(false)} onSaved={(t) => { undoable(t, `${t.direction === 'in' ? 'Received' : 'Spent'} ${money(t.amount)}, ${categoryLabel(t.category)}.`); reloadRecent(); }} /> : null}
      {editing ? <RecategorizeSheet userId={userId} tx={editing} onClose={() => setEditing(null)} onSaved={(t) => { toast.show({ message: `Moved to ${categoryLabel(t.category)}.` }); reloadRecent(); }} /> : null}
    </div>
  );
}
