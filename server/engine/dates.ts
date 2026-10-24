// Calendar helpers. Dates are 'YYYY-MM-DD' strings, month keys are 'YYYY-MM'. All math is UTC.

const DAYS_PER_MONTH = 30.4375;
const MS_PER_DAY = 86_400_000;

function toUtc(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

/** Shift a month key by n months: shiftMonth('2026-01', -1) → '2025-12'. */
export function shiftMonth(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  const index = (y ?? 1970) * 12 + ((m ?? 1) - 1) + n;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Full calendar months before `today`'s month, oldest first.
 * fullMonthsBefore('2026-10-23', 3) → ['2026-07', '2026-08', '2026-09'];
 * offset 3 gives the three months before those.
 */
export function fullMonthsBefore(today: string, count: number, offset = 0): string[] {
  const current = monthKey(today);
  const months: string[] = [];
  for (let i = count + offset; i > offset; i -= 1) months.push(shiftMonth(current, -i));
  return months;
}

/** Add whole months to a date, clamping the day to the target month's length. */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const target = shiftMonth(`${y}-${String(m).padStart(2, '0')}`, Math.round(n));
  const [ty, tm] = target.split('-').map(Number);
  const lastDay = new Date(Date.UTC(ty ?? 1970, tm ?? 1, 0)).getUTCDate();
  return `${target}-${String(Math.min(d ?? 1, lastDay)).padStart(2, '0')}`;
}

export function addDays(date: string, n: number): string {
  return fromUtc(toUtc(date) + n * MS_PER_DAY);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / MS_PER_DAY);
}

/** Fractional months between two dates (negative if `to` is before `from`). */
export function monthsBetween(from: string, to: string): number {
  return daysBetween(from, to) / DAYS_PER_MONTH;
}

/** "July 2026" style label for a date, used in sentences. */
export function formatDate(date: string): string {
  const ms = toUtc(date);
  return new Intl.DateTimeFormat('en-CA', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(ms));
}

/**
 * Local calendar date (YYYY-MM-DD) for a stored value. Timestamps are stored in UTC ISO-8601, but
 * "today" is the user's local date, so comparisons must convert first. Plain dates pass through.
 */
export function localDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value.slice(0, 10);
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** First and last day of a month key: monthBounds('2026-02') → ['2026-02-01', '2026-02-28']. */
export function monthBounds(key: string): [string, string] {
  const [y, m] = key.split('-').map(Number);
  const last = new Date(Date.UTC(y ?? 1970, m ?? 1, 0)).getUTCDate();
  return [`${key}-01`, `${key}-${String(last).padStart(2, '0')}`];
}
