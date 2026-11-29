# 25 — Agent Fleet Reality

## Claim

`SKILLS.md` and `docs/wiki/Agent-Fleet.md` describe a **7-agent specialized fleet**:

| # | Documented agent | Documented primary |
| --- | --- | --- |
| 1 | Query Intelligence | `kimi-k2-thinking` |
| 2 | Model Selector | heuristic |
| 3 | Web Search | `dracarys-70b` |
| 4 | Strategic Analysis | `nemotron-3-super` |
| 5 | Fact-Check | `mistral-large-3` |
| 6 | Code Generation | `qwen3-coder-480b` |
| 7 | Summarization / Report | `minimax-m2.7` |

## Reality

There are **no agents**. There are **stages** in a deterministic state machine, and some stages call a model with a role-specific prompt.

| Documented "agent" | Actual implementation |
| --- | --- |
| Query Intelligence | `research/intent.ts` + `research/planner.ts` + `research/query-generator.ts` — deterministic heuristics with optional model assist |
| Model Selector | `config.ts::resolveStageModelChain` — pure function, no model |
| Web Search | `search-router.ts` — SearXNG/Crossref/OpenAlex, **no model involved** |
| Strategic Analysis | no such stage exists |
| Fact-Check | `verify/*` — layers 1 and 2 are deterministic; layer 3 is a bounded model call |
| Code Generation | **no such stage exists** |
| Summarization | `report/writer.ts` — one synthesis call |

`VERIFIED_STATIC`.

### Model name drift

The documented primaries partially exist in `config.ts` (`kimi-k2-thinking`, `dracarys-llama-3.1-70b-instruct`, `nemotron-3-super`, `mistral-large-3`, `qwen3-coder-480b`, `minimax-m2.7`), but the **routing does not match**. `resolveStageModelChain` prefers free OpenRouter models for lightweight stages and `llama-3.3-70b-instruct:free` for planning, regardless of the documented mapping.

`VERIFIED_STATIC`.

## Why the distinction matters

| Property | Real agents | This system |
| --- | --- | --- |
| Chooses its own next action | Yes | No — transitions are declared |
| Selects tools dynamically | Yes | No — stage calls fixed modules |
| Communicates with peers | Yes | No — no inter-agent channel |
| Unbounded behavior possible | Yes | No — every loop is capped |
| Auditable path | Hard | Trivial — the state machine is the audit log |
| Failure isolation | Varies | Strong — one stage failing degrades, not cascades |

The system's actual properties are **better** for a research product than autonomous agents. The problem is purely naming.

## The one real multi-model behavior

`resolveStageModelChain` routes by stage cost/class and falls back across providers on 429/402. That is **cost-aware model routing**, a legitimate and useful feature. It is not an agent fleet.

## Recommendation

1. Delete the agent-fleet framing from user-facing docs.
2. Replace it with a stage table generated from `config.ts` and `orchestrator.ts`.
3. If "agent" language is retained internally, define it explicitly as "a role-scoped prompt within a fixed stage".
4. Keep the routing behavior — describe it as cost-aware model selection, which is accurate and still impressive.

## Suggested accurate one-liner

> "A deterministic 16-state research pipeline with cost-aware model routing, deterministic verification layers, and a bounded LLM synthesis stage."

That sentence is defensible under audit. The current docs are not.
