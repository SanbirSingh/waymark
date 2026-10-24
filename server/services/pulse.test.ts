// Strategy Pulse personalisation on the seeded demo personas (throwaway DB, AI off).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PulseCard } from '../../shared/pulse.ts';

const dir = mkdtempSync(join(tmpdir(), 'waymark-pulse-'));
process.env.WAYMARK_DB_PATH = join(dir, 'test.db');
process.env.WAYMARK_AI = 'off';

const { sqlite, db } = await import('../db/client.ts');
const { runMigrations } = await import('../db/migrator.ts');
runMigrations(sqlite);
const { seed } = await import('../db/seed.ts');
const { PULSE_LIBRARY, buildPulseStrategies } = await import('../db/pulse.ts');
const { pulseFor, pulseDetail, tryPulse } = await import('./pulse.ts');
const { HttpError } = await import('../errors.ts');

beforeAll(() => {
  seed(db);
});

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const JORDAN = 'demo-still-broke';
const MEI = 'demo-cash-heavy';
const SAM = 'demo-gig-worker';
const DANA = 'demo-family';
const ROBIN = 'demo-pre-retire';
const PERSONAS = [JORDAN, MEI, SAM, DANA, ROBIN, 'demo-new-grad', 'demo-first-home', 'demo-car-loan'];
const SAVINGS = ['auto_transfer_payday', 'starter_buffer', 'fhsa_contribution', 'round_up'];

/** Same keywords as the web filter chips (web/src/lib/pulse.ts). */
const FILTER_KEYWORDS: string[][] = [
  ['delivery', 'spending', 'groceries', 'restaurant', 'food', 'shopping', 'subscription', 'transit', 'gas', 'bills', 'phone'],
  ['debt', 'credit card', 'loan', 'student', 'line of credit', 'mortgage', 'interest'],
  ['saving', 'buffer', 'emergency', 'cushion', 'tfsa', 'rrsp', 'invest', 'idle cash', 'round-up', 'payday'],
  ['home', 'rent', 'fhsa', 'down payment', 'mortgage'],
  ['family', 'kids', 'child', 'baby', 'dependents', 'parent'],
  ['income', 'freelance', 'gig', 'irregular', 'side', 'raise', 'tax'],
];

const tagged = (c: PulseCard, ...words: string[]): boolean => c.tags.some((t) => words.some((w) => t.toLowerCase().includes(w)));
const score = (c: PulseCard): number => c.fit?.score ?? 0;

describe('library', () => {
  it('has ~60 labelled examples with honest completion rates, unique ids/usernames and filterable tags', () => {
    const rows = buildPulseStrategies();
    expect(rows.length).toBe(PULSE_LIBRARY.length);
    expect(rows.length).toBeGreaterThanOrEqual(55);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(new Set(rows.map((r) => r.username)).size).toBe(rows.length);
    expect(rows.find((r) => r.id === 'pulse-001')?.username).toBe('QuietOtter27');
    for (const r of rows) {
      const rate = r.completedCount / r.triedCount;
      expect(rate, r.title).toBeGreaterThanOrEqual(0.34);
      expect(rate, r.title).toBeLessThanOrEqual(0.76);
      expect(r.tags.length, r.title).toBeGreaterThanOrEqual(1);
      expect(r.tags.length, r.title).toBeLessThanOrEqual(3);
      const hay = r.tags.map((t) => t.toLowerCase());
      expect(FILTER_KEYWORDS.some((ks) => ks.some((k) => hay.some((t) => t.includes(k)))), r.title).toBe(true);
      if (r.template === 'category_cap') expect(r.category, r.title).not.toBeNull();
    }
  });
});

describe('GET /pulse ranking', () => {
  it('without a viewer: by completion rate, fit null', () => {
    const cards = pulseFor(null);
    expect(cards.every((c) => c.fit === null)).toBe(true);
    const rates = cards.map((c) => c.completedCount / c.triedCount);
    expect([...rates].sort((a, b) => b - a)).toEqual(rates);
  });

  it('every persona: ≤ 2 reasons of ≤ 60 chars, outcomes ≤ 60 chars, sorted by score', () => {
    for (const id of PERSONAS) {
      const cards = pulseFor(id);
      const scores = cards.map(score);
      expect([...scores].sort((a, b) => b - a), id).toEqual(scores);
      for (const c of cards) {
        expect(c.fit?.reasons.length ?? 0, c.title).toBeLessThanOrEqual(2);
        for (const r of c.fit?.reasons ?? []) expect(r.length, r).toBeLessThanOrEqual(60);
        if (c.fit?.forYou) expect(c.fit.forYou.outcome.length, c.fit.forYou.outcome).toBeLessThanOrEqual(60);
      }
    }
  });

  it('Jordan (short every month, delivery up, 21.99% card): delivery/food + card on top, nothing needing savings above them', () => {
    const cards = pulseFor(JORDAN);
    const top3 = cards.slice(0, 3);
    expect(top3.some((c) => c.category === 'food_delivery')).toBe(true);
    expect(top3.every((c) => c.template === 'category_cap' || c.template === 'debt_avalanche')).toBe(true);
    const delivery = cards.find((c) => c.category === 'food_delivery' && c.template === 'category_cap');
    expect(delivery?.fit?.reasons[0]).toMatch(/^You spend \$[\d,]+\/mo on delivery, up \d+%$/);
    expect(delivery?.fit?.forYou?.title).toMatch(/^Keep delivery to \$[\d,]+\/mo$/);
    const bestCard = cards.find((c) => c.template === 'debt_avalanche' && c.conditions.debts?.includes('credit_card'));
    expect(score(bestCard as PulseCard)).toBeGreaterThanOrEqual(0.5);
    expect(cards.slice(0, 5).some((c) => c.template === 'debt_avalanche')).toBe(true);
    for (const c of cards.filter((x) => SAVINGS.includes(x.template))) {
      expect(c.fit?.forYou, c.title).toBeNull();
      expect(score(c), c.title).toBeLessThan(score(bestCard as PulseCard));
    }
  });

  it('Mei (cash idle in chequing): idle cash / TFSA / investing on top', () => {
    const cards = pulseFor(MEI);
    expect(cards[0]?.template).toBe('move_idle_cash');
    expect(cards[0]?.fit?.forYou?.monthlyAmount).toBeGreaterThan(30000);
    expect(cards.slice(0, 4).every((c) => c.template === 'move_idle_cash' || tagged(c, 'tfsa', 'invest', 'rrsp'))).toBe(true);
  });

  it('Sam (irregular pay): irregular-income strategies on top, worded monthly', () => {
    const cards = pulseFor(SAM);
    const irregular = (c: PulseCard): boolean => tagged(c, 'irregular', 'gig') || (c.conditions.payPatterns ?? []).includes('irregular');
    expect(irregular(cards[0] as PulseCard)).toBe(true);
    expect(cards.slice(0, 5).filter(irregular).length).toBeGreaterThanOrEqual(3);
    for (const c of cards.slice(0, 5)) expect(c.fit?.forYou?.title ?? '').not.toMatch(/payday/);
    expect(cards[0]?.fit?.reasons).toContain('Your pay varies month to month');
  });

  it('Dana (two kids, mortgage, card): family / RESP and the card near the top', () => {
    const top = pulseFor(DANA).slice(0, 6);
    expect(top.some((c) => tagged(c, 'resp'))).toBe(true);
    expect(top.some((c) => tagged(c, 'family'))).toBe(true);
    expect(top.some((c) => c.template === 'debt_avalanche' && (c.conditions.debts ?? []).includes('credit_card'))).toBe(true);
    // A grocery cap for someone without kids is ruled out.
    const single = pulseFor(DANA).find((c) => c.conditions.hasDependents === false);
    // Near-identical examples: only the best one stays above the "for you" line.
    const cards = pulseFor(JORDAN).filter((c) => c.category === 'food_delivery' && c.template === 'category_cap');
    expect(cards.filter((c) => score(c) >= 0.5).length).toBe(1);
    expect(score(single as PulseCard)).toBeLessThanOrEqual(0.15);
  });

  it('Robin (59, large cushion): pre-retirement first; the cash bucket is already covered', () => {
    const cards = pulseFor(ROBIN);
    expect(tagged(cards[0] as PulseCard, 'retirement')).toBe(true);
    expect(cards.slice(0, 3).filter((c) => tagged(c, 'retirement')).length).toBe(2);
    const bucket = cards.find((c) => c.tags.includes('Cash bucket'));
    expect(bucket?.fit?.forYou).toBeNull();
    expect(bucket?.fit?.reasons[0]).toMatch(/^You already have \$[\d,]+ set aside$/);
  });
});

describe('detail + try', () => {
  it('detail sizes steps / projection / fit to the viewer and keeps peer outcomes', () => {
    const card = pulseFor(JORDAN).find((c) => c.category === 'food_delivery' && c.template === 'category_cap' && c.fit?.forYou);
    expect(card).toBeDefined();
    const detail = pulseDetail(card?.id ?? '', JORDAN);
    const forYou = detail.card.fit?.forYou;
    expect(detail.card.id).toBe(card?.id);
    expect(forYou).toEqual(card?.fit?.forYou);
    expect(detail.steps[0]?.title).toContain(`$${forYou?.capAmount}`);
    expect(detail.projection?.metric).toBe('freed_cash');
    expect(detail.fit?.monthlyAmount).toBe(forYou?.capAmount);
    expect(detail.peers.sampleSize).toBe(card?.triedCount);
    expect(detail.pulse.monthlyAmount).toBe(card?.monthlyAmount);   // "They did" stays the peer's
    expect(pulseDetail(card?.id ?? '', null).card.fit).toBeNull();
  });

  it('try creates the strategy with the forYou amounts, then refuses a duplicate (409)', () => {
    const card = pulseFor(SAM).find((c) => c.fit?.forYou && c.template === 'auto_transfer_payday');
    const strategy = tryPulse(SAM, card?.id ?? '');
    expect(strategy.monthlyAmount).toBe(card?.fit?.forYou?.monthlyAmount);
    expect(strategy.title).toBe(card?.fit?.forYou?.title);
    expect(strategy.pulseId).toBe(card?.id);
    let status = 0;
    try {
      tryPulse(SAM, card?.id ?? '');
    } catch (e) {
      status = e instanceof HttpError ? e.status : -1;
    }
    expect(status).toBe(409);
    expect(pulseFor(SAM).find((c) => c.id === card?.id)?.fit?.reasons[0]).toBe('You already have a similar plan');
  });

  it('try falls back to the peer amounts when it cannot be sized', () => {
    const card = pulseFor(JORDAN).find((c) => c.template === 'auto_transfer_payday' && !c.fit?.forYou && c.id === 'pulse-001');
    const strategy = tryPulse(JORDAN, card?.id ?? 'pulse-001');
    expect(strategy.monthlyAmount).toBe(325);
  });
});
