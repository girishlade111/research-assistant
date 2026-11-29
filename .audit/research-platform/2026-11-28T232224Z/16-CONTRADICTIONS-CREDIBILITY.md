# 16 — Contradictions & Source Credibility

## Contradiction detection (`verify/contradictions.ts`, 152 lines)

### Method

After verification, claims are compared pairwise within a run:

1. Group claims by normalized subject/entity overlap.
2. For groups with ≥2 claims, compare polarity and numeric values.
3. Flag pairs where the assertions are mutually exclusive.
4. Record a `contradictions` row with both claim ids, evidence ids, and a reason.

`VERIFIED_STATIC`.

### What counts as a contradiction

| Pattern | Detected |
| --- | --- |
| Same metric, different value (with units) | Yes |
| Affirm vs negate on the same predicate | Partially (polarity heuristics) |
| Different time periods | Not flagged (correctly — not a contradiction) |
| Different populations/scope | Not flagged |
| Qualitative disagreement ("strong" vs "weak") | Not reliably |

`VERIFIED_STATIC` / `INFERRED`.

### Reporting

Contradictions surface in the report as a dedicated section, with both sides cited. The writer is instructed not to silently pick a winner. `VERIFIED_STATIC`.

### Limitation

Contradiction detection does **not** change per-claim verification status. A claim can be `supported` while a contradicting claim is also `supported`. This is honest — both are supported by their sources — but a reader skimming claim statuses may over-trust.

## Source credibility (`verify/source-credibility.ts`, 94 lines)

### Model

**Categorical**, not a numeric score. Each source gets a category with an explicit rationale:

| Category | Typical signals |
| --- | --- |
| `primary` | government, standards body, original dataset, official docs |
| `institutional` | university, established research org, major newsroom |
| `secondary` | reputable reporting that cites primaries |
| `community` | forums, Q&A, personal blogs |
| `unknown` | insufficient signal |

`VERIFIED_STATIC`.

### Signals used

- domain class (`.gov`, `.edu`, known institutional domains)
- presence of citations/references in the page
- authorship metadata
- repository/docs detection (GitHub, MDN, official docs hosts)
- academic identifiers (DOI)

`VERIFIED_STATIC`.

### Why categorical beats numeric

A 0–100 credibility score invites false precision and invites the model to average incomparable things. A category plus rationale is defensible in an audit and honest about uncertainty. This is a mature design choice.

### Limitations

1. **Domain class is a proxy, not a judgment.** A `.gov` page can be outdated; a blog can be authoritative.
2. **No per-page factuality.** Credibility is about the source, not the specific claim.
3. **No adversarial domain list.** Known misinformation domains are not denylisted (arguably correct — denylists rot).
4. **No author verification.**
5. **Category is not used to weight claims** in synthesis beyond presentation. A claim from a `community` source and one from `primary` are both "supported".

## Interaction with coverage

Coverage requires a verified claim, not a high-credibility claim. A run can reach `COMPLETED` on community sources alone if the quotes are accurate. `VERIFIED_STATIC`.

**Recommendation**: add a soft gate — if no `primary` or `institutional` source supports a sub-question, mark the answer as `low_authority` in the report even when coverage is met.

## Test coverage

Covered indirectly by `tests/verification-and-worker.test.ts`. No dedicated contradiction suite. **Gap**: numeric contradiction and polarity cases are the highest-value missing tests.
