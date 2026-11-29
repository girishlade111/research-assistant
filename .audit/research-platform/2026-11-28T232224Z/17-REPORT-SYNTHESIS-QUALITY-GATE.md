# 17 — Report Synthesis & Quality Gate

## Writer (`report/writer.ts`, 254 lines)

### Inputs

- sub-questions from the plan
- verified claims, grouped by question
- evidence rows with locators
- contradictions
- source credibility categories
- budget snapshot

### Output

Markdown report with:

1. Title and scope
2. Direct answer / executive summary
3. Findings per sub-question, each with inline citations
4. Contradictions section (when present)
5. Limitations / confidence
6. Programmatic bibliography

`VERIFIED_STATIC`.

### Grounding rules

| Rule | Enforcement |
| --- | --- |
| Every factual sentence carries a citation | post-generation validation |
| Citations must resolve to stored evidence | L1 check |
| No citation → sentence removed or softened | writer post-processing |
| Bibliography built from surviving sources only | programmatic |
| Contradictions must be disclosed | prompt + section injection |
| No invented URLs | bibliography is generated, not model-written |

`VERIFIED_STATIC`.

### Deterministic fallback

If the synthesis model is unavailable, `writer.ts` assembles a report directly from verified claims: grouped by question, each claim with its citation, no prose embellishment. The result is dry but honest and passes the quality gate if coverage is complete.

`VERIFIED_STATIC`. This is a strong reliability property — provider outage degrades quality, not availability.

### Prompt construction

`prompts/research.ts` (111 lines) holds the synthesis system prompt. `context-builder.ts` (263) assembles claim/evidence context within the token budget, prioritizing:

1. claims covering unanswered questions
2. higher-credibility sources
3. claims with independent corroboration
4. recency

`VERIFIED_STATIC` / `INFERRED` for the exact ordering.

## Quality gate (`report/quality-gate.ts`, 131 lines)

### Verdicts

| Verdict | Conditions |
| --- | --- |
| `COMPLETED` | every sub-question covered **and** zero invalid citations **and** report non-empty |
| `PARTIAL` | any coverage gap, invalid citation, degraded stage, or budget stop — with a reason string |
| `FAILED` | no report content or no usable evidence |

`VERIFIED_STATIC`.

### Why this is the right shape

Most research tools report success whenever the model returned text. This gate refuses to call a degraded run complete. The `PARTIAL` reason is persisted and surfaced, so the user knows *why*.

### Partial reasons observed in code

- coverage gap on N questions
- invalid citations removed
- search degraded
- crawl success below threshold
- budget exhausted
- verification incomplete (L3 skipped)

`VERIFIED_STATIC`.

## Report persistence

Final report stored in `research_reports` with verdict, markdown, citation map, and metadata. Served by `GET /api/research/[id]/report`. `VERIFIED_STATIC`.

## Export paths

| Format | Implementation |
| --- | --- |
| Markdown | client blob download |
| JSON | client blob download of the result object |
| PDF | `lib/export-pdf.ts` (146) via jsPDF + autotable |
| PNG | `html-to-image` capture of the rendered report |

`VERIFIED_STATIC`.

PDF export builds a document from the structured result, not from a screenshot, so text remains selectable. `VERIFIED_STATIC`.

## Strengths

1. **Fail-closed quality gate.** No false "completed".
2. **Deterministic fallback report.** Availability survives provider outage.
3. **Programmatic bibliography.** Eliminates fabricated references.
4. **Contradictions are first-class output**, not buried.
5. **Partial reason is user-visible**, not just logged.

## Weaknesses

1. **No readability/length control.** Report length follows claim count, not user need.
2. **No audience/tone parameter.** Same output for an expert and a novice.
3. **No structured output mode.** Report is Markdown prose; a JSON schema (findings, confidence, citations) would enable downstream use.
4. **No claim-level confidence in the rendered report.** Verification status exists in the DB but is not shown per sentence.
5. **Quality gate measures traceability, not usefulness.** A fully cited report can still be unhelpful.
6. **No eval baseline.** No golden report set, no regression check on synthesis quality.

## Test coverage

`tests/engine.test.ts` (6) and `tests/citations.test.ts` (2) touch writer/gate behavior. No snapshot test of a full report. **Gap**: a deterministic fixture run asserting the exact gate verdict would prevent regressions.
