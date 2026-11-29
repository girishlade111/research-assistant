# 38 — Remediation Plan

## Structure

Each item is a self-contained work unit: what to change, where, why, how to verify, and effort. Ordered by **risk reduction per unit of effort**, not by severity alone.

Effort scale: `XS` < 30 min · `S` half day · `M` 1–2 days · `L` 3–5 days · `XL` > 1 week.

---

## Wave 0 — Stop the bleeding (do this week)

### R1 — Make startup recovery fail loudly
- **Fixes**: BUG-001
- **Files**: `instrumentation.ts`
- **Change**: replace the empty `catch {}` with a logged error carrying the failure reason and the count of runs still non-terminal. Record a module-level `recoveryStatus` and expose it in `/api/health` as `recovery: { ok, error, stuckRuns }`.
- **Verify**: unit test injecting a throwing `recoverStaleJobsOnStartup`; assert a log line and `health.recovery.ok === false`.
- **Effort**: S

### R5 — Fix Dependabot
- **Fixes**: BUG-006
- **Files**: `.github/dependabot.yml`
- **Change**:
  ```yaml
  version: 2
  updates:
    - package-ecosystem: "npm"
      directory: "/"
      schedule: { interval: "weekly" }
      groups:
        minor-and-patch:
          update-types: ["minor", "patch"]
    - package-ecosystem: "github-actions"
      directory: "/"
      schedule: { interval: "monthly" }
  ```
- **Verify**: the Dependabot tab shows a config-valid banner; a PR appears within a week.
- **Effort**: XS

### R7 — Correct the documentation
- **Fixes**: BUG-009, and the framing errors in 25 and 41
- **Files**: `README.md`, `SKILLS.md`, `PROJECT-CONTEXT.md`, `docs/wiki/Agent-Fleet.md`, `mcp-tools.md`, `planning.md`
- **Change**: delete the 7-agent fleet claim. Replace with the stage table from `orchestrator.ts` + `config.ts`. Remove every capability absent from code (video, OAuth, RAG, workspaces, plugins, multi-user). Move aspirational content to `ROADMAP.md`. Add the deployment constraint paragraph verbatim: single long-lived Node process, local SQLite, no serverless, no horizontal scale.
- **Verify**: every feature claim in `README.md` maps to a file path; a reviewer can grep each one.
- **Effort**: S (high leverage)

### R14 — Repository hygiene sweep
- **Fixes**: BUG-007, BUG-012, BUG-013
- **Changes**:
  - `git rm --cached next-env.d.ts tsconfig.tsbuildinfo`
  - `@types/node`: `^20` → `^24`
  - move `shadcn` from `dependencies` to `devDependencies`
- **Verify**: `git status` clean after a build; `npm ci && npm run build` passes.
- **Effort**: XS

---

## Wave 1 — Data durability (next 2 weeks)

### R4 — Schema migrations
- **Fixes**: BUG-005
- **Files**: `lib/engine/run/store.ts`, new `lib/engine/run/migrations/`
- **Change**: add `PRAGMA user_version`. Ordered migration array `[{ version: 1, up(db) {...} }]`. At boot, inside a transaction: read `user_version`, apply each pending `up`, set the new version. If `user_version` > known max, **refuse to start** with a clear error.
- **Verify**: test that a fresh DB reaches the latest version; test that a DB at v1 upgrades to v3; test that a future-version DB refuses to boot.
- **Effort**: M

### R20 — Backup and restore
- **Fixes**: BUG-022
- **Files**: new `scripts/backup.mjs`, `compose.yml`
- **Change**: `scripts/backup.mjs` runs `PRAGMA wal_checkpoint(TRUNCATE)` then copies the DB (or uses the SQLite backup API via `node:sqlite`) to a timestamped file. Optional gzip. Document restore in `README.md` as a three-step drill. Add a `backup` service on a daily cron in `compose.yml`.
- **Verify**: perform a restore drill: back up, corrupt the live DB, restore, confirm runs and reports are intact.
- **Effort**: S

### R18 — Archive before retention delete
- **Fixes**: BUG-020
- **Files**: `lib/engine/run/store.ts`
- **Change**: before deleting an expired run, serialize `{ run, plan, questions, sources, evidence, claims, report }` to JSON in `data/archive/<runId>.json`. Delete only after a successful write. Make `RESEARCH_RETENTION_DAYS=0` mean "never delete".
- **Verify**: test that an expired run produces an archive file and is then removed; test that a failed archive write leaves the run intact.
- **Effort**: S

### R10 — Pin Node and prove the DB driver works
- **Fixes**: BUG-011
- **Files**: `Dockerfile`, new `.nvmrc`, `package.json` (`engines`), CI
- **Change**: pick one major (24 is the container's choice — keep it). Add `.nvmrc` with `24`, `"engines": { "node": ">=24 <25" }`, `FROM node:24-alpine` unchanged, CI `actions/setup-node` with `24`. Add a boot smoke test: open the DB, run `PRAGMA journal_mode`, create a temp table, drop it.
- **Verify**: the smoke test runs in CI on Node 24 and fails if the `node:sqlite` surface differs.
- **Effort**: S

### R39 — Event-log index — WITHDRAWN
- **Was**: BUG-041
- **Outcome**: verified that `research_events` declares `PRIMARY KEY (research_id, seq)` (`store.ts:253-259`), which is the covering index for the replay query. No change required.
- **Effort**: none

### R40 — Atomic daily caps
- **Fixes**: BUG-042
- **Files**: `lib/engine/run/store.ts`
- **Change**: wrap the read-check-increment in a single transaction (`BEGIN IMMEDIATE` for SQLite write lock), or use `UPDATE ... SET count = count + 1 WHERE count < cap` and check `changes`.
- **Verify**: test with N parallel runs asserting the total never exceeds the cap.
- **Effort**: S

---

## Wave 2 — Security hardening (weeks 2–4)

### R11 — Central auth middleware
- **Fixes**: BUG-014, and makes BUG-031 testable
- **Files**: new `middleware.ts`
- **Change**: default-deny. Public allowlist: `/api/auth/session`, `/api/health`, `/_next/*`, `/favicon.ico`, static assets. Everything else requires a valid session cookie; API routes return `401` JSON, pages redirect to the auth screen. Keep per-route ownership checks as the second layer.
- **Verify**: a route-protection test that enumerates `app/api/**/route.ts` and asserts each is either allowlisted or guarded.
- **Effort**: M

### R2 — CSP hardening
- **Fixes**: BUG-002
- **Files**: `next.config.ts`, `middleware.ts`
- **Change**: drop `unsafe-eval`. Move to a per-request nonce for `script-src` generated in middleware and threaded to the layout. Keep `unsafe-inline` only for `style-src` if Tailwind requires it; if not, drop it too.
- **Verify**: app loads with zero CSP violations in the browser console; a report-only run first, then enforce.
- **Effort**: M

### R3 — Persistent rate limiting
- **Fixes**: BUG-003
- **Files**: `lib/engine/security/access.ts`, `lib/engine/run/store.ts`
- **Change**: move counters into SQLite (`rate_limits(key, window_start, count)`) or add Redis if multi-instance is planned. Add exponential lockout on `/api/auth/session` after 5 failures in 15 min. Emit `Retry-After` on `429`.
- **Verify**: restart the process mid-window and confirm the limit still applies; test lockout escalation.
- **Effort**: M

### R23 — Image dimension cap
- **Fixes**: BUG-025
- **Files**: `lib/engine/file-parser.ts`
- **Change**: read image dimensions from the header before OCR. Reject above e.g. 12,000×12,000 or 40 megapixels.
- **Verify**: test with a header-only huge-dimension fixture.
- **Effort**: S

### R24 — Sandbox untrusted parsing
- **Fixes**: BUG-026
- **Files**: new `lib/engine/parse-worker.ts`
- **Change**: run PDF/DOCX/OCR in a `worker_threads` worker with `resourceLimits: { maxOldGenerationSizeMb: 512 }` and a hard timeout. Terminate on breach.
- **Verify**: a decompression-bomb fixture terminates the worker without killing the server.
- **Effort**: L

### R34 — CSRF tokens
- **Fixes**: BUG-036
- **Files**: `middleware.ts`, API routes
- **Change**: double-submit token or `Origin`/`Sec-Fetch-Site` validation on state-changing requests.
- **Verify**: a cross-origin POST is rejected.
- **Effort**: S

### R16 — Health disclosure
- **Fixes**: BUG-018
- **Files**: `app/api/health/route.ts`
- **Change**: unauthenticated returns `{ status }` only. Full detail requires a session.
- **Effort**: XS

---

## Wave 3 — Correctness & trust (weeks 3–6)

### R30 — Adversarial citation test suite
- **Fixes**: BUG-032 (the most important test gap)
- **Files**: new `tests/verification-adversarial.test.ts`
- **Cases**:
  1. fabricated quote (not in document) → L2 rejects
  2. paraphrased quote presented as verbatim → L2 rejects
  3. unit swap (ms vs s, % vs pp) → numeric layer rejects
  4. negation flip ("is safe" vs "is not safe") → expect documented behavior
  5. decimal shift (4.2 vs 42) → numeric rejects
  6. citation to a nonexistent evidence id → L1 rejects
  7. citation to another run's evidence → L1 rejects
  8. correct quote, unsupported inference → L3 flags
- **Verify**: suite passes; each case asserts the specific layer that catches it.
- **Effort**: M

### R21 — Reconcile attachment caps with the context window
- **Fixes**: BUG-023
- **Files**: `lib/engine/api/validation.ts`, `lib/engine/context-builder.ts`
- **Change**: compute the token cost of attachments at validation time. If attachments alone exceed the context budget, reject with a clear message naming the limit, or chunk them into the evidence pipeline instead of stuffing them into the prompt. Never silently truncate.
- **Verify**: a 300k-char attachment either is rejected with a specific error or is chunked and cited; no silent loss.
- **Effort**: M

### R22 — Disclose PDF truncation
- **Fixes**: BUG-024
- **Files**: `lib/engine/fetch/pdf-extractor.ts`, `app/page.tsx`
- **Change**: return `{ pagesExtracted, pagesTotal, truncated }` and surface "pages 41–200 not analysed" in the UI and in the report's limitations section.
- **Effort**: S

### R25 — Persist-before-emit for events
- **Fixes**: BUG-027
- **Files**: `lib/engine/run/events.ts`, `lib/engine/orchestrator.ts`
- **Change**: write the event row first; emit only after the write commits. On write failure, emit an `error` event and fail the run. Add a replay gap check: on reconnect, assert `seq` continuity.
- **Verify**: test that a forced DB write failure produces a visible error rather than a silent gap.
- **Effort**: S

### R41 — Conversation truncation signal
- **Fixes**: BUG-043
- **Files**: `lib/engine/context-builder.ts`
- **Change**: return which turns were dropped; surface "earlier turns omitted" in the UI.
- **Effort**: S

### R27 — Env schema validation at boot
- **Fixes**: BUG-029
- **Files**: new `lib/engine/config-schema.ts`, `instrumentation.ts`
- **Change**: Zod schema over all env vars, parsed once at boot; fail fast with a list of invalid keys (values redacted).
- **Verify**: a bad `RESEARCH_MAX_CONCURRENT_RUNS` prevents startup with a clear message.
- **Effort**: S

---

## Wave 4 — Frontend & UX (weeks 4–8)

### R8 — Split the page component
- **Fixes**: BUG-010
- **Files**: `app/page.tsx` → `hooks/use-research-stream.ts`, `hooks/use-history.ts`, `components/research/composer.tsx`, `stage-panel.tsx`, `result-view.tsx`, `source-list.tsx`
- **Change**: extract the SSE parser into a tested hook. Memoize the report view so stage events do not re-render rendered markdown.
- **Verify**: `page.tsx` under 250 lines; the SSE hook has its own test with recorded event fixtures.
- **Effort**: L

### R35 — Surface resume and cancel
- **Fixes**: BUG-037
- **Files**: `app/page.tsx`, new components
- **Change**: for any non-terminal run in history, show Cancel and Resume. The API already supports both.
- **Effort**: S

### R28 — Accessibility pass
- **Fixes**: BUG-030
- **Files**: `app/page.tsx`, `app/globals.css`
- **Change**: `aria-live="polite"` on the stage panel, `aria-live="assertive"` on terminal state, `prefers-reduced-motion` guard for framer-motion, skip link, focus-visible ring on every interactive element.
- **Verify**: keyboard-only run of a full research flow; screen-reader announcement of stage changes.
- **Effort**: M

---

## Wave 5 — Observability & testing (weeks 6–10)

### R13 — Metrics from existing data
- **Fixes**: BUG-017
- **Files**: new `scripts/metrics-report.mjs`, `app/api/metrics/route.ts`
- **Change**: derive runs/day, verdict distribution, duration p50/p95, stage timings, crawl success rate, invalid-citation rate, cost/day from `research_runs`, `research_events`, `verification_results`, `daily_usage`. Auth-gate the endpoint.
- **Effort**: M

### R6 — E2E in CI
- **Fixes**: BUG-008
- **Files**: `scripts/browser-e2e.mjs`, `.github/workflows/ci.yml`
- **Change**: resolve Chrome via Playwright's bundled Chromium or `PLAYWRIGHT_CHROMIUM_EXECUTABLE`; parameterize the port; add an `e2e` job with mock SearXNG/Crawl4AI services.
- **Effort**: M

### R29 — Route-protection test
- **Fixes**: BUG-031
- **Files**: new `tests/route-protection.test.ts`
- **Change**: glob `app/api/**/route.ts`, parse exports, assert each is allowlisted or imports the guard.
- **Effort**: S

### R31 — Coverage thresholds
- **Fixes**: BUG-033
- **Files**: `vitest.config.ts`, `package.json`
- **Change**: add `@vitest/coverage-v8`, set thresholds at the current level, ratchet upward.
- **Effort**: XS

### R42 — Wire the benchmark harness
- **Fixes**: BUG-044
- **Files**: `benchmark/harness.ts`, CI
- **Change**: add a nightly or manual workflow that runs a small golden set and records verdict/coverage metrics.
- **Effort**: M

---

## Wave 6 — Performance & scale (weeks 8–14)

### R19 — Graceful shutdown
- **Fixes**: BUG-021
- **Files**: `instrumentation.ts` or a custom server entry
- **Change**: on `SIGTERM`: stop accepting new runs, checkpoint the active run, close the DB, exit within a deadline. Set `stop_grace_period` in `compose.yml`.
- **Effort**: M

### R17 — Separate the worker process
- **Fixes**: BUG-019
- **Files**: new `worker/main.ts`, `compose.yml`
- **Prerequisite**: **must follow a move off SQLite**, or use a single-writer discipline with a proper queue. Do not share a SQLite file between two processes.
- **Effort**: XL (blocked on storage migration)

### R12 — Provider circuit breaker and backoff
- **Fixes**: BUG-015
- **Files**: `lib/engine/providers/index.ts`
- **Change**: per-provider breaker (open after N consecutive failures, half-open probe), jittered exponential backoff with a longer ceiling, provider health surfaced in the UI.
- **Effort**: M

### R26 — Idempotent stage re-execution on resume
- **Fixes**: BUG-028
- **Files**: `lib/engine/orchestrator.ts`, `lib/engine/run/checkpoints.ts`
- **Change**: record completed call ids (hash of stage + input) and skip already-billed calls on resume.
- **Effort**: M

### R33 — Paginate history
- **Fixes**: BUG-035
- **Files**: `app/api/research/history/route.ts`
- **Change**: cursor pagination on `created_at, id`.
- **Effort**: S

### R15 — Search cache sharing
- **Fixes**: BUG-016
- **Files**: `lib/engine/search/cache.ts`
- **Change**: only worth doing alongside multi-instance; move to SQLite/Redis then.
- **Effort**: S (deferred)

---

## Wave 7 — Privacy & compliance (weeks 8–12)

### R36 — Disclose provider data flow
- **Fixes**: BUG-038
- **Files**: `app/page.tsx`, `README.md`
- **Change**: state which provider receives prompts; warn when a free-tier model is selected with attachments present.
- **Effort**: S

### R37 — Reduce log verbosity for content
- **Fixes**: BUG-039
- **Files**: `lib/engine/logger.ts`
- **Change**: query text and quotes at `debug` only; ids at `info`.
- **Effort**: XS

### R43 — PII warning on upload
- **Fixes**: BUG-045
- **Files**: `lib/engine/file-parser.ts`, UI
- **Change**: heuristic PII scan; warn, do not auto-redact.
- **Effort**: M

### R32 — OpenAPI spec
- **Fixes**: BUG-034
- **Files**: new `openapi.yaml`
- **Change**: document all 10 routes, generate types, add a contract test.
- **Effort**: M

### R38 — Supply-chain hardening
- **Fixes**: BUG-040
- **Files**: `Dockerfile`, CI
- **Change**: pin base image by digest, generate an SBOM, add Trivy scanning, add `npm audit --omit=dev` to CI.
- **Effort**: S

---

## Sequenced summary

| Wave | Focus | Items | Cumulative risk reduction |
| --- | --- | --- | --- |
| 0 | Stop bleeding | R1, R5, R7, R14 | Removes the silent-failure defect, restores dependency updates, fixes the trust problem |
| 1 | Data durability | R4, R20, R18, R10, R40 | Removes the data-loss cluster |
| 2 | Security | R11, R2, R3, R23, R24, R34, R16 | Closes defense-in-depth gaps |
| 3 | Correctness | R30, R21, R22, R25, R41, R27 | Proves the citation guarantee; removes silent truncation |
| 4 | Frontend | R8, R35, R28 | Maintainability and accessibility |
| 5 | Observability | R13, R6, R29, R31, R42 | Makes future work measurable |
| 6 | Performance | R19, R17, R12, R26, R33, R15 | Scale and cost |
| 7 | Privacy | R36, R37, R43, R32, R38 | Compliance readiness |

## What NOT to do

| Tempting | Why not |
| --- | --- |
| Add a vector DB / RAG | Solves a problem this architecture does not have (24) |
| Build an agent framework | The state machine is better for this product (25) |
| Move to Postgres before multi-instance is needed | Adds ops cost for no current benefit |
| Add Sentry before fixing BUG-001 | Instrumentation without a baseline is noise (34) |
| Rewrite the UI framework | The problem is one oversized file, not the stack |
| Add Kubernetes | Single-host Compose matches the architecture |
