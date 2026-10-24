// Trends + the weekly "Scout noticed" note on a seeded throwaway DB. AI is off and every AI path uses a
// FakeProvider, so nothing ever spawns the Claude CLI.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { AiProvider, AiRequest, AiResult } from '../ai/provider.ts';

const dir = mkdtempSync(join(tmpdir(), 'waymark-trends-'));
process.env.WAYMARK_DB_PATH = join(dir, 'test.db');
process.env.WAYMARK_AI = 'off';

const { db, sqlite } = await import('../db/client.ts');
const { runMigrations } = await import('../db/migrator.ts');
runMigrations(sqlite);
const { seed } = await import('../db/seed.ts');
seed(db);
const { FakeProvider, failing } = await import('../ai/fakeProvider.ts');
const { createUserFromOnboarding } = await import('../repo/users.ts');
const { getTrendNote, upsertTrendNote } = await import('../repo/trends.ts');
const context = await import('./context.ts');
const trends = await import('./trends.ts');
const { buildDashboard, listSuggestions } = await import('./dashboard.ts');

const JORDAN = 'demo-still-broke';
const NOTE = 'Food delivery keeps climbing while the rest holds steady.';

afterAll(() => {
  sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const ok = (): InstanceType<typeof FakeProvider> => new FakeProvider(() => ({ text: NOTE }));
const thisWeek = (): string => trends.isoWeek(context.today());

/** A provider that answers only when the test releases it (to test the week claim under concurrency). */
class GatedProvider implements AiProvider {
  calls = 0;
  private release: (() => void) | null = null;
  private readonly gate = new Promise<void>((resolve) => { this.release = resolve; });

  open(): void {
    this.release?.();
  }

  async complete<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    this.calls += 1;
    await this.gate;
    const parsed = req.schema.safeParse({ text: NOTE });
    return parsed.success ? { ok: true, value: parsed.data, source: 'ai', ms: 1 } : { ok: false, error: 'schema' };
  }
}

describe('isoWeek', () => {
  it('follows ISO-8601 (Monday weeks, week 1 holds Jan 4)', () => {
    expect(trends.isoWeek('2026-10-23')).toBe('2026-W43');
    expect(trends.isoWeek('2026-10-19')).toBe('2026-W43'); // Monday
    expect(trends.isoWeek('2026-10-25')).toBe('2026-W43'); // Sunday
    expect(trends.isoWeek('2026-10-26')).toBe('2026-W44');
    expect(trends.isoWeek('2026-01-01')).toBe('2026-W01');
    expect(trends.isoWeek('2021-01-03')).toBe('2020-W53');
    expect(trends.isoWeek('2024-12-30')).toBe('2025-W01');
    expect(() => trends.isoWeek('2026-10')).toThrow(/YYYY-MM-DD/);
  });
});

describe('trendsFor + weekly note', () => {
  it('returns ranked signals for a user with a year of history', async () => {
    const res = await trends.trendsFor(JORDAN, ok());
    expect(res.signals.length).toBeGreaterThan(0);
    expect(res.asOf).toMatch(/^\d{4}-\d{2}$/);
    for (let i = 1; i < res.signals.length; i += 1) {
      expect((res.signals[i - 1]?.severity ?? 0) >= (res.signals[i]?.severity ?? 0)).toBe(true);
    }
  });

  it('calls AI at most once per ISO week for the same top signals, then serves it as cache', async () => {
    upsertTrendNote(JORDAN, '2000-W01', 'old', { text: 'old', source: 'ai' });
    const first = ok();
    const a = await trends.trendsFor(JORDAN, first);
    expect(first.calls).toBe(1);
    expect(a.note).toEqual({ text: NOTE, source: 'ai' });
    const row = getTrendNote(JORDAN);
    expect(row?.week).toBe(thisWeek());
    expect(row?.signalKey).toBe(a.signals.slice(0, 3).map((s) => s.id).join('|'));

    const second = ok();
    const b = await trends.trendsFor(JORDAN, second);
    expect(second.calls).toBe(0);
    expect(b.note).toEqual({ text: NOTE, source: 'cache' });
    expect(trends.cachedTrendNote(JORDAN, b.signals, context.today())).toEqual({ text: NOTE, source: 'cache' });
  });

  it('same week but different top signals → deterministic note, no AI call', async () => {
    upsertTrendNote(JORDAN, thisWeek(), 'category:other|left_over', { text: NOTE, source: 'ai' });
    const p = ok();
    const res = await trends.trendsFor(JORDAN, p);
    expect(p.calls).toBe(0);
    expect(res.note?.source).toBe('fallback');
    expect(res.note?.text).not.toBe(NOTE);
    expect(trends.cachedTrendNote(JORDAN, res.signals, context.today())?.source).toBe('fallback');
  });

  it('an older week triggers one new AI attempt', async () => {
    upsertTrendNote(JORDAN, '2000-W01', 'x', { text: 'stale', source: 'ai' });
    const p = ok();
    const res = await trends.trendsFor(JORDAN, p);
    expect(p.calls).toBe(1);
    expect(res.note?.source).toBe('ai');
  });

  it('a failed / timed-out attempt still uses up the week (no retry until next week)', async () => {
    upsertTrendNote(JORDAN, '2000-W01', 'x', { text: 'stale', source: 'ai' });
    const bad = failing();
    const res = await trends.trendsFor(JORDAN, bad);
    expect(bad.calls).toBe(1);
    expect(res.note?.source).toBe('fallback');
    expect(getTrendNote(JORDAN)).toMatchObject({ week: thisWeek(), note: { source: 'fallback' } });

    const retry = ok();
    const again = await trends.trendsFor(JORDAN, retry);
    expect(retry.calls).toBe(0);
    expect(again.note?.source).toBe('fallback');
    expect(trends.cachedTrendNote(JORDAN, again.signals, context.today())?.source).toBe('fallback');
  });

  it('claims the week before awaiting AI, so a concurrent request makes no second call', async () => {
    upsertTrendNote(JORDAN, '2000-W01', 'x', { text: 'stale', source: 'ai' });
    const slow = new GatedProvider();
    const pending = trends.trendsFor(JORDAN, slow);
    const other = ok();
    const meanwhile = await trends.trendsFor(JORDAN, other);
    expect(other.calls).toBe(0);
    expect(meanwhile.note?.source).toBe('fallback');
    slow.open();
    const res = await pending;
    expect(slow.calls).toBe(1);
    expect(res.note).toEqual({ text: NOTE, source: 'ai' });
    expect(getTrendNote(JORDAN)?.note).toEqual({ text: NOTE, source: 'ai' });
  });

  it('no signals → null note and no AI call', async () => {
    const fresh = createUserFromOnboarding({
      displayName: 'New', age: 30, province: 'ON', housing: 'rent', dependents: 0, monthlyTakeHome: 4000,
      payPattern: 'biweekly', monthlyEssentials: 2000, goalKind: null, goalText: '', struggles: [],
      riskComfort: 'balanced', nudgeStyle: 'gentle', peerComparisonOptIn: false,
      balances: [{ type: 'chequing', balance: 1000, interestRate: null }],
    });
    const p = ok();
    const res = await trends.trendsFor(fresh, p);
    expect(res.signals).toEqual([]);
    expect(res.note).toBeNull();
    expect(p.calls).toBe(0);
    expect(getTrendNote(fresh)).toBeNull();
    expect(trends.cachedTrendNote(fresh, [], context.today())).toBeNull();
    const home = await buildDashboard(fresh);
    expect(home.topTrends).toEqual([]);
    expect(home.trendNote).toBeNull();
  });
});

describe('Home trends (zero AI calls)', () => {
  it('shows the top 3 trends and the stored weekly note without calling AI', async () => {
    upsertTrendNote(JORDAN, '2000-W01', 'x', { text: 'stale', source: 'ai' });
    const fresh = await trends.trendsFor(JORDAN, ok());
    expect(fresh.note?.source).toBe('ai');

    const spy = vi.spyOn(context.ai, 'complete');
    const home = await buildDashboard(JORDAN);
    listSuggestions(JORDAN);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();

    expect(home.topTrends.length).toBeGreaterThan(0);
    expect(home.topTrends.length).toBeLessThanOrEqual(3);
    expect(home.topTrends).toEqual(fresh.signals.slice(0, 3));
    expect(home.trendNote).toEqual({ text: NOTE, source: 'cache' });
  });

  it('falls back to the deterministic note when nothing was stored this week', async () => {
    upsertTrendNote(JORDAN, '2000-W01', 'x', { text: 'stale', source: 'ai' });
    const spy = vi.spyOn(context.ai, 'complete');
    const home = await buildDashboard(JORDAN);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(home.trendNote?.source).toBe('fallback');
    expect(home.trendNote?.text.length).toBeGreaterThan(0);
  });

  it('suggestions carry their trend evidence (Jordan: the delivery cap cites rising delivery spend)', () => {
    const cap = listSuggestions(JORDAN).find((s) => s.ruleId === 'negative_cash_flow');
    expect(cap?.action).toMatchObject({ kind: 'create_strategy', template: 'category_cap', category: 'food_delivery' });
    expect(cap?.evidence?.id).toBe('category:food_delivery');
    expect(cap?.evidence?.direction).toBe('up');
  });
});
