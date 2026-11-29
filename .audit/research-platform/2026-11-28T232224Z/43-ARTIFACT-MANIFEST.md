# 43 - Artifact Manifest

Bundle: `.audit/research-platform/2026-11-28T232224Z/`
Generated: 2026-11-28T23:22:24Z (see `.timestamp`)

## Reports

| # | File | Lines | Bytes | Contents |
| --- | --- | --- | --- | --- |
| 00 | `00-AUDIT-INDEX.md` | 79 | 4,789 | Navigation, method, evidence labels |
| 01 | `01-EXECUTIVE-SUMMARY.md` | 58 | 5,311 | Verdict, strengths, top risks |
| 02 | `02-REPOSITORY-INVENTORY.md` | 102 | 4,303 | File-by-file map, LOC |
| 03 | `03-TECH-STACK.md` | 66 | 4,059 | Dependencies, versions, tooling |
| 04 | `04-ARCHITECTURE-OVERVIEW.md` | 75 | 6,020 | Process model, module graph |
| 05 | `05-DATA-FLOW-PIPELINE.md` | 75 | 4,255 | Eight-stage pipeline |
| 06 | `06-FEATURE-MATRIX.md` | 96 | 7,266 | Claimed vs implemented |
| 07 | `07-DIAGNOSTICS-RESULTS.md` | 79 | 3,720 | Gate results |
| 08 | `08-BUG-REGISTER.md` | 153 | 11,746 | BUG-001…045 with evidence |
| 09 | `09-AI-ORCHESTRATION.md` | 71 | 5,219 | 16-state FSM |
| 10 | `10-MODEL-PROVIDERS.md` | 71 | 4,732 | NIM, OpenRouter, fallback chain |
| 11 | `11-RESEARCH-PLANNING.md` | 63 | 4,228 | Intent, decomposition, fallbacks |
| 12 | `12-SEARCH-SUBSYSTEM.md` | 68 | 4,168 | SearXNG, ranking, degradation |
| 13 | `13-CRAWL-EXTRACTION.md` | 84 | 5,207 | SSRF gate, robots, rate limits |
| 14 | `14-EVIDENCE-CLAIM-REGISTRY.md` | 77 | 4,499 | Quotes, offsets, independence |
| 15 | `15-VERIFICATION-CITATIONS.md` | 82 | 5,152 | Three layers |
| 16 | `16-CONTRADICTIONS-CREDIBILITY.md` | 53 | 3,510 | Conflict detection, credibility |
| 17 | `17-REPORT-SYNTHESIS-QUALITY-GATE.md` | 82 | 4,429 | Synthesis, bibliography, gate |
| 18 | `18-STREAMING-SSE.md` | 67 | 4,343 | SSE, replay, heartbeats |
| 19 | `19-FILE-ATTACHMENTS.md` | 70 | 3,747 | Parsers, caps, OCR |
| 20 | `20-DATABASE-PERSISTENCE.md` | 76 | 4,684 | SQLite, 17 tables, retention |
| 21 | `21-AUTH-ACCESS-CONTROL.md` | 82 | 5,412 | Secret, cookie, Bearer |
| 22 | `22-API-REFERENCE.md` | 76 | 3,723 | 10 routes |
| 23 | `23-MEMORY-CONTEXT.md` | 62 | 3,764 | Context assembly, truncation |
| 24 | `24-RAG-VECTOR-ASSESSMENT.md` | 51 | 3,203 | Negative finding |
| 25 | `25-AGENT-FLEET-REALITY.md` | 47 | 3,270 | Negative finding |
| 26 | `26-JOBS-WORKER-RESILIENCE.md` | 78 | 4,494 | Lease, checkpoint, cancel |
| 27 | `27-PRODUCTION-READINESS.md` | 66 | 3,607 | Readiness verdict |
| 28 | `28-FRONTEND-UI.md` | 90 | 5,619 | UI surface, a11y counts |
| 29 | `29-SECURITY-ASSESSMENT.md` | 85 | 6,264 | Threat model, findings |
| 30 | `30-PERFORMANCE.md` | 77 | 5,604 | Hot paths, indexes |
| 31 | `31-RELIABILITY-FAILURE-MODES.md` | 84 | 6,022 | Failure taxonomy |
| 32 | `32-TESTING.md` | 79 | 5,274 | 47 tests, gaps |
| 33 | `33-DEPLOYMENT-INFRASTRUCTURE.md` | 87 | 5,082 | Compose, Dockerfile, Squid |
| 34 | `34-OBSERVABILITY.md` | 72 | 4,650 | Logging, absence of metrics |
| 35 | `35-PRIVACY-DATA-HANDLING.md` | 86 | 5,276 | Data flow to providers |
| 36 | `36-DEPENDENCY-SUPPLY-CHAIN.md` | 88 | 5,365 | 966 packages, Dependabot |
| 37 | `37-BUG-CONSOLIDATION.md` | 111 | 8,260 | Deduped register, themes, BUG-041 withdrawn |
| 38 | `38-REMEDIATION-PLAN.md` | 294 | 17,228 | R1…R43, Waves 0–7 |
| 39 | `39-TARGET-ARCHITECTURE.md` | 127 | 8,339 | Target design |
| 40 | `40-ROADMAP.md` | 136 | 7,576 | Sequenced roadmap |
| 41 | `41-DOCUMENTATION-AUDIT.md` | 97 | 8,235 | Docs vs code |
| 42 | `42-CLAIMS-VERIFICATION-MATRIX.md` | 211 | 14,791 | 96 claims, verdicts |
| 43 | `43-ARTIFACT-MANIFEST.md` | this file | — | Inventory |
| 44 | `44-VALIDATION-REPORT.md` | — | — | Self-check |
| 45 | `45-MASTER-PROJECT-CONTEXT.md` | — | — | Self-contained context |

## JSON artifacts

| File | Lines | Contents |
| --- | --- | --- |
| `json/audit-metadata.json` | 82 | Repo, commit, scope, limits |
| `json/bug-register.json` | 72 | 45 bugs, severity, theme, remediation |
| `json/feature-matrix.json` | 110 | Claimed vs implemented per feature |
| `json/tech-stack.json` | 84 | Dependencies with versions |
| `json/api-inventory.json` | 113 | 10 routes with methods, auth, notes |
| `json/data-model.json` | 51 | 17 tables, indexes, retention |
| `json/diagnostics.json` | 53 | Gate results, not-run list |
| `json/claims-verification.json` | 64 | False claims, strengths, unverified |
| `json/remediation-plan.json` | 113 | Waves, items, do-not-do |
| `json/risk-register.json` | 172 | 15 risks with scores |

## Diagrams

| File | Lines | Type |
| --- | --- | --- |
| `diagrams/architecture.mmd` | 64 | Component and network topology |
| `diagrams/pipeline-stages.mmd` | 65 | Eight pipeline stages |
| `diagrams/data-flow.mmd` | 30 | Data movement and gates |
| `diagrams/state-machine.mmd` | 48 | 16-state run FSM |
| `diagrams/sequence-research-run.mmd` | 55 | End-to-end run sequence |
| `diagrams/data-model.mmd` | 124 | ER diagram, 17 tables |
| `diagrams/deployment-topology.mmd` | 35 | Compose networks and egress |

All Mermaid (`flowchart`, `stateDiagram-v2`, `sequenceDiagram`, `erDiagram`). Render with any Mermaid 10+ viewer.

## Logs, diagnostics, screenshots

| File | Lines | Contents |
| --- | --- | --- |
| `sanitized-logs/typecheck.log` | 2 | `tsc --noEmit`, exit 0 |
| `sanitized-logs/lint.log` | 2 | `eslint`, exit 0 |
| `sanitized-logs/test.log` | 71 | 11 files, 47 tests, 4.17 s |
| `sanitized-logs/build.log` | 36 | 16 routes, Turbopack |
| `diagnostics/environment-and-gates.md` | 55 | Node/npm/Docker versions, gate table |
| `screenshots/README.md` | 24 | Why no screenshots: BLOCKED |

Logs are path-sanitised: absolute home and repository paths replaced with `<home>` and `<repo>`. No environment values, tokens, or secrets appear in any artifact.

## Totals

| Category | Files |
| --- | --- |
| Reports | 46 (00–45) |
| JSON | 10 |
| Diagrams | 7 |
| Logs | 4 |
| Diagnostics | 1 |
| Screenshots | 1 note |
| Metadata | 1 (`.timestamp`) |
| **Total** | **70** |

## Reproducing

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

Every non-blocked claim in this bundle can be re-derived from source plus those four commands. Claims that need a running stack are labelled `BLOCKED` and listed in `json/diagnostics.json`.
