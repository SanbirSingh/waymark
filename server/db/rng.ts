// Tiny seeded PRNG (mulberry32) so demo data is reproducible per persona key.

export interface Rng {
  /** Uniform float in [0, 1). */
  next: () => number;
  /** Uniform float in [min, max). */
  between: (min: number, max: number) => number;
  /** Uniform integer in [min, max], inclusive. */
  int: (min: number, max: number) => number;
  pick: <T>(items: readonly T[]) => T;
  /** value * (1 +/- pct), e.g. jitter(100, 0.1) is in [90, 110]. */
  jitter: (value: number, pct: number) => number;
  chance: (probability: number) => boolean;
  shuffle: <T>(items: readonly T[]) => T[];
}

/** xmur3-style string hash -> 32-bit seed. */
const hashSeed = (key: string): number => {
  let h = 1779033703 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
};

export const createRng = (seedKey: string): Rng => {
  let state = hashSeed(seedKey);
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (min: number, max: number): number => min + next() * (max - min);
  const int = (min: number, max: number): number => Math.floor(between(min, max + 1));
  const pick = <T>(items: readonly T[]): T => {
    const item = items[int(0, items.length - 1)];
    if (item === undefined) throw new Error('pick() called on an empty list');
    return item;
  };
  const jitter = (value: number, pct: number): number => value * (1 + between(-pct, pct));
  const chance = (probability: number): boolean => next() < probability;
  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i);
      const a = out[i];
      const b = out[j];
      if (a === undefined || b === undefined) continue;
      out[i] = b;
      out[j] = a;
    }
    return out;
  };
  return { next, between, int, pick, jitter, chance, shuffle };
};
