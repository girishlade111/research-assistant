# 02. Live Runtime Diagnostics

Diagnostics were executed using `npm run diagnose` (`scripts/diagnose.mjs`), zero-secret environment validation (`lib/engine/config-schema.ts`), SQLite read-only verification, and the portable browser E2E suite (`npm run test:e2e`).

## Diagnostic Findings (`2026-11-29T12:25:10Z`)

| Subsystem | Endpoint / Resource | Observed State | Status |
|---|---|---|---|
| Configuration (`validateEngineEnv`) | `.env`, `.env.local` | `openrouterKeyConfigured=true`, `nvidiaKeyConfigured=false`, `accessSecretConfigured=true`, `allowPaidModelFallback=false`, `crawlRequireEgressProxy=true`, `egressProxyConfigured=true` | `PASS_LIVE` |
| SQLite Database | `data/resagent.db` (redacted in logs) | `exists=true`, `ready=true`, `tables=19`, `userVersion=2`, `nonTerminalRuns=0` | `PASS_LIVE` |
| Chrome Headless Binary | Local Windows Chrome | `found=true`, `kind=chrome.exe` | `PASS_LIVE` |
| Next.js App (`:3000`) | `http://127.0.0.1:3000` | `ECONNREFUSED` when idle; tested live under `npm run test:e2e` production server on dynamic port | `PASS_MOCKED` |
| SearXNG (`:8080`) | `http://127.0.0.1:8080` | `ECONNREFUSED` (latency `34ms`; Docker not installed) | `BLOCKED` |
| Crawl4AI (`:11235`) | `http://127.0.0.1:11235` | `ECONNREFUSED` (latency `6ms`; Docker not installed) | `BLOCKED` |
| Squid Egress Proxy (`:3128`) | `http://127.0.0.1:3128` | `ECONNREFUSED` (latency `5ms`; Docker not installed) | `BLOCKED` |

## Capability Readiness Matrix

Reported by both `scripts/diagnose.mjs` and authenticated `GET /api/health`:

- `normalChat`: `true` (fast path active when any LLM key is configured)
- `corpusMode`: `true` (works offline from SearXNG/Crawl4AI)
- `fileProcessing`: `true` (bounded PDF/DOCX/CSV/image pipeline operational)
- `webSearch`: `false` while SearXNG is unreachable (`BLOCKED` in current environment; HTTP `200` `degraded` instead of hard `503` blocking chat)
- `deepResearch`: `false` while SearXNG or Crawl4AI is unreachable (`BLOCKED` in current environment; degraded disclosure returned without failing chat readiness)
