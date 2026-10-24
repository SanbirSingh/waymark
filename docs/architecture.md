# Architecture & Conventions

## Layers (dependencies only point downward)

```
web/            React UI. Talks to the API only through shared/api.ts types.
  │  HTTP /api
server/routes/  HTTP handlers: validate input (zod), call services, shape responses. No SQL, no math.
server/services/ Orchestration: load data via repo → run engine → ask AI to word it → persist.
  ├── server/engine/  Pure, deterministic finance logic. No I/O (except loading StatCan JSON). Fully unit-tested.
  ├── server/ai/      Claude CLI wrapper, cache, prompts, guardrails. Wording only — never numbers.
  └── server/repo/    The only place that touches the database. Returns shared domain types.
server/db/      Schema, connection, migrations, seed, backup, health check.
shared/         Types + contracts used by both server and web. No runtime dependencies.
scripts/        One-off data jobs (StatCan / Bank of Canada fetch).
data/           Local runtime data (gitignored except statcan/*.json): app.db, backups/, uploads/.
docs/           Goals, architecture, design system.
```

**Rules**
- Engine never imports from `repo`, `ai`, `routes` or `db`. It takes plain data (`EngineInput`) and returns plain data.
- AI never decides a number. Every AI string goes through `server/ai/guard.ts`; if it fails, the deterministic template is used.
- Routes never import `db` directly. All SQL lives in `server/repo/`.
- Multi-row writes happen inside one `db.transaction(...)`.

## Database conventions (SQLite now, Postgres-ready)

| Topic | Convention |
|---|---|
| Schema source of truth | `server/db/schema.ts` (Drizzle) |
| Changing the schema | Edit schema.ts → `pnpm db:generate --name <what_changed>` → commit the new SQL file. **Never edit a migration that has been applied**; add a new one. |
| Applying migrations | `pnpm db:migrate` (backs up first if the DB has data). Uses `server/db/migrator.ts`, which disables foreign keys during the run so SQLite table rebuilds can't cascade-delete rows, then runs `foreign_key_check`. |
| Migration safety | `server/db/migrations.test.ts` upgrades a DB with real rows and asserts nothing is lost. Keep it passing. |
| Integrity | CHECK constraints on money (≥ 0 / > 0), enums, date format; foreign keys ON with `ON DELETE CASCADE` from users. |
| IDs | Text UUIDs (portable, safe to merge across devices later). |
| Dates | `YYYY-MM-DD` for calendar dates, ISO-8601 UTC for timestamps. |
| Money | REAL dollars rounded to 2 decimals at write time (`round2`). Switch to integer cents before any real money movement. |
| JSON columns | Only for small, typed blobs (`struggles`, `action`, `facts`, `payload`). Anything queried goes in a real column. |
| Backups | `pnpm db:backup` → `data/backups/` (online, WAL-safe, newest 10 kept). Automatic before every migration. |
| Health | `pnpm db:check` → integrity check, FK check, row counts. |
| Demo data | `pnpm db:reset` = delete DB → migrate → seed. Seed is idempotent and only touches demo rows. |
| Moving to Postgres later | Swap the Drizzle dialect + driver, regenerate migrations, copy data with a script. No SQLite-only SQL outside `server/db/`. |

## Files & uploads
- Receipt photos go to their own folder `data/uploads/<uuid>/receipt.<ext>` (never the original filename), verified by magic bytes (jpeg/png/heic/webp), size-capped (8 MB), and the folder is deleted right after parsing.
- Nothing in `data/` except `data/statcan/*.json` is committed.

## AI (Claude CLI)
- Invoked as a subprocess with no tools, no MCP, no settings, structured JSON output (`--json-schema`).
- Every call is cached in `ai_cache` by a hash of (task, model, prompts, schema), and logged as an `ai_call` event.
- `WAYMARK_AI=off` forces fallbacks (useful for tests and offline demos).
- For real users this must move to the Anthropic API behind the same `AiProvider` interface.

## Code style
- TypeScript strict, no `any`, explicit parameter and return types.
- Relative imports with `.ts` extensions (Node 24 runs TS natively for scripts).
- Tests live next to code as `*.test.ts` (Vitest).
- Git: initialize with a personal identity (`git config user.email <personal>` inside the repo) before the first commit — never the work identity. `.gitignore` already excludes data/, uploads, backups and node_modules.

## Git workflow (agents + teammates)
- `main` is the integration branch. Nothing is pushed to GitHub unless the owner asks.
- Each agent works in its **own git worktree on its own branch** named `agent/<feature>` (teammates use their own prefix, e.g. `rosheen/…`). Agents commit only to their branch; the coordinator reviews the diff, runs `pnpm test` + `pnpm typecheck` on the branch, and merges into `main` locally.
- `shared/` contracts are owned by the coordinator. A branch that needs a contract change says so in its report instead of editing `shared/` silently.
- Worktrees don't share runtime state: in a worktree run `pnpm install` (fast, pnpm store), then `pnpm db:reset --force` for its own `data/app.db`, and use free ports (`WAYMARK_PORT=88xx`, `pnpm vite --port 51xx --strictPort`). Never stop servers you didn't start.
- Commit identity is repo-local (personal); never change git or gh global config.
