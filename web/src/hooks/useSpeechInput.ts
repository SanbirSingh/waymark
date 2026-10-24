import { useCallback, useEffect, useRef, useState } from 'react';

// Web Speech API types (not in lib.dom for every browser).
interface SpeechAlternative { readonly transcript: string }
interface SpeechResult { readonly 0: SpeechAlternative; readonly isFinal: boolean; readonly length: number }
interface SpeechResultEvent { readonly resultIndex: number; readonly results: ArrayLike<SpeechResult> }
interface SpeechErrorEvent { readonly error: string }
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechResultEvent) => void) | null;
  onerror: ((e: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type RecognitionCtor = new () => Recognition;

export type SpeechAvailability = 'ready' | 'unsupported' | 'insecure';

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const found: unknown = Reflect.get(window, 'SpeechRecognition') ?? Reflect.get(window, 'webkitSpeechRecognition');
  // Feature-detected browser constructor; its shape is described by Recognition above.
  return typeof found === 'function' ? (found as RecognitionCtor) : null;
}

/** Whether voice input can work here: needs the API and a secure context (https or localhost). */
export function speechAvailability(): SpeechAvailability {
  if (recognitionCtor() === null) return 'unsupported';
  if (typeof window !== 'undefined' && !window.isSecureContext) return 'insecure';
  return 'ready';
}

/** Plain-language message for each Web Speech error code. */
export function speechErrorMessage(code: string): string | null {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone is blocked. Allow it in your browser’s site settings.';
    case 'audio-capture':
      return 'No microphone found.';
    case 'network':
      return 'Voice needs the browser’s speech service, which isn’t reachable. Type it instead.';
    case 'no-speech':
      return 'Didn’t catch anything. Try again a little closer.';
    case 'language-not-supported':
      return 'Voice isn’t available for English (Canada) in this browser.';
    case 'aborted':
      return null; // we stopped it ourselves
    default:
      return 'Voice input stopped. Try again or type it.';
  }
}

/** Stop if nothing is heard (e.g. an unanswered permission prompt or a stalled speech service). */
const NO_SPEECH_TIMEOUT_MS = 8000;
/** Hard cap on one listen; entries are short. */
const MAX_LISTEN_MS = 20000;

export interface SpeechInput {
  availability: SpeechAvailability;
  listening: boolean;
  /** Words heard so far (updates while speaking). */
  interim: string;
  toggle: () => void;
  stop: () => void;
}

interface Handlers {
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
}

/**
 * Speech-to-text for short entries ("spent 40 on a haircut").
 * Keeps the recognizer in a ref (Chrome can garbage-collect an unreferenced one mid-listen),
 * toggles instead of starting twice, streams interim words, and reports errors in plain language.
 */
export function useSpeechInput({ onFinal, onError }: Handlers): SpeechInput {
  const [listening, setListening] = useState<boolean>(false);
  const [interim, setInterim] = useState<string>('');
  const rec = useRef<Recognition | null>(null);
  const finalText = useRef<string>('');
  const timers = useRef<number[]>([]);
  const handlers = useRef<Handlers>({ onFinal, onError });
  handlers.current = { onFinal, onError };

  const clearTimers = (): void => { timers.current.forEach((id) => window.clearTimeout(id)); timers.current = []; };

  useEffect(() => () => { clearTimers(); rec.current?.abort(); rec.current = null; }, []);

  const stop = useCallback((): void => { rec.current?.stop(); }, []);

  const toggle = useCallback((): void => {
    if (rec.current) { rec.current.stop(); return; }
    const availability = speechAvailability();
    if (availability !== 'ready') {
      handlers.current.onError?.(availability === 'insecure'
        ? 'Voice needs a secure connection (https). Type it instead.'
        : 'Voice input isn’t supported in this browser. Try Chrome or Safari.');
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = 'en-CA';
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    finalText.current = '';

    let heardAnything = false;
    // Some browsers never fire onend when the mic prompt is ignored or the speech service stalls.
    const forceEnd = (message: string | null): void => {
      if (rec.current !== r) return;
      try { r.abort(); } catch { /* already stopped */ }
      if (message) handlers.current.onError?.(message);
      r.onend?.();
    };
    timers.current.push(
      window.setTimeout(() => { if (!heardAnything) forceEnd('Didn’t catch anything. Check your mic and try again.'); }, NO_SPEECH_TIMEOUT_MS),
      window.setTimeout(() => forceEnd(null), MAX_LISTEN_MS),
    );

    r.onresult = (e): void => {
      heardAnything = true;
      let heard = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (!res) continue;
        if (res.isFinal) finalText.current += res[0].transcript;
        else heard += res[0].transcript;
      }
      setInterim(`${finalText.current}${heard}`.trim());
    };
    r.onerror = (e): void => {
      const message = speechErrorMessage(e.error);
      if (message) handlers.current.onError?.(message);
    };
    r.onend = (): void => {
      if (rec.current !== r) return; // already ended (forced or natural)
      clearTimers();
      rec.current = null;
      setListening(false);
      setInterim('');
      const text = finalText.current.trim();
      finalText.current = '';
      if (text) handlers.current.onFinal(text);
    };

    rec.current = r;
    setInterim('');
    setListening(true);
    try {
      r.start();
    } catch {
      rec.current = null;
      setListening(false);
      handlers.current.onError?.('Voice input couldn’t start. Try again.');
    }
  }, []);

  return { availability: speechAvailability(), listening, interim, toggle, stop };
}
