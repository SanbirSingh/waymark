// API entry point: migrate, register rule versions, then serve on WAYMARK_PORT (default 8787).
import { serve } from '@hono/node-server';
import { sqlite } from './db/client.ts';
import { backupDatabase } from './db/backup.ts';
import { hasPendingMigrations, runMigrations } from './db/migrator.ts';
import { RULE_METAS } from './engine/index.ts';
import { syncRuleRegistry } from './repo/suggestions.ts';
import { app } from './app.ts';

if (hasPendingMigrations(sqlite)) console.log(`pre-migration backup → ${await backupDatabase('pre-migrate')}`);
runMigrations(sqlite);
syncRuleRegistry(RULE_METAS);

const port = Number(process.env.WAYMARK_PORT ?? 8787);
// Localhost only by default: the API has no auth. Set WAYMARK_HOST=0.0.0.0 to demo on a phone over trusted Wi-Fi.
const hostname = process.env.WAYMARK_HOST ?? '127.0.0.1';
if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
  console.warn(`⚠ API listening on ${hostname} with no auth — anyone on this network can read and change data.`);
}
serve({ fetch: app.fetch, port, hostname }, () => console.log(`Ask Luca API → http://${hostname}:${port}/api`));
