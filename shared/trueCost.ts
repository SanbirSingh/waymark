// True cost of a purchase: the commonly forgotten extras (gas + wear for a drive, insurance + vaccines for a trip,
// the yearly cost of a subscription). Scout (AI) only classifies the purchase and extracts details;
// the engine's catalog decides which extras apply and estimates every amount.

export type PurchaseKind =
  | 'drive_trip'      // an outing that needs driving: "volleyball drop-in 30 min away"
  | 'travel'          // a trip with travel/stay
  | 'subscription'    // a recurring service
  | 'device'          // phone, laptop, console, appliance
  | 'vehicle'         // buying a car/bike
  | 'pet'
  | 'event'           // concert, game, wedding
  | 'fitness'         // gym, classes, a sport
  | 'home'            // furniture, moving, renovation
  | 'other';

/** Details pulled from the user's words (never guessed); null when not said. */
export interface PurchaseContext {
  kind: PurchaseKind;
  distanceKm: number | null;          // one way
  roundTrips: number | null;          // how many times they'll go (default 1)
  nights: number | null;
  people: number | null;
  international: boolean | null;
  monthlyPrice: number | null;        // subscriptions / memberships
}

export interface TrueCostExtra {
  id: string;                         // stable: 'gas', 'wear', 'parking', 'travel_insurance', 'vaccines', 'roaming', …
  label: string;                      // ≤ 32 chars: "Gas for the drive"
  timing: 'one_time' | 'monthly';
  amount: number;                     // estimate: one-time total, or per month
  range: { low: number; high: number } | null;
  basis: string;                      // ≤ 60 chars, shows the math: "60 km × $0.17/km"
  included: boolean;                  // likely costs default on; optional ones default off
  userEdited: boolean;
}

export interface TrueCost {
  context: PurchaseContext;
  basePrice: number;
  extras: TrueCostExtra[];            // ≤ 6, most likely first
  oneTimeTotal: number;               // base + included one-time extras
  monthlyAdded: number;               // included monthly extras (the subscription itself, pet food…)
  firstYearCost: number;              // oneTimeTotal + 12 × monthlyAdded
  isEstimate: true;
}

/** User overrides sent back with a re-check: toggle or edit an extra, or add their own. */
export interface TrueCostOverride {
  id: string;                         // an existing extra id, or 'custom-<n>' for the user's own
  label: string | null;               // required for custom extras
  timing: 'one_time' | 'monthly' | null;
  included: boolean;
  amount: number | null;              // null = keep the estimate
}
