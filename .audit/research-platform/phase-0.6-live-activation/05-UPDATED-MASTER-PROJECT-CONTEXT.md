# 05. Updated Master Project Context — ResAgent (Post Phase 0.6)

- **Repository / Branch / HEAD**: `research-agent` (`master`), `2d6df72d522400186b1a5099a83a8b223ad704cb` (with uncommitted local Phase 0.6 fixes across `16` tracked files).
- **Live Capabilities Verified**:
  - **OpenRouter Live Completions & Streaming**: `PASS_LIVE` (`$0.00` cost, `RESEARCH_ALLOW_PAID_MODEL_FALLBACK=false`, registry updated to verified live zero-priced models including `openrouter/free` and `baidu/ernie-5.5-flash-preview:free`).
  - **Normal Chat & Planning Workflows**: `PASS_LIVE` in real Chromium against compiled `next start` + temporary SQLite DB, with Docker services offline.
  - **Academic Search APIs (arXiv, Crossref, OpenAlex)**: `PASS_LIVE` (`200 OK`).
  - **History API Pagination (`BUG-035`) & File Parser CSV Fix (`NEW-009`)**: Implemented and verified via Vitest (`21/21` files, `122/122` tests).
  - **User Database Preservation**: `data/resagent.db` untouched (`user_version=2`, `1` run, `60` events).
- **Blocked Capabilities**:
  - **SearXNG, Crawl4AI, Squid Egress Proxy & Live Deep Research**: `BLOCKED` (Docker Desktop & Windows/WSL changes declined by user; no local container runtime).
- **Next Recommended Action**:
  - `START_PHASE_1_INDEPENDENT_TASKS_ONLY`: Execute non-Docker Phase 1 engineering tasks (`BUG-002` CSP nonces, `BUG-010` UI modularization, `BUG-012`/`BUG-013` Node 24/dependency hygiene, `BUG-030` WCAG audit, `BUG-033` coverage gates, `BUG-034` OpenAPI spec, `BUG-045` PII detector) unless an authorized Docker host becomes available for Track B.
