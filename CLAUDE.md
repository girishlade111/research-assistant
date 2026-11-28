# CLAUDE.md — Project Guide

## Environment & Commands
- **Install**: `npm install`
- **Dev**: `npm run dev` (Runs on `http://localhost:3000`)
- **Typecheck**: `npm run typecheck`
- **Lint**: `npm run lint`
- **Test**: `npm test` (Vitest)
- **Build**: `npm run build` (Next.js standalone production build)
- **Infrastructure**: `docker compose up -d` (SearXNG + Crawl4AI + Squid Egress Proxy)

## Technology Stack
- **Framework**: Next.js 16.2.4 (App Router, Node.js runtime)
- **Library**: React 19.2.4, TypeScript 5.x, Zod 4
- **Styling**: Tailwind CSS 4.0 + Base UI + Framer Motion
- **Search**: Self-hosted SearXNG (`lib/engine/search/searxng.ts`)
- **Crawling**: Self-hosted Crawl4AI (`lib/engine/fetch/crawl4ai.ts`) + Squid egress proxy
- **Storage**: SQLite via built-in `node:sqlite` (`lib/engine/run/store.ts`) behind `ResearchRepository`
- **AI Providers**: NVIDIA NIM (`lib/engine/providers/nvidia.ts`), OpenRouter (`lib/engine/providers/openrouter.ts`)

## Key File Paths
- **Orchestrator**: `lib/engine/orchestrator.ts` (deterministic state machine)
- **Worker & Jobs**: `lib/engine/run/worker.ts`, `lib/engine/run/store.ts`, `lib/engine/run/events.ts`
- **Security**: `lib/engine/fetch/url-security.ts`, `lib/engine/security/access.ts`, `lib/engine/security/prompt-defense.ts`
- **Verification**: `lib/engine/verify/citations.ts`, `lib/engine/verify/semantic-support.ts`, `lib/engine/verify/contradictions.ts`
- **Research API**: `app/api/research/route.ts`, `app/api/research/[id]/*`, `app/api/health/route.ts`

## Engineering Rules
- Preserve existing frontend layout, styling, and 4-step visual timeline (`understand`, `search`, `analyze`, `synthesize`).
- Never fabricate citations, quotes, URLs, token counts, or test results.
- Keep `RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=true` and `RESEARCH_ACCESS_SECRET` configured in production.
- Do not deploy long-running background workers into short-timeout serverless environments.
