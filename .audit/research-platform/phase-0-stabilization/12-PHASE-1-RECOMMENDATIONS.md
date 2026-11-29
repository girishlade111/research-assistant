# 12. Phase 1 Engineering Recommendations

Ordered by operational risk and dependency sequence before adding multi-workspace / MCP / agent platform features:

1. **Docker & Live Integration Validation (P0)**: Run `docker compose up -d` in a Docker-capable host/CI runner to live-verify `searxng` (`:8080`), `crawl4ai` (`:11235`), `egress-proxy` (`:3128`), SSRF/egress enforcement, and one bounded end-to-end free-tier OpenRouter/NVIDIA smoke test.
2. **Lifecycle & Process Isolation (P0)**:
   - Implement `SIGTERM`/`SIGINT` graceful shutdown draining active orchestrator loops cleanly (`BUG-021`).
   - Extract heavy untrusted parsing (`pdfjs-dist`, `mammoth`, `tesseract.js`) into isolated `worker_threads` or subprocess workers (`BUG-026`) and evaluate extracting the research worker loop (`BUG-019`).
3. **CI Pipeline Hardening (P1)**:
   - Add `npm run test:e2e`, Vitest coverage thresholds (`BUG-033`), container Trivy/SBOM scanning + digest-pinned `Dockerfile` (`BUG-040`), and `benchmark/harness.ts` regression runs (`BUG-044`) into `.github/workflows/ci.yml`.
4. **CSP Nonces & Security Follow-ups (P1)**:
   - Replace `script-src 'unsafe-inline'` in `next.config.ts` with per-request cryptographic nonces via `proxy.ts` (`BUG-002`).
5. **Frontend Decomposition, Pagination & Privacy UX (P2)**:
   - Decompose `app/page.tsx` (`BUG-010`), paginate `GET /api/research/history` (`BUG-035`), surface Resume controls for interrupted runs (`BUG-037`), complete WCAG accessibility polish (`BUG-030`), and add external LLM / PII upload disclosures (`BUG-038`, `BUG-045`).
6. **Runtime Dependency Hygiene (P2)**: Align `Dockerfile` Node image and `@types/node` with Node 24/26 (`BUG-011`, `BUG-012`), remove `shadcn` from runtime `dependencies` (`BUG-013`), and publish an OpenAPI schema (`BUG-034`).
