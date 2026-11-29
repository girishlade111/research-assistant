# 12. Research Plan Mode Verification

- **Actual Behavior (`lib/engine/planning-workflow.ts`)**: Planning mode is an interactive conversational planner (`runPlanningChat`), NOT a separate persistent DB plan-tree before confirmation. When user replies affirmatively ("go ahead", "start", etc. detected via `detectPlanningTransition`), `runSingleAgent` automatically switches `workflowMode` to `"research"` (`workflow_mode` SSE event) and starts the deep research orchestrator, which generates its structured `ResearchPlan` (`research_plans` + `research_questions`).
- **Verification Status**: `PASS_MOCKED` (`tests/diagnostics-and-planning.test.ts` tests deterministic stay vs `begin_research` heuristic handoffs cleanly; live LLM transition classifier is `NOT_TESTED`).
- **Follow-up**: Visual pre-execution plan editor before committing orchestrator runs remains for Phase 1.
