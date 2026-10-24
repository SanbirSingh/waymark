import { useState } from 'react';
import type { ReactNode } from 'react';
import type { SuggestionView } from '@shared/api';
import type { NoReason, Strategy } from '@shared/types';
import { api } from '../api/client';
import { toApiError } from '../hooks/useApi';
import { money } from '../lib/format';
import { WhyBreakdownView } from './WhyBreakdownView';
import { TrendEvidence } from './TrendEvidence';
import { MoveSheet } from './MoveSheet';
import { moveProposalOf } from '../lib/moves';
import type { Account } from '@shared/types';
import { Button, Card, Chip } from './ui';
import { RiskPill } from './status';
import { useToast } from './Toast';

type Phase = 'idle' | 'confirm' | 'saying_no' | 'done';

const NO_REASONS: { value: NoReason; label: string }[] = [
  { value: 'not_relevant', label: 'Not relevant' },
  { value: 'cant_afford_now', label: 'Can’t afford it now' },
  { value: 'already_did_it', label: 'Already did it' },
];

export interface SuggestionCardProps {
  userId: string;
  suggestion: SuggestionView;
  onStrategyCreated: (s: Strategy) => void;
}

export function SuggestionCard({ userId, suggestion, onStrategyCreated }: SuggestionCardProps): ReactNode {
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>('idle');
  const [busy, setBusy] = useState<boolean>(false);
  const [doneText, setDoneText] = useState<string>('');
  const [reason, setReason] = useState<NoReason | null>(null);
  const high = suggestion.riskTag === 'high';
  const evidence = suggestion.evidence && Array.isArray(suggestion.evidence.points) ? suggestion.evidence : null;
  const [moveAccounts, setMoveAccounts] = useState<Account[] | null>(null);

  const undo = async (): Promise<void> => {
    try {
      await api.undoSuggestion(userId, suggestion.id);
      setReason(null);
      setPhase('idle');
    } catch (e) { toast.show({ message: toApiError(e).message }); }
  };

  const send = async (status: 'yes' | 'no' | 'later', snoozeHours: number | null = null): Promise<boolean> => {
    setBusy(true);
    try {
      const res = await api.respondSuggestion(userId, suggestion.id, { status, noReason: null, snoozeHours });
      if (res.createdStrategy) onStrategyCreated(res.createdStrategy);
      return true;
    } catch (e) {
      toast.show({ message: toApiError(e).message });
      return false;
    } finally { setBusy(false); }
  };

  const yes = async (): Promise<void> => {
    if (await send('yes')) {
      setDoneText('Started.'); setPhase('done');
      if (moveProposalOf(suggestion.action)) {
        try { setMoveAccounts(await api.listAccounts(userId)); } catch (e) { toast.show({ message: toApiError(e).message }); }
      }
    }
  };
  const later = async (sleep: boolean): Promise<void> => {
    if (await send('later', sleep ? 24 : null)) {
      const msg = sleep ? 'Back tomorrow.' : 'Back in a week.';
      setDoneText(msg);
      setPhase('done');
      toast.show({ message: msg, actionLabel: 'Undo', onAction: () => void undo() });
    }
  };
  const no = async (): Promise<void> => {
    if (await send('no')) {
      setPhase('saying_no');
    }
  };
  const pickReason = async (r: NoReason): Promise<void> => {
    setReason(r);
    try { await api.respondSuggestion(userId, suggestion.id, { status: 'no', noReason: r }); } catch { /* optional */ }
    setPhase('done');
    setDoneText('Got it.');
  };

  if (phase === 'saying_no') {
    return (
      <Card as="article" aria-label={suggestion.title}>
        <p className="text-lg font-semibold tracking-tight">Got it. Why? <span className="text-sm font-normal text-muted">(optional)</span></p>
        <div className="mt-3 flex flex-wrap gap-2">
          {NO_REASONS.map((r) => <Chip key={r.value} selected={reason === r.value} onClick={() => void pickReason(r.value)}>{r.label}</Chip>)}
          <Chip onClick={() => { setPhase('done'); setDoneText('Got it.'); }}>Skip</Chip>
          <button type="button" onClick={() => void undo()} className="min-h-11 px-2 text-sm font-semibold underline underline-offset-4">Undo</button>
        </div>
      </Card>
    );
  }

  if (phase === 'done') {
    const proposal = moveProposalOf(suggestion.action);
    return (
      <>
        <Card as="article" aria-label={suggestion.title}>
          <p className="text-sm text-muted">{suggestion.title}</p>
          <p className="mt-1 text-base font-medium" role="status">{doneText}</p>
        </Card>
        {proposal && moveAccounts ? (
          <MoveSheet userId={userId} accounts={moveAccounts} onClose={() => setMoveAccounts(null)} onChanged={() => undefined}
            initial={{ fromAccountId: proposal.fromAccountId, toAccountId: proposal.toAccountId, amount: proposal.amount, repeat: proposal.repeat, source: 'suggestion', suggestionId: suggestion.id }} />
        ) : null}
      </>
    );
  }

  const amount = suggestion.action.kind === 'create_strategy' ? suggestion.action : null;

  return (
    <Card as="article" aria-label={suggestion.title} className="space-y-3">
      <div className="space-y-1">
        <RiskPill risk={suggestion.riskTag} />
        <h3 className="text-xl font-semibold leading-snug tracking-tight">{suggestion.title}</h3>
        <p className="truncate text-base text-muted">{suggestion.reason}</p>
      </div>
      {evidence ? <TrendEvidence signal={evidence} /> : null}
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold underline underline-offset-4">Why?</summary>
        <div className="pb-1"><WhyBreakdownView why={suggestion.why} fallback={suggestion.explanation?.text ?? suggestion.reason} /></div>
      </details>

      {phase === 'confirm' ? (
        <div className="space-y-3 rounded-2xl bg-sunken p-4">
          <p className="text-base">
            {amount
              ? <><span className="money font-semibold">{money(amount.monthlyAmount)}</span> {amount.months > 1 ? `a month for ${amount.months} months` : 'once'}. Pause any time.</>
              : 'Higher risk. Start anyway?'}
          </p>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy} onClick={() => void yes()}>Start</Button>
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => setPhase('idle')}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button className="flex-1" disabled={busy} onClick={() => (high ? setPhase('confirm') : void yes())}>Yes</Button>
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => void no()}>No</Button>
          <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => void later(false)}>Later</Button>
        </div>
      )}
      {high && phase === 'idle' ? <Button variant="ghost" full disabled={busy} onClick={() => void later(true)}>Sleep on it</Button> : null}
    </Card>
  );
}
