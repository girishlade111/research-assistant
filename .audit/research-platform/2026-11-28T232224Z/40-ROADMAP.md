# 40 — Roadmap

## Framing

The roadmap is ordered by **what makes the product's claims true**, then by what makes it operable, then by what makes it bigger. Growth features come last because shipping them on the current foundation multiplies the trust debt.

## Phase 0 — Truth (1 week)

**Goal**: every claim in the repository matches the code.

| Item | Outcome |
| --- | --- |
| Rewrite `README.md`, `SKILLS.md`, `PROJECT-CONTEXT.md`, `docs/wiki/Agent-Fleet.md` | stage table generated from `config.ts`, no agent-fleet framing |
| Delete or relocate absent-capability claims | video, OAuth, RAG, workspaces, plugins → `ROADMAP.md` |
| State the deployment constraint plainly | single long-lived Node process, local SQLite, no serverless |
| Fix `dependabot.yml` | automated updates resume |
| Fix startup-recovery logging | BUG-001 closed |
| Repository hygiene | untrack generated files, align `@types/node`, move `shadcn` |

**Exit criterion**: a reviewer can grep every capability claim to a file. `npm ci && npm run build && npm test` green.

## Phase 1 — Durability (2 weeks)

**Goal**: the product cannot lose data silently.

| Item | Outcome |
| --- | --- |
| Migrations with `user_version` | schema can evolve; boot fails closed on mismatch |
| Backup script + restore drill | documented, tested recovery |
| Archive-before-retention-delete | expiry is not destruction |
| Node major pinned + DB smoke test | container and dev agree |
| Event persist-before-emit + gap detection | replay has no holes |
| Atomic daily caps | caps hold under parallelism |

**Exit criterion**: restore drill performed and documented; migration test from v1→vN passes; forced event-write failure is visible.

## Phase 2 — Security (2 weeks)

**Goal**: safe to run on a private network with a small team.

| Item | Outcome |
| --- | --- |
| `middleware.ts` default-deny | new routes are protected by default |
| Nonce CSP, no `unsafe-eval` | defense in depth restored |
| Persistent rate limit + auth lockout | brute force is actually bounded |
| Parse sandbox (worker thread) | malicious file cannot take down the server |
| Image dimension cap | OCR bomb mitigated |
| CSRF tokens | state-changing requests protected |
| Health detail gated | less reconnaissance |

**Exit criterion**: route-protection test enumerates all routes; CSP report-only shows zero violations before enforce.

## Phase 3 — Proof (3 weeks)

**Goal**: the citation guarantee is demonstrated, not asserted.

| Item | Outcome |
| --- | --- |
| Adversarial citation suite | fabricated/paraphrased/unit-swapped/negated cases caught |
| Attachment vs context-window reconciliation | no silent truncation |
| PDF truncation disclosure | user is told what was skipped |
| Conversation truncation signal | user is told what was dropped |
| Env schema validation | bad config fails at boot |
| Golden-set eval for planning | question quality has a regression baseline |

**Exit criterion**: `tests/verification-adversarial.test.ts` green; a 300k-char attachment behaves predictably.

## Phase 4 — Operability (3 weeks)

**Goal**: an operator can see what is happening.

| Item | Outcome |
| --- | --- |
| Derived metrics endpoint + script | p50/p95 duration, crawl success, cost/day |
| Structured JSON logs with `traceId` | request → run → stage correlation |
| E2E in CI | real browser + real SSE on every PR |
| Coverage thresholds | ratchet from current level |
| Graceful shutdown | redeploy does not kill runs |
| Compose healthchecks + resource limits | host cannot be starved |

**Exit criterion**: a dashboard-less operator can answer "what broke yesterday" from `/api/metrics` alone.

## Phase 5 — Experience (4 weeks)

**Goal**: the UI stops being the bottleneck for change.

| Item | Outcome |
| --- | --- |
| `page.tsx` split into hooks + components | under 250 lines |
| History hydrated from API | consistent across devices |
| Resume/cancel surfaced | API capability visible |
| Accessibility pass | `aria-live`, reduced motion, skip link, keyboard flow |
| Per-stage progress and retry affordances | fewer dead ends |
| Report viewer memoized | no full re-render per event |

**Exit criterion**: keyboard-only full research flow; SSE hook has its own tests.

## Phase 6 — Depth (6 weeks)

**Goal**: better answers, not more features.

| Item | Outcome |
| --- | --- |
| Query reformulation on empty results | fewer wasted rounds |
| Entity disambiguation in planning | fewer off-target searches |
| Credibility-weighted coverage | `low_authority` flag when no primary source |
| Claim-level confidence in the report | verification status visible per sentence |
| Structured report output (JSON) | downstream consumption |
| Prompt caching | lower input cost |
| Per-model context window | more evidence per call |
| Contradiction feedback into claim status | honest status under conflict |

**Exit criterion**: measured improvement on the golden set; cost per run flat or lower.

## Phase 7 — Scale (only if needed)

**Goal**: more than one host.

| Item | Outcome |
| --- | --- |
| Postgres migration | shared storage |
| Queue via `SKIP LOCKED` | multi-worker safe |
| Event fan-out via `LISTEN/NOTIFY` or Redis | cross-instance SSE |
| Separate worker process | isolate CPU from HTTP |
| OIDC identity | real multi-user |
| OTel tracing | distributed latency |

**Exit criterion**: two API replicas and two workers serve one run correctly, with no duplicate terminal writes.

**Do not start this phase until a single host is measurably insufficient.**

## Explicitly deferred

| Item | Why deferred |
| --- | --- |
| Vector DB / RAG | solves a problem the architecture does not have (24) |
| Autonomous agents | worse auditability for no gain (25) |
| Video/audio ingestion | scope expansion before core is proven |
| Plugin/connector ecosystem | needs a stable core API first |
| Workspaces / projects | needs real identity first |
| Billing | needs multi-user first |
| Mobile app | web-first is correct |
| Public SaaS launch | auth, rate limit, and multi-tenancy must land first |

## Milestones

| Milestone | Phases | Meaning |
| --- | --- | --- |
| M1 — Honest | 0 | docs match code |
| M2 — Durable | 1 | data cannot be lost silently |
| M3 — Safe | 2 | defensible on a private network |
| M4 — Proven | 3 | citation guarantee demonstrated |
| M5 — Operable | 4 | failures are visible |
| M6 — Maintainable | 5 | UI can change safely |
| M7 — Deeper | 6 | measurably better answers |
| M8 — Scalable | 7 | multi-host, only if required |

## Sequencing rationale

The order is not arbitrary. Each phase removes a class of risk that would make later work unsafe:

- Rewriting docs first means later work is judged against truth, not aspiration.
- Durability before features means new features do not inherit an unmigratable schema.
- Security before exposure means the product never runs in a state it cannot defend.
- Proof before depth means improvements are measured against a guarantee that holds.
- Operability before scale means scaling is driven by data, not by guesswork.

## Effort estimate

| Phase | Effort | Confidence |
| --- | --- | --- |
| 0 — Truth | 1 week | high |
| 1 — Durability | 2 weeks | high |
| 2 — Security | 2 weeks | medium |
| 3 — Proof | 3 weeks | medium |
| 4 — Operability | 3 weeks | medium |
| 5 — Experience | 4 weeks | medium |
| 6 — Depth | 6 weeks | low |
| 7 — Scale | 6+ weeks | low |

Phases 0–3 (~8 weeks) produce a product whose claims hold under audit. That is the highest-value block.
