import type { ReactNode } from 'react';
import type { NoReason, SuggestionStatus } from '@shared/types';
import type { ScoutMessage } from '@shared/scout';
import { ScoutBlockView } from '../blocks';
import { Chip, Skeleton } from '../ui';
import { Icon } from '../icons';
import { ScoutMark } from './ScoutMark';

const timeFmt = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
function spokenTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : timeFmt.format(d);
}

export function UserBubble({ message, failed }: { message: ScoutMessage; failed: boolean }): ReactNode {
  return (
    <div className="flex justify-end">
      <p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-3xl rounded-br-lg bg-brand px-4 py-2.5 text-base text-on-brand ${failed ? 'opacity-60' : ''}`}>
        <span className="sr-only">You asked: </span>
        {message.text}
        <time className="sr-only" dateTime={message.createdAt}>{` ${spokenTime(message.createdAt)}`}</time>
      </p>
    </div>
  );
}

export interface ScoutAnswerProps {
  message: ScoutMessage;
  /** Follow-up chips show on the latest answer only. */
  showFollowUps: boolean;
  onAsk: (text: string) => void;
  /** Lets afford answers re-run the check when the extras are edited. */
  userId?: string;
  onRespondSuggestion: (suggestionId: string, status: Exclude<SuggestionStatus, 'pending'>, noReason: NoReason | null) => void;
}

function ScoutLabel(): ReactNode {
  return (
    <div className="flex items-center gap-2">
      <ScoutMark />
      <span className="text-xs font-bold tracking-wide text-muted">Luca</span>
    </div>
  );
}

/** Luca's reply as plain text (never HTML), then its blocks, then follow-ups. */
export function ScoutAnswer({ message, showFollowUps, onAsk, userId, onRespondSuggestion }: ScoutAnswerProps): ReactNode {
  return (
    <article className="animate-rise space-y-3" aria-label="Luca's answer">
      <ScoutLabel />
      <p className="w-fit max-w-[92%] whitespace-pre-wrap break-words rounded-3xl rounded-bl-lg border border-cloud-edge bg-cloud px-4 py-3 text-base text-ink">
        {message.text}
        <time className="sr-only" dateTime={message.createdAt}>{` ${spokenTime(message.createdAt)}`}</time>
      </p>
      {message.blocks.length > 0 ? (
        <div className="space-y-3">
          {message.blocks.slice(0, 3).map((block, i) => (
            <ScoutBlockView key={`${message.id}-${i}`} block={block} userId={userId} onAsk={onAsk} onRespondSuggestion={onRespondSuggestion} />
          ))}
        </div>
      ) : null}
      {showFollowUps && message.followUps.length > 0 ? (
        <ul aria-label="Follow-up questions" className="flex flex-wrap gap-2 pt-1">
          {message.followUps.slice(0, 3).map((q) => (
            <li key={q}><Chip onClick={() => onAsk(q)}>{q}</Chip></li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

/** Shown while a question is in flight (answers take a few seconds). */
export function ThinkingRow(): ReactNode {
  return (
    <div role="status" aria-label="Luca is looking at your numbers" className="animate-rise space-y-3">
      <ScoutLabel />
      <p className="text-base text-muted">Looking at your numbers…</p>
      <div className="space-y-3" aria-hidden="true">
        <Skeleton className="h-4 w-4/5 rounded-pill" />
        <div className="space-y-4 rounded-3xl bg-card p-5 shadow-soft">
          <Skeleton className="h-4 w-1/2 rounded-pill" />
          <Skeleton className="h-24 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

export function SendError({ message, onRetry }: { message: string; onRetry: () => void }): ReactNode {
  return (
    <div role="alert" className="flex items-center gap-3 rounded-3xl bg-card p-4 shadow-soft">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-pill bg-sunken text-caution"><Icon name="alert" size={20} /></span>
      <p className="min-w-0 flex-1 text-sm font-semibold">{message}</p>
      <button type="button" onClick={onRetry} className="min-h-11 shrink-0 rounded-pill bg-brand px-5 text-sm font-semibold text-on-brand">Retry</button>
    </div>
  );
}
