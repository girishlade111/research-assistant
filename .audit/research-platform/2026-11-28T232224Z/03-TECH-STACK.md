# 03 — Technology Stack

## Runtime

| Item | Value | Evidence |
| --- | --- | --- |
| Local Node | **v26.4.0** | `node --version`, `VERIFIED_RUNTIME` |
| Local npm | **11.17.0** | `npm --version`, `VERIFIED_RUNTIME` |
| Container Node | **node:24-alpine** | `Dockerfile`, `VERIFIED_STATIC` |
| Package manager | npm, `package-lock.json` present | `VERIFIED_STATIC` |
| Module system | ESM + TS `bundler` resolution | `tsconfig.json` |
| Runtime target | Next.js Node.js runtime (`runtime = "nodejs"`) | all API routes |

**Runtime skew**: local Node 26 vs container Node 24. `node:sqlite` is a Node-core experimental module whose surface changed across 22→24→26. Local typings are hand-written (`types/node-sqlite.d.ts`), which means the compiler validates against a **local declaration**, not the real runtime API. `INFERRED` risk: green typecheck does not prove Node 24 API compatibility. See 08 BUG-011.

## Application framework

| Layer | Technology | Version |
| --- | --- | --- |
| Framework | Next.js (App Router, Turbopack) | **16.2.4** |
| UI runtime | React / React DOM | **19.2.4** |
| Language | TypeScript | `^5` |
| Styling | Tailwind CSS + `@tailwindcss/postcss` | `^4` |
| Primitives | `@base-ui/react` | `^1.4.0` |
| Animation | framer-motion | `^12.38.0` |
| Icons | lucide-react | `^1.8.0` |
| Variants | class-variance-authority, clsx, tailwind-merge | — |
| Animation CSS | tw-animate-css | `^1.4.0` |
| Scaffold CLI | shadcn | `^4.2.0` (dependency, not dev) |

## Research / data libraries

| Purpose | Library | Version |
| --- | --- | --- |
| Markdown rendering | react-markdown + remark-gfm | 10.1.0 / 4.0.1 |
| Schema validation | zod | **^4.6.7** |
| PDF text extraction | pdfjs-dist | **^5.6.205** |
| DOCX extraction | mammoth | ^1.12.0 |
| CSV parsing | papaparse | ^5.5.3 |
| OCR | tesseract.js | **^7.0.0** |
| PDF generation | jspdf + jspdf-autotable | ^4.2.1 / ^5.0.7 |
| DOM→image | html-to-image | ^1.11.13 |

## Persistence

| Item | Value |
| --- | --- |
| Driver | **`node:sqlite`** (Node core, experimental) |
| Database file | `data/resagent.db` (+ WAL, SHM) |
| Access layer | `ResearchRepository` class, 878 lines |
| Tables | **18** (runs, plans, questions, queries, results, sources, docs, evidence, claims, claim_evidence, verifications, contradictions, events, checkpoints, reports, budget_usage, daily_usage) |
| Migrations | **NONE** — `CREATE TABLE IF NOT EXISTS` only |

## External services (all self-hosted or free-tier)

| Service | Image / endpoint | Role |
| --- | --- | --- |
| SearXNG | `searxng/searxng:2026.11.18-b867c56a5` @ `127.0.0.1:8080` | metasearch JSON |
| Crawl4AI | `unclecode/crawl4ai:0.9.6` @ `127.0.0.1:11235` | page extraction |
| Squid egress proxy | `ubuntu/squid:6.6-24.04_beta` @ `:3128` | outbound allowlist |
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1` | primary LLM |
| OpenRouter | `https://openrouter.ai/api/v1` | fallback LLM, free models |

## Testing / quality

| Tool | Version | Config |
| --- | --- | --- |
| Vitest | ^3.2.7 | `vitest.config.ts` |
| ESLint | ^9 + eslint-config-next 16.2.4 | `eslint.config.mjs` |
| TypeScript check | `tsc --noEmit` | `tsconfig.json` |
| Playwright | playwright-core ^1.65.1 | `scripts/browser-e2e.mjs` (not in CI) |
| CodeQL | `github/codeql-action@v4`, JS/TS, build-mode none | `.github/workflows/codeql.yml` |

## Notable absences

`NOT_FOUND`: ORM, migration tool, Redis, message broker, vector DB, embedding SDK, auth provider, payment SDK, error tracker, tracing SDK, feature flags, i18n library, component test runner (jsdom/RTL), E2E in CI.

## Compatibility notes

- Tailwind 4 is CSS-first (`@import "tailwindcss"` in `globals.css`), no `tailwind.config.js` — expected for v4.
- React 19 + Next 16 App Router: client components must opt in with `"use client"`; verified in `app/page.tsx`.
- `serverExternalPackages: ["node:sqlite"]` in `next.config.ts` is required for Turbopack to leave the core module external.
- `output: "standalone"` produces a self-contained server bundle for the Docker image.
