// Type-only re-export so cache.ts never opens the shared SQLite file at import time.
export type { Db } from '../db/client.ts';
