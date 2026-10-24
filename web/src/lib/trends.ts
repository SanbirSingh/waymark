import type { TrendSignal } from '@shared/insights';

/** A trend is "bad" when it moves away from its good direction. */
export function isBadTrend(t: TrendSignal): boolean {
  return t.direction !== 'flat' && t.direction !== t.goodDirection;
}
