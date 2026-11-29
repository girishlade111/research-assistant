# ResAgent Pipeline & Stage Capabilities

> **Scope Notice:** This document describes the **currently implemented** deterministic pipeline stages and stage-level model selection in ResAgent. Earlier drafts referenced a "7-agent fleet" and coding/plugin sub-agents; those concepts are preserved strictly as **Planned / Roadmap** items below and are **not** implemented in the current codebase.

---

## Implemented Architecture (`IMPLEMENTED`)

ResAgent executes a **deterministic 16-state research orchestrator** (`lib/engine/orchestrator.ts`) rather than an autonomous multi-agent fleet:

```
QUEUED -> VALIDATING -> UNDERSTANDING -> PLANNING -> SEARCHING -> COLLECTING
  -> EXTRACTING -> VERIFYING -> REFLECTING -> SYNTHESIZING -> VALIDATING_REPORT
  -> COMPLETED | PARTIAL | FAILED | CANCELLED
```

### Stage-Level Model Selection (`lib/engine/config.ts`)

| Pipeline Stage | Purpose | Default Selection Behavior | Source File |
| :--- | :--- | :--- | :--- |
| `intent` | Intent classification & query framing | Deterministic classifier + optional low-cost model enrichment | `lib/engine/research/intent.ts` |
| `planning` | Sub-question & search query decomposition | Structured JSON call + deterministic fallback plan | `lib/engine/research/planner.ts` |
| `query_generation` | Initial & follow-up query construction | Deterministic query builder + reflection proposals | `lib/engine/research/query-generator.ts` |
| `extraction` | Passage chunking & verbatim quote extraction | Batched structured extraction + deterministic fallback | `lib/engine/extract/evidence.ts` |
| `verification` | Layer 1/2 quote/number checks + Layer 3 semantic support | Deterministic containment + bounded AI semantic check | `lib/engine/verify/citations.ts`, `semantic-support.ts` |
| `reflection` | Coverage gap analysis & stopping rules | Deterministic coverage evaluation + bounded AI follow-up | `lib/engine/research/coverage.ts` |
| `synthesis` | Grounded report generation + programmatic bibliography | Grounded LLM writer + deterministic partial fallback | `lib/engine/report/writer.ts` |

---

## Workflow Modes (`WorkflowMode`)

| Mode | Behavior | Source |
| :--- | :--- | :--- |
| `chat` | Fast conversational completion with optional lightweight snippet search (never triggers Crawl4AI Deep Research) | `lib/engine/agent.ts` |
| `planning` | Collaborative scope refinement; transitions to `research` on explicit confirmation | `lib/engine/planning-workflow.ts` |
| `research` | Persistent SQLite-backed 16-state Deep Research orchestrator with 3-layer verification and fail-closed quality gate | `lib/engine/orchestrator.ts` |

---

## Research Depth Modes (`SearchMode`)

| Mode | Max Sub-Questions | Max Queries | Max Crawls (Success / Attempts) | Max Rounds | Max Model Calls | Time Cap |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `corpus` | 2 | 0 | 0 / 0 | 1 | 4 | 120s |
| `deep` | 4 | 8 | 12 / 18 | 2 | 12 | 180s |
| `pro` | 8 | 20 | 30 / 45 | 3 | 25 | 420s |

---

## Planned / Roadmap Capabilities (`NOT IMPLEMENTED`)

The following capabilities are future platform roadmap items and are **not** present in the current codebase:
- Autonomous multi-agent swarm or user-defined custom agents
- User-installable skills or plugin marketplace
- External OAuth connectors or workspace/project isolation
- Video/audio multimodal processing
