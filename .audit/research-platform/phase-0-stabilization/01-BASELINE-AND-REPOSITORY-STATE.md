# 01. Baseline and Repository State

## Git & Repository Provenance

- **Branch**: `master`
- **Previous Audit Commit**: `10e9295530ea9d2dfd673e6b25026562d373e446`
- **Commit at Start of Phase 0**: `e8fb863ad88e98879555da9f20d373fb648caf03` (commit difference from audited baseline consisted solely of adding `.audit/research-platform/2026-11-28T232224Z/*`, `.audit/research-platform/RESEARCH-PLATFORM-COMPLETE-AUDIT.zip`, and updating generated `next-env.d.ts` and `tsconfig.tsbuildinfo`)
- **Current HEAD Commit**: `384f3a040c51a2f96f06d2b4691b77b59b1e5e31`
- **Uncommitted Changes**: `M scripts/browser-e2e.mjs` (plus untracked reports under `.audit/research-platform/phase-0-stabilization/`)
- **Repository Hygiene (`BUG-007`)**: Removed tracked generated files `next-env.d.ts` and `tsconfig.tsbuildinfo` from the git index via `git rm --cached` while leaving local working files intact and retaining `*.tsbuildinfo` / `next-env.d.ts` in `.gitignore`.

## Toolchain & Runtime Versions

- **Operating System**: Windows (`win32`)
- **Node.js**: `v26.4.0`
- **npm**: `11.17.0`
- **Python**: `3.14.6`
- **Docker**: Not installed (`docker` absent from PATH)
- **Browser**: Chrome (`C:\Program Files\Google\Chrome\Application\chrome.exe`) and Edge available

## Baseline vs. Final Quality Gates

| Gate | Baseline (Before Phase 0 Edits) | Final (After Phase 0 Edits) |
|---|---|---|
| `npm run typecheck` | PASS (`exit 0`) | PASS (`exit 0`) |
| `npm run lint` | PASS (`exit 0`) | PASS (`exit 0`) |
| `npm test` | PASS (`11` files, `47` tests, `6.35s`) | PASS (`19` files, `111` tests, `6.76s`) |
| `npm run build` | PASS (`exit 0`, `16` routes) | PASS (`exit 0`, `16` routes + `ƒ Proxy`, zero warnings) |

## Production Database Preservation

- **Path**: `data/resagent.db`
- **Baseline State**: `17` tables, `user_version = 0`, `1` research run (`research_plans=1`, `research_questions=3`, `search_queries=7`, `research_events=60`, `research_checkpoints=1`, `research_reports=1`, `budget_usage=1`, `daily_usage=1`).
- **Post-Stabilization State**: All existing user rows preserved intact (`research_runs=1`, `research_events=60`, `research_reports=1`, `nonTerminalRuns=0`); idempotent schema migration upgraded database safely to `user_version = 2` (`19` tables including `schema_migrations` and `rate_limits`).
