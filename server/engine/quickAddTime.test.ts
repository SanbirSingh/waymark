import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../shared/types.ts';
import { addDays } from './dates.ts';
import { daypart, learnQuickAdd, quickAddContext } from './quickAdd.ts';
import { tx } from './testFixtures.ts';

const FRIDAY = '2026-10-23';

function dow(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Jordan-like habits over the last 8 weeks. */
function jordanHabits(): Transaction[] {
  const out: Transaction[] = [];
  for (let i = 1; i <= 56; i += 1) {
    const date = addDays(FRIDAY, -i);
    const d = dow(date);
    const weekday = d >= 1 && d <= 5;
    if (weekday) {
      out.push(tx(date, 2.45, 'restaurants', 'out', 'Tim Hortons', null, '08:10'));
      out.push(tx(date, 3.3, 'transit', 'out', 'Presto', null, '08:35'));
      out.push(tx(date, 3.3, 'transit', 'out', 'Presto', null, '17:50'));
    }
    if (d === 5 || d === 6 || d === 0) out.push(tx(date, 34, 'food_delivery', 'out', i % 2 === 0 ? 'Uber Eats' : 'UBER EATS', null, '19:40'));
    if (d === 6) out.push(tx(date, 80, 'groceries', 'out', 'Metro', null, '11:00'));
    if (d === 3) out.push(tx(date, 12, 'shopping', 'out', 'Dollarama', null, null));
  }
  return out;
}

describe('daypart', () => {
  it('buckets the day into five parts', () => {
    expect(daypart('00:00')).toBe('night');
    expect(daypart('04:59')).toBe('night');
    expect(daypart('05:00')).toBe('morning');
    expect(daypart('10:59')).toBe('morning');
    expect(daypart('11:00')).toBe('midday');
    expect(daypart('14:59')).toBe('midday');
    expect(daypart('15:00')).toBe('afternoon');
    expect(daypart('18:00')).toBe('evening');
    expect(daypart('23:59')).toBe('evening');
  });
});

describe('quickAddContext', () => {
  it('uses the client wall-clock time from an offset timestamp, whatever the server timezone', () => {
    expect(quickAddContext('2026-10-23T19:05:00-06:00', new Date(0))).toEqual({ date: '2026-10-23', time: '19:05' });
    expect(quickAddContext('2026-10-23T08:15:00+09:00', new Date(0))).toEqual({ date: '2026-10-23', time: '08:15' });
    expect(quickAddContext('2026-10-23T08:15', new Date(0))).toEqual({ date: '2026-10-23', time: '08:15' });
  });

  it('falls back to the server clock for missing or invalid values', () => {
    const now = new Date(2026, 9, 21, 8, 15);
    expect(quickAddContext(undefined, now)).toEqual({ date: '2026-10-21', time: '08:15' });
    expect(quickAddContext('not a date', now)).toEqual({ date: '2026-10-21', time: '08:15' });
  });
});

describe('contextual ranking', () => {
  it('ranks delivery first on a Friday evening', () => {
    const buttons = learnQuickAdd(jordanHabits(), [], quickAddContext('2026-10-23T19:00:00-06:00', new Date()));
    expect(buttons[0]).toMatchObject({ label: 'Uber Eats', category: 'food_delivery', suggestedNow: true, hint: 'Usually around now' });
    expect(buttons.filter((b) => b.suggestedNow).map((b) => b.label)).toEqual(['Uber Eats']);
  });

  it('ranks coffee and transit first on a weekday morning', () => {
    const buttons = learnQuickAdd(jordanHabits(), [], quickAddContext('2026-10-21T08:15:00-06:00', new Date()));
    expect(buttons.slice(0, 2).map((b) => b.label).sort()).toEqual(['Presto', 'Tim Hortons']);
    expect(buttons[0]?.suggestedNow).toBe(true);
    const delivery = buttons.find((b) => b.category === 'food_delivery');
    expect(delivery).toMatchObject({ suggestedNow: false, hint: 'Weekend evenings' });
    const groceries = buttons.find((b) => b.label === 'Metro');
    expect(groceries?.hint).toBe('Weekend lunchtimes');
  });

  it('labels a single-weekday habit "Most <day>s" and keeps hints short', () => {
    const wed = '2026-10-21T15:30:00-06:00';
    const habits = [...jordanHabits(), ...[7, 14, 21, 28].map((n) => tx(addDays('2026-10-21', -n), 6, 'restaurants', 'out', 'Bubble Tea', null, '15:40'))];
    const buttons = learnQuickAdd(habits, [], quickAddContext(wed, new Date()));
    expect(buttons.find((b) => b.label === 'Bubble Tea')).toMatchObject({ suggestedNow: true, hint: 'Most Wednesdays' });
    expect(buttons.find((b) => b.label === 'Presto')).toMatchObject({ suggestedNow: true, hint: 'Usually around now' });
    for (const b of buttons) expect((b.hint ?? '').length).toBeLessThanOrEqual(22);
  });

  it('untimed merchants get no hint and are never suggested now', () => {
    const buttons = learnQuickAdd(jordanHabits(), [], quickAddContext('2026-10-21T12:00', new Date()));
    expect(buttons.find((b) => b.label === 'Dollarama')).toMatchObject({ hint: null, suggestedNow: false });
  });
});
