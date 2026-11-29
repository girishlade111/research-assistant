# 21. Testing and CI Results

All automated checks ran cleanly **after the final source edit** (`8aee155` HEAD):

| Category | Command | Exit Code | Result |
|---|---|---|---|
| Typecheck (`PASS_STATIC`) | `npm run typecheck` | `0` | Zero TypeScript errors |
| ESLint (`PASS_STATIC`) | `npm run lint` | `0` | Zero errors or warnings |
| Unit & Integration (`PASS_MOCKED`) | `npm test` | `0` | `21` files / `119` tests passed in `10.80s` |
| Production Build (`PASS_STATIC`) | `npm run build` | `0` | Clean Turbopack production build (`pdfjs-dist` externalized) |
| Mock Browser E2E (`PASS_MOCKED`) | `npm run test:e2e` | `0` | `pageErrorsCount=0`, `cspViolationsCount=0`, `mobileHorizontalOverflow=false`, `consoleErrorsCount=1` (pre-auth 401) |
| Strict Chat Diagnostics (`PASS_LIVE`) | `npm run diagnose -- --strict --capability=chat` | `0` | Ready (`chat=true`, `database=READY`) |
| Strict Research Diagnostics (`BLOCKED`) | `npm run diagnose -- --strict --capability=research` | `1` | Correctly fails closed when Docker/SearXNG/Crawl4AI/Squid down |
| Infra Check (`BLOCKED`) | `npm run infra:check` | `1` | Detects missing Docker Engine on host |
| Live Integration Gate (`BLOCKED`) | `npm run test:live` | `2` | Safely disabled by default (`LIVE_TEST_AUTHORIZED != true`) |

## CI Foundation (`.github/workflows/ci.yml`)
- Added `npm run test:e2e` after `npm run build` using Node `24`. Remote GitHub Actions execution was not triggered (`No push` rule).
- Coverage tooling (`BUG-033`) and container digest pinning (`BUG-040`) remain deferred until `@vitest/coverage-v8` / Docker registry digest inspection can run cleanly.
