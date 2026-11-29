# 07 — Diagnostics Results

All commands run in the repository root on 2026-11-28. No source modified. Raw excerpts in `sanitized-logs/`.

## Summary

| Gate | Command | Exit | Result | Label |
| --- | --- | --- | --- | --- |
| Typecheck | `npm run typecheck` (`tsc --noEmit`) | **0** | no errors | VERIFIED_RUNTIME |
| Lint | `npm run lint` (`eslint`) | **0** | no errors, no warnings emitted | VERIFIED_RUNTIME |
| Unit tests | `npm test` (`vitest run`) | **0** | 11 files, 47 tests passed, ~4.03 s | VERIFIED_RUNTIME |
| Production build | `npm run build` (`next build`) | **0** | Next.js 16.2.4 Turbopack, ~18.3 s | VERIFIED_RUNTIME |

## Typecheck

```
> research-agent@0.1.0 typecheck
> tsc --noEmit
(no output)
EXIT=0
```

Caveat: `node:sqlite` types come from a **hand-written** `types/node-sqlite.d.ts`, not from `@types/node`. Typecheck therefore proves internal consistency, not runtime API correctness. See BUG-011.

## Lint

```
> research-agent@0.1.0 lint
> eslint
(no output)
EXIT=0
```

`eslint-config-next` 16.2.4 with flat config (`eslint.config.mjs`). No custom rule additions found — the gate is the framework default set.

## Tests

```
> research-agent@0.1.0 test
> vitest run

Test Files  11 passed (11)
     Tests  47 passed (47)
  Duration  ~4.03s
EXIT=0
```

Per-suite case counts:

| Suite | Cases | Focus |
| --- | --- | --- |
| `budget.test.ts` | 2 | budget caps |
| `citations.test.ts` | 2 | citation validation |
| `crawler.test.ts` | 4 | crawl/SSRF policy |
| `engine.test.ts` | 6 | pipeline basics |
| `frontend-regression.test.ts` | 2 | UI contract |
| `pdf-and-academic.test.ts` | 3 | PDF + academic search |
| `search.test.ts` | 7 | normalization/ranking/cache |
| `security-hardening.test.ts` | 4 | hardening invariants |
| `security.test.ts` | 6 | auth/access/validation |
| `verification-and-worker.test.ts` | 7 | verification + worker |
| `worker-and-sse.test.ts` | 4 | SSE replay + worker |

**Coverage instrumentation is not configured** — no `@vitest/coverage-*` package, no `coverage` script. Line/branch coverage is **UNVERIFIED**. See 33.

## Build

```
> research-agent@0.1.0 build
> next build
Next.js 16.2.4 (Turbopack)
Compiled successfully
EXIT=0
```

- Output mode: `standalone` (`next.config.ts`).
- `serverExternalPackages: ["node:sqlite"]` honored.
- 16 routes emitted; 9 dynamic API route groups, remainder prerendered.
- No build-time env access failure: `getEngineEnvConfig()` is lazy, not module-scope.

## Side effects

`git status --short` after diagnostics:

```
 M next-env.d.ts
 M tsconfig.tsbuildinfo
```

Both files are listed in `.gitignore` yet **tracked in git**. The build rewrites them, producing permanent dirty state. See BUG-007.

## Diagnostics not run (and why)

| Check | Status | Reason |
| --- | --- | --- |
| Live research run (end-to-end) | BLOCKED | Requires NVIDIA/OpenRouter keys and running SearXNG + Crawl4AI; paid/free-tier calls not authorized |
| Docker compose up | BLOCKED | Not authorized to start containers / pull images in audit |
| Browser E2E | BLOCKED | `scripts/browser-e2e.mjs` hardcodes `C:\Program Files\Google\Chrome\Application\chrome.exe` and port 3121; not wired to CI |
| Load test | NOT RUN | No harness; would consume provider quota |
| Dependency audit (`npm audit`) | NOT RUN | Would require network install metadata; see 36 for static review |
| Lighthouse / axe | NOT RUN | No live server session |

## Gate verdict

Green gates are **necessary but not sufficient**. They prove the code compiles, lints, and its unit contracts hold. They do **not** prove: provider integration, crawl correctness, SSE under real load, multi-instance behavior, or accessibility. Those gaps are catalogued in 33 and 44.
