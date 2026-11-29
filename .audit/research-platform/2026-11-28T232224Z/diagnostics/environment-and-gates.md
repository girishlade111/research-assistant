# Environment and quality gates

## Runtime measured

| Item | Value | Evidence |
| --- | --- | --- |
| OS | win32 | session environment |
| Node | v26.4.0 | `node --version` |
| npm | 11.17.0 | `npm --version` |
| Docker base image | `node:24-alpine` | `Dockerfile` |
| `engines` field | absent | `package.json` |
| `.nvmrc` | absent | repository root |

Node 26 locally, Node 24 in the container, no declared engine range. This is `BUG-011`.

## Gate results

| Gate | Command | Exit | Result |
| --- | --- | --- | --- |
| Types | `npm run typecheck` | 0 | PASS |
| Lint | `npm run lint` | 0 | PASS |
| Unit | `npm test` | 0 | PASS — 11 files, 47 tests, 4.17 s |
| Build | `npm run build` | 0 | PASS — Next.js 16.2.4 Turbopack, 16 routes |

Raw output, path-sanitised, in `../sanitized-logs/`.

## Build route table (measured)

```
Route (app)
┌ ○ /
├ ○ /_not-found
├ ○ /about-us
├ ƒ /api/auth/session
├ ƒ /api/health
├ ƒ /api/research
├ ƒ /api/research/[id]
├ ƒ /api/research/[id]/cancel
├ ƒ /api/research/[id]/report
├ ƒ /api/research/[id]/resume
├ ƒ /api/research/[id]/sources
├ ƒ /api/research/[id]/stream
├ ƒ /api/research/history
├ ○ /icon.svg
├ ○ /privacy-policy
└ ○ /terms-and-conditions
```

4 static pages, 10 dynamic API routes, 1 static icon, 1 not-found.

## Not run, and why

| Check | Reason |
| --- | --- |
| `npm audit` | read-only scope; advisory database is time-varying, so a recorded result would age badly |
| coverage | no `@vitest/coverage-*` dependency installed |
| browser E2E | `scripts/browser-e2e.mjs` hardcodes a Chrome path and port |
| `docker compose up` | containers not started during a read-only audit |
| live research run | needs SearXNG + Crawl4AI + provider credentials |
| load test | no harness, no runtime target |
| Lighthouse | no served build under test |
| axe | no browser session |
| CodeQL | not installed |

## Interpretation

The four gates the repository defines all pass. They cover types, style, unit behaviour, and buildability. They do not cover live integration, browser behaviour, accessibility, security scanning, or coverage. Passing them is necessary, not sufficient.

The test suite is not trivial: `tests/verification-and-worker.test.ts` and `tests/pdf-and-academic.test.ts` exercise the orchestrator end to end against mocked providers and assert that a positive-control case reaches `COMPLETED` while negative controls reach `PARTIAL`. That is the right shape of test for a fail-closed quality gate.
