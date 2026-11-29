# 01 — Executive Summary

## Verdict

ResAgent is a **real, working, single-tenant deep-research application** with an unusually serious research-integrity core. It is **not** the product described in its marketing docs. The gap is large and specific: the pipeline is production-grade in its evidence discipline and **prototype-grade in its platform surface** (identity, tenancy, scale, operations).

**Classification**: `FUNCTIONAL_LOCAL_APP` → `PILOT_READY` for one operator on one long-lived Node process. **NOT** production-ready as a multi-user SaaS.

## What is genuinely built

| Capability | Evidence |
| --- | --- |
| Deterministic 16-state research orchestrator | `lib/engine/orchestrator.ts` (912 lines), `VERIFIED_STATIC` |
| Self-hosted SearXNG metasearch + academic augmentation | `search-router.ts`, `search/searxng.ts`, `search/academic.ts`, `VERIFIED_STATIC` |
| SSRF-hardened crawl layer with DNS-rebinding defense, robots, rate limits, egress policy | `fetch/url-security.ts` (623 lines), `VERIFIED_STATIC` |
| 3-layer citation verification + claim/evidence registry | `verify/*`, `extract/*`, `VERIFIED_STATIC` |
| Contradiction detection and categorical source credibility | `verify/contradictions.ts`, `verify/source-credibility.ts` |
| Budget enforcement with daily caps and paid-fallback gate | `budget/tracker.ts`, `config.ts`, `run/store.ts` |
| Durable SQLite persistence with leases, checkpoints, SSE replay | `run/store.ts` (878), `run/worker.ts` (249), `run/events.ts` |
| Cooperative cancellation and resume-from-checkpoint | `run/cancellation.ts`, `api/research/[id]/resume` |
| Grounded report writer with deterministic fallback + quality gate | `report/writer.ts`, `report/quality-gate.ts` |
| Local file ingestion (PDF/DOCX/CSV/TXT/MD/JSON/images) | `file-parser.ts`, `fetch/pdf-extractor.ts` |
| Build/lint/typecheck/test all green | `VERIFIED_RUNTIME`, see 07 |

## What is claimed but absent

`NOT_FOUND` across the repository (case-insensitive sweep, see 42):

- Multi-user accounts, OAuth, SSO, RBAC, teams, workspaces, projects
- Video attachments or video analysis
- Skills / plugins / connectors runtime
- RAG, embeddings, vector database (pgvector/Qdrant/Pinecone/Chroma/Weaviate)
- Server-side conversation memory beyond one run + client localStorage
- WebSockets (SSE only)
- Redis, job queue broker, ORM (Prisma/Drizzle)
- Stripe/billing, Sentry/OpenTelemetry, product analytics
- "7-agent fleet" as autonomous agents — the pipeline is a deterministic state machine with LLM calls, not independent agents

## Scores (0–10, evidence-weighted)

| Dimension | Score | Rationale |
| --- | --- | --- |
| Research integrity | **8.5** | Quote containment, numeric checks, independence, contradiction pass, quality gate |
| Pipeline architecture | **7.5** | Clear stage separation, typed contracts, deterministic stops |
| Security engineering (crawl/SSRF) | **8.0** | Rare quality: IPv4+IPv6, DNS pinning, egress proxy, robots |
| Security engineering (app/auth) | **4.5** | Shared-secret cookie, in-memory rate limit, CSP `unsafe-inline`/`unsafe-eval` |
| Persistence & durability | **6.5** | Solid SQLite design; single-process, no migration framework |
| Scalability | **3.0** | Single Node process, in-process worker, in-memory maps, SQLite |
| Frontend | **6.0** | Complete single-page UX; 1,114-line page, localStorage history |
| Accessibility | **3.5** | Partial ARIA, no audit, no skip-link evidence |
| Test coverage | **5.0** | 47 tests, good unit depth, no live E2E in CI |
| Observability | **3.0** | Structured logger only; no metrics/traces/dashboards |
| Documentation accuracy | **3.0** | Multiple material overclaims (agents, features, scale) |
| Operational readiness | **4.0** | Good Docker/CI baseline; no migrations, no multi-instance story |

**Composite: 5.3 / 10** — strong engine, weak platform.

## Top 10 risks

1. **Shared-secret authentication** (`RESEARCH_ACCESS_SECRET`) — no users, no revocation, no per-user isolation beyond an HMAC-signed cookie. `HIGH`
2. **In-memory rate limiting and cancellation registry** — resets on restart, not multi-instance safe. `HIGH`
3. **CSP allows `'unsafe-inline'` and `'unsafe-eval'`** in `script-src`, weakening XSS defense for LLM-generated content. `HIGH`
4. **Documentation overclaims** (7-agent fleet, OAuth, video, RAG, workspaces) — procurement/trust risk. `HIGH`
5. **Single-process architecture** — worker shares process with HTTP; a crash stalls all runs. `MEDIUM`
6. **No schema migrations** — `CREATE TABLE IF NOT EXISTS` only; schema evolution will break existing DBs. `MEDIUM`
7. **Silent startup-recovery failure** — `instrumentation.ts` swallows errors. `MEDIUM`
8. **`node:sqlite` experimental API** on Node 24/26; runtime coupling and API churn risk. `MEDIUM`
9. **Provider dependence on free tiers** — 429/402 rotation can exhaust; paid fallback off by default. `MEDIUM`
10. **Test suite has no live-infra integration test in CI** — SearXNG/Crawl4AI paths only mocked. `MEDIUM`

## Bottom line

Keep the engine. Rebuild the platform shell. The differentiator is the verification stack, not the chat UI. Ship as a **single-operator research workstation** now; do not market it as a multi-user AI platform until identity, tenancy, and horizontal scale exist.
