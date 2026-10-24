# Ask Luca — persona-driven personal finance (MVP)

A local-first demo of a finance app that understands a person, builds their home screen, and turns suggestions into tracked strategies. Canadian context (TFSA / FHSA / RRSP, Statistics Canada data). No bank linking, no cloud, no API keys.

- Product vision: [persona-finance-app-vision.md](persona-finance-app-vision.md)
- MVP goals: [docs/mvp-goals.md](docs/mvp-goals.md)
- Architecture & DB conventions: [docs/architecture.md](docs/architecture.md)
- Design system: [docs/design-system.md](docs/design-system.md)
- Visual architecture overview (open in a browser): [architecture.html](architecture.html)

## Requirements
- Node 24+, pnpm
- Claude Code CLI (`claude`) logged in — used locally as the AI that words explanations. Optional: with `WAYMARK_AI=off` the app uses built-in templates.

## Run it
```bash
pnpm install
pnpm db:reset        # create data/app.db, apply migrations, seed 8 demo personas
pnpm dev             # API on :8787, web on http://localhost:5180
```
Open http://localhost:5180 → "Explore a demo person", or go through onboarding as yourself.
On a phone (same Wi-Fi): `http://<your-laptop-ip>:5180`. Voice input needs HTTPS on phones (use `mkcert` later); camera upload works over plain HTTP.

## Scripts
| Command | What it does |
|---|---|
| `pnpm dev` | API (tsx watch) + web (Vite) together |
| `pnpm test` | All unit tests (engine, AI fallbacks/guard, DB migrations, seed) |
| `pnpm typecheck` | TypeScript strict check |
| `pnpm db:generate --name <change>` | New migration after editing `server/db/schema.ts` |
| `pnpm db:migrate` | Apply migrations (auto-backup first) |
| `pnpm db:reset` | Fresh DB + demo data |
| `pnpm db:backup` / `pnpm db:check` | Online backup to `data/backups/` / integrity + row counts |
| `pnpm data:statcan` | Refresh Statistics Canada + Bank of Canada data in `data/statcan/` |

## Demo personas
| Person | Story |
|---|---|
| Priya, 23 | New grad, first apartment, small cushion |
| Sam, 27 | Freelancer with up-and-down income |
| Marcus, 29 | Renter saving for a first home |
| Jordan, 31 | Tracks everything, still broke by month-end |
| Alex, 34 | Commuter with a car loan |
| Mei, 36 | Great saver, cash sitting idle |
| Dana, 42 | Parent of two, mortgage, busy |
| Robin, 59 | Six years from retirement |

## How it decides
Code decides every number (`server/engine/`: features, 18 versioned rules, affordability verdicts, widget choice, strategy progress). The AI (`server/ai/`, Claude CLI) only parses what you type and rewords the engine's facts; a guard rejects any AI text with numbers that aren't in the facts, cited sources, or product advice, and falls back to the engine's own sentence.

## Configuration
See [.env.example](.env.example). Key ones: `WAYMARK_AI=off`, `WAYMARK_AI_MODEL=sonnet`, `WAYMARK_AI_BUDGET_MS=9000` (how long a request waits for AI wording before using templates; late answers are still cached).

## Not in this MVP
Bank feeds, real money movement, investing advice, logins, hosting. Educational only — not financial advice.
