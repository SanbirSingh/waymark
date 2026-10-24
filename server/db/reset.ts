// Safe reset: refuses when real (non-demo) users exist unless --force, and always backs up first.
// Usage: pnpm db:reset [--force]
import { existsSync, rmSync } from 'node:fs';

const DB = process.env.WAYMARK_DB_PATH ?? 'data/app.db';
const force = process.argv.includes('--force');

if (existsSync(DB)) {
  const { sqlite } = await import('./client.ts');
  const { backupDatabase } = await import('./backup.ts');
  const hasUsers = (sqlite.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE name = 'users'").get() as { c: number }).c > 0;
  const realUsers = hasUsers
    ? (sqlite.prepare('SELECT COUNT(*) AS c FROM users WHERE is_demo = 0').get() as { c: number }).c
    : 0;
  if (realUsers > 0 && !force) {
    console.error(`Refusing to reset: ${realUsers} non-demo user(s) would be deleted. Re-run with --force (a backup is taken first).`);
    process.exit(1);
  }
  console.log(`backup → ${await backupDatabase('pre-reset')}`);
  sqlite.close();
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${DB}${suffix}`, { force: true });
}
console.log(`reset ${DB}`);
