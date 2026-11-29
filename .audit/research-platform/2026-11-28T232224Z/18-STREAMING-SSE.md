# 18 — Streaming / SSE

## Why SSE, not WebSocket

Research runs are **server→client progress streams** with a single client action at the start. That is exactly SSE's shape. WebSockets would add bidirectional state, connection management, and a separate scaling problem for no benefit. `NOT_FOUND`: any WebSocket implementation.

The tradeoff: SSE is one-directional, so cancel/resume use normal POST requests. That is fine and simpler.

## Event model (`run/events.ts`, 62 lines)

Each event has:

| Field | Meaning |
| --- | --- |
| `seq` | monotonically increasing per run |
| `type` | event name |
| `data` | typed payload |
| `createdAt` | timestamp |

Events are **persisted** to `research_events` before/while being emitted. This is what makes replay possible. `VERIFIED_STATIC`.

### Event types observed

`research_created`, `plan`, `budget`, `round_started`, `query_completed`, `source_crawling`, `source_failed`, `evidence_extracted`, `verification_started`, `report_started`, `report_completed`, `workflow_mode`, `agent_step`, plus terminal state events.

`VERIFIED_STATIC`.

## Stream endpoint

`GET /api/research/[id]/stream`

1. Authenticate session; verify run ownership.
2. Read `Last-Event-ID` header or `?afterSeq=` query param.
3. Replay persisted events with `seq > afterSeq`.
4. If the run is active, attach to the live emitter and continue.
5. If the run is terminal, close after replay.

`VERIFIED_STATIC`.

### Reconnect correctness

Because every event is persisted with a monotonic `seq`, a client that drops and reconnects with `Last-Event-ID` receives exactly the missed events. No gaps, no duplicates. This is the correct design and it is covered by `tests/worker-and-sse.test.ts` (4 cases).

`VERIFIED_RUNTIME` (test suite).

## Client consumption

`app/page.tsx` parses the stream manually:

- reads chunks, splits on `\n\n`
- parses `event:` / `data:` lines
- dispatches by event type to callbacks: `onStep`, `onWorkflowMode`, `onBudget`, `onReport`, etc.

`VERIFIED_STATIC`.

**Weakness**: manual SSE parsing in a 1,114-line component. It works, but it is untested in isolation and duplicates logic that a small `useEventStream` hook would centralize.

## Backpressure and limits

| Concern | Handling |
| --- | --- |
| Slow client | events are persisted first; live emission is best-effort |
| Reconnect storm | replay is a bounded DB read by `seq` |
| Large payloads | events carry summaries/ids, not full documents |
| Run longer than client patience | replay makes progress recoverable |

`VERIFIED_STATIC` / `INFERRED`.

## Failure behavior

| Failure | Result |
| --- | --- |
| Client disconnects | run continues; events persist |
| Server restarts mid-run | lease recovery resumes; client reconnects with `Last-Event-ID` |
| Event write fails | run may continue but replay has a gap — `INFERRED` risk, no explicit transaction around emit+persist |
| Terminal run requested | replay then close |

## Heartbeats — present

Both the run-creation stream and the replay stream install a heartbeat timer:

```ts
const heartbeat = setInterval(() => {
  writeRaw(`: heartbeat ${Date.now()}\n\n`);
}, …);
```

and clear it on every exit path (completion, error, cancel, client disconnect). The response also sets `Connection: keep-alive`.

`VERIFIED_STATIC` (`app/api/research/route.ts:130-131,143,161,169,182-183,211,222`).

This is the correct SSE keepalive form — an SSE comment line, which clients ignore but proxies treat as traffic. It prevents idle-timeout disconnects on quiet runs (e.g. a long crawl phase with no events).

## Gaps

1. **No `retry:` directive** sent to the client to control reconnect backoff. `VERIFIED_STATIC` (absent).
2. **No event compression** for long runs. A `pro` run with 30 sources produces a few hundred events; acceptable now.
3. **No server-sent cancellation event guarantee** — cancellation is observed via state transitions, which is sufficient.
4. **No multi-client fan-out test.** Two browsers watching the same run is supported by the emitter but untested.
5. **Heartbeat interval is not configurable** — a fixed value must satisfy every proxy in front of the deployment.

## Verdict

The SSE design is **correct and durable** — persistence-first, replayable, resumable, with keepalives. The client-side parser is the weak link, not the protocol.
