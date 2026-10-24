# Ask Luca MVP — Goals

Source vision: [persona-finance-app-vision.md](../persona-finance-app-vision.md). This page is the short version we build against.

## The problem we solve
Tracking shows what you spent, not what to do next. People quit because logging is slow, advice is generic, and rigid budgets feel like failure.

## What the MVP must prove (demo goals)
1. **The app understands a person in under 2 minutes.** 14 onboarding questions → life stage, cushion, debt picture, a parsed goal, and a "here's what I understood" summary.
2. **Two different people see two different home screens.** Widgets are chosen by life stage and real numbers, not a fixed layout.
3. **Every suggestion has a reason with the user's own numbers** and a Yes / No / Later choice. Yes turns into a tracked strategy.
4. **"Can I afford it?" gives an honest verdict** (Comfortable / Stretch / Would hurt) plus at least one path to yes.
5. **Canadian economy context makes advice concrete:** inflation by category, unemployment trend, and policy rate are used in explanations ("restaurant prices rose 3%, your delivery spend rose 22%, so most of that is volume").
6. **Logging an expense takes under 5 seconds** (quick-add, or typed/spoken text parsed by AI).

## Non-goals (MVP)
Bank linking, real money movement, investing advice, credit widgets, logins, cloud hosting.

## Principles
- **Code decides the numbers. AI only explains, parses, and composes.** If AI is down, templates take over and the app still works.
- **Local-first:** one SQLite file, Claude CLI on this machine, no external services except public StatCan / Bank of Canada data.
- **Honest, not preachy.** Lead with what's going well; "no" and "later" are always one tap.
- **Educational framing.** "Based on common guidelines", never "you can't". Sources stay internal.

## Success metrics we log from day one
Suggestions acted on (yes / no / later + reason), strategies started and completed, cushion months and savings rate over time.

## Build milestones
| | Milestone | Owner |
|---|---|---|
| M0 | Skeleton, contracts, schema | main |
| M1 | Deterministic engine + tests, StatCan economy context | engine agent |
| M1 | 8 demo personas + 6 months of synthetic data + Strategy Pulse examples | seed agent |
| M1 | AI layer via Claude CLI with cache + fallbacks | AI agent |
| M2 | Design system (fintech research) | design agent |
| M2 | Web app: onboarding, dashboard, suggestions, quick add, afford check | web agent |
| M2 | API routes + integration | main |
| M3 | Strategy board + Pulse UI, intent box | next round |
