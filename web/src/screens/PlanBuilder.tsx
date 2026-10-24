import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { PlanDraftResponse } from '@shared/plans';
import { api } from '../api/client';
import { toApiError } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { money } from '../lib/format';
import { Chip } from '../components/ui';
import { Icon } from '../components/icons';
import { LineChart, monthFromOffset } from '../components/charts';
import { BlockCard } from '../components/blocks/BlockCard';
import { PlanOptionCard } from '../components/plans/PlanOptionCard';
import { ScoutMark } from '../components/scout/ScoutMark';
import { useToast } from '../components/Toast';
import { BackHeader } from './StrategyDetail';

const STARTERS = ['Save $1,000 for emergencies', 'Pay off my credit card', 'Save for a trip'];
const MAX = 500;

function Composer({ sending, onSend }: { sending: boolean; onSend: (t: string) => void }): ReactNode {
  const [value, setValue] = useState<string>('');
  const can = value.trim().length > 0 && !sending;
  const submit = (e: FormEvent): void => { e.preventDefault(); if (!can) return; onSend(value); setValue(''); };
  return (
    <form onSubmit={submit} aria-label="Tell Luca about your goal" className="fixed inset-x-0 bottom-[5.75rem] z-20 mx-auto w-full max-w-md px-4">
      <div className="flex items-center gap-1 rounded-pill bg-card/85 py-1.5 pl-5 pr-1.5 shadow-pop ring-1 ring-border backdrop-blur-xl backdrop-saturate-150">
        <label htmlFor="plan-input" className="sr-only">Tell Luca about your goal</label>
        <input id="plan-input" type="text" value={value} maxLength={MAX} autoComplete="off" enterKeyHint="send" placeholder="Tell Luca your goal…" onChange={(e) => setValue(e.target.value)}
          className="min-h-11 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted" />
        <button type="submit" disabled={!can} aria-label="Send" className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-brand text-on-brand transition-opacity disabled:opacity-30"><Icon name="arrow-right" size={20} /></button>
      </div>
    </form>
  );
}

/** Plan builder chat: say a goal, Luca replies with up to three ways to get there. */
export function PlanBuilder(): ReactNode {
  const userId = useRequiredUserId();
  const navigate = useNavigate();
  const toast = useToast();
  const location = useLocation();
  const [draft, setDraft] = useState<PlanDraftResponse | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [sending, setSending] = useState<boolean>(false);
  const [starting, setStarting] = useState<boolean>(false);
  const end = useRef<HTMLDivElement>(null);
  const prefilled = useRef<boolean>(false);

  const send = useCallback(async (text: string): Promise<void> => {
    const t = text.trim().slice(0, MAX);
    if (!t) return;
    setSending(true); setPending(t);
    try {
      const res = await api.planDraft(userId, { message: t, draftId: draft?.draftId ?? null });
      setDraft(res);
      if (res.acceptedGoalId) { toast.show({ message: 'Plan started.' }); navigate(`/plan/goal/${res.acceptedGoalId}`, { replace: true }); }
    }
    catch (e) { toast.show({ message: toApiError(e).message }); }
    finally { setSending(false); setPending(null); }
  }, [userId, draft?.draftId, toast, navigate]);

  useEffect(() => {
    const prefill = (location.state as { prefill?: string } | null)?.prefill;
    if (prefill && !prefilled.current) { prefilled.current = true; void send(prefill); }
  }, [location.state, send]);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [draft?.messages.length, sending]);

  const start = async (optionId: string): Promise<void> => {
    if (!draft) return;
    setStarting(true);
    try {
      const view = await api.acceptPlan(userId, draft.draftId, { optionId });
      toast.show({ message: 'Plan started.' });
      navigate(`/plan/goal/${view.goal.id}`, { replace: true });
    } catch (e) { toast.show({ message: toApiError(e).message }); } finally { setStarting(false); }
  };

  const options = draft?.options ?? [];
  const first = options[0];
  const messages = draft?.messages ?? [];

  return (
    <div className="space-y-4 pb-24">
      <BackHeader to="/plan" label="Plan" />
      <h1 className="text-3xl font-bold tracking-tight">New goal</h1>

      {!draft && !pending ? (
        <div className="flex flex-col items-center gap-5 pt-8 text-center">
          <ScoutMark size="size-16" iconSize={30} />
          <h2 className="text-xl font-bold tracking-tight">What do you want to reach?</h2>
          <ul aria-label="Goal ideas" className="flex flex-wrap justify-center gap-2">{STARTERS.map((q) => <li key={q}><Chip onClick={() => void send(q)}>{q}</Chip></li>)}</ul>
        </div>
      ) : null}

      <div className="space-y-4" aria-live="polite">
        {messages.map((m, i) => m.role === 'user' ? (
          <div key={i} className="flex justify-end"><p className="max-w-[85%] break-words rounded-3xl rounded-br-lg bg-brand px-4 py-2.5 text-base text-on-brand">{m.text}</p></div>
        ) : (
          <div key={i} className="space-y-1.5"><div className="flex items-center gap-2"><ScoutMark /><span className="text-xs font-bold tracking-wide text-muted">Luca</span></div><p className="w-fit max-w-[92%] break-words rounded-3xl rounded-bl-lg border border-cloud-edge bg-cloud px-4 py-3 text-base">{m.text}</p></div>
        ))}
        {pending ? <div className="flex justify-end"><p className="max-w-[85%] break-words rounded-3xl rounded-br-lg bg-brand px-4 py-2.5 text-base text-on-brand opacity-70">{pending}</p></div> : null}
        {sending ? <p className="text-sm text-muted" role="status">Luca is thinking…</p> : null}
      </div>

      {first && !sending ? (
        <>
          <BlockCard title="Ways to get there">
            <LineChart
              height={170}
              series={options.map((o) => ({ key: o.id, label: o.label, points: o.projection.withPlan.map((p) => ({ x: p.month, y: p.value })), style: o.recommended ? 'solid' as const : 'mutedDashed' as const }))}
              target={first.projection.target !== null ? { value: first.projection.target, label: `Goal ${money(first.projection.target)}` } : null}
              xLabel={(x) => monthFromOffset(first.projection.startDate, x)}
              ariaLabel={`${first.projection.label}: ${options.map((o) => o.label).join(', ')}`}
            />
          </BlockCard>
          {options.map((o) => <PlanOptionCard key={o.id} option={o} busy={starting} onStart={() => void start(o.id)} />)}
        </>
      ) : null}

      {draft && (draft.followUps ?? []).length > 0 && !sending ? (
        <ul aria-label="Follow-ups" className="flex flex-wrap gap-2">{(draft.followUps ?? []).slice(0, 3).map((f) => <li key={f}><Chip onClick={() => void send(f)}>{f}</Chip></li>)}</ul>
      ) : null}
      <div ref={end} />
      <Composer sending={sending} onSend={(t) => void send(t)} />
    </div>
  );
}
