# 14 — Evidence & Claim Registry

## Purpose

This layer converts prose into **auditable atoms**. Nothing downstream can cite a sentence that was not extracted here and stored with a locator.

## Objects

| Object | Table | Meaning |
| --- | --- | --- |
| Crawled document | `crawled_documents` | normalized text + metadata for one URL |
| Passage | in-memory → evidence rows | bounded chunk of a document |
| Evidence | `evidence` | verbatim quote + document + locator |
| Claim | `claims` | atomic assertion derived from one or more evidence rows |
| Claim↔Evidence | `claim_evidence` | many-to-many support links |
| Verification | `verification_results` | per-claim layer outcomes |

`VERIFIED_STATIC` (`extract/evidence.ts`, `extract/claims.ts`, `run/store.ts`).

## Evidence extraction (`extract/evidence.ts`, 319 lines)

Steps:

1. Split document text into passages via `chunking.ts`.
2. Identify quotable spans — declarative sentences with factual content, not headings, not navigation.
3. Preserve the **verbatim string**, character offsets, and page/section locator.
4. Attach source metadata: URL, domain, title, retrieval timestamp.
5. Deduplicate identical quotes within a document.

**Invariant**: the stored `quote` is a byte-exact substring of the normalized document. This is what makes layer-2 containment checks meaningful.

`VERIFIED_STATIC`.

## Claim extraction (`extract/claims.ts`, 173 lines)

Steps:

1. From evidence quotes, derive atomic claims (one assertion per claim).
2. Normalize surface form for dedupe (case, whitespace, punctuation).
3. Link claim → supporting evidence rows.
4. Track **source independence**: two claims supported by the same domain are not treated as independent corroboration.

`VERIFIED_STATIC`.

**Design note**: independence is domain-based. Two articles on the same site syndicating one wire story count as one source. That is the right default.

## Chunking (`extract/chunking.ts`, 107 lines)

- Sentence-boundary splits.
- Bounded size with overlap.
- Stable IDs derived from document + offset so a resumed run reproduces the same passages.

`VERIFIED_STATIC`.

## What is deterministic vs model-assisted

| Step | Method |
| --- | --- |
| Passage splitting | deterministic |
| Quote selection | deterministic heuristics |
| Claim atomization | deterministic + optional model assist |
| Claim dedupe | deterministic normalization |
| Independence | deterministic domain set |

`VERIFIED_STATIC`.

Keeping atomization mostly deterministic is what makes the registry reproducible. A model-assisted atomizer would introduce run-to-run drift in the audit trail.

## Storage shape

Evidence rows carry enough to reconstruct the citation without the original page:

- quote text
- document id → URL + title + domain
- locator (page or section)
- extraction timestamp

Claims carry:

- claim text
- normalized form
- status (supported / contested / unsupported)
- independence count

`VERIFIED_STATIC`.

## Strengths

1. **Verbatim quote invariant** — enables real containment checks instead of similarity scoring.
2. **Locators** — a reader can jump to the exact page/section.
3. **Independence tracking** — prevents the "five blogs, one press release" false confidence.
4. **Deterministic IDs** — resume-safe.

## Weaknesses

1. **Quote selection can miss the load-bearing sentence** if it is mid-paragraph and lacks a clean boundary. The claim then appears unsupported even though the page says it.
2. **No negation handling in atomization.** "X is not safe" can atomize to a claim about X and safety with the polarity lost.
3. **No unit normalization at extraction time.** Units are preserved verbatim; normalization happens later in `verify/numerical.ts`.
4. **No table extraction.** Tabular data becomes flattened text; numeric claims from tables are fragile.
5. **No cross-language support.** Extraction heuristics assume English sentence structure.

## Failure behavior

| Failure | Result |
| --- | --- |
| Document yields no quotes | document counted as crawled but contributes no evidence |
| Claim extraction fails for a doc | other docs continue; coverage reflects the loss |
| Duplicate quotes across docs | deduped per document, cross-document duplicates retained (different locators) |

`VERIFIED_STATIC`.

## Test coverage

Covered indirectly by `tests/citations.test.ts` (2) and `tests/verification-and-worker.test.ts` (7). No dedicated extraction unit suite. **Gap**: negation and table cases are untested.
