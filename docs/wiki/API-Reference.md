# API Reference

All endpoints run in the Next.js Node.js runtime (`runtime = "nodejs"`).

## Authentication
- `POST /api/auth/session`: Body `{ "secret": "<RESEARCH_ACCESS_SECRET>" }` -> sets `HttpOnly; SameSite=Lax` cookie `resagent_session`.
- `GET /api/auth/session`: Returns `{ success, authenticated, isLocalDevMode }`.
- `DELETE /api/auth/session`: Clears session cookie.

## Research Endpoints
- `POST /api/research`: Validates `{ query, mode, workflowMode, model, webSearchEnabled, idempotencyKey, files, conversationHistory }` with Zod. Returns `400` on invalid input, `401`/`503` if unauthenticated or no provider keys configured, or `text/event-stream` SSE.
- `GET /api/research/:id`: Returns `{ success, run, plan, budgetUsage, hasReport }` (session-owner only).
- `GET /api/research/:id/stream`: Replays persisted events after `Last-Event-ID` / `?afterSeq=` and attaches to active runs.
- `GET /api/research/:id/sources`: Returns crawled/discovered sources with credibility assessments.
- `GET /api/research/:id/report`: Returns finalized or partial `ResearchResult`.
- `POST /api/research/:id/cancel`: Cooperatively cancels active run.
- `POST /api/research/:id/resume`: Resumes non-terminal run from SQLite checkpoint.
- `GET /api/research/history`: Lists runs belonging to the caller's session.
- `GET /api/health`: Reports database, provider configuration presence, SearXNG, Crawl4AI, and active worker count without exposing paths or secrets.

## SSE Events
- Legacy-compatible: `status`, `step`, `token`, `workflow_mode`, `result`, `error`, `done`.
- Extended: `research_created`, `plan`, `query_started`, `query_completed`, `source_found`, `source_crawling`, `source_fetched`, `source_failed`, `evidence_extracted`, `verification_started`, `verification_completed`, `contradiction_detected`, `round_started`, `round_completed`, `budget`, `report_started`, `warning`, `research_cancelled`, `research_partial`.
- Heartbeat comments emitted every 15 seconds (`: heartbeat <ts>`).
