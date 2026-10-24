import { describe, expect, it } from 'vitest';
import type { PurchaseContext, TrueCost, TrueCostOverride } from '../../shared/trueCost.ts';
import type { Province } from '../../shared/types.ts';
import {
  ASSUMPTIONS, completeContext, estimateTrueCost, EXTRA_BASIS_MAX, EXTRA_LABEL_MAX, inferPurchaseContext, MAX_EXTRAS,
  purchaseName, SALES_TAX, trueCostIsMaterial, type TrueCostContext,
} from './trueCost.ts';

const ctx = (province: Province = 'ON', item?: string): TrueCostContext => ({
  province, features: { ageBand: '25-34' }, economy: null, today: '2026-10-24', item,
});
const blank = (kind: PurchaseContext['kind'], over: Partial<PurchaseContext> = {}): PurchaseContext => ({
  kind, distanceKm: null, roundTrips: null, nights: null, people: null, international: null, monthlyPrice: null, ...over,
});
const est = (item: string, price: number, province: Province = 'ON'): TrueCost =>
  estimateTrueCost(price, inferPurchaseContext(item), ctx(province, item));
const byId = (t: TrueCost, id: string): TrueCost['extras'][number] | undefined => t.extras.find((e) => e.id === id);

describe('inferPurchaseContext (keyword fallback)', () => {
  const cases: Array<[string, Partial<PurchaseContext>]> = [
    ['volleyball drop-in 30 min drive', { kind: 'drive_trip', distanceKm: 30, international: false }],
    ['trip to Mexico 7 nights for 2', { kind: 'travel', nights: 7, people: 2, international: true }],
    ['Netflix 16.99', { kind: 'subscription', monthlyPrice: null }],
    ['iPhone 1600', { kind: 'device', distanceKm: null }],
    ['puppy 800', { kind: 'pet' }],
    ['7 nights in Mexico', { kind: 'travel', nights: 7, international: true }],
    ['a week in Paris for two people', { kind: 'travel', nights: 7, people: 2, international: true }],
    ['weekend in Montreal', { kind: 'travel', nights: 2, international: false }],
    ['hockey game downtown 25 km away', { kind: 'drive_trip', distanceKm: 25 }],
    ['climbing gym 40 km round trip, 4 visits', { kind: 'drive_trip', distanceKm: 20, roundTrips: 4 }],
    ['concert tickets for 2', { kind: 'event', people: 2 }],
    ['gym membership $60 a month', { kind: 'fitness', monthlyPrice: 60 }],
    ['used Honda Civic', { kind: 'vehicle' }],
    ['new couch from IKEA', { kind: 'home' }],
    ['road bike', { kind: 'fitness' }],
    ['Spotify', { kind: 'subscription' }],
    ['birthday gift for mom', { kind: 'other' }],
    ['laptop for school', { kind: 'device' }],
  ];
  it.each(cases)('%s', (text, expected) => {
    expect(inferPurchaseContext(text)).toMatchObject(expected);
  });

  it('never invents numbers the user did not write', () => {
    const c = inferPurchaseContext('volleyball drop-in a short drive away');
    expect(c.kind).toBe('drive_trip');
    expect(c.distanceKm).toBeNull();
    expect(inferPurchaseContext('trip to Mexico').nights).toBeNull();
    expect(inferPurchaseContext('trip to Mexico').people).toBeNull();
    expect(inferPurchaseContext('iPhone 1600')).toMatchObject({ distanceKm: null, nights: null, people: null, monthlyPrice: null });
  });

  it('short names for sentences', () => {
    expect(purchaseName('volleyball drop-in 30 min drive')).toBe('volleyball drop-in');
    expect(purchaseName('7 nights in Mexico')).toBe('Mexico trip');
    expect(purchaseName('Netflix 16.99')).toBe('Netflix');
    expect(purchaseName('$1,600 iPhone')).toBe('iPhone');
    expect(purchaseName('gym membership $60 a month')).toBe('gym membership');
  });
});

describe('estimateTrueCost catalog', () => {
  it('volleyball: $10 drop-in 30 min drive ≈ $26 with gas and wear (minutes marked in the basis)', () => {
    const t = est('volleyball drop-in 30 min drive', 10);
    expect(byId(t, 'gas')).toMatchObject({ amount: 8.4, included: true, basis: '60 km (~30 min each way) × $0.14/km' });
    expect(byId(t, 'wear')).toMatchObject({ amount: 7.2, included: true, basis: '60 km × $0.12/km' });
    expect(byId(t, 'parking')?.included).toBe(false);
    expect(t.oneTimeTotal).toBe(25.6);
    expect(t.monthlyAdded).toBe(0);
    expect(trueCostIsMaterial(t)).toBe(true);
  });

  it('drive: parking defaults on for downtown, repeat visits multiply, unknown distance is labelled assumed', () => {
    const downtown = est('hockey game downtown 25 km away', 90);
    expect(byId(downtown, 'parking')?.included).toBe(true);
    const repeat = estimateTrueCost(10, blank('drive_trip', { distanceKm: 10, roundTrips: 4 }), ctx('ON'));
    expect(byId(repeat, 'gas')).toMatchObject({ amount: 11.2, basis: '4 × 20 km × $0.14/km' });
    expect(ASSUMPTIONS.gasPerKm).toBeCloseTo((ASSUMPTIONS.fuelLitresPer100Km / 100) * ASSUMPTIONS.gasPerLitre, 2);
    expect(byId(repeat, 'more_visits')).toMatchObject({ amount: 30, basis: '3 × $10' });
    const confirmed = estimateTrueCost(10, blank('drive_trip', { distanceKm: 20 }), ctx('ON', 'volleyball drop-in 30 min drive'));
    expect(byId(confirmed, 'gas')?.basis).toBe('40 km × $0.14/km');
    const unknown = estimateTrueCost(10, blank('drive_trip'), ctx('ON'));
    expect(byId(unknown, 'gas')?.basis).toContain('(assumed)');
  });

  it('travel: Mexico 7 nights for 2 at $2,400 — insurance, meals, roaming, airport on; vaccines/souvenirs off', () => {
    const t = est('trip to Mexico 7 nights for 2', 2400);
    expect(t.extras.map((e) => e.id)).toEqual(['travel_insurance', 'meals', 'roaming', 'airport', 'vaccines', 'souvenirs']);
    expect(byId(t, 'travel_insurance')).toMatchObject({ amount: 144, included: true, basis: '6% of $2,400 trip' });
    expect(byId(t, 'meals')).toMatchObject({ amount: 350, basis: '7 days × $25 × 2 people' });
    expect(byId(t, 'roaming')).toMatchObject({ amount: 140, included: true });
    expect(byId(t, 'vaccines')).toMatchObject({ included: false, amount: 180 });
    expect(byId(t, 'souvenirs')?.included).toBe(false);
    expect(t.oneTimeTotal).toBe(2400 + 144 + 350 + 140 + 60);
  });

  it('travel: domestic trips get no vaccines/roaming and insurance is off', () => {
    const t = est('weekend in Montreal', 600);
    expect(byId(t, 'vaccines')).toBeUndefined();
    expect(byId(t, 'roaming')).toBeUndefined();
    expect(byId(t, 'travel_insurance')?.included).toBe(false);
  });

  it('subscription: the sticker is the monthly charge (counted once) + tax; a year shown in the basis', () => {
    const t = est('Netflix 16.99', 16.99);
    expect(byId(t, 'monthly_fee')).toMatchObject({ timing: 'monthly', amount: 16.99, basis: '$16.99/mo + tax = $230 a year' });
    expect(byId(t, 'monthly_fee')?.range?.high).toBeGreaterThan(16.99);
    expect(byId(t, 'sales_tax')).toMatchObject({ timing: 'monthly', amount: 2.21, basis: '13% HST on $16.99/mo' });
    expect(t.oneTimeTotal).toBe(0);
    expect(t.monthlyAdded).toBe(19.2);
    expect(t.firstYearCost).toBe(230.4);
  });

  it('sales tax by province on a $1,600 iPhone', () => {
    const tax = (p: Province): number => byId(est('iPhone 1600', 1600, p), 'sales_tax')?.amount ?? -1;
    expect(tax('ON')).toBe(208);
    expect(tax('BC')).toBe(192);
    expect(tax('AB')).toBe(80);
    expect(tax('QC')).toBe(239.6);
    expect(tax('NS')).toBe(224);
    expect(byId(est('iPhone 1600', 1600, 'QC'), 'sales_tax')?.basis).toBe('5% GST + 9.975% QST on $1,600');
    expect(Object.keys(SALES_TAX)).toHaveLength(13);
  });

  it('device: tax + accessories on, protection plan off', () => {
    const t = est('iPhone 1600', 1600);
    expect(t.extras.map((e) => [e.id, e.included])).toEqual([['sales_tax', true], ['accessories', true], ['protection_plan', false]]);
    expect(t.oneTimeTotal).toBe(1600 + 208 + 80);
  });

  it('vehicle: tax, monthly insurance by age band, maintenance, registration', () => {
    const t = estimateTrueCost(20000, blank('vehicle'), { ...ctx('ON'), features: { ageBand: '18-24' } });
    expect(byId(t, 'insurance')).toMatchObject({ timing: 'monthly', amount: 300, range: { low: 200, high: 450 } });
    expect(byId(t, 'maintenance')?.timing).toBe('monthly');
    expect(t.monthlyAdded).toBe(400);
    expect(t.oneTimeTotal).toBe(20000 + 2600 + 150);
    expect(t.firstYearCost).toBe(t.oneTimeTotal + 4800);
  });

  it('pet: puppy food monthly, first-year vet + supplies on, insurance off; cats cost less', () => {
    const dog = est('puppy 800', 800);
    expect(dog.extras.map((e) => e.id)).toEqual(['pet_food', 'vet_first_year', 'pet_supplies', 'pet_insurance']);
    expect(dog.oneTimeTotal).toBe(800 + 900 + 250);
    expect(dog.monthlyAdded).toBe(70);
    expect(byId(dog, 'pet_insurance')?.included).toBe(false);
    expect(est('kitten adoption', 250).monthlyAdded).toBe(45);
  });

  it('event, fitness and home extras', () => {
    const e = est('concert tickets for 2', 200);
    expect(e.extras.map((x) => x.id)).toEqual(['ticket_fees', 'event_transport', 'event_food']);
    expect(byId(e, 'event_food')?.amount).toBe(60);
    const gym = est('gym membership $60 a month', 60);
    expect(gym.oneTimeTotal).toBe(0);
    expect(gym.monthlyAdded).toBe(60);
    const bike = est('road bike', 900);
    expect(bike.extras.map((x) => x.id)).toEqual(['sales_tax', 'accessories']);
    const couch = est('new couch from IKEA', 1200);
    expect(couch.extras.map((x) => [x.id, x.included])).toEqual([['sales_tax', true], ['delivery', true], ['assembly', false], ['disposal', false]]);
  });

  it("'other' gets sales tax only", () => {
    const t = est('birthday gift for mom', 50);
    expect(t.extras.map((x) => x.id)).toEqual(['sales_tax']);
    expect(t.oneTimeTotal).toBe(56.5);
  });

  it('every extra respects the label/basis limits and the 6-extra cap', () => {
    const items: Array<[string, number]> = [['trip to Mexico 7 nights for 2', 2400], ['volleyball drop-in 30 min drive', 10], ['puppy 800', 800],
      ['iPhone 1600', 1600], ['Netflix 16.99', 16.99], ['concert tickets for 2', 200], ['used car', 15000], ['wedding in Halifax tickets', 300]];
    for (const [item, price] of items) {
      const t = est(item, price);
      expect(t.extras.length).toBeLessThanOrEqual(MAX_EXTRAS);
      for (const x of t.extras) {
        expect(x.label.length).toBeLessThanOrEqual(EXTRA_LABEL_MAX);
        expect(x.basis.length).toBeLessThanOrEqual(EXTRA_BASIS_MAX);
        expect(Number.isFinite(x.amount)).toBe(true);
        if (x.range) expect(x.range.low).toBeLessThanOrEqual(x.range.high);
      }
      expect(t.isEstimate).toBe(true);
    }
  });
});

describe('overrides', () => {
  const ctxV = ctx('ON', 'volleyball drop-in 30 min drive');
  const c = inferPurchaseContext('volleyball drop-in 30 min drive');

  it('toggles and edits an extra (edited → userEdited)', () => {
    const t = estimateTrueCost(10, c, ctxV, [
      { id: 'wear', label: null, timing: null, included: false, amount: null },
      { id: 'gas', label: null, timing: null, included: true, amount: 12 },
      { id: 'parking', label: null, timing: null, included: true, amount: null },
    ]);
    expect(byId(t, 'wear')).toMatchObject({ included: false, userEdited: false });
    expect(byId(t, 'gas')).toMatchObject({ amount: 12, userEdited: true });
    expect(t.oneTimeTotal).toBe(10 + 12 + 10);
  });

  it('adds custom extras and keeps the 6 cap by dropping untouched, off catalog extras first', () => {
    const custom = (n: number, timing: 'one_time' | 'monthly' = 'one_time'): TrueCostOverride =>
      ({ id: `custom-${n}`, label: `Thing ${n}`, timing, included: true, amount: 5 });
    const t = estimateTrueCost(2400, inferPurchaseContext('trip to Mexico 7 nights for 2'), ctx('ON'), [custom(1), custom(2, 'monthly')]);
    expect(t.extras).toHaveLength(6);
    expect(byId(t, 'custom-1')).toMatchObject({ basis: 'Added by you', userEdited: true });
    expect(byId(t, 'souvenirs')).toBeUndefined();
    expect(byId(t, 'vaccines')).toBeUndefined();
    expect(t.monthlyAdded).toBe(5);
  });

  it('ignores invalid custom extras and unknown ids', () => {
    const t = estimateTrueCost(10, c, ctxV, [
      { id: 'custom-1', label: null, timing: null, included: true, amount: 5 },
      { id: 'made_up', label: 'x', timing: null, included: true, amount: 99 },
    ]);
    expect(t.extras.map((e) => e.id)).toEqual(['gas', 'wear', 'parking']);
  });

  it('turning off a subscription charge puts the sticker back into the one-time total', () => {
    const t = estimateTrueCost(16.99, blank('subscription'), ctx('ON'), [{ id: 'monthly_fee', label: null, timing: null, included: false, amount: null }]);
    expect(t.oneTimeTotal).toBe(16.99);
  });
});

describe('completeContext', () => {
  it('user-confirmed details win; invalid numbers become null', () => {
    const base = inferPurchaseContext('volleyball drop-in 30 min drive');
    expect(completeContext({ distanceKm: 12, roundTrips: 4 }, base)).toMatchObject({ kind: 'drive_trip', distanceKm: 12, roundTrips: 4 });
    expect(completeContext({ distanceKm: -3 }, base).distanceKm).toBeNull();
    expect(completeContext({ kind: 'travel', nights: null }, base)).toMatchObject({ kind: 'travel', nights: null });
    expect(completeContext(null, base)).toEqual(base);
  });
});
