// AiProvider that shells out to the locally installed Claude Code CLI (no API key needed).
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { z } from 'zod';
import { aiModel, isAiOff } from './provider.ts';
import type { AiProvider, AiRequest, AiResult } from './provider.ts';

const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_STDOUT_BYTES = 2_000_000;

export class AbortedError extends Error {
  constructor() {
    super('aborted');
    this.name = 'AbortedError';
  }
}

/**
 * FIFO concurrency limiter with an exact limit: a released slot is handed straight to the next
 * waiter (the active count never dips), so a caller arriving in between cannot jump the queue.
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  constructor(private readonly limit: number) {}

  get inFlight(): number {
    return this.active;
  }

  get queued(): number {
    return this.waiters.length;
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new AbortedError());
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = (): void => {
        const i = this.waiters.indexOf(grant);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new AbortedError());
      };
      const grant = (): void => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      this.waiters.push(grant);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) next(); // slot passes to the next waiter; active stays the same
    else this.active -= 1;
  }

  async run<R>(fn: () => Promise<R>, signal?: AbortSignal): Promise<R> {
    await this.acquire(signal);
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

interface CliEnvelope {
  is_error?: unknown;
  result?: unknown;
  structured_output?: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

interface SpawnOutcome {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
  aborted: boolean;
  spawnError: string | null;
}

function runProcess(bin: string, args: string[], timeoutMs: number, signal?: AbortSignal): Promise<SpawnOutcome> {
  return new Promise<SpawnOutcome>((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;
    if (signal?.aborted) {
      resolve({ stdout, stderr, timedOut, aborted: true, code: null, spawnError: null });
      return;
    }
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: tmpdir(), env: process.env });
    const finish = (o: Pick<SpawnOutcome, 'code' | 'spawnError'>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ stdout, stderr, timedOut, aborted, ...o });
    };
    // Kill and settle right away: don't wait for 'close', which a stray grandchild holding stdout could delay.
    const stop = (): void => {
      child.kill('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ code: null, spawnError: null });
    };
    const onAbort = (): void => {
      aborted = true;
      stop();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_STDOUT_BYTES) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 20_000) stderr += chunk.toString('utf8');
    });
    child.on('error', (err: Error) => finish({ code: null, spawnError: err.message }));
    child.on('close', (code: number | null) => finish({ code, spawnError: null }));
  });
}

export const MAX_CONCURRENT_CALLS = 2;

export interface ClaudeCliOptions {
  /** Model alias for every call (default: WAYMARK_AI_MODEL, else sonnet). Used by tooling to compare models. */
  model?: string;
}

export class ClaudeCliProvider implements AiProvider {
  private readonly queue = new Semaphore(MAX_CONCURRENT_CALLS);
  constructor(private readonly opts: ClaudeCliOptions = {}) {}

  async complete<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    try {
      if (isAiOff()) return { ok: false, error: 'AI disabled (WAYMARK_AI=off)' };
      return await this.queue.run(() => this.execute(req), req.signal);
    } catch (err) {
      if (err instanceof AbortedError) return { ok: false, error: 'aborted before start' };
      return { ok: false, error: err instanceof Error ? err.message : 'unknown error' };
    }
  }

  private async execute<T>(req: AiRequest<T>): Promise<AiResult<T>> {
    const bin = process.env.WAYMARK_CLAUDE_BIN ?? 'claude';
    const jsonSchema: Record<string, unknown> = { ...z.toJSONSchema(req.schema) };
    delete jsonSchema.$schema;
    const args: string[] = [
      '-p', req.prompt,
      '--system-prompt', req.system,
      '--tools', req.imagePath ? 'Read' : '',
      ...(req.imagePath ? ['--add-dir', dirname(req.imagePath)] : []),
      '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
      '--model', this.opts.model ?? aiModel(),
      '--output-format', 'json',
      '--json-schema', JSON.stringify(jsonSchema),
    ];
    const started = Date.now();
    const out = await runProcess(bin, args, req.timeoutMs ?? DEFAULT_TIMEOUT_MS, req.signal);
    const ms = Date.now() - started;
    if (out.aborted) return { ok: false, error: `aborted after ${ms}ms` };
    if (out.spawnError) return { ok: false, error: `spawn failed: ${out.spawnError}` };
    if (out.timedOut) return { ok: false, error: `timed out after ${ms}ms` };

    let envelope: unknown;
    try {
      envelope = JSON.parse(out.stdout);
    } catch {
      return { ok: false, error: `non-JSON output (exit ${String(out.code)}): ${out.stderr.slice(0, 200)}` };
    }
    if (!isRecord(envelope)) return { ok: false, error: 'unexpected CLI output shape' };
    const env: CliEnvelope = envelope;
    if (env.is_error === true) {
      return { ok: false, error: `CLI error: ${typeof env.result === 'string' ? env.result.slice(0, 200) : 'unknown'}` };
    }
    let candidate: unknown = env.structured_output;
    if (candidate === undefined && typeof env.result === 'string') {
      try {
        candidate = JSON.parse(env.result);
      } catch {
        candidate = undefined;
      }
    }
    if (candidate === undefined) return { ok: false, error: 'no structured_output in CLI result' };
    const parsed = req.schema.safeParse(candidate);
    if (!parsed.success) return { ok: false, error: `schema validation failed: ${parsed.error.message.slice(0, 200)}` };
    return { ok: true, value: parsed.data, source: 'ai', ms };
  }
}
