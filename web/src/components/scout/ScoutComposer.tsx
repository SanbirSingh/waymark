import { forwardRef, useCallback, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Icon } from '../icons';
import { MAX_LENGTH } from './useScoutChat';
import { useSpeech } from './useSpeech';
import { useToast } from '../Toast';

export interface ScoutComposerProps {
  sending: boolean;
  onSend: (text: string) => void;
}

/** Pinned above the tab bar. `position: fixed` stays inside the phone frame (its screen has a transform). */
export const ScoutComposer = forwardRef<HTMLInputElement, ScoutComposerProps>(function ScoutComposer({ sending, onSend }, ref): ReactNode {
  const [value, setValue] = useState<string>('');
  const toast = useToast();
  const speech = useSpeech(
    useCallback((t: string): void => setValue((v) => `${v ? `${v} ` : ''}${t}`.slice(0, MAX_LENGTH)), []),
    useCallback((message: string): void => toast.show({ message }), [toast]),
  );
  const canSend = value.trim().length > 0 && !sending;

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!canSend) return;
    onSend(value);
    setValue('');
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Ask Luca"
      className="fixed inset-x-0 bottom-[5.75rem] z-20 mx-auto w-full max-w-md px-4"
    >
      <div className="flex items-center gap-1 rounded-pill bg-card/85 py-1.5 pl-5 pr-1.5 shadow-pop ring-1 ring-border backdrop-blur-xl backdrop-saturate-150">
        <label htmlFor="scout-input" className="sr-only">Ask Luca a question about your money</label>
        <input
          id="scout-input" ref={ref} type="text" value={speech.listening ? speech.interim : value} readOnly={speech.listening}
          maxLength={MAX_LENGTH} autoComplete="off" enterKeyHint="send"
          placeholder={speech.listening ? 'Listening…' : 'Ask Luca anything…'} onChange={(e) => setValue(e.target.value)}
          className="min-h-11 min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted"
        />
        {speech.supported ? (
          <button
            type="button" onClick={speech.toggle} aria-pressed={speech.listening}
            aria-label={speech.listening ? 'Stop listening' : 'Speak your question'}
            className={`flex size-11 shrink-0 items-center justify-center rounded-pill ${speech.listening ? 'bg-negative text-on-brand' : 'bg-sunken text-ink'}`}
          >
            <Icon name="mic" size={20} />
          </button>
        ) : null}
        <button
          type="submit" disabled={!canSend} aria-label="Send"
          className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-brand text-on-brand transition-opacity disabled:opacity-30"
        >
          <Icon name="arrow-right" size={20} />
        </button>
      </div>
    </form>
  );
});
