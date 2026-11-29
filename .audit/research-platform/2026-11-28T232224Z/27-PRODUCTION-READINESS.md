# 27 — Production Readiness

## Verdict

| Context | Ready? | Notes |
| --- | --- | --- |
| Single operator, localhost / private network | **Yes** | with a real `RESEARCH_ACCESS_SECRET` and dev bypass off |
| Small team, shared instance | **No** | no identity, shared secret, no per-user audit |
| Public internet SaaS | **No** | auth model, rate limiting, multi-tenancy all insufficient |
| Serverless / Vercel | **No** | requires long-lived process + local SQLite + in-process worker |
| Multi-instance / HA | **No** | SQLite, in-memory maps, in-process worker |

## Readiness scorecard

| Area | State | Blocker |
| --- | --- | --- |
| Build reproducibility | Good | `package-lock.json`, pinned Next/React |
| Runtime parity | Weak | Node 24 container vs 26 local; experimental `node:sqlite` |
| Config validation | Partial | env read lazily, no startup schema validation |
| Secrets | Adequate | env-only, not logged |
| Auth | Weak | shared secret |
| Authorization | Partial | session-scoped ownership, no roles |
| Rate limiting | Weak | in-memory |
| Persistence | Adequate | SQLite + WAL, no migrations |
| Backup/restore | **Missing** | no procedure, no script |
| Migrations | **Missing** | `CREATE TABLE IF NOT EXISTS` only |
| Observability | Weak | logs only |
| Alerting | **Missing** | none |
| Health checks | Good | DB + providers + search + crawler |
| Graceful shutdown | **Missing** | no SIGTERM handling found |
| CI | Good | typecheck/lint/test/build + CodeQL |
| CD | **Missing** | no deploy workflow |
| E2E | Weak | script exists, not in CI |
| Load testing | **Missing** | none |
| Dependency updates | **Broken** | Dependabot config invalid |
| Docs accuracy | Weak | material overclaims |

## Must-fix before any external exposure

1. **Replace shared-secret auth** with an identity provider and per-user records.
2. **Add `middleware.ts` default-deny** so new routes cannot be accidentally public.
3. **Persistent rate limiting** with lockout on the auth endpoint.
4. **CSP hardening** — remove `unsafe-eval`, move to nonces.
5. **Schema migrations** with `user_version` and fail-closed boot.
6. **Startup recovery must not fail silently.**
7. **Backup/restore** procedure and script.
8. **Graceful shutdown** on `SIGTERM`.
9. **Node version parity** across dev/CI/container.

## Should-fix before a paid pilot

10. Metrics/tracing and a run-duration dashboard.
11. E2E in CI against mocked infra.
12. Dependency automation fixed.
13. Retention archive/export.
14. Provider circuit breaker and better backoff.
15. Context-window vs attachment-cap reconciliation.

## Deployment reality check

The architecture is a **stateful monolith**. That is a legitimate architecture, not a mistake. But it means:

- No serverless. The README should say so plainly.
- No horizontal scale without replacing SQLite and the worker queue.
- A single host is a single point of failure; accept it or change the storage layer.

`VERIFIED_STATIC` / `INFERRED`.

## Cost and abuse exposure

| Exposure | Control |
| --- | --- |
| LLM spend | per-run budget + daily caps + paid-fallback gate |
| Crawl volume | daily crawl cap + per-domain rate limit |
| Disk | retention days |
| CPU | mode duration caps |

Controls exist and are enforced in code. They are **per-process**, so multiple instances multiply the effective daily cap. `VERIFIED_STATIC`.

## Honest positioning

> "A self-hosted research workstation: one operator, one long-lived Node process, local SQLite, self-hosted search and crawl sidecars, with verified citations."

That sentence is true today. Anything broader is roadmap.
