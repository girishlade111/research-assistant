# 41 — Documentation Audit

## Inventory

| File | Lines | Purpose | Accuracy |
| --- | --- | --- | --- |
| `README.md` | 70 | primary pitch + architecture | **mostly accurate**, some overreach |
| `PROJECT-CONTEXT.md` | 13 | implemented-vs-planned summary | **most accurate file in the repo** |
| `SKILLS.md` | 306 | "multi-agent research system" | **materially false** |
| `mcp-tools.md` | 106 | MCP server catalogue | **unrelated to this product** |
| `SECURITY.md` | 24 | security policy + controls | **accurate and specific** |
| `AGENTS.md` | 17 | agent rules for coding assistants | accurate |
| `CLAUDE.md` | 28 | same, Claude variant | accurate |
| `planning.md` | 0 | **empty file** | n/a |
| `docs/MODES_EXPLANATION.md` | 18 | mode descriptions | accurate |
| `docs/wiki/Agent-Fleet.md` | 162 | 7-agent fleet | **materially false** |
| `docs/wiki/API-Reference.md` | 20 | API summary | thin but not wrong |
| `docs/wiki/Architecture.md` | 12 | architecture stub | thin |
| `docs/wiki/Configuration.md` | 113 | env reference | **accurate, genuinely useful** |
| `docs/wiki/FAQ.md` | 106 | FAQ | mixed |
| `docs/wiki/Getting-Started.md` | 105 | setup | **accurate** |
| `docs/wiki/Home.md` | 11 | index | fine |
| `docs/wiki/Research-Modes.md` | 134 | mode behaviour | accurate |

`VERIFIED_STATIC` (line counts measured).

## The central finding — BUG-009

`SKILLS.md` opens with:

> "ResAgent uses a fleet of 7 specialized AI agents, each optimized for specific tasks. Agents run in parallel during the synthesis phase for maximum efficiency."

and then tabulates seven agents with names like **Query Intelligence**, **Web Search**, **Strategic Analysis**, **Fact-Check**, **Coding**, **Summary**, **Report**, each with a primary and fallback model.

**None of this exists.** The implemented system is a deterministic 16-state finite state machine (`lib/engine/orchestrator.ts`) that calls LLM providers at specific named stages. There is no agent abstraction, no per-agent prompt, no parallel agent execution, no "coding agent". `docs/wiki/Agent-Fleet.md` repeats and expands the claim.

Searched for the claimed agent identifiers across the codebase: no matches outside the two documents. `REPRODUCED_FAILURE` in the sense that the claim cannot be mapped to any code path.

### Why this matters more than a normal doc drift

The product's differentiator is **evidence-grounded, verifiable** research. A repository whose flagship document describes a seven-agent parallel fleet that does not exist undermines the one thing the tool sells. A technical evaluator who reads `SKILLS.md` first and the code second concludes the project is vaporware — even though the actual engine is genuinely good.

The fix is cheap and the payoff is large: delete the fleet framing, generate the stage table from `config.ts`, and let the real architecture speak. The real architecture is more impressive than the invented one.

## Documentation that is genuinely good

Worth stating plainly, because a doc audit that only lists faults is not useful:

| Document | Why it is good |
| --- | --- |
| `SECURITY.md` | Names the exact defenses, the exact functions, and the exact CIDR/metadata ranges blocked. It is specific enough to be verified — and it was, and it held up (29). |
| `docs/wiki/Configuration.md` | Real env reference with defaults and effects. |
| `PROJECT-CONTEXT.md` | Explicitly separates `IMPLEMENTED` / `NOT LIVE-VERIFIED` / `PLANNED` / `UNSUPPORTED`. This is the honesty standard the rest of the docs should meet. |
| `docs/wiki/Getting-Started.md` | Accurate setup path including the Compose sidecars. |

`VERIFIED_STATIC`.

## The `mcp-tools.md` problem

106 lines cataloguing third-party MCP servers (`@github/mcp-server`, `@modelcontextprotocol/server-postgres`, Brave Search, Puppeteer, MongoDB…). **ResAgent does not use MCP.** There is no MCP client, no MCP config, no tool-calling loop. The file reads like a generic AI-project template artifact.

**Effect**: it inflates the apparent capability surface and confuses an evaluator about what the app actually integrates with.

**Recommendation**: delete it, or move it to `docs/reference/` with a one-line header stating it is a general MCP reading list, not a ResAgent integration.

## `planning.md` is empty

A zero-byte tracked file. Either populate it or remove it. Empty files in a repo signal abandoned intent.

## Gaps — documentation that should exist and does not

| Missing document | Why it matters |
| --- | --- |
| `ROADMAP.md` | Aspirational content is scattered across `SKILLS.md` and the wiki instead of living where it belongs |
| Deployment constraints section | "single long-lived Node process, local SQLite, no serverless" is nowhere stated plainly — this is the #1 deployment footgun |
| Backup/restore runbook | no procedure exists (BUG-022) |
| Provider data-flow disclosure | no statement that prompts leave to NVIDIA/OpenRouter (BUG-038) |
| Migration procedure | no doc, because no migrations exist (BUG-005) |
| Operational runbook | what to do when a run is stuck, when the DB is locked, when providers 429 |
| `CONTRIBUTING.md` | absent |
| `LICENSE` | absent — **verify before any public release** |

`NOT_FOUND`.

## Accuracy table — claim vs reality

| Claim location | Claim | Reality | Verdict |
| --- | --- | --- | --- |
| `SKILLS.md`, `Agent-Fleet.md` | 7 parallel agents | 16-state FSM, sequential | **FALSE** |
| `SKILLS.md` | per-agent primary/fallback models | one model chain per stage | **FALSE** |
| `SKILLS.md` | "Coding Agent" for snippets | no such stage | **FALSE** |
| `README.md` | SSE with id + event replay, heartbeats, cooperative cancel | present and verified | TRUE |
| `README.md` | HMAC cookie auth, same-origin, rate limiting, Zod | present and verified | TRUE |
| `README.md` | SSRF defense + egress proxy | present and verified, strongest code in repo | TRUE |
| `README.md` | SQLite persistence | present (`node:sqlite`) | TRUE |
| `README.md` | academic augmentation arXiv/Crossref/OpenAlex | present | TRUE |
| `README.md` | "deterministic TypeScript research orchestrator" | present | TRUE |
| `SECURITY.md` | prompt-injection envelopes, markdown sanitisation | present | TRUE |
| `SECURITY.md` | per-IP sliding-window rate limit | present, **in-memory only** | TRUE with caveat |
| `PROJECT-CONTEXT.md` | PostgreSQL driver `PLANNED` | absent, correctly labelled | TRUE |
| `PROJECT-CONTEXT.md` | multi-user OAuth `PLANNED` | absent, correctly labelled | TRUE |
| `mcp-tools.md` | MCP servers extend ResAgent | no MCP integration exists | **MISLEADING** |

`VERIFIED_STATIC`.

## The honesty standard to adopt

`PROJECT-CONTEXT.md` already models it. Promote that pattern repo-wide:

```
IMPLEMENTED        — code exists, tests pass
LIVE-VERIFIED      — exercised end-to-end on a real host
PLANNED            — designed, not built
UNSUPPORTED        — explicitly out of scope, with the reason
```

Every capability claim in every doc gets one of those four labels. A claim without a label is a bug.

## Recommendations, ranked

1. **Delete the 7-agent fleet** from `SKILLS.md` and `docs/wiki/Agent-Fleet.md`. Replace with the stage table generated from `config.ts`. (BUG-009)
2. **Delete or relocate `mcp-tools.md`.**
3. **Add a deployment-constraints section** to `README.md`, verbatim: single long-lived Node process, local SQLite, no serverless, no horizontal scale, Docker Compose for the sidecars.
4. **Add `ROADMAP.md`** and move all aspirational content there.
5. **Remove or fill `planning.md`.**
6. **Add `CONTRIBUTING.md`, `LICENSE`, and a backup/restore runbook.**
7. **Add the provider data-flow disclosure** to `README.md` and the UI.
8. **Label every capability claim** with the four-tier scheme above.

## Verdict

The documentation is **bimodal**: `SECURITY.md`, `Configuration.md`, and `PROJECT-CONTEXT.md` are precise enough to audit against and survived audit. `SKILLS.md` and `Agent-Fleet.md` describe a product that does not exist.

The gap is not effort — it is that the aspirational docs were written from a template rather than from the code. One afternoon of rewriting converts the worst documentation in the repo into the strongest argument for it.
