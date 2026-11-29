# 11 — Research Planning

## Stages covered

`research/intent.ts` (222) → `research/planner.ts` (286) → `research/query-generator.ts` (138) → `research/coverage.ts` (225).

## Intent classification

Produces a `ResearchIntent` describing:

| Field | Purpose |
| --- | --- |
| `researchKind` | `academic`, `scientific`, `technical`, `comparative`, `news`, `general` |
| complexity / breadth | drives question count within mode budget |
| recency need | whether fresh sources are required |
| entities | subject terms reused in query generation |

Method: deterministic heuristic classifier first (keyword/pattern signals), with optional low-cost AI enrichment. The heuristic path means the pipeline still works with zero provider availability. `VERIFIED_STATIC`.

**Consequence**: `researchKind` feeds crawl target preference in `source-selector.ts`:

- academic/scientific → `academic`, `official_docs`, `government`
- technical/comparative → `official_docs`, `repository`, `academic`
- default → `official_docs`, `government`, `academic`, `news`

`VERIFIED_STATIC`.

## Planner

Produces a Zod-validated plan of sub-questions. Constraints:

- Question count bounded by mode (`corpus` 2, `deep` 4, `pro` 8).
- Each question must be answerable from web evidence (no pure-opinion prompts).
- Deterministic fallback template if the model call fails or returns invalid JSON.

`VERIFIED_STATIC`. Validation is structural (schema), not semantic — a well-formed but weak question passes.

## Query generation

Per sub-question, generates search queries with:

- entity + intent terms
- optional site/domain hints for official docs
- academic query variant when `researchKind` is academic/scientific
- dedupe against already-issued queries

Bounded by `maxSearchQueries`. `VERIFIED_STATIC`.

## Coverage model

`research/coverage.ts` decides whether another round is justified.

Inputs: sub-questions, claims linked to evidence, source independence, verification status, rounds used, budget remaining.

Outputs: `covered | gap` plus which questions lack support.

**Properties**:

- Deterministic. No model call.
- Requires a question to have at least one *verified* claim backed by evidence, not merely a retrieved page.
- Refuses another round when budget or `maxRounds` is exhausted, even if gaps remain — the run then degrades to `PARTIAL`.

`VERIFIED_STATIC`.

## Strengths

1. **Deterministic fallbacks at every step.** Planning degrades gracefully, never hard-fails on a model error.
2. **Bounded by construction.** Question count, query count, and rounds are all capped by mode.
3. **Coverage is evidence-based, not page-based.** A crawled page that yields no verifiable claim does not count as coverage.
4. **Intent influences crawl targeting**, so academic queries do not waste budget on news sites.

## Weaknesses

1. **Semantic quality of questions is unmeasured.** No eval set, no rubric, no regression baseline.
2. **Coverage is arithmetic.** It cannot detect a confidently wrong answer that passed structural verification.
3. **No query reformulation on empty results.** If a query returns zero usable results, the next round issues different queries from the plan, not a reformulation of the failed one.
4. **No entity disambiguation.** Ambiguous subjects ("Mercury") are not resolved before searching.
5. **No date-awareness enforcement at query level.** Recency need is inferred but not always encoded as a time-bounded query.

## Failure behavior

| Failure | Result |
| --- | --- |
| Intent model call fails | heuristic intent used |
| Planner model returns invalid JSON | deterministic template plan |
| Query generation fails | template queries from intent + entities |
| Zero questions produced | run transitions to `SYNTHESIZING` with no evidence → `FAILED` |

`VERIFIED_STATIC` / `INFERRED` for the last row.

## Recommended improvements

1. Add a 20-query golden set with expected sub-question coverage; run in CI as a deterministic test (no LLM).
2. Add entity disambiguation as an explicit planning output.
3. Add query reformulation when a query yields zero results.
4. Record plan quality signals (question count, entity count, query diversity) in `research_events` for later analysis.
