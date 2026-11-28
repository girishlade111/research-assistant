# ResAgent Modes & Workflows

ResAgent separates **WorkflowMode** (interaction pattern) from **SearchMode** (research depth and budget).

## Workflow Modes (`WorkflowMode`)
1. **`chat`**:
   - Simple greetings and corpus-only chats execute a fast direct LLM completion (`lib/engine/agent.ts`).
   - Web-enabled non-trivial queries execute the persistent Deep Research pipeline.
2. **`planning`**:
   - Collaborative planning chat (`lib/engine/planning-workflow.ts`) refines scope with the user.
   - `detectPlanningTransition` switches into `research` mode when the user confirms (`start`, `proceed`, `go ahead`).
3. **`research`**:
   - Runs the full deterministic 16-state Deep Research orchestrator (`lib/engine/orchestrator.ts`) with SQLite persistence, checkpoints, SearXNG search, Crawl4AI extraction, 3-layer verification, contradiction detection, and citation validation.

## Research Depth Modes (`SearchMode`)
| Mode | Questions | Search Queries | Crawl Success / Attempts | Rounds | Model Calls | Duration Cap |
| --- | --- | --- | --- | --- | --- | --- |
| `corpus` | 2 | 0 | 0 / 0 | 1 | 4 | 120s |
| `deep` | 4 | 8 | 12 / 18 | 2 | 12 | 180s |
| `pro` | 8 | 20 | 30 / 45 | 3 | 25 | 420s |

All modes honor `webSearchEnabled=false` and `RESEARCH_ENABLE_WEB=false`.
