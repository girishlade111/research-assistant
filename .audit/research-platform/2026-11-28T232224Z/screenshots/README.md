# Screenshots

No screenshots were captured during this audit.

## Why

| Blocker | Detail |
| --- | --- |
| No served build under test | The audit was read-only and did not keep a server running for a browser session. |
| Browser automation is not portable here | `scripts/browser-e2e.mjs` hardcodes a Chrome executable path and port `3121`, so it cannot be assumed to run on an arbitrary host. |
| No credential to complete a research run | The UI's main surface (streaming stage progress, results, citations) requires an authenticated session plus SearXNG, Crawl4AI, and a provider key. |

`BLOCKED` — not `NOT_FOUND`. The UI exists and is described statically in `28-FRONTEND-UI.md`; it was simply not rendered in a browser during this audit.

## What static inspection substitutes for

The accessibility numbers in `28-FRONTEND-UI.md` come from direct source counting, not from a rendering engine:

- `aria-live` = 0
- `role=` = 0
- `aria-label` = 15
- `sr-only` = 1
- `focus-visible` = 4
- `prefers-reduced-motion` = 0
- `alt=` = 0

These counts are `VERIFIED_STATIC`. They do not measure computed contrast, focus order, or screen-reader output, which remain `UNVERIFIED`.

## To close this gap

1. `npm run build && npm start` on a host with Chrome available.
2. Set a session cookie via `POST /api/auth/session`.
3. Capture: empty state, mid-run streaming, completed report, history sidebar, export menu, mobile viewport.
4. Run axe or Lighthouse against each state and attach the JSON.
