# ResAgent — Evidence-Grounded Deep Research Engine

ResAgent is a Next.js 16 + TypeScript Deep Research application backed by self-hosted **SearXNG** web search, self-hosted **Crawl4AI** webpage extraction, server-side **PDF** extraction (`pdfjs-dist`), academic metadata augmentation (**arXiv**, **Crossref**, **OpenAlex**), **NVIDIA NIM** and **OpenRouter** AI providers, and a deterministic TypeScript research orchestrator with SQLite persistence.

## Architecture Overview

```
Next.js 16 Frontend (React 19, Tailwind CSS 4, Base UI, Framer Motion)
        │  SSE (id + event replay, heartbeats, cooperative cancel, 401 auth modal)
        ▼
Next.js App Router API (/api/auth/session, /api/research, /api/research/:id/*, /api/health)
        │  HMAC Cookie/Bearer Auth + Same-Origin + Rate Limiting + Zod Validation
        ▼
Background Worker & SQLite Repository (lib/engine/run/worker.ts, store.ts, instrumentation.ts)
        │
        ▼
Deterministic Research Orchestrator (lib/engine/orchestrator.ts)
  ├── Intent & Structured Planner   (lib/engine/research/intent.ts, planner.ts)
  ├── SearXNG + Academic Discovery  (lib/engine/search/searxng.ts, academic.ts)
  ├── SSRF Defense + Egress Fetch   (lib/engine/fetch/url-security.ts, crawl4ai.ts, pdf-extractor.ts)
  ├── Evidence & Claim Registry     (lib/engine/extract/evidence.ts, claims.ts)
  ├── 3-Layer Fact Verification     (lib/engine/verify/citations.ts, semantic-support.ts, contradictions.ts)
  ├── Centralized Budget Manager    (lib/engine/budget/tracker.ts)
  └── Grounded Report & QualityGate (lib/engine/report/writer.ts, quality-gate.ts)
```

## Infrastructure & Local Development

### 1. Start SearXNG, Crawl4AI & Egress Proxy
```bash
docker compose up -d
```
Services in `compose.yml`:
- `egress-proxy` (`ubuntu/squid:6.6-24.04_beta`): Enforces outbound-only HTTP/HTTPS (80/443), blocking RFC1918, loopback, link-local, metadata (`169.254.169.254`), and IPv6 local ranges.
- `searxng` (`searxng/searxng:2026.11.18-b867c56a5`): Bound to `127.0.0.1:8080`, JSON output enabled in `infrastructure/searxng/settings.yml`.
- `crawl4ai` (`unclecode/crawl4ai:0.9.6`): Bound to `127.0.0.1:11235` on an `internal: true` Docker network, routing all outbound traffic through `egress-proxy`.
- Optional full-stack profile (`docker compose --profile full-stack up -d`): Runs the containerized Next.js app using `Dockerfile`.

### 2. Configure Environment Variables
Copy `env.example` to `.env.local` and configure:
- `NVIDIA_API_KEY` and/or `OPENROUTER_API_KEY`
- `SEARXNG_URL` (default `http://127.0.0.1:8080`)
- `CRAWL4AI_URL` (default `http://127.0.0.1:11235`) and `CRAWL4AI_API_TOKEN`
- `RESEARCH_EGRESS_PROXY_URL` (default `http://127.0.0.1:3128`) and `RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=true`
- `RESEARCH_ACCESS_SECRET` (required in production; fails closed if omitted when `NODE_ENV=production`)
- `RESEARCH_DATABASE_PATH` (default `./data/resagent.db`)

### 3. Run Application, Diagnostics & Checks
```bash
npm install
npm run diagnose   # Inspect config, SQLite, local SearXNG/Crawl4AI/Squid reachability (no paid AI calls)
npm run dev        # Start Next.js development server on http://localhost:3000
npm run typecheck  # TypeScript validation
npm run lint       # ESLint
npm test           # Vitest automated suite
npm run build      # Production standalone build
npm run test:e2e   # Portable Playwright browser smoke test against mock infra
npm run db:backup  # Create WAL-safe verified SQLite snapshot
npm run db:restore # Restore verified SQLite backup snapshot
```

> **Deployment Topology Constraint:** ResAgent runs as a **single long-lived Node.js process** backed by local SQLite (`node:sqlite`, WAL mode) and an in-process background research worker. Short-timeout serverless functions and multi-instance horizontal scaling with shared local SQLite are **unsupported**.

## Research Modes & Budgets

| Mode | Max Sub-Questions | Max Queries | Max Crawls (Success / Attempts) | Max Rounds | Max Model Calls | Time Cap |
| --- | --- | --- | --- | --- | --- | --- |
| `corpus` | 2 | 0 | 0 / 0 | 1 | 4 | 120s |
| `deep` | 4 | 8 | 12 / 18 | 2 | 12 | 180s |
| `pro` | 8 | 20 | 30 / 45 | 3 | 25 | 420s |

## API Endpoints

- `POST /api/auth/session` / `GET` / `DELETE`: Operator session login/check/logout via `HttpOnly` signed cookie.
- `POST /api/research`: Validates request, enforces auth/rate limits, executes `chat`/`planning` fast-path or enqueues a persistent Deep Research job and streams SSE.
- `GET /api/research/:id`: Returns run state, plan, and budget usage.
- `GET /api/research/:id/stream`: Replays persisted events from `Last-Event-ID` / `?afterSeq=` and attaches to active SSE updates.
- `GET /api/research/:id/sources`: Returns discovered/crawled sources with credibility assessments.
- `GET /api/research/:id/report`: Returns the finalized or partial `ResearchResult` report.
- `POST /api/research/:id/cancel`: Triggers cooperative cancellation.
- `POST /api/research/:id/resume`: Resumes an interrupted non-terminal run from its latest SQLite checkpoint.
- `GET /api/research/history`: Lists persisted research runs for the authenticated session.
- `GET /api/health`: Reports SQLite, provider configuration, SearXNG, and Crawl4AI health without exposing local paths or secrets.

## Implementation & Verification Status

- **Implemented & Automated-Test-Verified**: Deterministic 16-state orchestrator, fast chat mode, SearXNG/Crawl4AI/PDF/academic adapters, `egressFetch` proxy tunneling, SSRF/DNS/prompt-injection defenses, 3-layer verification + adversarial citation checks, contradiction detection, atomic daily & per-run budgets, SQLite versioned migrations + WAL-safe backup/restore + archive-before-delete retention, startup recovery, `proxy.ts` + per-route auth + persistent SQLite rate limiting, SSE replay, and Markdown/PDF exports.
- **Implemented, Pending Live External Verification on Host**: Docker Compose stack (`egress-proxy`, `searxng`, `crawl4ai` — Docker not installed on audited Windows host) and live NVIDIA NIM / OpenRouter API runs (not executed during automated tests to avoid unauthorized provider charges).
- **Planned / Unsupported**: Multi-user OAuth, workspaces/projects, custom skills/agents, MCP integrations, vector/RAG databases, PostgreSQL driver (`PLANNED`); video/audio ingestion and short-timeout serverless deployment (`UNSUPPORTED`).
