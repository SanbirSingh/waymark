// Merchant rules: "this merchant is always this category (and this loan)", learned from corrections.
import { and, eq, sql } from 'drizzle-orm';
import type { TxCategory } from '../../shared/types.ts';
import { db, schema } from '../db/client.ts';
import { newId, nowIso } from '../lib.ts';

export interface MerchantRule {
  merchantKey: string;
  category: TxCategory;
  accountId: string | null;
  hitCount: number;
  updatedAt: string;
}

export function getMerchantRule(userId: string, merchantKey: string): MerchantRule | null {
  const row = db.select().from(schema.merchantRules)
    .where(and(eq(schema.merchantRules.userId, userId), eq(schema.merchantRules.merchantKey, merchantKey))).get();
  return row ? { merchantKey: row.merchantKey, category: row.category, accountId: row.accountId, hitCount: row.hitCount, updatedAt: row.updatedAt } : null;
}

/** Creates the rule, or points it at the new category/account and counts another confirmation. */
export function upsertMerchantRule(userId: string, merchantKey: string, category: TxCategory, accountId: string | null): MerchantRule {
  const updatedAt = nowIso();
  db.insert(schema.merchantRules)
    .values({ id: newId(), userId, merchantKey, category, accountId, hitCount: 1, updatedAt })
    .onConflictDoUpdate({
      target: [schema.merchantRules.userId, schema.merchantRules.merchantKey],
      set: { category, accountId, updatedAt, hitCount: sql`${schema.merchantRules.hitCount} + 1` },
    }).run();
  const rule = getMerchantRule(userId, merchantKey);
  if (!rule) throw new Error('merchant rule vanished after upsert');
  return rule;
}
