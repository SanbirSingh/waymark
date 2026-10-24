import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { afterEach, describe, expect, it } from 'vitest';
import { ClaudeCliProvider, Semaphore } from './claudeCli.ts';
import type { AiRequest } from './provider.ts';

interface Deferred { promise: Promise<void>; resolve: () => void }
function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}
const flush = (): Promise<void> => new Promise<void>((r) => setTimeout(r, 0));

interface Limiter { run<R>(fn: () => Promise<R>): Promise<R>; readonly inFlight: number }

/** Two holders release in the same tick while a newcomer arrives in between: the limit must hold. */
async function maxConcurrencyUnderHandover(sem: Limiter): Promise<number> {
  let maxSeen = 0;
  const gates = [deferred(), deferred(), deferred(), deferred(), deferred()];
  const start = (i: number): Promise<void> => sem.run(() => {
    maxSeen = Math.max(maxSeen, sem.inFlight);
    return gates[i]?.promise ?? Promise.resolve();
  });
  const runs = [start(0), start(1), start(2), start(3)];
  await flush();
  gates[0]?.resolve();
  gates[1]?.resolve();
  queueMicrotask(() => { runs.push(start(4)); });
  await flush();
  for (const g of gates) g.resolve();
  await Promise.all(runs);
  await flush();
  await Promise.all(runs);
  return maxSeen;
}

describe('Semaphore', () => {
  it('never exceeds the limit when a slot is handed over', async () => {
    expect(await maxConcurrencyUnderHandover(new Semaphore(2))).toBe(2);
  });
  it('drops a queued request when its signal aborts', async () => {
    const sem = new Semaphore(1);
    const gate = deferred();
    const holder = sem.run(() => gate.promise);
    const ctrl = new AbortController();
    let ran = false;
    const queued = sem.run(async () => { ran = true; }, ctrl.signal);
    await flush();
    expect(sem.queued).toBe(1);
    ctrl.abort();
    await expect(queued).rejects.toThrow('aborted');
    expect(sem.queued).toBe(0);
    gate.resolve();
    await holder;
    expect(ran).toBe(false);
    expect(sem.inFlight).toBe(0);
  });
});

describe('ClaudeCliProvider (fake CLI binary)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'waymark-cli-'));
  const script = (name: string, body: string): string => {
    const p = join(dir, name);
    writeFileSync(p, `#!/bin/sh\n${body}\n`);
    chmodSync(p, 0o755);
    return p;
  };
  const okBin = script('ok.sh', `echo '{"structured_output":{"text":"hi"}}'`);
  const slowBin = script('slow.sh', 'exec sleep 30');
  const req: AiRequest<{ text: string }> = { task: 'dashboard_summary', system: 's', prompt: 'p', schema: z.object({ text: z.string() }) };
  const prevBin = process.env.WAYMARK_CLAUDE_BIN;
  const prevAi = process.env.WAYMARK_AI;
  afterEach(() => {
    if (prevBin === undefined) delete process.env.WAYMARK_CLAUDE_BIN; else process.env.WAYMARK_CLAUDE_BIN = prevBin;
    if (prevAi === undefined) delete process.env.WAYMARK_AI; else process.env.WAYMARK_AI = prevAi;
  });

  it('parses structured_output', async () => {
    process.env.WAYMARK_CLAUDE_BIN = okBin;
    delete process.env.WAYMARK_AI;
    const r = await new ClaudeCliProvider().complete(req);
    expect(r).toMatchObject({ ok: true, value: { text: 'hi' }, source: 'ai' });
  });

  it('kills the child when the signal aborts, and drops queued calls', async () => {
    process.env.WAYMARK_CLAUDE_BIN = slowBin;
    delete process.env.WAYMARK_AI;
    const provider = new ClaudeCliProvider();
    const ctrl = new AbortController();
    const started = Date.now();
    const calls = [1, 2, 3].map(() => provider.complete({ ...req, signal: ctrl.signal }));
    setTimeout(() => ctrl.abort(), 150);
    const results = await Promise.all(calls);
    expect(Date.now() - started).toBeLessThan(3000);
    for (const r of results) expect(r.ok).toBe(false);
    const errors = results.map((r) => (r.ok ? '' : r.error));
    expect(errors.filter((e) => e.startsWith('aborted after')).length).toBe(2);
    expect(errors.filter((e) => e === 'aborted before start').length).toBe(1);
  });

  it('honours the timeout', async () => {
    process.env.WAYMARK_CLAUDE_BIN = slowBin;
    delete process.env.WAYMARK_AI;
    const started = Date.now();
    const r = await new ClaudeCliProvider().complete({ ...req, timeoutMs: 200 });
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.error).toContain('timed out');
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
