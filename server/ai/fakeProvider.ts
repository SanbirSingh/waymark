// Test double: returns a canned value (or failure) without spawning anything.
import type { AiProvider, AiRequest, AiResult } from './provider.ts';

export class FakeProvider implements AiProvider {
  calls = 0;
  constructor(private readonly responder: (req: AiRequest<unknown>) => unknown | null) {}

  async complete<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    this.calls += 1;
    const raw = this.responder(req);
    if (raw === null) return { ok: false, error: 'fake failure' };
    const parsed = req.schema.safeParse(raw);
    return parsed.success ? { ok: true, value: parsed.data, source: 'ai', ms: 1 } : { ok: false, error: 'fake schema mismatch' };
  }
}

export const failing = (): FakeProvider => new FakeProvider(() => null);
