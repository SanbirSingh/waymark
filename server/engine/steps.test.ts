import { describe, expect, it } from 'vitest';
import type { PayPattern, StrategyTemplateId } from '../../shared/types.ts';
import { MAX_STEP_CHARS, perPayday, strategySteps } from './steps.ts';

const TEMPLATES: StrategyTemplateId[] = [
  'auto_transfer_payday', 'category_cap', 'debt_avalanche', 'starter_buffer', 'move_idle_cash', 'fhsa_contribution', 'round_up',
];
const PATTERNS: PayPattern[] = ['biweekly', 'semimonthly', 'monthly', 'irregular'];

describe('strategySteps — invariants', () => {
  it('gives 2–3 short steps for every template, pay pattern and amount', () => {
    for (const template of TEMPLATES) {
      for (const payPattern of PATTERNS) {
        for (const amount of [0, 25, 150, 1234.56, 99999]) {
          const steps = strategySteps(template, amount, { payPattern, category: 'restaurants', debt: { type: 'line_of_credit', interestRate: 12.5 } });
          expect(steps.length).toBeGreaterThanOrEqual(2);
          expect(steps.length).toBeLessThanOrEqual(3);
          for (const s of steps) {
            expect(s.title.length).toBeLessThanOrEqual(MAX_STEP_CHARS);
            expect(s.title).not.toMatch(/NaN|undefined|null/);
          }
        }
      }
    }
  });
});

describe('strategySteps — worked examples', () => {
  it('splits a monthly transfer per payday precisely', () => {
    expect(perPayday(150, 'semimonthly')).toBe(75);
    expect(perPayday(150, 'biweekly')).toBe(70);  // 150 × 12 / 26 = 69.23 → rounded up so the month is covered
    expect(perPayday(150, 'monthly')).toBe(150);
    expect(strategySteps('auto_transfer_payday', 150, { payPattern: 'semimonthly' })[0])
      .toEqual({ title: 'Auto-transfer $75 every payday', cadence: 'payday' });
    const biweekly = strategySteps('auto_transfer_payday', 150, { payPattern: 'biweekly' });
    expect(biweekly[0]?.title).toBe('Auto-transfer $70 every payday');
    expect(biweekly[1]?.title).toBe('About $150 a month over 26 paydays');
  });

  it('falls back to a monthly amount for irregular pay', () => {
    expect(strategySteps('auto_transfer_payday', 150, { payPattern: 'irregular' })[0])
      .toEqual({ title: 'Auto-transfer $150 every month', cadence: 'monthly' });
  });

  it('names the capped category and adds a weekly check-in', () => {
    const steps = strategySteps('category_cap', 200, { payPattern: 'biweekly', category: 'food_delivery' });
    expect(steps[0]).toEqual({ title: 'Cap food delivery at $200 a month', cadence: 'monthly' });
    expect(steps[1]).toEqual({ title: 'Check in every Sunday', cadence: 'weekly' });
  });

  it('reads the category from a Pulse title when none is stored', () => {
    const steps = strategySteps('category_cap', 150, { payPattern: 'monthly', title: 'Cap online shopping at $150/month' });
    expect(steps[0]?.title).toBe('Cap online shopping at $150 a month');
    expect(strategySteps('category_cap', 150, { payPattern: 'monthly' })[0]?.title).toBe('Cap it at $150 a month');
  });

  it('names the rate and the debt for an avalanche', () => {
    const steps = strategySteps('debt_avalanche', 100, { payPattern: 'biweekly', debt: { type: 'credit_card', interestRate: 21.99 } });
    expect(steps[0]?.title).toBe('Pay $100 extra on your 21.99% card');
    expect(strategySteps('debt_avalanche', 100, { payPattern: 'biweekly', debt: { type: 'credit_card', interestRate: null } })[0]?.title)
      .toBe('Pay $100 extra on your 19.99% card');
    expect(strategySteps('debt_avalanche', 100, { payPattern: 'biweekly', debt: { type: 'student_loan', interestRate: null } })[0]?.title)
      .toBe('Pay $100 extra on your student loan');
  });

  it('keeps one-time moves one-time', () => {
    const steps = strategySteps('move_idle_cash', 1200, { payPattern: 'biweekly' });
    expect(steps[1]).toEqual({ title: 'Move $1,200 to savings or a TFSA', cadence: 'once' });
  });
});
