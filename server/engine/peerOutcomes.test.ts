import { describe, expect, it } from 'vitest';
import type { PulseStrategy, StrategyTemplateId } from '../../shared/types.ts';
import { PEER_TAIL_MONTHS, peerOutcomes } from './peerOutcomes.ts';

const TEMPLATES: StrategyTemplateId[] = [
  'auto_transfer_payday', 'category_cap', 'debt_avalanche', 'starter_buffer', 'move_idle_cash', 'fhsa_contribution', 'round_up',
];

function pulse(overrides: Partial<PulseStrategy>): PulseStrategy {
  return {
    id: 'pulse-001', username: 'QuietOtter27', ageBand: '25-34', incomeBand: '$50–75k', title: 'Save', description: '',
    template: 'auto_transfer_payday', monthlyAmount: 325, durationMonths: 7, resultText: '', triedCount: 250,
    completedCount: 170, isExample: true, ...overrides,
  };
}

function isSortedIntegerMonths(points: { month: number }[], horizon: number): boolean {
  return points.length === horizon + 1 && points.every((p, i) => p.month === i && Number.isInteger(p.month));
}

describe('peerOutcomes — invariants across templates, ids, durations and finish rates', () => {
  it('holds for every combination', () => {
    let checked = 0;
    for (const template of TEMPLATES) {
      for (let i = 0; i < 30; i++) {
        for (const duration of [1, 2, 3, 6, 12]) {
          for (const [tried, completed] of [[250, 170], [100, 30], [40, 20], [10, 0], [10, 10], [0, 0]] as const) {
            const p = peerOutcomes(pulse({ id: `pulse-${i}`, template, durationMonths: duration, triedCount: tried, completedCount: completed }));
            const horizon = duration + PEER_TAIL_MONTHS;
            const rate = tried > 0 ? completed / tried : 0;
            expect(p.isExample).toBe(true);
            expect(p.sampleSize).toBe(tried);
            expect(p.finishRate).toBeCloseTo(rate, 3);
            expect(isSortedIntegerMonths(p.progressMedian, horizon)).toBe(true);
            expect(isSortedIntegerMonths(p.finishedByMonth, horizon)).toBe(true);
            expect(isSortedIntegerMonths(p.progressBand, horizon)).toBe(true);
            expect(p.finishedByMonth[horizon]?.value).toBeCloseTo(rate, 3);
            expect(p.progressMedian[0]?.value).toBe(0);
            expect(p.finishedByMonth[0]?.value).toBe(0);
            for (let m = 0; m <= horizon; m++) {
              const med = p.progressMedian[m]?.value ?? -1;
              const band = p.progressBand[m];
              const fin = p.finishedByMonth[m]?.value ?? -1;
              for (const v of [med, band?.low ?? -1, band?.high ?? -1, fin]) {
                expect(Number.isFinite(v)).toBe(true);
                expect(v).toBeGreaterThanOrEqual(0);
                expect(v).toBeLessThanOrEqual(1);
              }
              expect(band?.low ?? 2).toBeLessThanOrEqual(med);
              expect(med).toBeLessThanOrEqual(band?.high ?? -1);
              if (m > 0) {
                expect(med).toBeGreaterThanOrEqual(p.progressMedian[m - 1]?.value ?? 2);
                expect(band?.low ?? -1).toBeGreaterThanOrEqual(p.progressBand[m - 1]?.low ?? 2);
                expect(band?.high ?? -1).toBeGreaterThanOrEqual(p.progressBand[m - 1]?.high ?? 2);
                expect(fin).toBeGreaterThanOrEqual(p.finishedByMonth[m - 1]?.value ?? 2);
              }
            }
            // Honest plateau: with fewer than half finishing, the median person never reaches 100%.
            const last = p.progressMedian[horizon]?.value ?? 0;
            if (rate < 0.5) expect(last).toBeLessThan(1);
            if (rate > 0.5) expect(last).toBe(1);
            if (rate > 0) expect(p.medianMonthsToFinish).toBe(duration);
            else expect(p.medianMonthsToFinish).toBeNull();
            if (rate < 1) {
              expect(p.typicalDropOffMonth).toBeGreaterThanOrEqual(1);
              expect(p.typicalDropOffMonth).toBeLessThanOrEqual(duration);
            } else {
              expect(p.typicalDropOffMonth).toBeNull();
            }
            expect(p.whatFinishersDid.length).toBeGreaterThanOrEqual(2);
            expect(p.whatFinishersDid.length).toBeLessThanOrEqual(3);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(TEMPLATES.length * 30 * 5 * 6);
  });

  it('usually puts the drop-off at month 2–3', () => {
    let early = 0;
    const n = 200;
    for (let i = 0; i < n; i++) {
      const month = peerOutcomes(pulse({ id: `pulse-${i}`, durationMonths: 8, completedCount: 100 })).typicalDropOffMonth;
      if (month === 2 || month === 3) early += 1;
    }
    expect(early / n).toBeGreaterThan(0.75);
  });

  it('is deterministic per pulse id and varies between ids', () => {
    const a = peerOutcomes(pulse({ id: 'pulse-007' }));
    expect(peerOutcomes(pulse({ id: 'pulse-007' }))).toEqual(a);
    const others = Array.from({ length: 10 }, (_, i) => peerOutcomes(pulse({ id: `pulse-x${i}` })));
    expect(others.some((o) => JSON.stringify(o.progressBand) !== JSON.stringify(a.progressBand))).toBe(true);
  });

  it('matches the QuietOtter27 row: 68% finished, median 7 months', () => {
    const p = peerOutcomes(pulse({}));
    expect(p.finishRate).toBe(0.68);
    expect(p.medianMonthsToFinish).toBe(7);
    expect(p.finishedByMonth[10]?.value).toBe(0.68);
    expect(p.progressMedian[10]?.value).toBe(1);
  });

  it('uses template-specific lines', () => {
    expect(peerOutcomes(pulse({ template: 'auto_transfer_payday' })).whatFinishersDid[0]).toBe('Automated it on payday');
    expect(peerOutcomes(pulse({ template: 'category_cap', durationMonths: 3 })).whatFinishersDid)
      .toEqual(['Kept the cap for 3 months in a row', 'Checked in weekly', 'Moved what was left to savings']);
  });
});
