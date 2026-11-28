<!-- BEGIN:nextjs-agent-rules -->
# ⚠️ This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# ResAgent Deep Research Architecture Manifest

This document reflects the actual implemented ResAgent research engine.

## Implemented Pipeline Stages

1. **Intent & Planning** (`lib/engine/research/intent.ts`, `lib/engine/research/planner.ts`): Deterministic intent classification + optional low-cost AI enrichment + Zod-validated sub-question decomposition with deterministic fallback.
2. **Search Discovery** (`lib/engine/search/searxng.ts`, `lib/engine/search-router.ts`): Self-hosted SearXNG JSON metasearch with URL canonicalization, deduplication, and multi-signal deterministic ranking (`lib/engine/search/ranking.ts`). Explicit degraded fallback exists if SearXNG is unreachable.
3. **Webpage Crawling** (`lib/engine/fetch/crawl4ai.ts`, `lib/engine/fetch/url-security.ts`): Self-hosted Crawl4AI `/crawl` integration gated by SSRF validation, DNS rebinding protection, `robots.txt` compliance, per-domain rate limits, and network-level Squid egress policy (`compose.yml`).
4. **Evidence & Claims** (`lib/engine/extract/evidence.ts`, `lib/engine/extract/claims.ts`): Passage chunking, structured quote extraction, deterministic quote containment checks, claim deduplication, and source independence tracking.
5. **3-Layer Verification & Contradictions** (`lib/engine/verify/*`): Layer 1 structural integrity, Layer 2 quote/unit containment, Layer 3 bounded semantic verification, categorical credibility assessment, and cross-claim contradiction detection.
6. **Bounded Iteration & Grounded Synthesis** (`lib/engine/research/coverage.ts`, `lib/engine/report/writer.ts`): Deterministic stopping rules, budget enforcement (`lib/engine/budget/tracker.ts`), programmatic bibliography, and post-generation citation validation.

## Persistence & Runtime Topology

- **Database**: SQLite via `node:sqlite` behind `ResearchRepository` (`lib/engine/run/store.ts`).
- **Worker**: Long-lived Node.js background worker (`lib/engine/run/worker.ts`) with lease ownership, checkpoints, cooperative cancellation, and `Last-Event-ID` SSE replay (`lib/engine/run/events.ts`).
- **Deployment Requirement**: Requires a long-lived Node.js server (not short-timeout serverless functions) when running multi-minute background research jobs.
