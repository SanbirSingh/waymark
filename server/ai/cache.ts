// SQLite-backed response cache + call logging, wrapping any AiProvider.
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from './dbType.ts';
import { aiCache, events } from '../db/schema.ts';
import { newId, nowIso } from '../lib.ts';
import { aiModel, isAiOff } from './provider.ts';
import type { AiProvider, AiRequest, AiResult } from './provider.ts';

export function cacheKey(req: AiRequest<unknown>, model: string): string {
  const schemaJson = JSON.stringify(z.toJSONSchema(req.schema));
  return createHash('sha256')
    .update(JSON.stringify([req.task, model, req.system, req.prompt, schemaJson, req.imagePath ?? null]))
    .digest('hex');
}

export class CachedProvider implements AiProvider {
  constructor(
    private readonly inner: AiProvider,
    private readonly db: Db,
  ) {}

  async complete<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    const started = Date.now();
    if (isAiOff()) return { ok: false, error: 'AI disabled (WAYMARK_AI=off)' };
    let hash: string | null = null;
    try {
      hash = cacheKey(req, aiModel());
      const row = this.db.select().from(aiCache).where(eq(aiCache.hash, hash)).get();
      if (row) {
        const parsed = req.schema.safeParse(row.response);
        if (parsed.success) {
          const result: AiResult<T> = { ok: true, value: parsed.data, source: 'cache', ms: Date.now() - started };
          this.log(req, result);
          return result;
        }
      }
    } catch {
      hash = hash ?? null; // cache problems must never break the call
    }
    const result = await this.inner.complete(req);
    if (result.ok && hash) {
      try {
        this.db.insert(aiCache)
          .values({ hash, task: req.task, response: result.value, createdAt: nowIso() })
          .onConflictDoUpdate({ target: aiCache.hash, set: { response: result.value, createdAt: nowIso() } })
          .run();
      } catch {
        // ignore cache write failures
      }
    }
    this.log(req, result);
    return result;
  }

  private log<T>(req: AiRequest<T>, result: AiResult<T>): void {
    try {
      this.db.insert(events).values({
        id: newId(),
        userId: null,
        type: 'ai_call',
        payload: {
          task: req.task,
          ok: result.ok,
          ms: result.ok ? result.ms : null,
          source: result.ok ? result.source : 'error',
        },
        createdAt: nowIso(),
      }).run();
    } catch {
      // logging is best-effort
    }
  }
}
