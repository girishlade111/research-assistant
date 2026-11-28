# Architecture

ResAgent uses a deterministic TypeScript pipeline built on Next.js 16 App Router (Node.js runtime) and SQLite (`node:sqlite`).

## Layer Breakdown
1. **Frontend (`app/page.tsx`, `components/*`)**: React 19 + Tailwind CSS 4 + Base UI + Framer Motion. Connects via SSE (`id:` replay, heartbeats, cancellation, and operator unlock modal on 401).
2. **API & Auth (`app/api/research/*`, `app/api/auth/session/route.ts`, `app/api/health/route.ts`)**: Zod request/attachment validation, HMAC-signed `HttpOnly` session cookies (`RESEARCH_ACCESS_SECRET`), same-origin POST checks, and per-IP rate limiting.
3. **Background Worker & Persistence (`lib/engine/run/*`, `instrumentation.ts`)**: In-process Node.js worker with 180s renewable leases, worker fencing (`isLeaseOwner`), stage checkpoints, cooperative cancellation, and automatic stale-job recovery on server startup (`instrumentation.ts`).
4. **Research Orchestrator (`lib/engine/orchestrator.ts`)**: 16-state deterministic machine (`QUEUED` -> `VALIDATING` -> `UNDERSTANDING` -> `PLANNING` -> `SEARCHING` -> `COLLECTING` -> `EXTRACTING` -> `VERIFYING` -> `REFLECTING` -> `SYNTHESIZING` -> `VALIDATING_REPORT` -> `COMPLETED`/`PARTIAL`/`FAILED`/`CANCELLED`).
5. **Search & Crawl (`lib/engine/search/*`, `lib/engine/fetch/*`)**:
   - SearXNG JSON client (`searxng.ts`) + arXiv/Crossref/OpenAlex academic augmentation (`academic.ts`) + explicit degraded fallback (`search-router.ts`).
   - SSRF/IP/DNS/redirect validation + `egressFetch` HTTP/CONNECT proxy tunneling (`url-security.ts`), Crawl4AI `/crawl` integration (`crawl4ai.ts`), and safe server-side remote PDF extraction (`pdf-extractor.ts`).
6. **Verification & Quality Gate (`lib/engine/extract/*`, `lib/engine/verify/*`, `lib/engine/report/*`)**:
   - Quote containment checks, 5-gram shingle independence clustering, 3-layer verification, context-aware contradiction detection, `ReportClaim[]` tracing, and `runReportQualityGate`.
