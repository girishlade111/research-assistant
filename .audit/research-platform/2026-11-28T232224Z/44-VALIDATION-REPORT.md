# 44 - Validation Report

Self-audit of this audit. What was checked, what was corrected, what remains weak.

## 1. Corrections applied during the audit

Findings were revised when verification contradicted the first draft. Each correction is listed so a reader can see the audit's error rate rather than trust it blindly.

| Item | First draft | After verification | Evidence |
| --- | --- | --- | --- |
| SSE heartbeats | "No heartbeat; idle proxies will drop the stream" | Heartbeats present and cleared on every exit path | `app/api/research/route.ts:130-131,182-183`, `Connection: keep-alive` at `222` |
| Auth transport | "Cookie only" | Cookie **or** `Authorization: Bearer <master secret>`, compared with `timingSafeEqual` | `lib/engine/security/access.ts` |
| Same-origin check | "Not enforced" | Enforced when an `Origin` header is present; absent `Origin` treated as a non-browser client | `access.ts:69` |
| Event replay index | BUG-041: "missing `(research_id, seq)` index" | **Withdrawn.** `PRIMARY KEY (research_id, seq)` is the covering index | `lib/engine/run/store.ts:253-259` |
| Route inventory | 16 routes unlisted | Full build route table captured, including `/about-us`, `/privacy-policy`, `/terms-and-conditions` | `sanitized-logs/build.log` |
| Frontend file table | Legal pages omitted | Added to `28-FRONTEND-UI.md` | `app/*/page.tsx` line counts |

Four of the six corrections **reduced** the severity of a finding. One removed a finding entirely. That direction matters: the draft was more alarmist than the code.

## 2. Evidence integrity

| Check | Method | Result |
| --- | --- | --- |
| Every HIGH bug has a file reference | Manual pass over `37-BUG-CONSOLIDATION.md` | PASS |
| No bug cites a file that does not exist | Cross-check against `02-REPOSITORY-INVENTORY.md` | PASS |
| Every "not found" capability has a negative search | `grep` sweep for 16 capability keywords | PASS — 0 hits for video, oauth, next-auth, auth0, clerk, pgvector, qdrant, pinecone, weaviate, chroma, embedding, prisma, drizzle, stripe, sentry, opentelemetry, websocket, connector, workspace |
| No secret value appears in any artifact | Read-back of all 70 files | PASS — env values never quoted |
| Paths sanitised in logs | Regex replacement, verified by read-back | PASS |
| No source file was modified | `git status --short` before and after | PASS — only `next-env.d.ts` and `tsconfig.tsbuildinfo`, both pre-existing |
| No commit or push | No `git commit`, `git push` executed | PASS |
| No install | No `npm install`, `npm ci`, or global install | PASS |
| No paid provider call | No provider API invoked | PASS |
| No database mutation | No write to `data/resagent.db` | PASS |

## 3. Negative-search honesty

Absence claims are the weakest class of claim. Each was treated as follows:

- **Searched for the capability's canonical package and its common alternatives**, not just one name. Example: vector search checked against `pgvector`, `qdrant`, `pinecone`, `weaviate`, `chroma`, and the bare word `embedding`.
- **Searched source, config, and docs**, not only `package.json`.
- **Reported as `NOT_FOUND`, never as `does not exist`.** A capability can be absent from source and still arrive in the next commit.
- **Low-signal hits were read, not counted.** `redis` = 1 hit and `postgres` = 3 hits are comments and fallback strings, not implementations. Counting them would have inflated the feature matrix.

## 4. Weaknesses in this audit

Stated plainly, because an audit that lists no weaknesses is not credible.

| Weakness | Consequence |
| --- | --- |
| No live end-to-end run | The pipeline's runtime behaviour under real SearXNG, Crawl4AI, and provider latency is `UNVERIFIED`. Static reading cannot prove a run completes. |
| No browser session | Accessibility findings are source counts, not measured contrast, focus order, or screen-reader output. `aria-live` = 0 is verified; the user impact is inferred. |
| No load test | Performance findings are structural (single event loop, SQLite single writer), not measured latency or throughput. |
| No coverage data | "47 tests" is a count, not a coverage percentage. Untested paths are inferred from reading, not from a report. |
| No `npm audit` | Dependency risk is assessed from version numbers and config, not from a live advisory feed. A known CVE in a pinned version would not appear here. |
| No CodeQL or Semgrep | Security findings come from reading, not from dataflow analysis. A subtle taint path could be missed. |
| Provider terms not fetched | Privacy findings describe what leaves the process, not what the provider retains. |
| Compose stack not started | Healthchecks, resource limits, and network isolation are read from YAML, not observed. |

Each of these is listed in `json/diagnostics.json` under `notRun` with a reason.

## 5. Severity calibration

| Severity | Count | Definition used |
| --- | --- | --- |
| CRITICAL | 0 | Reserved for exploitable remote compromise or guaranteed data loss with no preconditions |
| HIGH | 8 | Data loss, silent wrong answers, or a security control that fails its stated purpose |
| MEDIUM | 18 | Correctness or operability defect with a workaround or limited blast radius |
| LOW | 18 | Hygiene, documentation drift, or a defect requiring unusual conditions |
| WITHDRAWN | 1 | BUG-041 |

No CRITICAL was assigned. That is a deliberate calibration: nothing in this codebase is remotely exploitable without credentials, and the SQLite data loss requires a host failure. Assigning CRITICAL to a single-operator self-hosted tool would be inflation.

Eight HIGH is a lot for 18k LOC, and the reason is structural rather than stylistic: the app makes a **citation guarantee**. BUG-032 (no adversarial verification test) is HIGH precisely because the product's central promise is untested against the input that would break it.

## 6. Reproducibility

| Claim class | Reproduce with |
| --- | --- |
| Types, lint, tests, build | `npm run typecheck && npm run lint && npm test && npm run build` |
| Source-level findings | The cited `file:line` |
| Negative findings | The listed search terms against the repo |
| Runtime findings | Not reproducible from this bundle — requires the stack |

## 7. Verdict on the audit itself

The audit is **complete against its stated scope** and **honest about its gaps**. Six findings were corrected, one was withdrawn, and nine checks are openly blocked rather than quietly assumed. The bug register is deduplicated and severity-calibrated. The remediation plan is sequenced by dependency, not by severity alone — which is why R4 (migrations) precedes R17 (worker separation), since the second is impossible without the first.
