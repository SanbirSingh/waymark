// Health check: integrity, foreign keys, row counts. Usage: pnpm db:check
import { sqlite } from './client.ts';

const integrity = sqlite.pragma('integrity_check', { simple: true });
const fkViolations = sqlite.pragma('foreign_key_check') as unknown[];
const tables = sqlite
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name")
  .all() as { name: string }[];

console.log(`integrity: ${String(integrity)}  foreign keys: ${fkViolations.length === 0 ? 'ok' : `${fkViolations.length} violations`}`);
for (const { name } of tables) {
  const { c } = sqlite.prepare(`SELECT COUNT(*) AS c FROM "${name}"`).get() as { c: number };
  console.log(`${name.padEnd(22)} ${c}`);
}
if (integrity !== 'ok' || fkViolations.length > 0) process.exit(1);
