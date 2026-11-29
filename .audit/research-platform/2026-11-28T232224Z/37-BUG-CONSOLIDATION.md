# 37 — Bug Consolidation

## Purpose

Reports 08 and 28–36 each surface defects in context. This file **deduplicates, re-ranks, and maps** them to remediation items (R-numbers used in 38).

## Consolidated register

| ID | Title | Severity | Theme | Remediation | Sources |
| --- | --- | --- | --- | --- | --- |
| BUG-001 | Startup recovery failures swallowed | HIGH | Reliability | R1 | 08, 26, 31 |
| BUG-002 | CSP allows `unsafe-inline` + `unsafe-eval` | HIGH | Security | R2 | 08, 29 |
| BUG-003 | Rate limiting in-memory only | HIGH | Security | R3 | 08, 21, 29 |
| BUG-004 | Cancellation registry process-local | MEDIUM | Reliability | R9 | 08, 26 |
| BUG-005 | No schema migration framework | HIGH | Data | R4 | 08, 20 |
| BUG-006 | Dependabot config invalid | MEDIUM | Supply chain | R5 | 08, 33, 36 |
| BUG-007 | Build artifacts tracked while gitignored | LOW | Hygiene | R14 | 08 |
| BUG-008 | Browser E2E not portable, not in CI | MEDIUM | Testing | R6 | 08, 32 |
| BUG-009 | Documentation materially overclaims | HIGH | Trust | R7 | 08, 25, 41, 42 |
| BUG-010 | 1114-line page; history client-only | MEDIUM | Frontend | R8 | 08, 23, 28 |
| BUG-011 | `node:sqlite` experimental + typings + runtime skew | MEDIUM | Data | R10 | 08, 20, 33 |
| BUG-012 | `@types/node` targets Node 20 | LOW | Hygiene | R14 | 08, 36 |
| BUG-013 | `shadcn` CLI in runtime dependencies | LOW | Supply chain | R14 | 08, 36 |
| BUG-014 | No central auth middleware | MEDIUM | Security | R11 | 08, 21, 29 |
| BUG-015 | Free-tier dependence; paid fallback off | MEDIUM | Reliability | R12 | 08, 10 |
| BUG-016 | Search cache process-local | LOW | Performance | R15 | 08, 12 |
| BUG-017 | No metrics, traces, dashboards | MEDIUM | Observability | R13 | 08, 34 |
| BUG-018 | Health endpoint discloses posture unauthenticated | LOW | Security | R16 | 08, 29 |
| BUG-019 | Worker shares HTTP event loop | MEDIUM | Performance | R17 | 08, 30 |
| BUG-020 | Retention deletes without archive/export | LOW | Data | R18 | 08, 20, 31 |

Plus defects surfaced only in the deep-dive reports, promoted to first-class IDs:

| ID | Title | Severity | Theme | Remediation | Source |
| --- | --- | --- | --- | --- | --- |
| BUG-021 | No `SIGTERM` graceful shutdown | MEDIUM | Reliability | R19 | 31, 33 |
| BUG-022 | No backup/restore procedure | HIGH | Data | R20 | 20, 31, 35 |
| BUG-023 | Attachment cap (300k chars) exceeds context window (32k tokens) | HIGH | Correctness | R21 | 23 |
| BUG-024 | PDF >40 pages truncated silently | MEDIUM | Correctness | R22 | 13, 19 |
| BUG-025 | No pixel-dimension cap before OCR | MEDIUM | Security | R23 | 19, 36 |
| BUG-026 | Untrusted parsers run unsandboxed in main process | MEDIUM | Security | R24 | 36 |
| BUG-027 | Event persist/emit ordering may create replay gaps | MEDIUM | Reliability | R25 | 31 |
| BUG-028 | Resume re-executes stage → duplicate model/crawl cost | LOW | Cost | R26 | 26 |
| BUG-029 | No env schema validation at boot | LOW | Reliability | R27 | 33 |
| BUG-030 | Accessibility: no `aria-live`, no `prefers-reduced-motion` | MEDIUM | Frontend | R28 | 28 |
| BUG-031 | No route-protection enumeration test | MEDIUM | Testing | R29 | 32 |
| BUG-032 | No adversarial citation test suite | HIGH | Testing | R30 | 32, 15 |
| BUG-033 | No coverage instrumentation or threshold | LOW | Testing | R31 | 32 |
| BUG-034 | No OpenAPI spec / API contract test | LOW | API | R32 | 22 |
| BUG-035 | History endpoint unpaginated | LOW | API | R33 | 22, 30 |
| BUG-036 | No CSRF token (relies on `SameSite=Lax`) | LOW | Security | R34 | 21 |
| BUG-037 | Resume/cancel not surfaced in the UI | MEDIUM | Frontend | R35 | 22, 28 |
| BUG-038 | No disclosure that prompts leave to a third-party LLM | MEDIUM | Privacy | R36 | 35 |
| BUG-039 | Query text and evidence quotes logged at info level | LOW | Privacy | R37 | 35 |
| BUG-040 | Container base image not pinned by digest; no SBOM/scan | LOW | Supply chain | R38 | 36 |
| ~~BUG-041~~ | ~~Missing `(research_id, seq)` index~~ — **WITHDRAWN, see below** | — | — | — | 30 |
| BUG-042 | Daily-cap increments may not be atomic under parallel runs | LOW | Data | R40 | 20 |
| BUG-043 | No graceful handling of long conversations (silent truncation) | LOW | Correctness | R41 | 23 |
| BUG-044 | `benchmark/harness.ts` exists but is not wired to CI | LOW | Quality | R42 | 09 |
| BUG-045 | No PII warning on attachment upload | LOW | Privacy | R43 | 35 |

## Withdrawn finding — BUG-041

Report 30 flagged the missing `(research_id, seq)` index on `research_events` as `UNVERIFIED` and recommended verifying it. Verification was performed and the finding is **withdrawn**:

```sql
CREATE TABLE IF NOT EXISTS research_events (
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  ...
  PRIMARY KEY (research_id, seq)
);
```

`store.ts:253-259`. The composite primary key **is** the covering index for the replay query (`WHERE research_id = ? AND seq > ? ORDER BY seq`). No additional index is needed.

`VERIFIED_STATIC`. Removing this from the register rather than downgrading it, because a false positive in a bug list is worse than a missing one — it trains the reader to discount the list.

## Severity distribution

| Severity | Count | IDs |
| --- | --- | --- |
| CRITICAL | 0 | — |
| HIGH | 8 | 001, 002, 003, 005, 009, 022, 023, 032 |
| MEDIUM | 18 | 004, 006, 008, 010, 011, 014, 015, 017, 019, 021, 024, 025, 026, 027, 030, 031, 037, 038 |
| LOW | 18 | 007, 012, 013, 016, 018, 020, 028, 029, 033, 034, 035, 036, 039, 040, 042, 043, 044, 045 |
| WITHDRAWN | 1 | 041 |

*(Counts above are exact and match `json/bug-register.json`.)*

## Grouped by theme

### Theme A — Trust & truthfulness (highest business risk)
BUG-009 (docs overclaim), BUG-032 (no adversarial citation tests), BUG-023/BUG-024 (silent truncation), BUG-038 (no provider disclosure).

The product's entire value proposition is "verified citations". Two of these undermine that claim: the docs overstate it, and no test proves the verification resists attack.

### Theme B — Data durability (highest data-loss risk)
BUG-005 (no migrations), BUG-022 (no backup), BUG-020 (retention without archive), BUG-011 (runtime skew on the DB driver), BUG-042 (cap atomicity).

SQLite holds the entire product state with no migration path and no backup. This is the most dangerous cluster.

### Theme C — Silent failure (highest operational risk)
BUG-001 (recovery swallowed), BUG-027 (event gaps), BUG-024 (PDF truncation), BUG-043 (context truncation).

Four places where the system degrades without telling anyone.

### Theme D — Security hardening
BUG-002 (CSP), BUG-003 (rate limit), BUG-014 (no middleware), BUG-018 (health disclosure), BUG-025/BUG-026 (parser hardening), BUG-036 (CSRF).

No critical hole; several defense-in-depth gaps.

### Theme E — Engineering hygiene
BUG-007, BUG-012, BUG-013, BUG-029, BUG-033, BUG-034, BUG-035, BUG-040, BUG-044.

Cheap to fix, collectively raise the quality floor.

### Theme F — Frontend
BUG-010 (1114-line page), BUG-030 (a11y), BUG-037 (resume/cancel not surfaced).

### Theme G — Performance & cost
BUG-016, BUG-019, BUG-028, BUG-041.

## What is NOT a bug

Worth stating explicitly, because an auditor's silence is ambiguous:

| Absent capability | Verdict |
| --- | --- |
| No RAG / embeddings / vector DB | **Correct for this architecture** (24) |
| No autonomous agents | **Correct — better than agents** (25) |
| No WebSockets | **Correct — SSE fits** (18) |
| No ORM | Acceptable for one driver |
| No Redis | Acceptable at single-instance |
| No Stripe / billing | Out of scope |
| No multi-user OAuth | Out of scope for v1, but blocks team use |

## Verification of this register

Every entry cites a file and a mechanism. Severities are assigned by blast radius × likelihood:

- **HIGH** = silent loss of a core guarantee, data loss, or a security weakening that matters in the intended deployment.
- **MEDIUM** = degradation or risk that an operator can work around but should not have to.
- **LOW** = hygiene, maintainability, or a risk only in a deployment the product does not target.

No finding in this register was inferred without a code citation, except where explicitly labelled INFERRED.
