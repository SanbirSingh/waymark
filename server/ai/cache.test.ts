import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AiRequest } from './provider.ts';
import { FakeProvider } from './fakeProvider.ts';

process.env.WAYMARK_DB_PATH = join(mkdtempSync(join(tmpdir(), 'waymark-ai-')), 'test.db');

const req: AiRequest<{ text: string }> = {
  task: 'explain_suggestions', system: 'sys', prompt: 'p1', schema: z.object({ text: z.string() }),
};

describe('CachedProvider', () => {
  let ctx: { db: typeof import('../db/client.ts')['db']; CachedProvider: typeof import('./cache.ts')['CachedProvider']; events: typeof import('../db/schema.ts')['events'] };
  beforeAll(async () => {
    const client = await import('../db/client.ts');
    const { runMigrations } = await import('../db/migrator.ts');
    runMigrations(client.sqlite);
    ctx = { db: client.db, CachedProvider: (await import('./cache.ts')).CachedProvider, events: (await import('../db/schema.ts')).events };
  });

  it('misses then hits, and logs events', async () => {
    const inner = new FakeProvider(() => ({ text: 'hello' }));
    const cached = new ctx.CachedProvider(inner, ctx.db);
    const a = await cached.complete(req);
    const b = await cached.complete(req);
    expect(a).toMatchObject({ ok: true, source: 'ai' });
    expect(b).toMatchObject({ ok: true, source: 'cache', value: { text: 'hello' } });
    expect(inner.calls).toBe(1);
    await cached.complete({ ...req, prompt: 'p2' });
    expect(inner.calls).toBe(2);
    const rows = ctx.db.select().from(ctx.events).all().filter((e) => e.type === 'ai_call');
    expect(rows.length).toBe(3);
    expect(rows.some((r) => r.payload.source === 'cache')).toBe(true);
  });

  it('does not cache failures', async () => {
    const inner = new FakeProvider(() => null);
    const cached = new ctx.CachedProvider(inner, ctx.db);
    expect((await cached.complete({ ...req, prompt: 'fail' })).ok).toBe(false);
    await cached.complete({ ...req, prompt: 'fail' });
    expect(inner.calls).toBe(2);
  });
});
