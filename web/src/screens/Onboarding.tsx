import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { OnboardingAnswers } from '@shared/api';
import type { AccountType, Struggle } from '@shared/types';
import { ONBOARDING_QUESTIONS, ONBOARDING_STEPS } from '@shared/onboarding';
import type { OnboardingQuestion } from '@shared/onboarding';
import { api } from '../api/client';
import type { ApiError } from '../api/client';
import { toApiError } from '../hooks/useApi';
import { useCurrentUser } from '../hooks/useCurrentUser';
import { parseMoney } from '../lib/format';
import { Button, MoneyInput, inputClass } from '../components/ui';
import { Icon } from '../components/icons';
import { ErrorState } from '../components/States';

interface BalanceEntry { amount: string; rate: string }
interface Draft {
  scalars: Record<string, string>;
  struggles: Struggle[];
  balances: Partial<Record<AccountType, BalanceEntry>>;
  peer: boolean | null;
}

const DEBT_TYPES: readonly AccountType[] = ['credit_card', 'student_loan', 'car_loan', 'line_of_credit', 'mortgage'];

function num(s: string | undefined, fallback: number): number {
  if (!s) return fallback;
  const n = parseMoney(s);
  return n === null ? fallback : n;
}

/** Turns the draft into the API payload. Choices are matched against each question's own list, so no casts are needed. */
function buildAnswers(d: Draft): OnboardingAnswers {
  const a: OnboardingAnswers = {
    displayName: d.scalars.displayName?.trim() || 'Friend', age: num(d.scalars.age, 30), province: 'ON', housing: 'rent', dependents: num(d.scalars.dependents, 0),
    monthlyTakeHome: num(d.scalars.monthlyTakeHome, 0), payPattern: 'monthly', monthlyEssentials: num(d.scalars.monthlyEssentials, 0), balances: [],
    goalKind: null, goalText: d.scalars.goalText?.trim() ?? '', struggles: d.struggles, riskComfort: 'balanced', nudgeStyle: 'gentle', peerComparisonOptIn: d.peer === true,
  };
  for (const q of ONBOARDING_QUESTIONS) {
    if (q.input !== 'single') continue;
    const chosen = d.scalars[q.field];
    switch (q.field) {
      case 'province': { const c = q.choices.find((x) => x.value === chosen); if (c) a.province = c.value; break; }
      case 'housing': { const c = q.choices.find((x) => x.value === chosen); if (c) a.housing = c.value; break; }
      case 'payPattern': { const c = q.choices.find((x) => x.value === chosen); if (c) a.payPattern = c.value; break; }
      case 'goalKind': { const c = q.choices.find((x) => x.value === chosen); if (c) a.goalKind = c.value; break; }
      case 'riskComfort': { const c = q.choices.find((x) => x.value === chosen); if (c) a.riskComfort = c.value; break; }
      case 'nudgeStyle': { const c = q.choices.find((x) => x.value === chosen); if (c) a.nudgeStyle = c.value; break; }
    }
  }
  const bq = ONBOARDING_QUESTIONS.find((q) => q.input === 'balances');
  if (bq && bq.input === 'balances') {
    for (const acc of bq.accounts) {
      const entry = d.balances[acc.value];
      const amount = entry ? parseMoney(entry.amount) : null;
      if (entry && amount !== null) a.balances.push({ type: acc.value, balance: amount, interestRate: DEBT_TYPES.includes(acc.value) ? parseMoney(entry.rate) : null });
    }
  }
  return a;
}

/** Why Continue is disabled, shown under the field. Empty required fields get a soft nudge; typed values get the exact problem. */
function blockReason(q: OnboardingQuestion, d: Draft): { text: string; invalid: boolean } | null {
  if (q.input === 'number') {
    const raw = d.scalars[q.field] ?? '';
    const n = parseMoney(raw);
    if (raw.trim() === '') return { text: 'Enter a number to continue.', invalid: false };
    if (n === null) return { text: 'Enter a number.', invalid: true };
    if (n < q.min) return { text: q.field === 'age' ? `Must be ${q.min} or older` : `Must be at least ${q.prefix === '$' ? `$${q.min.toLocaleString('en-CA')}` : q.min}`, invalid: true };
    if (n > q.max) return { text: `Must be ${q.prefix === '$' ? `$${q.max.toLocaleString('en-CA')}` : q.max} or less`, invalid: true };
  }
  if (q.input === 'text' && !q.optional && (d.scalars[q.field] ?? '').trim() === '') return { text: 'Add an answer to continue.', invalid: false };
  return null;
}

function isAnswered(q: OnboardingQuestion, d: Draft): boolean {
  switch (q.input) {
    case 'text': return q.optional === true || (d.scalars[q.field] ?? '').trim().length > 0;
    case 'number': { const n = parseMoney(d.scalars[q.field] ?? ''); return n !== null && n >= q.min && n <= q.max; }
    case 'single': return q.optional === true || Boolean(d.scalars[q.field]);
    case 'multi': case 'balances': return true;
    case 'toggle': return d.peer !== null;
  }
}

export function Onboarding(): ReactNode {
  const navigate = useNavigate();
  const { setUserId } = useCurrentUser();
  const [i, setI] = useState<number>(0);
  const [draft, setDraft] = useState<Draft>({ scalars: {}, struggles: [], balances: {}, peer: null });
  const [whyOpen, setWhyOpen] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<ApiError | null>(null);

  const total = ONBOARDING_QUESTIONS.length;
  const q = ONBOARDING_QUESTIONS[i];
  if (!q) return null;
  const stepIdx = ONBOARDING_STEPS.findIndex((s) => s.id === q.step);
  const step = ONBOARDING_STEPS[stepIdx];
  const last = i === total - 1;

  const set = (field: string, v: string): void => setDraft((d) => ({ ...d, scalars: { ...d.scalars, [field]: v } }));

  const finish = async (d: Draft): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const res = await api.submitOnboarding(buildAnswers(d));
      setUserId(res.userId);
      navigate('/understanding', { replace: true });
    } catch (e) { setError(toApiError(e)); } finally { setBusy(false); }
  };

  const reason = isAnswered(q, draft) ? null : blockReason(q, draft);
  const next = (d: Draft = draft): void => { if (last) void finish(d); else { setWhyOpen(false); setI((n) => n + 1); } };
  const back = (): void => { if (i === 0) navigate('/welcome'); else { setWhyOpen(false); setI((n) => n - 1); } };

  return (
    <div className="flex min-h-96 flex-col gap-4 pt-2">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <button type="button" onClick={back} className="-ml-2 flex min-h-11 items-center gap-1 rounded-pill px-2 text-sm font-semibold text-muted" aria-label="Back"><Icon name="chevron-left" />Back</button>
          {q.optional ? <button type="button" onClick={() => next()} className="min-h-11 rounded-md px-3 text-sm font-semibold text-ink">Skip</button> : null}
        </div>
        <div role="progressbar" aria-label="Onboarding progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={i + 1} className="h-1.5 rounded-pill bg-border">
          <div className="h-full rounded-pill bg-brand" style={{ width: `${((i + 1) / total) * 100}%`, transition: 'width 300ms var(--ease-calm)' }} />
        </div>
        <p className="text-xs text-muted">{step?.title} · {stepIdx + 1} of {ONBOARDING_STEPS.length}</p>
      </div>

      <div key={q.id} className="animate-rise space-y-3">
        <div className="flex items-start justify-between gap-3">
          <h1 className="text-3xl font-bold leading-tight tracking-tight">{q.prompt}</h1>
          <button type="button" onClick={() => setWhyOpen((v) => !v)} aria-expanded={whyOpen} aria-label="Why we ask" className="flex size-11 shrink-0 items-center justify-center rounded-pill text-muted">
            <Icon name="info" />
          </button>
        </div>
        {whyOpen ? <p className="text-sm text-muted" role="note">{q.why}</p> : null}

        <form onSubmit={(e) => { e.preventDefault(); if (isAnswered(q, draft) && !busy) next(); }} noValidate>
          <QuestionInput q={q} draft={draft} set={set} setDraft={setDraft} invalid={reason?.invalid === true} onPick={(v) => {
            const nd: Draft = { ...draft, scalars: { ...draft.scalars, [q.field]: v } };
            setDraft(nd); window.setTimeout(() => next(nd), 150);
          }} />
          {q.input === 'text' || q.input === 'number' ? <button type="submit" className="sr-only" tabIndex={-1}>Continue</button> : null}
        </form>
        {reason ? (
          <p role={reason.invalid ? 'alert' : 'status'} className={`flex items-center gap-1.5 text-sm font-medium ${reason.invalid ? 'text-negative' : 'text-muted'}`}>
            {reason.invalid ? <Icon name="alert" size={16} /> : null}{reason.text}
          </p>
        ) : null}
      </div>

      {error ? <ErrorState error={error} onRetry={() => void finish(draft)} /> : null}

      <div className="sticky bottom-0 mt-auto bg-surface py-3">
        <Button full className="min-h-14 text-lg" disabled={!isAnswered(q, draft) || busy} onClick={() => next()}>
          {busy ? '…' : last ? 'Finish' : 'Continue'}
        </Button>
      </div>
    </div>
  );
}

interface QuestionInputProps {
  q: OnboardingQuestion;
  draft: Draft;
  set: (field: string, v: string) => void;
  setDraft: (fn: (d: Draft) => Draft) => void;
  onPick: (v: string) => void;
  invalid: boolean;
}

function OptionRow({ selected, label, hint, onClick }: { selected: boolean; label: string; hint?: string; onClick: () => void }): ReactNode {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}
      className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left shadow-soft ${selected ? 'bg-card ring-2 ring-ink' : 'bg-card'}`}>
      <span><span className="block text-base font-semibold">{label}</span>{hint ? <span className="block text-sm text-muted">{hint}</span> : null}</span>
      {selected ? <Icon name="check" className="text-ink" /> : null}
    </button>
  );
}

function QuestionInput({ q, draft, set, setDraft, onPick, invalid }: QuestionInputProps): ReactNode {
  switch (q.input) {
    case 'text':
      return (
        <div>
          <label htmlFor={q.id} className="sr-only">{q.prompt}</label>
          <input id={q.id} className={`${inputClass} min-h-14 text-lg`} placeholder={q.placeholder} value={draft.scalars[q.field] ?? ''} onChange={(e) => set(q.field, e.target.value)} autoFocus autoComplete="off" />
        </div>
      );
    case 'number': {
      const value = draft.scalars[q.field] ?? '';
      if (q.prefix === '$') return <MoneyInput id={q.id} label={q.prompt} hideLabel large value={value} onChange={(v) => set(q.field, v)} autoFocus suffix={q.suffix} invalid={invalid} />;
      return (
        <div>
          <label htmlFor={q.id} className="sr-only">{q.prompt}</label>
          <div className={`flex items-center gap-2 rounded-2xl border bg-card px-4 ${invalid ? 'border-negative' : 'border-border-strong'}`}>
            <input id={q.id} aria-invalid={invalid ? true : undefined} inputMode="numeric" autoComplete="off" autoFocus placeholder="0" value={value}
              onChange={(e) => set(q.field, e.target.value.replace(/[^0-9]/g, ''))} className="money min-h-14 w-full min-w-0 bg-transparent text-3xl font-semibold outline-none" />
            {q.suffix ? <span className="shrink-0 text-sm text-muted">{q.suffix}</span> : null}
          </div>
          <p className="mt-1 text-xs text-muted">Between {q.min} and {q.max}</p>
        </div>
      );
    }
    case 'single':
      return (
        <div className="space-y-2">
          {q.choices.map((c) => <OptionRow key={c.value} selected={draft.scalars[q.field] === c.value} label={c.label} hint={c.hint} onClick={() => onPick(c.value)} />)}
        </div>
      );
    case 'multi':
      return (
        <div className="space-y-2">
          {q.choices.map((c) => {
            const on = draft.struggles.some((s) => s === c.value);
            const atMax = draft.struggles.length >= q.max && !on;
            return (
              <OptionRow key={c.value} selected={on} label={c.label} hint={atMax ? `Up to ${q.max}` : undefined}
                onClick={() => { if (!atMax) setDraft((d) => ({ ...d, struggles: on ? d.struggles.filter((s) => s !== c.value) : [...d.struggles, c.value] })); }} />
            );
          })}
        </div>
      );
    case 'toggle':
      return (
        <div className="space-y-2">
          <OptionRow selected={draft.peer === true} label={q.onLabel} onClick={() => setDraft((d) => ({ ...d, peer: true }))} />
          <OptionRow selected={draft.peer === false} label={q.offLabel} onClick={() => setDraft((d) => ({ ...d, peer: false }))} />
        </div>
      );
    case 'balances': {
      const groups: { title: string; items: typeof q.accounts }[] = [
        { title: 'What you have', items: q.accounts.filter((a) => !DEBT_TYPES.includes(a.value)) },
        { title: 'What you owe', items: q.accounts.filter((a) => DEBT_TYPES.includes(a.value)) },
      ];
      const update = (type: AccountType, patch: Partial<BalanceEntry>): void =>
        setDraft((d) => ({ ...d, balances: { ...d.balances, [type]: { amount: '', rate: '', ...d.balances[type], ...patch } } }));
      return (
        <div className="space-y-5">
          {groups.map((g) => (
            <fieldset key={g.title} className="space-y-3">
              <legend className="mb-2 text-sm font-semibold text-muted">{g.title}</legend>
              {g.items.map((acc) => {
                const entry = draft.balances[acc.value];
                const isDebt = DEBT_TYPES.includes(acc.value);
                return (
                  <div key={acc.value} className="space-y-2 rounded-3xl bg-card p-4 shadow-soft">
                    <MoneyInput id={`bal-${acc.value}`} label={acc.label} value={entry?.amount ?? ''} onChange={(v) => update(acc.value, { amount: v })} />
                    {acc.hint ? <p className="text-xs text-muted">{acc.hint}</p> : null}
                    {isDebt && entry?.amount ? (
                      <div>
                        <label htmlFor={`rate-${acc.value}`} className="mb-1 block text-sm font-semibold text-muted">Interest rate (optional)</label>
                        <div className="flex items-center gap-1 rounded-2xl border border-border-strong bg-card px-4">
                          <input id={`rate-${acc.value}`} inputMode="decimal" placeholder="19.99" value={entry.rate} onChange={(e) => update(acc.value, { rate: e.target.value.replace(/[^0-9.]/g, '') })} className="money min-h-12 w-full bg-transparent text-lg outline-none" />
                          <span className="text-muted" aria-hidden="true">%</span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
      );
    }
  }
}
