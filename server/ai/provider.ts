// Provider-agnostic contract for the AI layer. Tasks depend only on this interface.
import type { z } from 'zod';

export type AiTask =
  | 'parse_entry'
  | 'parse_receipt'
  | 'parse_goal'
  | 'understand_user'
  | 'dashboard_summary'
  | 'widget_headlines'
  | 'explain_suggestions'
  | 'explain_affordability'
  | 'scout_route'
  | 'scout_frame'
  | 'plan_turn'
  | 'plan_reply'
  | 'plan_checkin'
  | 'plan_review'
  | 'trend_note'
  | 'classify_purchase';

export interface AiRequest<T> {
  task: AiTask;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  timeoutMs?: number;
  /** Absolute path to an image the model may read (receipt flow). */
  imagePath?: string;
  /** Aborting kills the CLI child (or drops the request if it is still queued). Default timeout is unaffected. */
  signal?: AbortSignal;
}

export type AiResult<T> =
  | { ok: true; value: T; source: 'ai' | 'cache'; ms: number }
  | { ok: false; error: string };

export interface AiProvider {
  complete<T>(req: AiRequest<T>): Promise<AiResult<T>>;
}

/** True when AI is globally disabled (forces every task onto its deterministic fallback). */
export const isAiOff = (): boolean => process.env.WAYMARK_AI === 'off';

export const aiModel = (): string => process.env.WAYMARK_AI_MODEL ?? 'sonnet';
