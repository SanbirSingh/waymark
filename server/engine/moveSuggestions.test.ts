import { describe, expect, it } from 'vitest';
import type { RecurringItem } from '../../shared/recurring.ts';
import type { Account, SuggestionDraft } from '../../shared/types.ts';
import type { ProposedMove } from './accounts.ts';
import { computeFeatures } from './features.ts';
import { monthlyEquivalent, strategyForMove, withMoveProposals } from './moveSuggestions.ts';
import { strategyProgress } from './strategy.ts';
import { makeInput, makeProfile, TODAY } from './testFixtures.ts';
import * as W from './why.ts';

const chq: Account = { id: 'chq', userId: 'u1', type: 'chequing', name: 'RBC Chequing', balance: 6000, interestRate: null, updatedAt: '2026-10-01' };
const tfsa: Account = { id: 'tfsa', userId: 'u1', type: 'tfsa', name: 'TFSA', balance: 1000, interestRate: null, updatedAt: '2026-10-01' };
const visa: Account = { id: 'visa', userId: 'u1', type: 'credit_card', name: 'Visa', balance: 2000, interestRate: 19.99, updatedAt: '2026-10-01' };
const ACCOUNTS = [chq, tfsa, visa];

function draft(ruleId: string): SuggestionDraft {
  return {
    ruleId, ruleVersion: 1, title: 'Old title', reason: 'Old reason.', riskTag: 'low', priority: 50,
    action: { kind: 'create_strategy', template: 'move_idle_cash', monthlyAmount: 1500, months: 1, targetAmount: 1500 },
    facts: { amount: 1500 }, evidence: null, why: W.why([W.row('A', '$1')], [W.row('B', '$2')], 'Old.'),
  };
}

function proposal(overrides: Partial<ProposedMove>): ProposedMove {
  return {
    kind: 'idle_cash', ruleId: 'idle_chequing', fromAccountId: 'chq', toAccountId: 'tfsa', amount: 1500, repeat: null,
    title: 'Move $1,500 to TFSA', howTo: 'In your RBC app, transfer $1,500 from RBC Chequing to your TFSA.',
    why: W.why([W.row('Chequing', '$6,000')], [W.row('TFSA after', '$2,500')], 'New.'), ...overrides,
  };
}

describe('withMoveProposals', () => {
  it('turns a matching rule into move_money with accounts named in the title and why', () => {
    const [out] = withMoveProposals([draft('idle_chequing')], [proposal({})], ACCOUNTS);
    expect(out?.title).toBe('Move $1,500 from RBC Chequing to your TFSA');
    expect(out?.action).toEqual({
      kind: 'move_money', fromAccountId: 'chq', toAccountId: 'tfsa', amount: 1500, repeat: null,
      howTo: 'In your RBC app, transfer $1,500 from RBC Chequing to your TFSA.',
    });
    expect(out?.why.because).toBe('New.');
    expect(out?.facts).toMatchObject({ moveFrom: 'RBC Chequing', moveTo: 'TFSA', moveAmount: 1500, moveRepeat: 'once' });
  });

  it('keeps drafts without a proposal (or with unknown accounts) unchanged; first proposal per rule wins', () => {
    const other = draft('emergency_fund');
    expect(withMoveProposals([other], [proposal({})], ACCOUNTS)[0]).toBe(other);
    const ghost = draft('idle_chequing');
    expect(withMoveProposals([ghost], [proposal({ toAccountId: 'gone' })], ACCOUNTS)[0]).toBe(ghost);
    const lump = proposal({ kind: 'debt_lump', ruleId: 'high_interest_debt_avalanche', toAccountId: 'visa', amount: 2000, title: 'Pay off Visa with $2,000' });
    const extra = proposal({ kind: 'debt_extra', ruleId: 'high_interest_debt_avalanche', toAccountId: 'visa', amount: 200, repeat: 'monthly', title: 'Pay $200/mo extra to Visa' });
    const [out] = withMoveProposals([draft('high_interest_debt_avalanche')], [lump, extra], ACCOUNTS);
    expect(out?.title).toBe('Pay off Visa with $2,000 from RBC Chequing');
    expect(out?.action).toMatchObject({ kind: 'move_money', amount: 2000, repeat: null });
  });
});

describe('strategyForMove', () => {
  it('one-time → none; repeating to a debt → avalanche; repeating to savings → payday transfer (monthly equivalent)', () => {
    expect(strategyForMove({ toAccountId: 'tfsa', amount: 1500, repeat: null }, ACCOUNTS)).toBeNull();
    expect(strategyForMove({ toAccountId: 'visa', amount: 200, repeat: 'monthly' }, ACCOUNTS))
      .toEqual({ template: 'debt_avalanche', monthlyAmount: 200, months: 12, targetAmount: null });
    expect(strategyForMove({ toAccountId: 'tfsa', amount: 100, repeat: 'biweekly' }, ACCOUNTS))
      .toEqual({ template: 'auto_transfer_payday', monthlyAmount: monthlyEquivalent(100, 'biweekly'), months: 12, targetAmount: null });
    expect(monthlyEquivalent(100, 'biweekly')).toBe(216.67);
  });
});

describe('done one-time moves count toward linked strategies', () => {
  it('a done move linked by strategyId adds to savings progress; unlinked / planned / repeating ones do not', () => {
    const input = makeInput({ accounts: ACCOUNTS });
    const s = {
      id: 's1', userId: 'u1', source: 'suggestion' as const, template: 'move_idle_cash' as const, title: 'Move', category: null,
      monthlyAmount: 1500, targetAmount: 1500, startDate: '2026-10-01', endDate: '2026-11-01', status: 'active' as const,
      closeReason: null, pulseId: null, goalId: null, createdAt: '2026-10-01',
    };
    const base = {
      userId: 'u1', fromAccountId: 'chq', toAccountId: 'tfsa', date: '2026-10-05', recurringItemId: null, source: 'suggestion' as const,
      suggestionId: null, howTo: '', note: null, createdAt: '2026-10-01',
    };
    const moves = [
      { ...base, id: 'm1', amount: 1500, status: 'done' as const, repeat: null, strategyId: 's1', doneAt: '2026-10-05T15:00:00.000Z' },
      { ...base, id: 'm2', amount: 999, status: 'done' as const, repeat: null, strategyId: null, doneAt: '2026-10-05T15:00:00.000Z' },
      { ...base, id: 'm3', amount: 999, status: 'planned' as const, repeat: null, strategyId: 's1', doneAt: null },
      { ...base, id: 'm4', amount: 999, status: 'done' as const, repeat: 'monthly' as const, strategyId: 's1', doneAt: '2026-10-05T15:00:00.000Z' },
    ];
    const without = strategyProgress(s, input, computeFeatures(input));
    const withMoves = strategyProgress(s, { ...input, moves }, computeFeatures(input));
    expect(withMoves.actualSoFar - without.actualSoFar).toBe(1500);
    expect(withMoves.pctComplete).toBe(1);
  });
});

describe('features: tracked fixed bills floor monthly essentials', () => {
  const rent: RecurringItem = {
    id: 'r1', userId: 'u1', direction: 'out', label: 'Rent', merchant: 'Landlord', category: 'rent', accountId: null, amount: 2400,
    amountType: 'fixed', frequency: 'monthly', anchorDate: '2026-01-01', endDate: null, autoLog: false, source: 'manual',
    status: 'active', createdAt: '2026-01-01',
  };
  it('raises a stale self-reported figure to the tracked bills; never lowers; ignores estimates, paused and ended items', () => {
    const profile = makeProfile({ monthlyEssentials: 1800 });
    const plain = computeFeatures(makeInput({ profile, transactions: [] }));
    expect(computeFeatures(makeInput({ profile, transactions: [], recurring: [rent] })).monthlyEssentials).toBe(2400);
    expect(computeFeatures(makeInput({ profile: makeProfile({ monthlyEssentials: 3000 }), transactions: [], recurring: [rent] })).monthlyEssentials).toBe(3000);
    for (const item of [{ ...rent, amountType: 'estimate' as const }, { ...rent, status: 'paused' as const }, { ...rent, endDate: '2026-05-01' }]) {
      expect(computeFeatures(makeInput({ profile, transactions: [], recurring: [item], today: TODAY })).monthlyEssentials).toBe(plain.monthlyEssentials);
    }
  });
});
