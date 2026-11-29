# 11. Remaining Bugs, Partial Mitigations & Blockers

## Environment Blockers (Not Resolved on Current Host)

1. **Docker Engine Missing**: Docker CLI/daemon is absent on this Windows host, preventing `docker compose up` verification of `searxng`, `crawl4ai`, and `egress-proxy` (Squid).
2. **External Provider Live Checks (`NOT_TESTED`)**:
   - `NVIDIA_API_KEY` is unset in `.env`/`.env.local`.
   - Live OpenRouter API calls were intentionally skipped without authorization to prevent unwanted external or paid usage.

## Open & Partially Resolved Findings (`22` items = `5` partial + `17` open)

| ID | Severity | State | Remaining Gap / Rationale |
|---|---|---|---|
| `BUG-002` | HIGH | Partial | `script-src 'unsafe-inline'` remains until Next.js request-nonce CSP middleware is implemented. |
| `BUG-004` | MEDIUM | Open | Active `AbortController` map is process-local (fine for single-node SQLite polling; pub/sub needed for multi-worker). |
| `BUG-008` | MEDIUM | Partial | Local portable E2E passes via `npm run test:e2e`; CI workflow (`.github/workflows/ci.yml`) wiring deferred. |
| `BUG-010` | MEDIUM | Partial | Extracted `lib/engine/sse-client.ts`, but `app/page.tsx` remains monolithic (~1k lines) with client-loaded initial history. |
| `BUG-011` | MEDIUM | Open | `node:sqlite` experimental types and Node runtime alignment in `Dockerfile` / `types/node-sqlite.d.ts` deferred. |
| `BUG-012` | LOW | Open | `@types/node` v20 vs runtime Node v26 deferred. |
| `BUG-013` | LOW | Open | `shadcn` package still listed in `dependencies` in `package.json`. |
| `BUG-016` | LOW | Open | Search cache remains in-memory single-node. |
| `BUG-017` | MEDIUM | Partial | Structured logging & correlation IDs exist, but Prometheus/OpenTelemetry metrics & dashboards are unbuilt. |
| `BUG-019` | MEDIUM | Open | Research worker still executes in-process with the Next.js Node server. |
| `BUG-021` | MEDIUM | Open | No explicit `SIGTERM`/`SIGINT` graceful drain & checkpoint hook wired in `instrumentation.ts`. |
| `BUG-026` | MEDIUM | Partial | Bounded caps/MIME/semaphore enforced, but PDF/DOCX/OCR parsers still run in the main Node process rather than worker threads. |
| `BUG-030` | MEDIUM | Open | Missing comprehensive `aria-live`, `prefers-reduced-motion`, and alt-text audit across components. |
| `BUG-033` | LOW | Open | No Vitest v8 coverage threshold enforced in CI. |
| `BUG-034` | LOW | Open | No OpenAPI 3.1 spec or generated schema contract tests. |
| `BUG-035` | LOW | Open | `GET /api/research/history` does not yet support cursor pagination. |
| `BUG-037` | MEDIUM | Open | No dedicated UI Resume button for interrupted historical runs (cancellation during active stream works). |
| `BUG-038` | MEDIUM | Open | No explicit banner disclosing external LLM prompt transmission in UI. |
| `BUG-040` | LOW | Open | `Dockerfile` base image is not SHA256 digest-pinned; no SBOM / vulnerability scan in CI. |
| `BUG-044` | LOW | Open | `benchmark/harness.ts` not connected to automated CI regressions. |
| `BUG-045` | LOW | Open | No automated PII detection warning on attachment upload. |
