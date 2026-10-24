// True cost of a purchase: the commonly forgotten extras (gas + wear for a drive, insurance + meals for a trip,
// the yearly cost of a subscription, sales tax on a sticker price). Scout (AI) only classifies the purchase and
// pulls details the user said (see server/ai/tasks/classifyPurchase.ts); this catalog decides which extras apply
// and estimates every amount, with a basis line that shows the math and a low–high range.
//
// Rules:
// - ≤ 6 extras, most likely first. Likely costs default on; optional ones default off.
// - 'other' never gets an invented extra beyond sales tax.
// - A subscription's (or a monthly membership's) sticker price IS its monthly charge, so it is counted once, in
//   monthlyAdded (as the 'monthly_fee' extra), not again in oneTimeTotal. firstYearCost is then 12 × monthly.
// - Overrides: toggle or edit an extra (edited → userEdited), or add the user's own ('custom-<n>').
import type {
  PurchaseContext, PurchaseKind, TrueCost, TrueCostExtra, TrueCostOverride,
} from '../../shared/trueCost.ts';
import type { AgeBand, EconomySnapshot, Features, Province } from '../../shared/types.ts';
import { formatCad, round } from './format.ts';

export const TRUE_COST_REVIEWED_AT = '2026-10-24';
export const MAX_EXTRAS = 6;
export const EXTRA_LABEL_MAX = 32;
export const EXTRA_BASIS_MAX = 60;
/** Extras that change the price by more than this share OR this many dollars are "material" (named in reasons). */
export const MATERIAL_SHARE = 0.05;
export const MATERIAL_DOLLARS = 20;

export const PURCHASE_KINDS: readonly PurchaseKind[] = [
  'drive_trip', 'travel', 'subscription', 'device', 'vehicle', 'pet', 'event', 'fitness', 'home', 'other',
];

// ---------------------------------------------------------------------------
// Assumption tables (reviewedAt dates; sources are internal notes, never shown to users)
// ---------------------------------------------------------------------------

/**
 * Combined sales tax on goods and most services/digital subscriptions, by province (GST/HST + PST/RST/QST).
 * Reviewed 2026-10-24. Internal source: CRA GST/HST rate table + provincial PST/QST pages.
 * NS HST is 14% since 2025-04-01. BC, MB, QC and SK apply PST/RST/QST to streaming/digital services too.
 * Simplification: one combined rate per province (no category exemptions, used-vehicle private sales, etc.).
 */
export const SALES_TAX: Readonly<Record<Province, { rate: number; text: string }>> = {
  AB: { rate: 0.05, text: '5% GST' },
  BC: { rate: 0.12, text: '5% GST + 7% PST' },
  MB: { rate: 0.12, text: '5% GST + 7% RST' },
  NB: { rate: 0.15, text: '15% HST' },
  NL: { rate: 0.15, text: '15% HST' },
  NS: { rate: 0.14, text: '14% HST' },
  NT: { rate: 0.05, text: '5% GST' },
  NU: { rate: 0.05, text: '5% GST' },
  ON: { rate: 0.13, text: '13% HST' },
  PE: { rate: 0.15, text: '15% HST' },
  QC: { rate: 0.14975, text: '5% GST + 9.975% QST' },
  SK: { rate: 0.11, text: '5% GST + 6% PST' },
  YT: { rate: 0.05, text: '5% GST' },
};

/**
 * Every other estimate. Reviewed 2026-10-24.
 * Internal sources: NRCan fuel-consumption ratings (real-world mid-size ≈ 9 L/100 km), Kalibrate/StatCan average
 * regular pump price (≈ $1.55/L, fall 2026), CAA Driving Costs (maintenance + tires + mileage-driven depreciation
 * ≈ $0.12/km), carrier roaming day-pass pricing ($10–16/day; eSIM ≈ $3/day), travel-insurer quotes (4–10% of trip),
 * travel-clinic fee schedules, OVMA/pet-insurer first-year cost guides, Ticket Sales Act fee ranges, IBC/insurer
 * average premiums by age. Gas price is a flat assumption (not CPI-adjusted) to keep the basis line simple.
 */
export const ASSUMPTIONS = {
  reviewedAt: TRUE_COST_REVIEWED_AT,
  fuelLitresPer100Km: 9,
  gasPerLitre: 1.55,
  gasPerKm: 0.14,                 // 9 L/100 km × $1.55/L ≈ $0.14/km (rounded so the basis math adds up)
  gasPerKmRange: [0.09, 0.2] as const,
  wearPerKm: 0.12,
  wearPerKmRange: [0.06, 0.2] as const,
  defaultOneWayKm: 15,            // when the user gave no distance: a typical local trip, labelled "assumed"
  kmPerDrivingMinute: 1,          // city driving estimate, used only when the user gave minutes/hours of driving
  parkingPerTrip: 10,
  parkingRange: [0, 25] as const,
  travelInsuranceShare: 0.06,
  travelInsuranceRange: [0.04, 0.1] as const,
  vaccinesPerPerson: 90,
  vaccinesRange: [0, 250] as const,
  roamingPerDay: 10,
  roamingRange: [3, 16] as const,
  defaultTripDays: 7,
  airportTransfer: 60,
  airportRange: [20, 150] as const,
  mealsPerPersonDay: 25,
  mealsRange: [10, 60] as const,
  souvenirsShare: 0.05,
  souvenirsRange: [0.02, 0.1] as const,
  priceIncreaseShare: 0.15,       // subscription price hikes within a year (high end of the range)
  accessoriesShare: 0.05,
  accessoriesMin: 20,
  accessoriesMax: 150,
  protectionShare: 0.12,
  protectionRange: [0.08, 0.2] as const,
  vehicleRegistration: 150,
  vehicleRegistrationRange: [50, 300] as const,
  vehicleMaintenanceMonthly: 100,
  vehicleMaintenanceRange: [60, 150] as const,
  ticketFeeShare: 0.12,
  ticketFeeRange: [0, 0.25] as const,
  eventTransport: 25,
  eventTransportRange: [10, 50] as const,
  eventFoodPerPerson: 30,
  eventFoodRange: [15, 60] as const,
  gymInitiation: 50,
  gymInitiationRange: [0, 150] as const,
  fitnessGear: 60,
  fitnessGearRange: [20, 200] as const,
  homeDelivery: 90,
  homeDeliveryRange: [0, 200] as const,
  homeAssembly: 100,
  homeAssemblyRange: [0, 300] as const,
  homeDisposal: 60,
  homeDisposalRange: [0, 150] as const,
} as const;

/** Monthly car insurance by age band (CAD, typical full coverage; province matters a lot, hence the wide range). */
export const VEHICLE_INSURANCE: Readonly<Record<AgeBand, { monthly: number; low: number; high: number }>> = {
  '18-24': { monthly: 300, low: 200, high: 450 },
  '25-34': { monthly: 200, low: 140, high: 300 },
  '35-44': { monthly: 170, low: 120, high: 260 },
  '45-54': { monthly: 150, low: 110, high: 230 },
  '55-64': { monthly: 140, low: 100, high: 220 },
  '65+': { monthly: 140, low: 100, high: 220 },
};

/** Pet costs (dog vs cat; 'pet' uses the dog numbers as the cautious default). */
export const PET_COSTS = {
  dog: { food: 70, foodRange: [40, 120], vet: 900, vetRange: [500, 1500], supplies: 250, suppliesRange: [150, 500], insurance: 50, insuranceRange: [30, 90] },
  cat: { food: 45, foodRange: [30, 80], vet: 700, vetRange: [400, 1200], supplies: 200, suppliesRange: [100, 400], insurance: 30, insuranceRange: [20, 50] },
} as const;

// ---------------------------------------------------------------------------
// Deterministic classification from the user's own words (also the AI fallback)
// ---------------------------------------------------------------------------

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fourteen: 14, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, sixty: 60, ninety: 90,
};
const NUM = '(\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|twenty|thirty|forty-five|forty|sixty|ninety)';
const toNum = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const n = /^\d/.test(s) ? Number(s) : NUMBER_WORDS[s] ?? null;
  return n !== null && Number.isFinite(n) && n > 0 ? n : null;
};

/** Destinations outside Canada (international) vs inside (domestic). */
const INTERNATIONAL_RE = /\b(abroad|overseas|international|flights? to|fly(ing)? to|mexico|cancun|cuba|dominican|punta cana|jamaica|bahamas|caribbean|aruba|barbados|usa|u\.s\.|united states|the states|florida|orlando|miami|las vegas|vegas|new york|nyc|california|los angeles|hawaii|seattle|boston|chicago|europe|france|paris|italy|rome|spain|barcelona|portugal|lisbon|uk|england|london|ireland|scotland|germany|greece|iceland|netherlands|amsterdam|japan|tokyo|korea|seoul|china|india|thailand|vietnam|philippines|bali|indonesia|australia|new zealand|costa rica|peru|colombia|brazil|argentina|morocco|egypt|turkey|dubai|disney ?world)\b/;
const DOMESTIC_RE = /\b(toronto|montreal|montréal|vancouver|calgary|edmonton|ottawa|winnipeg|halifax|quebec city|banff|jasper|whistler|niagara|muskoka|cottage|victoria|kelowna|tofino|pei|nova scotia|newfoundland|canada)\b/;

const TRAVEL_RE = /\b(trip|vacation|holiday|getaway|flights?|hotel|airbnb|resort|cruise|all[- ]inclusive|nights?|honeymoon|backpacking|cottage|cabin|camping)\b/;
/** "a week in Paris", "weekend in Montreal", "2 weeks away". */
const STAY_RE = /\bweeks? (in|at|away|off)\b|\bweekend (in|at|away|trip|getaway)\b|\bweekend$/;
const DRIVE_RE = /\b(drive|driving|road ?trip|km|kms|kilomet(?:re|er)s?)\b|\bmin(ute)?s? away\b|\bhours? away\b/;
const SUBSCRIPTION_RE = /\b(netflix|spotify|disney ?(\+|plus)|crave|prime video|amazon prime|youtube (premium|tv)|apple (music|tv|one)|icloud|hbo|max|paramount|chatgpt|xbox game pass|game pass|playstation plus|ps plus|subscription|streaming|patreon|audible|dazn|sirius ?xm)\b|\bper month\b|\ba month\b|\/ ?mo(nth)?\b|\bmonthly\b/;
const FITNESS_GEAR_RE = /\b(bike|bicycle|e-?bike|treadmill|peloton|rowing machine|weights|dumbbells|skis|snowboard|skates|racket|racquet|golf clubs|running shoes|yoga mat|kayak|paddle ?board|wetsuit)\b/;
const FITNESS_RE = /\b(gym|yoga|pilates|crossfit|spin class|class(es)?|drop[- ]in|league|climbing|bouldering|volleyball|basketball|soccer|hockey|badminton|tennis|pickleball|golf|swim(ming)?|martial arts|karate|boxing|bootcamp|personal trainer|lessons?|ski pass|lift tickets?|membership|fitness|marathon|5k|10k)\b/;
const VEHICLE_RE = /\b(car|truck|suv|minivan|van|vehicle|motorcycle|motorbike|sedan|hatchback|pickup|scooter|honda|toyota|ford|hyundai|kia|mazda|subaru|tesla|volkswagen|vw|chevrolet|chevy|nissan|jeep|bmw|audi|lexus)\b/;
const PET_RE = /\b(puppy|kitten|dog|cat|pet|adopt(ion)?|rescue)\b/;
const CAT_RE = /\b(kitten|cat)\b/;
const EVENT_RE = /\b(concert|tickets?|festival|wedding|gala|show|play|theatre|theater|musical|comedy|game day|playoffs?|leafs|raptors|blue jays|jays|canucks|oilers|flames|canadiens|habs|senators|jets|whitecaps|tfc|nhl|nba|mlb|nfl|cfl)\b/;
const DEVICE_RE = /\b(i?phone|android|samsung|galaxy|pixel|laptop|macbook|computer|pc|desktop|monitor|tablet|ipad|console|ps5|playstation|xbox|nintendo|switch|tv|television|camera|headphones|airpods|earbuds|smart ?watch|apple watch|watch|appliance|fridge|refrigerator|washer|dryer|dishwasher|microwave|stove|oven|vacuum|dyson|air fryer|espresso machine|printer|speaker)\b/;
const HOME_RE = /\b(couch|sofa|sectional|furniture|bed|bed ?frame|mattress|table|desk|chair|dresser|wardrobe|bookshelf|shelf|rug|renovation|reno|moving|movers|kitchen|bathroom|flooring|ikea|patio set|crib)\b/;

/** Words that make parking likely for a drive (downtown, events, hospitals, airports). */
export const PARKING_RE = /\b(downtown|centre|center|stadium|arena|concert|game|airport|hospital|festival|event|mall|uptown|city hall|parking)\b/;

function kindOf(lower: string, hasNights: boolean, hasDriveDistance: boolean): PurchaseKind {
  const noRoundTrip = lower.replace(/\bround[- ]?trips?\b/g, ' ');
  if (hasNights || (TRAVEL_RE.test(noRoundTrip) && !/\b(day|drop[- ]in)\b/.test(lower))) return 'travel';
  if (STAY_RE.test(lower) || (INTERNATIONAL_RE.test(lower) && !DRIVE_RE.test(lower) && !EVENT_RE.test(lower))) return 'travel';
  if (hasDriveDistance || DRIVE_RE.test(lower)) return 'drive_trip';
  if (FITNESS_GEAR_RE.test(lower)) return 'fitness';
  if (VEHICLE_RE.test(lower) && !/\b(car (wash|insurance|payment)|uber|taxi)\b/.test(lower)) return 'vehicle';
  if (PET_RE.test(lower)) return 'pet';
  if (EVENT_RE.test(lower)) return 'event';
  if (FITNESS_RE.test(lower)) return 'fitness';
  if (SUBSCRIPTION_RE.test(lower)) return 'subscription';
  if (DEVICE_RE.test(lower)) return 'device';
  if (HOME_RE.test(lower)) return 'home';
  return 'other';
}

/** One-way km the user gave ("25 km away", "60 km round trip"), else minutes/hours of driving at 1 km/min. */
function distanceFrom(lower: string): { km: number; fromMinutes: boolean } | null {
  const km = new RegExp(`${NUM}\\s*(?:-\\s*)?(?:km|kms|kilomet(?:re|er)s?)\\b(\\s*(?:round[- ]?trip|return|there and back))?`).exec(lower);
  const kmValue = toNum(km?.[1]);
  if (km && kmValue !== null) return { km: km[2] ? kmValue / 2 : kmValue, fromMinutes: false };
  const mins = new RegExp(`${NUM}\\s*(?:-\\s*)?(min|mins|minutes?|hours?|hrs?|hr)\\b`).exec(lower);
  const minValue = toNum(mins?.[1]);
  if (mins && minValue !== null && /\b(drive|driving|away|by car|road)\b/.test(lower)) {
    const minutes = /^h/.test(mins[2] ?? '') ? minValue * 60 : minValue;
    return { km: minutes * ASSUMPTIONS.kmPerDrivingMinute, fromMinutes: true };
  }
  return null;
}

/** True when the distance came from minutes/hours of driving, not km (for the basis line). */
export function distanceFromMinutes(text: string): boolean {
  return distanceFrom(text.toLowerCase())?.fromMinutes ?? false;
}

function nightsFrom(lower: string): number | null {
  const nights = toNum(new RegExp(`${NUM}\\s*(?:-\\s*)?nights?\\b`).exec(lower)?.[1]);
  if (nights !== null) return nights;
  const weeks = new RegExp(`${NUM}\\s*(?:-\\s*)?weeks?\\b`).exec(lower);
  const w = toNum(weeks?.[1]);
  if (w !== null && !/\b(a|per|every|each)\s+week\b.*\b(times?|visits?)\b/.test(lower)) return w * 7;
  if (/\bweekend\b/.test(lower)) return 2;
  const days = toNum(new RegExp(`${NUM}\\s*(?:-\\s*)?days?\\b`).exec(lower)?.[1]);
  return days !== null && days > 1 ? days - 1 : null;
}

function peopleFrom(lower: string): number | null {
  const explicit = new RegExp(`${NUM}\\s+(?:people|persons|adults|of us|travellers|travelers|guests|tickets|friends)\\b`).exec(lower);
  const n = toNum(explicit?.[1]);
  if (n !== null && explicit?.[1] !== 'a' && explicit?.[1] !== 'an') return n;
  const forN = new RegExp(`\\bfor\\s+${NUM}\\b(?!\\s*(?:\\$|dollars|bucks|nights?|days?|weeks?|months?|hours?|hrs?|min|mins|minutes?|km|years?|x\\b|times?|visits?|people|persons|adults|guests))`).exec(lower);
  const f = toNum(forN?.[1]);
  if (f !== null && forN?.[1] !== 'a' && forN?.[1] !== 'an' && f <= 20) return f;
  return null;
}

function roundTripsFrom(lower: string): number | null {
  if (/\btwice\b/.test(lower)) return 2;
  const m = new RegExp(`${NUM}\\s*(?:x\\b|times?\\b|visits?\\b|sessions?\\b|drop[- ]ins\\b|games\\b|classes\\b)`).exec(lower);
  const n = toNum(m?.[1]);
  return n !== null && m?.[1] !== 'a' && m?.[1] !== 'an' ? n : null;
}

function monthlyFrom(lower: string): number | null {
  const m = /\$?\s?(\d+(?:\.\d{1,2})?)\s*(?:\$\s*)?(?:\/\s?mo(?:nth)?\b|a month\b|per month\b|monthly\b|each month\b|every month\b)/.exec(lower);
  return toNum(m?.[1]);
}

function internationalFrom(lower: string, kind: PurchaseKind): boolean | null {
  if (INTERNATIONAL_RE.test(lower)) return true;
  if (DOMESTIC_RE.test(lower)) return false;
  return kind === 'drive_trip' ? false : null;
}

/**
 * Keyword + pattern classification of the user's own words. Numbers are only ever taken from the text
 * (minutes/hours of driving become km at 1 km/min; "a week" = 7 nights; "weekend" = 2 nights); else null.
 */
export function inferPurchaseContext(text: string): PurchaseContext {
  const lower = text.toLowerCase().replace(/\s+/g, ' ');
  const distance = distanceFrom(lower);
  const nights = nightsFrom(lower);
  const kind = kindOf(lower, new RegExp(`${NUM}\\s*(?:-\\s*)?nights?\\b`).test(lower), distance !== null && !/\bnights?\b/.test(lower));
  return {
    kind,
    distanceKm: distance ? round(distance.km, 1) : null,
    roundTrips: roundTripsFrom(lower),
    nights: kind === 'travel' ? nights : null,
    people: peopleFrom(lower),
    international: kind === 'travel' || kind === 'drive_trip' ? internationalFrom(lower, kind) : null,
    monthlyPrice: monthlyFrom(lower),
  };
}

/** The short name used in sentences: "volleyball drop-in" from "volleyball drop-in 30 min drive". */
export function purchaseName(item: string): string {
  const stay = /^\s*(?:\d+|a|one|two|three|four|five|six|seven|ten|fourteen)\s+(?:nights?|days?|weeks?)\s+(?:in|at)\s+(.+)$/i.exec(item);
  if (stay?.[1]) return `${purchaseName(stay[1].trim())} trip`.slice(0, 40);
  const noMoney = item.replace(/\$\s?\d[\d,]*(\.\d+)?/g, ' ')
    .replace(/\s*(?:\/\s?mo(?:nth)?|(?:a|per|each|every) month|monthly)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const cut = /^(.{3,}?)(?:\s*[,(–—-]\s+|\s+(?:\d|for\b|at\b|about\b|around\b|that\b|which\b|with\b))/i.exec(noMoney);
  const name = (cut?.[1] ?? noMoney).trim().replace(/[.,;:!?]+$/, '');
  return (name.length > 0 ? name : 'purchase').slice(0, 40);
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

export interface TrueCostContext {
  province: Province;
  features: Pick<Features, 'ageBand'>;
  economy: EconomySnapshot | null;
  today: string;
  /** The user's words, for a few wording/default hints (parking, dog vs cat, gear vs class). Optional. */
  item?: string;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** "$16.99" below $100 with cents, "$1,600" otherwise. */
function money(n: number): string {
  return Math.abs(n) < 100 && Math.abs(n % 1) > 0.004 ? formatCad(n, true) : formatCad(n);
}

const pct = (share: number): string => `${round(share * 100, 3)}%`;

function extra(
  id: string, label: string, timing: TrueCostExtra['timing'], amount: number,
  range: readonly [number, number] | null, basis: string, included: boolean,
): TrueCostExtra {
  const safe = (n: number): number => (Number.isFinite(n) ? round(Math.max(0, n), 2) : 0);
  return {
    id, label: clip(label, EXTRA_LABEL_MAX), timing, amount: safe(amount),
    range: range ? { low: safe(Math.min(range[0], range[1])), high: safe(Math.max(range[0], range[1])) } : null,
    basis: clip(basis, EXTRA_BASIS_MAX), included, userEdited: false,
  };
}

function salesTax(price: number, province: Province, timing: TrueCostExtra['timing'] = 'one_time'): TrueCostExtra {
  const tax = SALES_TAX[province];
  const amount = price * tax.rate;
  const per = timing === 'monthly' ? '/mo' : '';
  return extra('sales_tax', 'Sales tax', timing, amount, [amount, amount], `${tax.text} on ${money(price)}${per}`, true);
}

const timesTrips = (trips: number): string => (trips > 1 ? `${trips} × ` : '');

function driveExtras(price: number, c: PurchaseContext, ctx: TrueCostContext): TrueCostExtra[] {
  const A = ASSUMPTIONS;
  const trips = Math.max(1, Math.round(c.roundTrips ?? 1));
  const assumed = c.distanceKm === null;
  const oneWay = c.distanceKm ?? A.defaultOneWayKm;
  const roundKm = round(oneWay * 2, 1);
  const totalKm = roundKm * trips;
  // "(~30 min each way)" only when this distance is the one converted from the user's minutes of driving.
  const said = ctx.item !== undefined ? distanceFrom(ctx.item.toLowerCase()) : null;
  const minutes = !assumed && said !== null && said.fromMinutes && Math.abs(said.km - oneWay) < 0.05;
  const kmText = assumed
    ? `${roundKm} km (assumed)`
    : minutes ? `${roundKm} km (~${round(oneWay / A.kmPerDrivingMinute)} min each way)` : `${roundKm} km`;
  const out = [
    extra('gas', 'Gas for the drive', 'one_time', totalKm * A.gasPerKm,
      [totalKm * A.gasPerKmRange[0], totalKm * A.gasPerKmRange[1]], `${timesTrips(trips)}${kmText} × $${A.gasPerKm.toFixed(2)}/km`, true),
    extra('wear', 'Car wear & upkeep', 'one_time', totalKm * A.wearPerKm,
      [totalKm * A.wearPerKmRange[0], totalKm * A.wearPerKmRange[1]], `${timesTrips(trips)}${roundKm} km × $${A.wearPerKm.toFixed(2)}/km`, true),
    extra('parking', 'Parking', 'one_time', A.parkingPerTrip * trips,
      [A.parkingRange[0] * trips, A.parkingRange[1] * trips], `${timesTrips(trips)}about $${A.parkingPerTrip} a visit, if you pay`,
      PARKING_RE.test((ctx.item ?? '').toLowerCase())),
  ];
  if (trips > 1 && price > 0) {
    out.push(extra('more_visits', `The other ${trips - 1} visits`, 'one_time', price * (trips - 1), null, `${trips - 1} × ${money(price)}`, true));
  }
  return out;
}

function travelExtras(price: number, c: PurchaseContext): TrueCostExtra[] {
  const A = ASSUMPTIONS;
  const people = Math.max(1, Math.round(c.people ?? 1));
  const days = c.nights !== null ? Math.max(1, Math.round(c.nights)) : A.defaultTripDays;
  const daysText = c.nights !== null ? `${days} days` : `${days} days (assumed)`;
  const ppl = people > 1 ? ` × ${people} people` : '';
  const phones = people > 1 ? ` × ${people} phones` : '';
  const intl = c.international === true;
  const out: TrueCostExtra[] = [
    extra('travel_insurance', 'Travel insurance', 'one_time', price * A.travelInsuranceShare,
      [price * A.travelInsuranceRange[0], price * A.travelInsuranceRange[1]], `${pct(A.travelInsuranceShare)} of ${money(price)} trip`, intl),
    extra('meals', 'Meals beyond the plan', 'one_time', days * A.mealsPerPersonDay * people,
      [days * A.mealsRange[0] * people, days * A.mealsRange[1] * people], `${daysText} × $${A.mealsPerPersonDay}${ppl}`, true),
  ];
  if (intl) {
    out.push(extra('roaming', 'Phone roaming / eSIM', 'one_time', days * A.roamingPerDay * people,
      [days * A.roamingRange[0] * people, days * A.roamingRange[1] * people], `${daysText} × $${A.roamingPerDay}/day${phones}`, true));
  }
  out.push(extra('airport', 'Airport ride or parking', 'one_time', A.airportTransfer,
    [A.airportRange[0], A.airportRange[1]], `About $${A.airportTransfer} there and back`, intl));
  if (intl) {
    out.push(extra('vaccines', 'Vaccines / travel clinic', 'one_time', A.vaccinesPerPerson * people,
      [A.vaccinesRange[0] * people, A.vaccinesRange[1] * people], `If your destination needs them: $${A.vaccinesPerPerson}${ppl}`, false));
  }
  out.push(extra('souvenirs', 'Souvenirs & gifts', 'one_time', price * A.souvenirsShare,
    [price * A.souvenirsRange[0], price * A.souvenirsRange[1]], `${pct(A.souvenirsShare)} of ${money(price)}`, false));
  return out;
}

function subscriptionExtras(price: number, c: PurchaseContext, ctx: TrueCostContext): TrueCostExtra[] {
  const monthly = c.monthlyPrice ?? price;
  const yearly = monthly * 12 * (1 + SALES_TAX[ctx.province].rate);
  return [
    extra('monthly_fee', 'Charged every month', 'monthly', monthly, [monthly, monthly * (1 + ASSUMPTIONS.priceIncreaseShare)],
      `${money(monthly)}/mo + tax = ${formatCad(yearly)} a year`, true),
    salesTax(monthly, ctx.province, 'monthly'),
  ];
}

function deviceExtras(price: number, ctx: TrueCostContext): TrueCostExtra[] {
  const A = ASSUMPTIONS;
  const acc = Math.min(A.accessoriesMax, Math.max(A.accessoriesMin, price * A.accessoriesShare));
  return [
    salesTax(price, ctx.province),
    extra('accessories', 'Case & accessories', 'one_time', acc, [A.accessoriesMin, Math.max(acc, A.accessoriesMax)],
      `About ${pct(A.accessoriesShare)} of ${money(price)}`, true),
    extra('protection_plan', 'Protection plan', 'one_time', price * A.protectionShare,
      [price * A.protectionRange[0], price * A.protectionRange[1]], `Optional: about ${pct(A.protectionShare)} of ${money(price)}`, false),
  ];
}

function vehicleExtras(price: number, ctx: TrueCostContext): TrueCostExtra[] {
  const A = ASSUMPTIONS;
  const ins = VEHICLE_INSURANCE[ctx.features.ageBand];
  return [
    salesTax(price, ctx.province),
    extra('insurance', 'Car insurance', 'monthly', ins.monthly, [ins.low, ins.high],
      `Typical for ages ${ctx.features.ageBand}: $${ins.low}–$${ins.high}/mo`, true),
    extra('maintenance', 'Maintenance & tires', 'monthly', A.vehicleMaintenanceMonthly,
      [A.vehicleMaintenanceRange[0], A.vehicleMaintenanceRange[1]], `About $${A.vehicleMaintenanceMonthly}/mo set aside`, true),
    extra('registration', 'Registration & plates', 'one_time', A.vehicleRegistration,
      [A.vehicleRegistrationRange[0], A.vehicleRegistrationRange[1]], 'Plates, transfer and safety check', true),
  ];
}

function petExtras(ctx: TrueCostContext): TrueCostExtra[] {
  const isCat = CAT_RE.test((ctx.item ?? '').toLowerCase());
  const p = isCat ? PET_COSTS.cat : PET_COSTS.dog;
  const animal = isCat ? 'cat' : 'dog';
  return [
    extra('pet_food', 'Food', 'monthly', p.food, p.foodRange, `Typical ${animal}: $${p.foodRange[0]}–$${p.foodRange[1]}/mo`, true),
    extra('vet_first_year', 'First-year vet care', 'one_time', p.vet, p.vetRange, 'Shots, spay/neuter, checkups', true),
    extra('pet_supplies', 'Supplies', 'one_time', p.supplies, p.suppliesRange, 'Bed, crate, leash, bowls, toys', true),
    extra('pet_insurance', 'Pet insurance', 'monthly', p.insurance, p.insuranceRange, `Optional: $${p.insuranceRange[0]}–$${p.insuranceRange[1]}/mo`, false),
  ];
}

function eventExtras(price: number, c: PurchaseContext, ctx: TrueCostContext): TrueCostExtra[] {
  const A = ASSUMPTIONS;
  const people = Math.max(1, Math.round(c.people ?? 1));
  const ppl = people > 1 ? ` × ${people} people` : '';
  return [
    extra('ticket_fees', 'Ticket fees', 'one_time', price * A.ticketFeeShare,
      [price * A.ticketFeeRange[0], price * A.ticketFeeRange[1]], `About ${pct(A.ticketFeeShare)} of ${money(price)} if not shown`, true),
    extra('event_transport', 'Parking or transit', 'one_time', A.eventTransport,
      [A.eventTransportRange[0], A.eventTransportRange[1]], `About $${A.eventTransport} there and back`, true),
    extra('event_food', 'Food & drinks', 'one_time', A.eventFoodPerPerson * people,
      [A.eventFoodRange[0] * people, A.eventFoodRange[1] * people], `About $${A.eventFoodPerPerson}${ppl}`, true),
  ].concat(ctx.item !== undefined && /\bwedding\b/i.test(ctx.item)
    ? [extra('gift', 'Gift', 'one_time', 100, [50, 200], 'A typical wedding gift', false)]
    : []);
}

function fitnessExtras(price: number, c: PurchaseContext, ctx: TrueCostContext): TrueCostExtra[] {
  const A = ASSUMPTIONS;
  const lower = (ctx.item ?? '').toLowerCase();
  if (FITNESS_GEAR_RE.test(lower)) {
    const acc = Math.min(A.accessoriesMax, Math.max(A.accessoriesMin, price * A.accessoriesShare * 2));
    return [
      salesTax(price, ctx.province),
      extra('accessories', 'Gear & accessories', 'one_time', acc, [A.accessoriesMin, Math.max(acc, A.accessoriesMax)],
        `About ${pct(A.accessoriesShare * 2)} of ${money(price)}`, true),
    ];
  }
  const out: TrueCostExtra[] = [];
  const membership = c.monthlyPrice !== null || /\b(gym|membership)\b/.test(lower);
  const trips = Math.max(1, Math.round(c.roundTrips ?? 1));
  if (c.monthlyPrice !== null) {
    out.push(extra('monthly_fee', 'Membership every month', 'monthly', c.monthlyPrice,
      [c.monthlyPrice, c.monthlyPrice * (1 + A.priceIncreaseShare)], `${money(c.monthlyPrice)}/mo is ${formatCad(c.monthlyPrice * 12)} a year`, true));
  } else if (trips > 1 && price > 0) {
    out.push(extra('more_visits', `The other ${trips - 1} visits`, 'one_time', price * (trips - 1), null, `${trips - 1} × ${money(price)}`, true));
  }
  out.push(extra('initiation', 'Sign-up fee', 'one_time', A.gymInitiation,
    [A.gymInitiationRange[0], A.gymInitiationRange[1]], 'Many gyms charge one to join', membership && c.monthlyPrice !== price));
  out.push(extra('fitness_gear', 'Gear', 'one_time', A.fitnessGear,
    [A.fitnessGearRange[0], A.fitnessGearRange[1]], 'Shoes, mat or equipment, if needed', false));
  return out;
}

function homeExtras(price: number, ctx: TrueCostContext): TrueCostExtra[] {
  const A = ASSUMPTIONS;
  const service = /\b(renovation|reno|moving|movers|contractor)\b/.test((ctx.item ?? '').toLowerCase());
  if (service) return [salesTax(price, ctx.province)];
  return [
    salesTax(price, ctx.province),
    extra('delivery', 'Delivery', 'one_time', A.homeDelivery, [A.homeDeliveryRange[0], A.homeDeliveryRange[1]], `About $${A.homeDelivery} for big items`, true),
    extra('assembly', 'Assembly or installation', 'one_time', A.homeAssembly, [A.homeAssemblyRange[0], A.homeAssemblyRange[1]], 'If you pay someone to do it', false),
    extra('disposal', 'Removing the old one', 'one_time', A.homeDisposal, [A.homeDisposalRange[0], A.homeDisposalRange[1]], 'Haul-away fee, if needed', false),
  ];
}

function catalog(price: number, c: PurchaseContext, ctx: TrueCostContext): TrueCostExtra[] {
  switch (c.kind) {
    case 'drive_trip': return driveExtras(price, c, ctx);
    case 'travel': return travelExtras(price, c);
    case 'subscription': return subscriptionExtras(price, c, ctx);
    case 'device': return deviceExtras(price, ctx);
    case 'vehicle': return vehicleExtras(price, ctx);
    case 'pet': return petExtras(ctx);
    case 'event': return eventExtras(price, c, ctx);
    case 'fitness': return fitnessExtras(price, c, ctx);
    case 'home': return homeExtras(price, ctx);
    case 'other': return [salesTax(price, ctx.province)];
  }
}

// ---------------------------------------------------------------------------
// Overrides + totals
// ---------------------------------------------------------------------------

function applyOverrides(extras: TrueCostExtra[], overrides: readonly TrueCostOverride[]): TrueCostExtra[] {
  const byId = new Map(overrides.map((o) => [o.id, o]));
  const edited = extras.map((e) => {
    const o = byId.get(e.id);
    if (!o) return e;
    const amount = o.amount !== null && Number.isFinite(o.amount) ? round(Math.max(0, o.amount), 2) : null;
    return { ...e, included: o.included, amount: amount ?? e.amount, userEdited: amount !== null && amount !== e.amount };
  });
  const known = new Set(extras.map((e) => e.id));
  const custom = overrides
    .filter((o) => /^custom-[\w-]{1,20}$/.test(o.id) && !known.has(o.id))
    .filter((o) => (o.label ?? '').trim().length > 0 && o.amount !== null && Number.isFinite(o.amount) && o.amount >= 0)
    .slice(0, MAX_EXTRAS)
    .map((o): TrueCostExtra => ({
      id: o.id, label: clip((o.label ?? '').trim(), EXTRA_LABEL_MAX), timing: o.timing ?? 'one_time',
      amount: round(o.amount ?? 0, 2), range: null, basis: 'Added by you', included: o.included, userEdited: true,
    }));
  // Make room for the user's own extras: drop catalog extras that are off (and untouched) from the end first.
  const slots = MAX_EXTRAS - custom.length;
  const kept = [...edited];
  while (kept.length > slots) {
    let drop = -1;
    for (let i = kept.length - 1; i >= 0; i--) {
      const e = kept[i];
      if (e && !e.included && !e.userEdited) { drop = i; break; }
    }
    kept.splice(drop >= 0 ? drop : kept.length - 1, 1);
  }
  return [...kept, ...custom].slice(0, MAX_EXTRAS);
}

/** True when the sticker price is itself the monthly charge (subscription, or a membership quoted per month). */
function baseIsMonthly(price: number, c: PurchaseContext): boolean {
  if (c.kind === 'subscription') return c.monthlyPrice === null || Math.abs(c.monthlyPrice - price) < 0.005;
  return c.kind === 'fitness' && c.monthlyPrice !== null && Math.abs(c.monthlyPrice - price) < 0.005;
}

/** Fill in the defaults the catalog needs from a partial (user-confirmed) context. */
export function completeContext(partial: Partial<PurchaseContext> | null | undefined, base: PurchaseContext): PurchaseContext {
  const out: PurchaseContext = { ...base };
  if (!partial) return out;
  const pos = (n: number | null | undefined, max: number): number | null | undefined =>
    n === undefined ? undefined : n === null ? null : Number.isFinite(n) && n > 0 && n <= max ? n : null;
  if (partial.kind !== undefined && PURCHASE_KINDS.includes(partial.kind)) out.kind = partial.kind;
  const fields: Array<[keyof PurchaseContext, number]> = [['distanceKm', 5000], ['roundTrips', 365], ['nights', 365], ['people', 50], ['monthlyPrice', 100_000]];
  for (const [key, max] of fields) {
    const v = pos(partial[key] as number | null | undefined, max);
    if (v !== undefined) (out as unknown as Record<string, number | null>)[key] = v;
  }
  if (partial.international !== undefined) out.international = partial.international;
  return out;
}

/**
 * The purchase with its commonly forgotten extras. Every amount is an estimate with a basis line;
 * the user can toggle, edit or add extras through overrides.
 */
export function estimateTrueCost(
  rawPrice: number, context: PurchaseContext, ctx: TrueCostContext, overrides: readonly TrueCostOverride[] = [],
): TrueCost {
  const price = Number.isFinite(rawPrice) ? Math.max(0, round(rawPrice, 2)) : 0;
  const extras = applyOverrides(catalog(price, context, ctx).slice(0, MAX_EXTRAS), overrides);
  const included = extras.filter((e) => e.included);
  const monthlyFeeOn = included.some((e) => e.id === 'monthly_fee');
  const base = baseIsMonthly(price, context) && monthlyFeeOn ? 0 : price;
  const oneTimeTotal = round(base + included.filter((e) => e.timing === 'one_time').reduce((s, e) => s + e.amount, 0), 2);
  const monthlyAdded = round(included.filter((e) => e.timing === 'monthly').reduce((s, e) => s + e.amount, 0), 2);
  return {
    context, basePrice: price, extras, oneTimeTotal, monthlyAdded,
    firstYearCost: round(oneTimeTotal + 12 * monthlyAdded, 2), isEstimate: true,
  };
}

/** Extras change the price materially: monthly costs, or one-time extras > 5% of the price or > $20. */
export function trueCostIsMaterial(t: TrueCost): boolean {
  if (t.monthlyAdded > 0) return true;
  const diff = t.oneTimeTotal - t.basePrice;
  return diff > MATERIAL_DOLLARS || diff > t.basePrice * MATERIAL_SHARE;
}

/** Short nouns for "really costs about $26 with gas and wear". */
const NOUN: Readonly<Record<string, string>> = {
  gas: 'gas', wear: 'wear', parking: 'parking', more_visits: 'the other visits', travel_insurance: 'travel insurance',
  meals: 'meals', roaming: 'roaming', airport: 'airport rides', vaccines: 'vaccines', souvenirs: 'souvenirs',
  monthly_fee: 'the monthly charge', sales_tax: 'tax', accessories: 'accessories', protection_plan: 'a protection plan',
  insurance: 'insurance', maintenance: 'upkeep', registration: 'registration', pet_food: 'food',
  vet_first_year: 'vet care', pet_supplies: 'supplies', pet_insurance: 'insurance', ticket_fees: 'fees',
  event_transport: 'getting there', event_food: 'food and drinks', gift: 'a gift', initiation: 'the sign-up fee',
  fitness_gear: 'gear', delivery: 'delivery', assembly: 'assembly', disposal: 'disposal',
};

/** The 1–3 biggest included extras, as nouns ("gas and wear"). */
export function extrasPhrase(t: TrueCost, max = 3): string {
  const top = t.extras.filter((e) => e.included && e.amount > 0)
    .map((e) => ({ e, weight: e.timing === 'monthly' ? e.amount * 12 : e.amount }))
    .sort((a, b) => b.weight - a.weight).slice(0, max)
    .map(({ e }) => NOUN[e.id] ?? e.label.toLowerCase());
  const unique = [...new Set(top)];
  if (unique.length <= 1) return unique.join('');
  return `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}`;
}
