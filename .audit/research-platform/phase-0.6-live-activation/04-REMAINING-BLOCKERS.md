# 04. Remaining Blockers & Open Findings

## 1. Environment & Infrastructure Blockers
1. **Container Runtime Unavailable (`BLOCKED`)**:
   - **Why**: Docker Desktop installation (`APPROVAL B`) and Windows/WSL feature changes (`APPROVAL C`) were declined by the user; no Docker, Podman, or WSL Linux distribution is installed on the host (`728.7 MB` free physical RAM on `7.84 GB` total is also tight for local multi-container Crawl4AI + SearXNG + Squid).
   - **Affected Features**: Live SearXNG web search (`:8080`), live Crawl4AI extraction (`:11235`), live Squid egress policy (`:3128`), and unmocked Deep Research runs.
   - **Required Resolution**: Authorize Docker Desktop (after freeing host RAM) or configure an authorized remote Linux Docker host / CI integration runner.
2. **NVIDIA NIM Key Unset (`BLOCKED`, Optional)**:
   - **Why**: `NVIDIA_API_KEY` is empty in `.env.local`. All live chat and planning stages operate on OpenRouter zero-priced models alone.
3. **Antigravity Network Errors & Auto-Commit Investigation**:
   - `daily-cloudcode-pa.googleapis.com` does not appear anywhere in the ResAgent repository; those errors came from Antigravity's own cloud backend connection, unrelated to ResAgent.
   - Neither `.git/hooks/` nor `.gemini/settings.json` has automatic git commits enabled; prior phase commits were executed by the previous agent directly. No commits were made in Phase 0.6.

## 2. Unverified Static Fixes & Open Backlog
- `NEW-001` (`compose.yml` + `squid.conf` loopback port `3128`) remains `PASS_STATIC` pending live Docker startup.
- `NEW-005` (`Tesseract.createWorker` termination/timeout in `lib/engine/file-parser.ts`) remains `PASS_STATIC` pending live browser image OCR test.
- Remaining non-resolved backlog items: `BUG-002` (HIGH partial: CSP nonces), `BUG-004`, `BUG-010`, `BUG-011`, `BUG-017`, `BUG-019`, `BUG-026`, `BUG-030` (MEDIUM), and `BUG-012`, `BUG-013`, `BUG-016`, `BUG-033`, `BUG-034`, `BUG-040`, `BUG-044`, `BUG-045` (LOW).
