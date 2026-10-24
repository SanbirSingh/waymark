// Helpers shared by tasks: money formatting, date math, guarded text generation.
import { z } from 'zod';
import type { AiText } from '../../../shared/api.ts';
import { CATEGORIES, CATEGORY_KEYS, GROUPS, categoriesInGroup } from '../../../shared/categories.ts';
import type { TxCategory } from '../../../shared/categories.ts';
import { guardText } from '../guard.ts';
import type { GuardOptions } from '../guard.ts';
import type { AiProvider, AiTask } from '../provider.ts';

/** Every category key, straight from the shared taxonomy (shared/categories.ts). */
export const TX_CATEGORIES: readonly TxCategory[] = CATEGORY_KEYS;
export const txCategorySchema = z.enum(CATEGORY_KEYS);

export const categoryLabel = (c: TxCategory): string => CATEGORIES[c].label;
export const isIncomeCategory = (c: TxCategory): boolean => CATEGORIES[c].group === 'income';

/** Category menu for prompts, grouped: "Food: groceries (Groceries), restaurants (Restaurants & coffee), ...". */
export function categoryMenu(): string {
  return GROUPS.map((g) => {
    const items = categoriesInGroup(g.id).map((c) => `${c} (${CATEGORIES[c].label})`);
    return `- ${g.label}: ${items.join(', ')}`;
  }).join('\n');
}

/**
 * 2-3 clarification chips: `first`, then the given alternatives (padded with same-group siblings only if fewer than 2),
 * never mixing income and spending categories.
 */
export function clarifyOptions(first: TxCategory, alternatives: readonly TxCategory[] = []): TxCategory[] {
  const income = isIncomeCategory(first);
  const sameSide = (c: TxCategory): boolean => isIncomeCategory(c) === income;
  const given = [...new Set([first, ...alternatives].filter(sameSide))];
  if (given.length >= 2) return given.slice(0, 3);
  // Too few to choose from: pad with siblings from the same group, then the catch-all.
  const pool: TxCategory[] = [...given, ...categoriesInGroup(CATEGORIES[first].group), income ? 'other_income' : 'other'];
  return [...new Set(pool.filter(sameSide))].slice(0, 3);
}

export function fmtMoney(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  const hasCents = Math.abs(rounded % 1) > 1e-9;
  return `${rounded < 0 ? '-' : ''}$${Math.abs(rounded).toLocaleString('en-CA', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export const fmt1 = (n: number): string => String(Math.round(n * 10) / 10);

// ---- dates (UTC based, ISO YYYY-MM-DD) ----
export function parseIso(s: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}
export const toIso = (d: Date): string => d.toISOString().slice(0, 10);
export function addDays(iso: string, days: number): string {
  const d = parseIso(iso) ?? new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}
export function addMonths(iso: string, months: number): string {
  const d = parseIso(iso) ?? new Date();
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return toIso(d);
}
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export const weekdayOf = (iso: string): string => WEEKDAYS[(parseIso(iso) ?? new Date()).getUTCDay()] ?? 'monday';

// ---- guarded text generation ----
const textSchema = z.object({ text: z.string() });

export interface TextRequest {
  provider: AiProvider;
  task: AiTask;
  system: string;
  prompt: string;
  facts: unknown;
  guard: GuardOptions;
  fallback: string;
  /** Extra validation after the guard; return a reason string to reject. */
  validate?: (text: string) => string | null;
  /** Clean-up applied to the AI text before the guard (e.g. drop filler sentences). */
  preprocess?: (text: string) => string;
  /** Abort the AI call (e.g. when the caller's time budget runs out). */
  signal?: AbortSignal;
}

export async function generateText(req: TextRequest): Promise<AiText> {
  const fallback: AiText = { text: req.fallback, source: 'fallback' };
  try {
    const res = await req.provider.complete({
      task: req.task, system: req.system, prompt: req.prompt, schema: textSchema, signal: req.signal,
    });
    if (!res.ok) return fallback;
    const raw = res.value.text.trim();
    const text = req.preprocess ? req.preprocess(raw).trim() : raw;
    if (!guardText(text, req.facts, req.guard).ok) return fallback;
    if (req.validate && req.validate(text) !== null) return fallback;
    return { text, source: res.source };
  } catch {
    return fallback;
  }
}

const batchSchema = z.object({ items: z.array(z.object({ key: z.string(), text: z.string() })) });

/** One batched call returning a guarded text per key; each key falls back independently. */
export async function generateBatch(req: {
  provider: AiProvider;
  task: AiTask;
  system: string;
  prompt: string;
  items: { key: string; facts: unknown; fallback: string }[];
  guard: GuardOptions;
  signal?: AbortSignal;
}): Promise<Record<string, AiText>> {
  const out: Record<string, AiText> = {};
  for (const i of req.items) out[i.key] = { text: i.fallback, source: 'fallback' };
  if (req.items.length === 0) return out;
  try {
    const res = await req.provider.complete({
      task: req.task, system: req.system, prompt: req.prompt, schema: batchSchema, signal: req.signal,
    });
    if (!res.ok) return out;
    for (const row of res.value.items) {
      const item = req.items.find((i) => i.key === row.key);
      if (!item) continue;
      const text = row.text.trim();
      if (guardText(text, item.facts, req.guard).ok) out[item.key] = { text, source: res.source };
    }
  } catch {
    // keep fallbacks
  }
  return out;
}
