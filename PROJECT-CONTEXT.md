# ResAgent — Project Architecture Context

This file summarizes the actual implemented architecture of **ResAgent** in the current repository.

## Core Stack (`IMPLEMENTED`)
- **Frontend**: Next.js 16.2.4 (App Router), React 19.2.4, TypeScript 5.9.3, Tailwind CSS 4, Base UI, Framer Motion, React Markdown.
- **Search**: Self-hosted SearXNG (`lib/engine/search/searxng.ts`) + arXiv/Crossref/OpenAlex (`lib/engine/search/academic.ts`) + explicit degraded fallback (`lib/engine/search-router.ts`).
- **Crawling & Remote PDF**: Self-hosted Crawl4AI (`lib/engine/fetch/crawl4ai.ts`), `egressFetch` proxy tunneling & SSRF checks (`lib/engine/fetch/url-security.ts`), and Node `pdfjs-dist` extraction (`lib/engine/fetch/pdf-extractor.ts`).
- **Persistence & Worker**: Node.js built-in `node:sqlite` (`lib/engine/run/store.ts`) behind `ResearchRepository`, background worker (`lib/engine/run/worker.ts`), startup recovery (`instrumentation.ts`), and SSE replay (`lib/engine/run/events.ts`).
- **Verification & Synthesis**: Quote containment, 5-gram shingle independence clustering (`lib/engine/extract/claims.ts`), 3-layer fact verification (`lib/engine/verify/citations.ts`, `semantic-support.ts`), context-aware contradiction detection (`lib/engine/verify/contradictions.ts`), and `runReportQualityGate` (`lib/engine/report/quality-gate.ts`).
- **Providers**: NVIDIA NIM (`lib/engine/providers/nvidia.ts`) and OpenRouter (`lib/engine/providers/openrouter.ts`) with HTTP-boundary retry budget enforcement (`lib/engine/budget/tracker.ts`).

## Feature Status Matrix
- **Implemented & Automated-Test-Verified**: Orchestrator, SearXNG/Crawl4AI/PDF adapters, SSRF/egress/prompt-injection defenses, operator auth, worker/checkpoint/cancellation, citation/quality gate, Markdown/PDF export.
- **Implemented, Not Live-Verified on Host**: Docker Compose (`egress-proxy`, `searxng`, `crawl4ai`), live NVIDIA/OpenRouter provider runs.
- **Planned / Unsupported**: PostgreSQL `ResearchRepository` driver (`PLANNED`), multi-user OAuth (`PLANNED`), short-timeout serverless deployment (`UNSUPPORTED`).
