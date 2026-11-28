# ResAgent Wiki

**Evidence-Grounded Deep Research Engine**

ResAgent is a Next.js 16 + TypeScript Deep Research application combining self-hosted **SearXNG** metasearch, **Crawl4AI** webpage extraction, remote PDF parsing (`pdfjs-dist`), academic metadata APIs (`arXiv`, `Crossref`, `OpenAlex`), SQLite persistence (`node:sqlite`), and NVIDIA NIM / OpenRouter AI providers.

## Status Summary
- **Implemented & Automated-Test-Verified**: Deterministic 16-state orchestrator, SearXNG & Crawl4AI adapters, Squid egress policy config, SSRF/DNS/prompt-injection defenses, remote PDF extractor, 3-layer verification, contradiction detection, budgets, SQLite repository, background worker + startup recovery, operator session auth, SSE replay, and exports.
- **Not Yet Live-Verified on Host**: Docker containers (`egress-proxy`, `searxng`, `crawl4ai`) and live NVIDIA/OpenRouter API evaluations (pending Docker runtime and API keys).

## Wiki Pages
- [Architecture](Architecture) — Orchestrator, state machine, worker, security boundary, and SQLite layer.
- [API Reference](API-Reference) — REST endpoints, authentication, and SSE event contracts.
- [Research Modes](../MODES_EXPLANATION.md) — `corpus`, `deep`, `pro`, and `chat`/`planning`/`research` workflows.
- [README](../../README.md) — Setup, infrastructure, budgets, and deployment guide.
