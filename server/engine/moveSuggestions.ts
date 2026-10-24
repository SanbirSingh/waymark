// Suggestions → guided money moves. The idle-cash, high-interest-debt (avalanche) and pay-yourself-first
// rules decide WHETHER to suggest; accounts.proposeMoves decides FROM WHICH account, TO WHICH account and
// HOW MUCH. When a proposal exists for a rule's draft, the draft's action becomes `move_money` with the
// proposal's accounts/amount/repeat, and its title/why/reason name the accounts. No proposal → the draft
// keeps its original action (e.g. no chequing account, or the move is already planned).
//
// Respond "yes" on a move_money suggestion creates a PLANNED move. A repeating move to a debt or a
// savings/registered account ALSO creates a strategy (debt_avalanche / auto_transfer_payday), because a
// monthly habit benefits from progress tracking; one-time moves don't (the move itself is the progress).
import type { RecurringFrequency } from '../../shared/recurring.ts';
import type { Account, StrategyTemplateId, SuggestionDraft } from '../../shared/types.ts';
import type { ProposedMove } from './accounts.ts';
import { isDebtAccount } from './accounts.ts';
import { FREQUENCY_SPECS } from './recurring.ts';
import { formatCad } from './format.ts';
import { round } from './format.ts';

function money(amount: number): string {
  return formatCad(amount, Math.round(amount) !== amount);
}

/** "Move $1,500 from RBC Chequing to your TFSA" style titles (≤ ~60 chars; falls back to the engine's title). */
export function moveTitle(p: ProposedMove, accounts: Account[]): string {
  const from = accounts.find((a) => a.id === p.fromAccountId);
  const to = accounts.find((a) => a.id === p.toAccountId);
  if (!from || !to) return p.title;
  let title = p.title;
  if (p.kind === 'idle_cash') title = `Move ${money(p.amount)} from ${from.name} to your ${to.name}`;
  else if (p.kind === 'debt_lump') title = `${p.title} from ${from.name}`;
  return title.length <= 60 ? title : p.title;
}

/**
 * Replaces the action of each draft whose rule has a proposal (first proposal per rule, in proposeMoves
 * order). Drafts without a proposal are returned unchanged. Pure.
 */
export function withMoveProposals(drafts: SuggestionDraft[], proposals: ProposedMove[], accounts: Account[]): SuggestionDraft[] {
  const byRule = new Map<string, ProposedMove>();
  for (const p of proposals) if (!byRule.has(p.ruleId)) byRule.set(p.ruleId, p);
  return drafts.map((d) => {
    const p = byRule.get(d.ruleId);
    if (!p) return d;
    const from = accounts.find((a) => a.id === p.fromAccountId);
    const to = accounts.find((a) => a.id === p.toAccountId);
    if (!from || !to) return d;
    return {
      ...d,
      title: moveTitle(p, accounts),
      why: p.why,
      reason: `${p.howTo} ${d.reason}`.trim(),
      action: { kind: 'move_money', fromAccountId: p.fromAccountId, toAccountId: p.toAccountId, amount: p.amount, repeat: p.repeat, howTo: p.howTo },
      facts: {
        ...d.facts, moveFrom: from.name, moveTo: to.name, moveAmount: round(p.amount),
        moveRepeat: p.repeat ?? 'once', moveKind: p.kind,
      },
    };
  });
}

/** Monthly equivalent of a repeating amount. */
export function monthlyEquivalent(amount: number, repeat: RecurringFrequency): number {
  return round(amount * FREQUENCY_SPECS[repeat].perMonth);
}

/**
 * The strategy that accompanies a "yes" on a move_money suggestion, or null (one-time moves, or a
 * repeating move into chequing). Repeating debt payments → debt_avalanche; repeating saving → auto_transfer_payday.
 */
export function strategyForMove(
  move: { toAccountId: string; amount: number; repeat: RecurringFrequency | null }, accounts: Account[],
): { template: StrategyTemplateId; monthlyAmount: number; months: number; targetAmount: number | null } | null {
  if (move.repeat === null) return null;
  const to = accounts.find((a) => a.id === move.toAccountId);
  if (!to || to.type === 'chequing') return null;
  const monthlyAmount = monthlyEquivalent(move.amount, move.repeat);
  return isDebtAccount(to)
    ? { template: 'debt_avalanche', monthlyAmount, months: 12, targetAmount: null }
    : { template: 'auto_transfer_payday', monthlyAmount, months: 12, targetAmount: null };
}
