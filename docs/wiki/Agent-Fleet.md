# Research Pipeline & Model Routing (Formerly "Agent Fleet")

> **Correction Notice:** Earlier documentation described an "8-agent / 7-agent fleet" (`lib/engine/agents/*`) and Perplexity Sonar API integration. **Those files and services do not exist in this repository.** ResAgent uses a deterministic TypeScript state machine (`lib/engine/orchestrator.ts`) with stage-specific model routing (`lib/engine/config.ts`).

---

## Actual Pipeline Stages (`IMPLEMENTED`)

1. **Intent & Planning** (`lib/engine/research/intent.ts`, `planner.ts`): Deterministic intent classification, optional low-cost enrichment, and structured sub-question decomposition with deterministic fallback.
2. **Search Discovery** (`lib/engine/search/searxng.ts`, `academic.ts`, `search-router.ts`): Self-hosted SearXNG JSON metasearch + arXiv/Crossref/OpenAlex augmentation, URL canonicalization, and deterministic multi-signal ranking (`ranking.ts`).
3. **SSRF-Gated Crawling** (`lib/engine/fetch/crawl4ai.ts`, `url-security.ts`, `pdf-extractor.ts`): Outbound URL/IPv4/IPv6/DNS-rebinding validation, `robots.txt` checks, per-domain rate limits, Squid egress proxy policy, and server-side PDF extraction.
4. **Evidence & Claims** (`lib/engine/extract/evidence.ts`, `claims.ts`): Passage chunking, verbatim quote extraction, offset/containment verification, and 5-gram shingle source independence clustering.
5. **3-Layer Verification & Contradictions** (`lib/engine/verify/*`): Layer 1 structural checks, Layer 2 verbatim quote & numerical/unit/currency/date checks, Layer 3 bounded semantic verification, categorical credibility, and contradiction detection.
6. **Grounded Synthesis & Quality Gate** (`lib/engine/report/writer.ts`, `quality-gate.ts`): Verified-claim report generation, programmatic bibliography, inline citation validation, and fail-closed `COMPLETED | PARTIAL | FAILED` verdicting.

## Configured Providers & Paid-Fallback Policy (`lib/engine/config.ts`)

- **Primary Providers**: NVIDIA NIM (`NVIDIA_API_KEY`) and OpenRouter (`OPENROUTER_API_KEY`).
- **Paid Fallback Policy**: Disabled by default (`RESEARCH_ALLOW_PAID_MODEL_FALLBACK=false`); free-tier OpenRouter models rotate only across `:free` models on rate-limit errors.
