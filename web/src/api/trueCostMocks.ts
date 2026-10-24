// Dev-only: canned true-cost catalog so the UI can be built before the backend answers.

import type { PurchaseContext, TrueCost, TrueCostExtra, TrueCostOverride } from '@shared/trueCost';

const r2 = (n: number): number => Math.round(n * 100) / 100;

function classify(item: string): PurchaseContext['kind'] {
  const t = item.toLowerCase();
  if (/netflix|spotify|subscription|disney|prime|membership|crave/.test(t)) return 'subscription';
  if (/mexico|trip|flight|vacation|hotel|cancun|travel/.test(t)) return 'travel';
  if (/iphone|phone|laptop|macbook|tv|console|ipad|headphones/.test(t)) return 'device';
  if (/volleyball|drop-in|dropin|gym|class|game|league|pickup/.test(t)) return 'drive_trip';
  return 'other';
}

export function mockTrueCost(item: string, price: number, ctx: Partial<PurchaseContext> | null | undefined, overrides: TrueCostOverride[] | null | undefined): TrueCost | null {
  const kind = ctx?.kind ?? classify(item);
  const context: PurchaseContext = {
    kind, distanceKm: ctx?.distanceKm ?? (kind === 'drive_trip' ? 30 : null), roundTrips: ctx?.roundTrips ?? (kind === 'drive_trip' ? 1 : null),
    nights: ctx?.nights ?? (kind === 'travel' ? 7 : null), people: ctx?.people ?? (kind === 'travel' ? 2 : null),
    international: kind === 'travel' ? true : null, monthlyPrice: ctx?.monthlyPrice ?? (kind === 'subscription' ? price : null),
  };
  let extras: TrueCostExtra[] = [];
  const e = (id: string, label: string, amount: number, basis: string, included = true, timing: TrueCostExtra['timing'] = 'one_time'): TrueCostExtra =>
    ({ id, label, timing, amount: r2(amount), range: null, basis, included, userEdited: false });
  if (kind === 'drive_trip') {
    const km = (context.distanceKm ?? 30) * 2 * (context.roundTrips ?? 1);
    extras = [e('gas', 'Gas for the drive', km * 0.17, `${km} km × $0.17/km`), e('wear', 'Wear on your car', km * 0.1, `${km} km × $0.10/km`), e('parking', 'Parking', 3.8, 'Typical for a rec centre')];
  } else if (kind === 'device') {
    extras = [e('tax', 'Sales tax (HST)', price * 0.13, '13% of the price'), e('case', 'Case and screen protector', 60, 'Typical accessory cost'), e('care', 'Extended warranty', price * 0.1, '10% of the price', false)];
  } else if (kind === 'travel') {
    const n = context.nights ?? 7; const ppl = context.people ?? 2;
    extras = [e('travel_insurance', 'Travel insurance', 70 * ppl, `${ppl} people × $70`), e('roaming', 'Phone roaming', 7 * 10, '7 days × $10/day'), e('airport', 'Airport costs', 45 * ppl, `${ppl} people × $45 (parking, bags)`), e('meals', 'Meals out', 50 * n * ppl, `${n} nights × ${ppl} × $50/day`), e('vaccines', 'Vaccines and checkups', 120, 'Typical travel clinic', false)];
  } else if (kind === 'subscription') {
    extras = [e('subscription', item.trim() || 'Subscription', context.monthlyPrice ?? price, 'Billed every month', true, 'monthly')];
  } else return null;

  extras = extras.map((x) => {
    const o = overrides?.find((v) => v.id === x.id);
    return o ? { ...x, included: o.included, amount: o.amount ?? x.amount, userEdited: o.amount !== null } : x;
  });
  for (const o of overrides ?? []) {
    if (o.id.startsWith('custom-') && !extras.some((x) => x.id === o.id)) {
      extras.push({ id: o.id, label: o.label ?? 'Other cost', timing: o.timing ?? 'one_time', amount: o.amount ?? 0, range: null, basis: 'Your estimate', included: o.included, userEdited: true });
    }
  }
  const base = kind === 'subscription' ? 0 : price;
  const oneTime = r2(base + extras.filter((x) => x.included && x.timing === 'one_time').reduce((s, x) => s + x.amount, 0));
  const monthly = r2(extras.filter((x) => x.included && x.timing === 'monthly').reduce((s, x) => s + x.amount, 0));
  return { context, basePrice: price, extras, oneTimeTotal: oneTime, monthlyAdded: monthly, firstYearCost: r2(oneTime + monthly * 12), isEstimate: true };
}
