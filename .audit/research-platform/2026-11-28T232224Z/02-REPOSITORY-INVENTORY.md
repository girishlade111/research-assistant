# 02 — Repository Inventory

## Measured size

| Metric | Value | Method |
| --- | --- | --- |
| First-party source files (`.ts/.tsx/.css/.mjs`) | **105** | recursive enumeration, excluding `node_modules`, `.next`, `.git` |
| First-party source LOC | **18,136** | line count, `VERIFIED_RUNTIME` |
| API route files | **10** | `app/api/**/route.ts` |
| API LOC | **635** | `VERIFIED_RUNTIME` |
| Test suites | **11** | `tests/*.test.ts` |
| Test cases | **47** | `it(`/`test(` count |
| Largest file | `app/page.tsx` — 1,114 lines |
| Second largest | `lib/engine/orchestrator.ts` — 912 lines |
| Third largest | `lib/engine/run/store.ts` — 878 lines |

## Directory map

```
app/
  page.tsx                    1114  single-page client UI
  layout.tsx                         root layout, fonts, metadata
  globals.css                        Tailwind 4 theme tokens
  about-us|privacy-policy|terms-and-conditions/page.tsx   static legal pages
  api/
    research/route.ts          primary POST + SSE
    research/history/route.ts
    research/[id]/route.ts
    research/[id]/cancel/route.ts
    research/[id]/report/route.ts
    research/[id]/resume/route.ts
    research/[id]/sources/route.ts
    research/[id]/stream/route.ts
    auth/session/route.ts
    health/route.ts

components/
  layout/sidebar.tsx           303
  search/{search-input,search-controls,model-selector}.tsx
  response/{response-area,source-card,source-modal,sources-section}.tsx
  agents/thinking-panel.tsx
  export/export-buttons.tsx
  ui/{button,collapsible,dialog,dropdown-menu}.tsx
  brand-mark.tsx

hooks/{use-cache,use-debounce,use-mobile}.ts

lib/
  export-pdf.ts, utils.ts
  engine/
    orchestrator.ts            912
    agent.ts                         direct-completion path
    config.ts                  493   env + mode budgets + model registry
    types.ts                   557   domain types
    context-builder.ts         263
    response-normalizer.ts     123
    errors.ts                  198
    logger.ts                   91
    planning-workflow.ts       152
    file-parser.ts
    prompts/research.ts        111
    api/validation.ts          130
    benchmark/harness.ts       575
    budget/tracker.ts          199
    research/{intent,planner,query-generator,coverage,source-selector}.ts
    search-router.ts           284
    search/{searxng,academic,ranking,normalization,cache}.ts
    fetch/{crawl4ai,url-security,pdf-extractor,document-normalizer}.ts
    extract/{evidence,claims,chunking}.ts
    verify/{citations,semantic-support,contradictions,source-credibility,numerical}.ts
    report/{writer,quality-gate}.ts
    run/{worker,store,events,checkpoints,cancellation}.ts
    providers/{index,nvidia,openrouter}.ts
    security/{access,prompt-defense}.ts

tests/                         11 suites / 47 tests
scripts/browser-e2e.mjs        255  Playwright E2E (Chrome path hardcoded)
types/node-sqlite.d.ts              local typings for experimental API

infrastructure/
  searxng/settings.yml
  crawl4ai/configuration/config.yml
  security/crawler-egress-policy/{squid.conf,README.md}

.github/workflows/{ci.yml,codeql.yml}
.github/dependabot.yml             BROKEN (empty package-ecosystem)
compose.yml                        egress-proxy, searxng, crawl4ai, full-stack profile
Dockerfile                         node:24-alpine, multi-stage, non-root
instrumentation.ts                 startup stale-job recovery
next.config.ts                     standalone output, security headers, CSP
```

## File classification

| Class | Count |
| --- | --- |
| Engine (server) | 45 |
| API routes | 10 |
| React components | 15 |
| Hooks | 3 |
| Tests | 11 |
| Scripts | 1 |
| Types | 1 |
| Config / infra | 12 |
| Docs (root + docs/) | 16 |
| Static legal pages | 3 |

## Not present

`NOT_FOUND`: `prisma/`, `drizzle/`, `migrations/`, `middleware.ts`, `sentry.*`, `otel.*`, `docker-compose.override.yml`, `.env.test`, `cypress/`, `playwright.config.*`, `public/` assets beyond `pdf.worker.min.mjs`, i18n catalogs, `src/` directory (flat root layout).

## Working tree state

```
 M next-env.d.ts
 M tsconfig.tsbuildinfo
```

Both are generated build side-effects from `npm run build` / `tsc`. `VERIFIED_RUNTIME`. Not committed. `tsconfig.tsbuildinfo` should be gitignored — see 08 BUG-014.
