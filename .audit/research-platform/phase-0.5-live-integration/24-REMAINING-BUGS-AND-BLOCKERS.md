# 24. Remaining Bugs, Partial Mitigations and Blockers

## Environment Blockers
1. **Docker Unavailable (`BLOCKED`)**: Docker Desktop / Docker Engine absent on Windows host; WSL 2 has zero Linux distributions (`wsl -l -v`). Blocks live `SearXNG`, `Crawl4AI`, and `Squid` verification. Installing Docker Desktop requires administrator approval + potential restart.
2. **External Provider Live Execution (`BLOCKED` / `NOT_TESTED`)**: `NVIDIA_API_KEY` is unset; `OPENROUTER_API_KEY` is configured in `.env.local` but live requests require explicit user authorization.

## Remaining Non-Resolved Original Findings (`17` total = `7` partial + `10` open)
- **HIGH (`1` partial)**: `BUG-002` (per-request nonce CSP replacing `script-src 'unsafe-inline'` while preserving static prerender routes).
- **MEDIUM (`5` partial, `2` open)**: `BUG-010` (`app/page.tsx` modularization & SSR history), `BUG-011` (`node:sqlite` + `Dockerfile` alignment), `BUG-017` (OTel metrics), `BUG-026` (DOCX/client upload OS/worker isolation), `BUG-030` (full WCAG audit), `BUG-004` (distributed cross-worker cancel pub/sub), `BUG-019` (separate background worker process).
- **LOW (`1` partial, `8` open)**: `BUG-045` (automated PII scanner), `BUG-012` (`@types/node` upgrade), `BUG-013` (`shadcn` in devDependencies), `BUG-016` (shared search cache), `BUG-033` (Vitest coverage gate), `BUG-034` (OpenAPI spec), `BUG-035` (history cursor pagination), `BUG-040` (Docker SHA256 digest pin + SBOM), `BUG-044` (CI benchmark wiring).
