import { describe, expect, it } from 'vitest';
import { BECAUSE_MAX, row, signedPerMo, why } from './why.ts';

describe('why helpers', () => {
  it('formats signed monthly values with a real minus sign', () => {
    expect(signedPerMo(57)).toBe('+$57/mo');
    expect(signedPerMo(-52.4)).toBe('−$52/mo');
  });

  it('clips over-long labels, values and reasons, and caps row counts', () => {
    expect(row('A label that is far too long to fit', '$1,234,567,890/mo').label.length).toBeLessThanOrEqual(24);
    expect(row('x', '$1,234,567,890,123/mo').value.length).toBeLessThanOrEqual(16);
    const w = why([row('a', '1'), row('b', '2'), row('c', '3'), row('d', '4'), row('e', '5')], [row('f', '6'), row('g', '7'), row('h', '8'), row('i', '9')], 'word '.repeat(40));
    expect(w.now).toHaveLength(4);
    expect(w.expected).toHaveLength(3);
    expect(w.because.length).toBeLessThanOrEqual(BECAUSE_MAX);
  });
});
