// Recognise what kind of purchase this is ("volleyball drop-in 30 min drive" → drive_trip, 30 km) so the
// engine's true-cost catalog can list the commonly forgotten extras. The AI only classifies and extracts:
// every number it returns must appear in the user's own words (or be the price they typed); anything else
// is replaced by the deterministic keyword classifier's value (which reads numbers straight from the text).
import { z } from 'zod';
import type { PurchaseContext } from '../../../shared/trueCost.ts';
import { ASSUMPTIONS, inferPurchaseContext, PURCHASE_KINDS } from '../../engine/trueCost.ts';
import type { AiProvider } from '../provider.ts';
import { system, wrapUser } from '../prompts.ts';
import { numberInText } from './userNumbers.ts';

export interface ClassifyPurchaseInput {
  item: string;
  price: number;
  today: string;
  /** Abort the AI call when the caller stops waiting. */
  signal?: AbortSignal;
}

const KINDS = PURCHASE_KINDS as readonly [PurchaseContext['kind'], ...PurchaseContext['kind'][]];

export const purchaseSchema = z.object({
  kind: z.enum(KINDS),
  distanceKm: z.number().nullable(),
  drivingMinutes: z.number().nullable(),
  roundTrips: z.number().nullable(),
  nights: z.number().nullable(),
  people: z.number().nullable(),
  international: z.boolean().nullable(),
  monthlyPrice: z.number().nullable(),
});
type PurchaseOut = z.infer<typeof purchaseSchema>;

/** Keyword classifier: works with WAYMARK_AI=off and whenever the AI fails or times out. */
export function fallbackClassify(item: string): PurchaseContext {
  return inferPurchaseContext(item);
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;
const usable = (n: number | null, max: number): n is number => n !== null && Number.isFinite(n) && n > 0 && n <= max;

/**
 * Keep only AI numbers the user actually wrote. A number equal to the price is never a distance, a night
 * count or a head count. Minutes/hours of driving become km at the documented 1 km/min city estimate.
 */
export function contextFromAi(v: PurchaseOut, item: string, price: number): PurchaseContext {
  const fb = fallbackClassify(item);
  const lower = item.toLowerCase();
  const stated = (n: number): boolean => numberInText(n, item) && !same(n, price);

  let distanceKm = fb.distanceKm;
  if (usable(v.distanceKm, 5000) && (stated(v.distanceKm) || stated(v.distanceKm * 2))) {
    distanceKm = v.distanceKm;
  } else if (usable(v.drivingMinutes, 24 * 60) && (stated(v.drivingMinutes) || stated(v.drivingMinutes / 60))) {
    distanceKm = Math.round(v.drivingMinutes * ASSUMPTIONS.kmPerDrivingMinute * 10) / 10;
  }

  let nights = fb.nights;
  if (usable(v.nights, 365)) {
    const n = v.nights;
    const fromWeeks = n % 7 === 0 && (stated(n / 7) || (n === 7 && /\ba week\b/.test(lower)));
    if (stated(n) || fromWeeks || (n === 2 && /\bweekend\b/.test(lower)) || stated(n + 1)) nights = n;
  }

  const people = usable(v.people, 50) && stated(v.people) ? v.people : fb.people;
  const roundTrips = usable(v.roundTrips, 365) && (stated(v.roundTrips) || (v.roundTrips === 2 && /\btwice\b/.test(lower)))
    ? v.roundTrips : fb.roundTrips;
  const monthlyPrice = usable(v.monthlyPrice, 100_000) && (numberInText(v.monthlyPrice, item) || same(v.monthlyPrice, price))
    ? v.monthlyPrice : fb.monthlyPrice;

  return {
    kind: v.kind,
    distanceKm,
    roundTrips,
    nights: v.kind === 'travel' ? nights : null,
    people,
    international: v.international ?? fb.international,
    monthlyPrice,
  };
}

const INSTRUCTIONS = `Classify ONE purchase the user is considering and pull out ONLY details they actually wrote.
kind: drive_trip (an outing they drive to and back: a drop-in, game, appointment or visit that mentions a drive or distance), travel (a trip with travel or a stay), subscription (a recurring service), device (phone, laptop, console, TV, appliance), vehicle (buying a car, truck or motorcycle), pet, event (concert, game or show tickets, wedding), fitness (gym, classes, a sport, fitness gear), home (furniture, moving, renovation), other.
distanceKm: one-way kilometres only if the user wrote a number of km (half it if they said round trip); otherwise null.
drivingMinutes: one-way minutes of driving only if the user wrote minutes or hours of driving (hours × 60); otherwise null.
nights, people, roundTrips (how many times they will go): only numbers the user wrote ("a week" = 7 nights, "weekend" = 2 nights); otherwise null.
international: true if the destination is outside Canada (a country or foreign city, "abroad", "overseas"), false if inside Canada or a local drive, null if unknown.
monthlyPrice: only a per-month price the user wrote; otherwise null.
Never guess or estimate a number. The PRICE line is the price they typed; never use it as a distance, night count or head count.`;

export async function classifyPurchase(provider: AiProvider, input: ClassifyPurchaseInput): Promise<PurchaseContext> {
  const item = input.item.trim().slice(0, 300);
  try {
    const res = await provider.complete({
      task: 'classify_purchase',
      system: system(INSTRUCTIONS),
      prompt: `PRICE: $${Math.round(input.price * 100) / 100}\nPurchase: ${wrapUser(item)}`,
      schema: purchaseSchema,
      signal: input.signal,
    });
    if (res.ok) return contextFromAi(res.value, item, input.price);
  } catch {
    // fall through
  }
  return fallbackClassify(item);
}
