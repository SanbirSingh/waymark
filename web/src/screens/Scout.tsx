import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { NoReason, SuggestionStatus } from '@shared/types';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { Icon } from '../components/icons';
import { Skeleton } from '../components/ui';
import { ErrorState } from '../components/States';
import { useToast } from '../components/Toast';
import { ScoutComposer } from '../components/scout/ScoutComposer';
import { ScoutEmpty } from '../components/scout/ScoutEmpty';
import { ScoutAnswer, SendError, ThinkingRow, UserBubble } from '../components/scout/ScoutMessageView';
import { useScoutChat } from '../components/scout/useScoutChat';

const STATUS_TOAST: Record<Exclude<SuggestionStatus, 'pending'>, string> = {
  yes: 'Added to your plan.', no: 'Got it, Luca will skip that.', later: 'Luca will bring it back later.',
};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function Scout(): ReactNode {
  const userId = useRequiredUserId();
  const toast = useToast();
  const chat = useScoutChat(userId);
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const settled = useRef<boolean>(false);

  const { messages, sending, failed, loading } = chat;
  useEffect(() => {
    if (loading) return;
    const behavior: ScrollBehavior = settled.current && !prefersReducedMotion() ? 'smooth' : 'auto';
    const wasSettled = settled.current;
    settled.current = true;
    const last = messages[messages.length - 1];
    // A fresh Luca answer: show its top (label + sentence + first chart), not the end of a tall block list.
    if (wasSettled && !sending && !failed && last?.role === 'scout') {
      document.getElementById(`scout-msg-${last.id}`)?.scrollIntoView({ block: 'start', behavior });
      return;
    }
    end.current?.scrollIntoView({ block: 'end', behavior });
  }, [messages.length, sending, failed, loading]);

  const ask = useCallback((text: string): void => {
    chat.send(text);
    input.current?.focus();
  }, [chat]);

  // A question handed over from elsewhere (e.g. "Talk it through with Luca" on the afford sheet): ask it once.
  const location = useLocation();
  const navigate = useNavigate();
  const prefilled = useRef<boolean>(false);
  useEffect(() => {
    const prefill = (location.state as { prefill?: string } | null)?.prefill;
    if (!prefill || prefilled.current || loading) return;
    prefilled.current = true;
    navigate(location.pathname, { replace: true, state: null });
    ask(prefill);
  }, [location.state, location.pathname, loading, ask, navigate]);

  const respond = useCallback((suggestionId: string, status: Exclude<SuggestionStatus, 'pending'>, noReason: NoReason | null): void => {
    void chat.respondSuggestion(suggestionId, status, noReason).then((ok) => {
      toast.show({ message: ok ? STATUS_TOAST[status] : 'Couldn’t save that. Try again.' });
    });
  }, [chat, toast]);

  const lastScoutId = [...messages].reverse().find((m) => m.role === 'scout')?.id ?? null;
  const empty = !loading && !chat.loadError && messages.length === 0 && !sending;

  return (
    <div className="pb-28">
      <header className="flex items-center justify-between gap-3 pb-4">
        <h1 className="text-3xl font-bold tracking-tight">Luca</h1>
        <button
          type="button" onClick={() => { chat.startNew(); input.current?.focus(); }} aria-label="New chat"
          className="flex size-11 items-center justify-center rounded-pill bg-card text-ink shadow-soft"
        >
          <Icon name="pencil" size={20} />
        </button>
      </header>

      {loading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading your chat">
          <Skeleton className="ml-auto h-11 w-2/3 rounded-3xl" />
          <Skeleton className="h-40 rounded-3xl" />
        </div>
      ) : chat.loadError ? (
        <ErrorState error={new Error(chat.loadError)} onRetry={chat.reload} />
      ) : null}

      {empty ? <ScoutEmpty starters={chat.starters} onAsk={ask} /> : null}

      <div role="log" aria-label="Conversation with Luca" aria-live="polite" aria-relevant="additions" className="flex flex-col">
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const gap = i === 0 ? '' : m.role === 'user' ? 'mt-8' : prev?.role === 'user' ? 'mt-3' : 'mt-8';
          return (
            <div key={m.id} id={`scout-msg-${m.id}`} className={`${gap} scroll-mt-4`}>
              {m.role === 'user'
                ? <UserBubble message={m} failed={m.id.endsWith('-failed')} />
                : <ScoutAnswer message={m} userId={userId} showFollowUps={m.id === lastScoutId && !sending && !failed} onAsk={ask} onRespondSuggestion={respond} />}
            </div>
          );
        })}
        {sending ? <div className="mt-3"><ThinkingRow /></div> : null}
        {failed ? <div className="mt-3"><SendError message={failed.message} onRetry={chat.retry} /></div> : null}
      </div>

      <div ref={end} aria-hidden="true" className="h-px scroll-mb-48" />

      <ScoutComposer ref={input} sending={sending} onSend={ask} />
    </div>
  );
}
