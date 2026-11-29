# 15 — Verification & Citations

## Three layers

| Layer | File | Question answered | Method |
| --- | --- | --- | --- |
| L1 — Structural | `verify/citations.ts` | Does the citation resolve to a stored evidence row? | deterministic lookup |
| L2 — Containment | `verify/citations.ts`, `verify/numerical.ts` | Is the quoted text actually present? Do numbers/units match? | substring + numeric comparison |
| L3 — Semantic support | `verify/semantic-support.ts` | Does the evidence actually support the claim? | bounded LLM judgment |

`VERIFIED_STATIC`.

## Layer 1 — Structural integrity

Checks per citation:

- evidence id exists in the run
- document id exists and belongs to the run
- source URL is well-formed
- citation is attached to a claim that exists

Failure → `invalid_citation`, citation stripped from the report.

`VERIFIED_STATIC`.

## Layer 2 — Containment

**Quote containment**: the cited quote must appear in the normalized document text. Exact match after whitespace normalization. No fuzzy matching — by design, because fuzzy matching is how fabricated quotes slip through.

**Numerical verification** (`verify/numerical.ts`, 100 lines):

- extracts numbers with units from claim and evidence
- normalizes common unit forms
- flags mismatches (e.g. claim says 42%, source says 24%)
- flags missing units and unit conflicts (ms vs s)

`VERIFIED_STATIC`.

This layer is the reason the pipeline can claim "no fabricated quotes". A model can still misread a real quote, but it cannot invent one.

## Layer 3 — Semantic support

`verify/semantic-support.ts` (123 lines):

- For each claim with valid L1/L2 evidence, asks a bounded model call whether the evidence supports the claim.
- Strict output contract (supported / partially / unsupported + reason).
- Bounded by budget; skipped when verification budget is exhausted.
- Failures are non-fatal: claim stays `unverified`, not `supported`.

`VERIFIED_STATIC`.

**Consequence**: L3 is the only layer that can be wrong in a model-dependent way. L1/L2 cannot.

## Citation validation in the report

`report/writer.ts` post-processes generated markdown:

1. Parse citation markers.
2. Resolve each to a stored claim/evidence pair.
3. Drop citations that fail L1.
4. Renumber surviving citations deterministically.
5. Build the bibliography programmatically from surviving sources — never from model output.

`VERIFIED_STATIC`.

This is the correct order. Generating the bibliography from the model is the most common way RAG systems hallucinate references.

## Quality gate coupling

`report/quality-gate.ts`:

| Condition | Verdict |
| --- | --- |
| All sub-questions covered **and** zero invalid citations | `COMPLETED` |
| Some coverage or some invalid citations | `PARTIAL` (+ reason) |
| No report content or no evidence | `FAILED` |

`VERIFIED_STATIC`.

## What verification does NOT do

| Not covered | Consequence |
| --- | --- |
| Source truthfulness | a confidently wrong source passes all three layers |
| Recency correctness | an outdated but accurate quote passes |
| Logical inference validity | a claim that over-generalizes from a true quote may pass L3 |
| Cross-claim consistency at L1/L2 | handled separately by `contradictions.ts` |
| Table/figure numbers | flattened text makes these fragile |
| Non-English quotes | containment works; L3 quality degrades |

This distinction matters. The system guarantees **traceability**, not **truth**. Any claim of "fact-checked" in marketing should be read as "citation-verified".

## Failure modes observed in design

| Mode | Behavior |
| --- | --- |
| Model cites an evidence id that does not exist | L1 rejects, citation dropped |
| Model paraphrases a quote as if verbatim | L2 containment fails, citation dropped |
| Model cites a real quote that does not support the claim | L3 should catch; if budget exhausted, claim stays unverified |
| Model invents a source | no evidence row → L1 rejects |
| Evidence row exists but document was deleted by retention | run already terminal; not reachable |

`VERIFIED_STATIC` / `INFERRED`.

## Strengths

1. **Deterministic layers run first and always.** The cheapest, strongest checks are not optional.
2. **No fuzzy quote matching.** Correct call.
3. **Programmatic bibliography.** Removes the highest-frequency hallucination class.
4. **Fail-closed citation handling.** Bad citations are removed, not repaired.
5. **Numeric unit checks.** Rare in research tools.

## Weaknesses

1. **L3 is unmeasured.** No labeled set of supported/unsupported claim-evidence pairs.
2. **Negation polarity is not checked** in L1/L2 (text match only).
3. **No entailment model** — L3 relies on a general LLM, which is inconsistent across providers.
4. **Contradiction detection is separate and not fed back into per-claim status.** A claim can be `supported` while its opposite is also `supported` by another source; the contradiction is reported but the claim status is unchanged.

## Test coverage

`tests/citations.test.ts` (2) and `tests/verification-and-worker.test.ts` (7). `VERIFIED_RUNTIME`. No adversarial suite (fabricated quotes, unit swaps, negation flips).
