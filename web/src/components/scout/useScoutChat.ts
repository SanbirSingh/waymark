import { useCallback, useEffect, useRef, useState } from 'react';
import type { NoReason, SuggestionStatus } from '@shared/types';
import type { ScoutMessage } from '@shared/scout';
import { askScout, getScout, newScoutChat, respondToScoutSuggestion } from '../../api/scout';
import { toApiError } from '../../hooks/useApi';

export const MAX_LENGTH = 500;

export interface FailedSend { text: string; message: string }

export interface ScoutChat {
  messages: ScoutMessage[];
  starters: string[];
  loading: boolean;
  loadError: string | null;
  /** True while a question is in flight (the thinking row shows). */
  sending: boolean;
  failed: FailedSend | null;
  send: (text: string) => void;
  retry: () => void;
  reload: () => void;
  startNew: () => void;
  respondSuggestion: (suggestionId: string, status: Exclude<SuggestionStatus, 'pending'>, noReason: NoReason | null) => Promise<boolean>;
}

let tmpCounter = 0;

/** Conversation state for one user. Late replies from a chat the user has since reset are ignored. */
export function useScoutChat(userId: string): ScoutChat {
  const [messages, setMessages] = useState<ScoutMessage[]>([]);
  const [starters, setStarters] = useState<string[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sending, setSending] = useState<boolean>(false);
  const [failed, setFailed] = useState<FailedSend | null>(null);
  const generation = useRef<number>(0);
  const sendingRef = useRef<boolean>(false);
  const [tick, setTick] = useState<number>(0);

  useEffect(() => {
    const gen = ++generation.current;
    setLoading(true);
    setLoadError(null);
    getScout(userId).then(
      (res) => {
        if (gen !== generation.current) return;
        setMessages(res.messages); setStarters(res.starters); setConversationId(res.conversationId); setLoading(false);
      },
      (e: unknown) => { if (gen === generation.current) { setLoadError(toApiError(e).message); setLoading(false); } },
    );
    return () => { generation.current++; };
  }, [userId, tick]);

  const run = useCallback((text: string, tmpId: string): void => {
    const gen = generation.current;
    sendingRef.current = true;
    setSending(true);
    setFailed(null);
    askScout(userId, { message: text, conversationId }).then(
      (res) => {
        if (gen !== generation.current) return;
        sendingRef.current = false;
        setSending(false);
        setConversationId(res.conversationId);
        setMessages((list) => [...list.map((m) => (m.id === tmpId ? res.question : m)), res.answer]);
      },
      (e: unknown) => {
        if (gen !== generation.current) return;
        sendingRef.current = false;
        setSending(false);
        setFailed({ text, message: toApiError(e).message });
        setMessages((list) => list.map((m) => (m.id === tmpId ? { ...m, id: `${tmpId}-failed` } : m)));
      },
    );
  }, [userId, conversationId]);

  const send = useCallback((raw: string): void => {
    const text = raw.trim().slice(0, MAX_LENGTH);
    if (!text || sendingRef.current) return;
    const tmpId = `tmp-${++tmpCounter}`;
    const optimistic: ScoutMessage = { id: tmpId, role: 'user', text, blocks: [], followUps: [], source: null, createdAt: new Date().toISOString() };
    setMessages((list) => [...list, optimistic]);
    run(text, tmpId);
  }, [run]);

  const retry = useCallback((): void => {
    if (!failed || sendingRef.current) return;
    const failedMsg = [...messages].reverse().find((m) => m.id.endsWith('-failed'));
    const tmpId = failedMsg ? failedMsg.id.replace(/-failed$/, '') : `tmp-${++tmpCounter}`;
    setMessages((list) => list.map((m) => (m.id === failedMsg?.id ? { ...m, id: tmpId } : m)));
    run(failed.text, tmpId);
  }, [failed, messages, run]);

  const startNew = useCallback((): void => {
    const gen = ++generation.current;
    sendingRef.current = false;
    setSending(false);
    setFailed(null);
    setMessages([]);
    setConversationId(null);
    newScoutChat(userId).then(
      (res) => { if (gen === generation.current) { setStarters(res.starters); setConversationId(res.conversationId); } },
      () => { /* the local reset still stands; the next question starts a conversation server-side */ },
    );
  }, [userId]);

  const reload = useCallback((): void => setTick((t) => t + 1), []);

  const respondSuggestion = useCallback(async (suggestionId: string, status: Exclude<SuggestionStatus, 'pending'>, noReason: NoReason | null): Promise<boolean> => {
    try {
      const res = await respondToScoutSuggestion(userId, suggestionId, { status, noReason });
      setMessages((list) => list.map((m) => ({
        ...m,
        blocks: m.blocks.map((b) => (b.type === 'suggestion' && b.suggestion.id === suggestionId ? { ...b, suggestion: res.suggestion } : b)),
      })));
      return true;
    } catch {
      return false;
    }
  }, [userId]);

  return { messages, starters, loading, loadError, sending, failed, send, retry, reload, startNew, respondSuggestion };
}
