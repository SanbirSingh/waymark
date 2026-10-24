// Applies pending migrations to data/app.db. Backs up first when the DB already has data.
import { backupDatabase } from './backup.ts';
import { DB_PATH, sqlite } from './client.ts';
import { hasPendingMigrations, runMigrations } from './migrator.ts';

const hasTables = (sqlite.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = 'users'").get() as { c: number }).c > 0;
if (hasTables && hasPendingMigrations(sqlite)) console.log(`pre-migration backup → ${await backupDatabase('pre-migrate')}`);

runMigrations(sqlite);
console.log(`migrations applied → ${DB_PATH}`);
