# 25. Phase 1 Engineering Foundation Plan

## Prerequisites Before Platform Expansion (Projects, Skills, Plugins, MCP, Knowledge Bases)
1. **Complete Blocked Live Integration Checks (Phase 0.5 Remainder)**:
   - Install Docker Desktop + WSL Ubuntu (or run on a Linux CI/dev host), execute `npm run infra:check` & `npm run infra:up`.
   - Execute `LIVE_TEST_AUTHORIZED=true npm run test:live` with approved OpenRouter free/bounded model + one tiny positive-control Deep Research run inspecting every live citation.
2. **Phase 1 Independent Engineering Foundation Batches**:
   - **Batch P1-A (Infrastructure & Supply Chain)**: Verify Docker image digests (`BUG-040`), add `@vitest/coverage-v8` empirical threshold (`BUG-033`), upgrade `@types/node` to `^24` & move `shadcn` to `devDependencies` (`BUG-012`, `BUG-013`).
   - **Batch P1-B (CSP Nonces & Security)**: Implement request-nonce CSP headers via `proxy.ts` removing `script-src 'unsafe-inline'` cleanly (`BUG-002`).
   - **Batch P1-C (Worker Extraction & Parser Sandboxing)**: Separate background research worker into standalone process/service (`BUG-019`, `BUG-004`, `BUG-016`) and isolate DOCX/upload parsing cleanly (`BUG-026`).
   - **Batch P1-D (Frontend Modularization & API Contracts)**: Split `app/page.tsx` (`BUG-010`), paginate `/api/research/history` (`BUG-035`), finish WCAG/a11y audit (`BUG-030`), add OpenAPI spec (`BUG-034`), add telemetry/metrics (`BUG-017`) and CI benchmark (`BUG-044`).
