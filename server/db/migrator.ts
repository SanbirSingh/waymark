// Safe migration runner. SQLite ignores `PRAGMA foreign_keys` inside a transaction, so Drizzle's
// table-rebuild migrations would cascade-delete child rows if foreign keys stayed ON.
// We switch them off for the run, verify integrity afterwards, then switch them back on.
import type Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const MIGRATIONS_DIR = resolve('server/db/migrations');

export function runMigrations(sqlite: Database.Database, folder: string = MIGRATIONS_DIR): void {
  sqlite.pragma('foreign_keys = OFF');
  try {
    migrate(drizzle(sqlite), { migrationsFolder: folder });
    const violations = sqlite.pragma('foreign_key_check') as unknown[];
    if (violations.length > 0) {
      throw new Error(`Foreign key violations after migration: ${JSON.stringify(violations)}`);
    }
  } finally {
    sqlite.pragma('foreign_keys = ON');
  }
}

/** True when the journal lists more migrations than the database has applied. */
export function hasPendingMigrations(sqlite: Database.Database, folder: string = MIGRATIONS_DIR): boolean {
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: unknown[] };
  const tracked = sqlite.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get() as { c: number };
  if (tracked.c === 0) return journal.entries.length > 0;
  const applied = sqlite.prepare('SELECT COUNT(*) AS c FROM __drizzle_migrations').get() as { c: number };
  return applied.c < journal.entries.length;
}
