# 20. Repeatable Local Development Startup Workflow

New and enhanced developer scripts in `package.json`:

- `npm run dev` — Starts Next.js in local development mode (supports Chat / Planning / Corpus when Docker infra is offline, showing capability warning banner in UI).
- `npm run diagnose` — Non-destructive JSON capability & dependency audit (`exit 0`).
- `npm run diagnose -- --strict --capability=chat` — Verifies Node runtime, SQLite, and configured LLM credentials (`exit 0` verified).
- `npm run diagnose -- --strict --capability=research` — Verifies full stack including SearXNG, Crawl4AI, Squid egress proxy, and SQLite (`exit 1` when offline).
- `npm run infra:check` — Checks Docker CLI, daemon, Compose plugin, `compose.yml` validity, and ports `8080`, `11235`, `3128` (`scripts/infra.mjs`).
- `npm run infra:up` / `infra:down` / `infra:logs` — Managed Docker Compose startup with bounded health polling.
- `npm run test:e2e` — Headless Chrome production E2E against mocked infra + temp SQLite DB.
- `npm run test:live` — Opt-in bounded live integration harness (disabled by default; exits `2` `BLOCKED` without `LIVE_TEST_AUTHORIZED=true`).
