# 28 — Frontend & UI

## Surface inventory

| File | Lines | Role |
| --- | --- | --- |
| `app/page.tsx` | 1114 | entire application shell: composer, stream, results, history |
| `app/layout.tsx` | — | root layout, fonts, metadata |
| `components/layout/sidebar.tsx` | — | history list from localStorage |
| `components/search/*` | — | query composer, mode/model selectors |
| `components/response/*` | — | markdown render, citations, sources |
| `components/agents/thinking-panel.tsx` | — | stage progress display |
| `components/export/export-buttons.tsx` | — | MD/JSON/PDF/PNG export |
| `components/ui/*` | — | shadcn-style primitives on `@base-ui/react` |
| `app/globals.css` | - | Tailwind 4 theme tokens |
| `app/about-us/page.tsx` | 91 | static marketing page |
| `app/privacy-policy/page.tsx` | 65 | static legal page |
| `app/terms-and-conditions/page.tsx` | 65 | static legal page |

`VERIFIED_STATIC`.

## Stack

- Next.js 16.2.4 App Router, React 19.2.4, Turbopack build.
- Tailwind CSS 4 (CSS-first config via `@theme`).
- `@base-ui/react` 1.4.0 primitives (not Radix) — dialog, popover, etc.
- `framer-motion` 12 for transitions.
- `react-markdown` 10 + `remark-gfm` for report rendering.
- `lucide-react` icons.

`VERIFIED_STATIC` (`package.json`, `components/ui/dialog.tsx`).

## Rendering path

```
POST /api/research → ReadableStream
  → manual SSE chunk parse in page.tsx
  → setState per event type
  → stage panel + budget meter + partial sources update
  → final report markdown → react-markdown
  → export buttons operate on the result object
```

`VERIFIED_STATIC`.

## Accessibility — measured

Case-insensitive occurrence counts across `app/*.tsx`, `components/**/*.tsx`, `app/globals.css`:

| Token | Count | Reading |
| --- | --- | --- |
| `aria-live` | **0** | streaming progress is not announced to screen readers |
| `role=` | **0** | no explicit landmark/status roles |
| `aria-label` | 15 | icons and icon buttons are labelled — good |
| `sr-only` | 1 | minimal screen-reader-only text |
| `focus-visible` | 4 | partial focus styling |
| `prefers-reduced-motion` | **0** | motion does not respect user preference |
| `alt=` | **0** | no `<img alt>` in first-party components (report images are user-supplied markdown) |

`VERIFIED_STATIC` (grep counts).

### Assessment

Icon labelling is done well. The two serious gaps:

1. **`aria-live` absent** on a UI whose entire purpose is progressive status. A screen-reader user gets no progress and no completion announcement. Fix: `aria-live="polite"` on the stage panel, `aria-live="assertive"` on terminal state.
2. **No `prefers-reduced-motion`** despite `framer-motion` animations. Fix: wrap with `useReducedMotion()` or a CSS media query guard.

Also missing: skip link, focus trap verification in dialogs (inherited from `@base-ui/react`, which does implement it — `UNVERIFIED` without a browser), and keyboard testing of the streaming view.

`BLOCKED` — axe/Lighthouse and screen-reader runs need a running app; not performed.

## Component architecture

The dominant problem is **`app/page.tsx` at 1114 lines** as a single `"use client"` module that owns:

- form state (query, mode, workflow, model, files, web toggle)
- SSE connection lifecycle and manual parsing
- result state and error state
- history read/write via `hooks/use-cache.ts`
- all layout and rendering

`VERIFIED_STATIC`. This is BUG-010. Consequences:

- Any change risks unrelated regressions; `tests/frontend-regression.test.ts` (2 cases) is thin cover.
- The SSE parser is untestable in isolation.
- No component boundary means no memoization boundary; every event re-renders the whole tree.

## State management

No store library. `useState`/`useReducer` inside `page.tsx`, plus `localStorage` for history. No server-state library (no TanStack Query). `VERIFIED_STATIC`.

Acceptable at this size if the component were split. As-is it is the main maintainability risk in the frontend.

## History UX defect

History is read from `localStorage` (`hooks/use-cache.ts`), not from `GET /api/research/history`. The server has the authoritative list. Result: history is per-browser, lost on cache clear, absent on another device, and desynchronized from actual runs.

`VERIFIED_STATIC`. See BUG-010.

## Export

| Format | Method | Fidelity |
| --- | --- | --- |
| Markdown | blob download of report text | exact |
| JSON | blob download of result object | exact |
| PDF | `lib/export-pdf.ts` (146) jsPDF + autotable | text-selectable, no citation hyperlinks verified |
| PNG | `html-to-image` capture | visual only |

`VERIFIED_STATIC`.

## Responsive behaviour

Tailwind breakpoints used throughout. Sidebar collapses on small viewports. `UNVERIFIED` visually — no browser run (`BLOCKED`).

## Empty / error / loading states

Present but coarse: a single "thinking" panel covers all non-terminal states, and errors render as a generic message from the API error shape. No per-stage retry affordance in the UI even though `POST /[id]/resume` exists.

`VERIFIED_STATIC` — the resume capability is not surfaced in the UI.

## Recommendations

1. Split `page.tsx` into `useResearchStream`, `useHistory`, `Composer`, `StagePanel`, `ResultView`, `SourceList`.
2. Hydrate history from the API; keep localStorage as an offline cache only.
3. Add `aria-live` regions and `prefers-reduced-motion` guards.
4. Surface resume/cancel for non-terminal runs in the UI (API already supports both).
5. Add a per-file parse progress indicator for attachments.
6. Add a component-level test for the SSE parser with recorded event fixtures.
