import type { SuggestionAction } from '@shared/types';
import type { MoveProposal } from '@shared/accounts';

/**
 * TODO(shared/types.ts): `SuggestionAction` will gain `{ kind: 'move_money' } & MoveProposal`.
 * Until then we read it defensively so a backend that sends it already works.
 */
export function moveProposalOf(action: SuggestionAction): MoveProposal | null {
  if ((action.kind as string) !== 'move_money') return null;
  const a: unknown = action;
  if (typeof a !== 'object' || a === null) return null;
  const r = a as Partial<MoveProposal>;
  if (typeof r.fromAccountId !== 'string' || typeof r.toAccountId !== 'string' || typeof r.amount !== 'number') return null;
  return { fromAccountId: r.fromAccountId, toAccountId: r.toAccountId, amount: r.amount, repeat: r.repeat ?? null, why: r.why as MoveProposal['why'] };
}
