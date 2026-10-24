// HTTP helpers shared by route modules: typed errors and body parsing.
import type { Context } from 'hono';
import type { z } from 'zod';
import { HttpError } from '../errors.ts';

export { HttpError };

export async function parseBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'Body must be valid JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new HttpError(400, first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Invalid body');
  }
  return parsed.data;
}

/** Like parseBody, but an empty body counts as `{}` (POST …/done, …/confirm with no overrides). */
export async function parseOptionalBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const text = await c.req.text();
  let raw: unknown = {};
  if (text.trim() !== '') {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'Body must be valid JSON');
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new HttpError(400, first ? `${first.path.join('.') || 'body'}: ${first.message}` : 'Invalid body');
  }
  return parsed.data;
}

export function requireFound<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new HttpError(404, `${what} not found`);
  return value;
}
