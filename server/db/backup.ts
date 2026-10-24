// Online backup of the SQLite file (safe while the API is running, WAL-aware).
// Usage: pnpm db:backup  → data/backups/app-<timestamp>.db, keeps the newest 10.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { sqlite } from './client.ts';

const BACKUP_DIR = 'data/backups';
const KEEP = 10;

export async function backupDatabase(label: string = 'manual'): Promise<string> {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = join(BACKUP_DIR, `app-${stamp}-${label}.db`);
  await sqlite.backup(target);
  pruneBackups();
  return target;
}

function pruneBackups(): void {
  const files = readdirSync(BACKUP_DIR).filter((f) => f.startsWith('app-') && f.endsWith('.db')).sort();
  for (const old of files.slice(0, Math.max(0, files.length - KEEP))) rmSync(join(BACKUP_DIR, old));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  backupDatabase().then((path) => console.log(`backup written → ${path}`));
}
