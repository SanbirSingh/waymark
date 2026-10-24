import { describe, expect, it } from 'vitest';
import { ageBand, deriveLifeStage, type LifeStageSignals } from './lifeStage.ts';
import { computeFeatures } from './features.ts';
import { acct, goal, makeInput, makeProfile } from './testFixtures.ts';

const base: LifeStageSignals = {
  cushionMonths: 2, highInterestDebt: 0, hasMortgage: false, rentDetected: false, incomeVolatility: 0,
  homeIntent: false,
};

describe('ageBand', () => {
  it('maps ages to bands', () => {
    expect(ageBand(18)).toBe('18-24');
    expect(ageBand(25)).toBe('25-34');
    expect(ageBand(44)).toBe('35-44');
    expect(ageBand(54)).toBe('45-54');
    expect(ageBand(64)).toBe('55-64');
    expect(ageBand(70)).toBe('65+');
  });
});

describe('deriveLifeStage', () => {
  it('55+ is pre-retirement even with dependents', () => {
    expect(deriveLifeStage(makeProfile({ age: 58, dependents: 2 }), base)).toBe('pre_retirement');
  });

  it('dependents or a mortgage mean family', () => {
    expect(deriveLifeStage(makeProfile({ dependents: 1 }), base)).toBe('family');
    expect(deriveLifeStage(makeProfile({ housing: 'own_mortgage' }), { ...base, hasMortgage: true })).toBe('family');
  });

  it('a steady renter aged 25–40 with a home goal is first_home', () => {
    expect(deriveLifeStage(makeProfile({ age: 29, housing: 'rent' }), { ...base, homeIntent: true })).toBe('first_home');
  });

  it('renting with steady income but no home signal is not first_home', () => {
    expect(deriveLifeStage(makeProfile({ age: 29, housing: 'rent' }), base)).toBe('building');
    // Mei: 36, renter, 11 months cushion, no debt, investing goal → established
    expect(deriveLifeStage(makeProfile({ age: 36, housing: 'rent' }), { ...base, cushionMonths: 11 })).toBe('established');
  });

  it('irregular income is not first_home', () => {
    const p = makeProfile({ age: 29, housing: 'rent', payPattern: 'irregular' });
    expect(deriveLifeStage(p, { ...base, homeIntent: true })).toBe('building');
  });

  it('a full cushion with no high-interest debt is established', () => {
    expect(deriveLifeStage(makeProfile({ age: 45, housing: 'own_outright' }), { ...base, cushionMonths: 8 })).toBe('established');
    expect(deriveLifeStage(makeProfile({ age: 45, housing: 'own_outright' }), { ...base, cushionMonths: 8, highInterestDebt: 500 })).toBe('building');
  });

  it('young or no cushion is starting_out, otherwise building', () => {
    expect(deriveLifeStage(makeProfile({ age: 22, housing: 'with_family' }), base)).toBe('starting_out');
    expect(deriveLifeStage(makeProfile({ age: 35, housing: 'with_family' }), { ...base, cushionMonths: 0.5 })).toBe('starting_out');
    expect(deriveLifeStage(makeProfile({ age: 35, housing: 'with_family' }), base)).toBe('building');
  });

  it('a car loan alone does not change life stage to family', () => {
    const f = computeFeatures(makeInput({
      profile: makeProfile({ age: 33, housing: 'with_family' }), accounts: [acct('car_loan', 15000, 6.9), acct('savings', 5000)],
    }));
    expect(f.lifeStage).toBe('building');
  });

  it('computeFeatures detects home intent from goals', () => {
    const f = computeFeatures(makeInput({ goals: [goal('save_for_home')], accounts: [acct('savings', 3000)] }));
    expect(f.lifeStage).toBe('first_home');
  });
});
