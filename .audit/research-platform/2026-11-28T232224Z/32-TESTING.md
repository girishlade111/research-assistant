# 32 — Testing

## Measured state

| Metric | Value |
| --- | --- |
| Framework | Vitest 3.2.7 |
| Test files | 11 |
| Tests | 47 |
| Runtime | ~4.03 s |
| Result | all pass (`EXIT=0`) |
| Coverage instrumentation | **none configured** — `@vitest/coverage-*` absent |
| Coverage percentage | UNVERIFIED |

`VERIFIED_RUNTIME`.

## Suite inventory

| File | Tests | Covers |
| --- | --- | --- |
| `budget.test.ts` | 2 | token/cost tracking, cap enforcement |
| `citations.test.ts` | 2 | L1/L2 citation validation |
| `crawler.test.ts` | 4 | SSRF rejection, redirect validation, size caps, robots |
| `engine.test.ts` | 6 | orchestrator transitions, gate behavior |
| `frontend-regression.test.ts` | 2 | UI invariants |
| `pdf-and-academic.test.ts` | 3 | PDF extraction, Crossref/OpenAlex normalization |
| `search.test.ts` | 7 | URL normalization, ranking determinism, dedupe, cache TTL |
| `security-hardening.test.ts` | 4 | headers, input hardening |
| `security.test.ts` | 6 | auth, access control |
| `verification-and-worker.test.ts` | 7 | checkpoints, resume, verification layers |
| `worker-and-sse.test.ts` | 4 | lease, replay, `Last-Event-ID` |

`VERIFIED_STATIC` (inventory) / `VERIFIED_RUNTIME` (pass).

## What is well covered

1. **Security-critical paths.** SSRF, redirects, auth, headers — 14 tests across 3 suites. This matches where the code is strongest.
2. **Durable execution.** Lease, checkpoint, resume, SSE replay — 11 tests. These are the hardest things to get right and they are tested.
3. **Deterministic modules.** Ranking, normalization, budget math — pure functions, deterministic assertions.
4. **Citation validation.** The core trust guarantee has direct tests.

## What is not covered

| Gap | Risk |
| --- | --- |
| Startup recovery failure | **would have caught BUG-001** |
| Crash-restart integration | resume correctness under real crash |
| Concurrent workers / fencing | silent corruption under race |
| Migration path | no migrations exist to test |
| Retention deletion | data-loss path untested |
| Negation / unit-swap adversarial citations | the exact attacks verification claims to stop |
| OCR (tesseract) | unsupported formats untested |
| DOCX / DOC / CSV / JSON parsers | 4 of 8 formats untested |
| Attachment cap boundaries (8 files, 120k, 300k) | validation edge cases |
| Context-window vs attachment overflow | the 300k-char vs 32k-token mismatch |
| Full report snapshot | gate verdict regressions |
| Multi-client SSE fan-out | second viewer of one run |
| `resume` status codes | API contract drift |
| E2E in CI | nothing exercises the real browser + real SSE |
| Load / concurrency | no performance regression signal |

## E2E situation

`scripts/browser-e2e.mjs` exists and drives a real browser against a real SSE stream — genuinely valuable. It is **not in CI** and hardcodes:

```js
const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const APP_PORT = 3121;
```

`VERIFIED_STATIC`. BUG-008. It cannot run on a Linux runner or any non-default Chrome install.

## CI pipeline

`.github/workflows/ci.yml` runs typecheck → lint → test → build. `.github/workflows/codeql.yml` runs CodeQL. Neither runs E2E, coverage, or load.

`VERIFIED_STATIC`.

## Structural test gaps

1. **No coverage threshold.** A new module can ship with zero tests and CI stays green.
2. **No route-coverage test.** Nothing enumerates API routes and asserts each is protected — which is how BUG-014 becomes reachable.
3. **No contract test.** No OpenAPI, no schema snapshot, so API shape drift is silent.
4. **No golden-set eval.** Planning and synthesis quality have no regression baseline.
5. **No mutation testing.** Verification logic is a good candidate — high-value, deterministic, testable.

## Recommended additions, ranked by risk

1. **Startup-recovery failure test** — inject a throwing recovery, assert health reports degraded. Prevents BUG-001 recurrence.
2. **Adversarial citation suite** — fabricated quote, paraphrased quote, unit swap (ms↔s), negation flip, off-by-one decimal. This directly validates the product's central claim.
3. **Route-protection enumeration test** — walk `app/api/**/route.ts`, assert each is either in the public allowlist or calls the guard.
4. **Crash-restart integration test** — temp DB, kill mid-stage, restart, assert resume and no duplicate terminal write.
5. **Attachment matrix test** — every supported extension plus each cap boundary.
6. **Report snapshot test** — fixture run, assert exact gate verdict and citation count.
7. **Coverage thresholds** — start at current level, ratchet.
8. **E2E job in CI** with Playwright's bundled Chromium and a mocked SearXNG/Crawl4AI.
9. **Mutation testing on `verify/`** — highest value per unit of effort.
10. **Load test** — 10 concurrent `deep` runs against mocks, assert no DB lock errors.

## Honest assessment

The test suite is **better than typical for a solo project** and correctly concentrated on the risky parts: security, durability, determinism. It is **not sufficient** to claim regression safety, because the highest-severity known defect (BUG-001) sits in an untested branch and the product's headline guarantee (no fabricated citations) has no adversarial test.
