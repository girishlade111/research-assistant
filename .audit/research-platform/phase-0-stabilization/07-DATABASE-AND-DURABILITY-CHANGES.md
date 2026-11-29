# 07. Database, Migrations, Backup & Quota Durability

## Versioned Schema Migrations (`BUG-005`)

- **Implementation**: `lib/engine/run/migrations.ts` wired into `ResearchRepository` (`lib/engine/run/store.ts`).
- **Behavior**:
  - Tracks schema state via both SQLite `PRAGMA user_version` and `schema_migrations` table (`version`, `name`, `applied_at`).
  - `Migration v1` (`baseline_research_schema`): Safely upgrades existing `user_version = 0` databases using `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`, preserving existing user rows intact.
  - `Migration v2` (`persistent_rate_limits`): Creates durable `rate_limits (bucket_key, window_start_ms, count, updated_at)` table.
  - Every migration runs inside an explicit SQLite transaction (`BEGIN ... COMMIT / ROLLBACK`), and startup fails closed if `user_version > LATEST_SCHEMA_VERSION` to prevent data corruption on accidental downgrade.
- **Production DB Verification (`data/resagent.db`)**: Upgraded smoothly from `user_version = 0` (`17` tables) to `user_version = 2` (`19` tables, `schema_migrations = 2`), preserving all existing rows (`research_runs = 1`, `research_plans = 1`, `research_questions = 3`, `search_queries = 7`, `research_events = 60`, `research_checkpoints = 1`, `research_reports = 1`, `budget_usage = 1`, `daily_usage = 1`).

## WAL-Safe Backup, Integrity Check & Atomic Restore (`BUG-022`)

- **Implementation**: `lib/engine/run/backup.ts`, `scripts/backup.mjs`, `scripts/restore.mjs`, `package.json` (`db:backup`, `db:restore`).
- **Mechanics**: Flushes WAL frames (`PRAGMA wal_checkpoint(TRUNCATE)`), writes a clean snapshot via `VACUUM INTO`, runs `PRAGMA integrity_check`, and performs atomic staging-file swap + `-wal`/`-shm` sidecar cleanup on restore.
- **Verification**: Verified via `tests/db-migrations-and-budgets.test.ts` AND live CLI execution on synthetic temp databases (`scripts/backup.mjs` -> `8192` bytes, `scripts/restore.mjs` -> restored row intact).

## Archive-Before-Delete Retention (`BUG-020`)

- `ResearchRepository.purgeExpiredRuns` exports terminal expired run bundles (`run`, `report`, `sources`, `claims`, `events`) as JSON archive files before deletion, and treats `retentionDays <= 0` as retention pruning disabled.

## Atomic Daily Quota Enforcement (`BUG-042`)

- `ResearchRepository.tryConsumeDailyQuota` (`lib/engine/run/store.ts`) + `BudgetTracker` (`lib/engine/budget/tracker.ts`) execute check-and-increment atomically inside `BEGIN IMMEDIATE` SQLite transactions, eliminating concurrent overshoot.
