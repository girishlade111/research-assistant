# 24 — RAG / Vector / Embedding Assessment

## Verdict

**No RAG. No embeddings. No vector database.** The system is a *live-web retrieval and verification pipeline*, which is a different architecture with different failure modes.

`NOT_FOUND` — case-insensitive sweep across `lib, app, components, hooks, scripts, tests, docs, infrastructure, .github`:

| Term | Hits |
| --- | --- |
| `embedding` | 0 |
| `pgvector` | 0 |
| `qdrant` | 0 |
| `pinecone` | 0 |
| `weaviate` | 0 |
| `chroma` | 0 |
| `faiss` | 0 |
| `vector` (as a store) | 0 |
| `rag` (as a technique) | 0 |

## Why this is not a defect

Classic RAG solves: *given a fixed corpus, find relevant passages*. ResAgent solves: *given a question, find the current web, extract quotable evidence, and prove the quotes*. These are different problems.

| Concern | Classic RAG | ResAgent |
| --- | --- | --- |
| Corpus | pre-indexed, static | discovered per query, live |
| Retrieval | vector similarity | metasearch + heuristic ranking |
| Freshness | stale by construction | current |
| Grounding | chunk similarity | verbatim quote containment |
| Failure mode | irrelevant chunks | failed crawl / no evidence |
| Cost | embedding + vector query | search + crawl + LLM |

Adding embeddings to this system would not improve its core guarantee. It could improve *selection* within already-crawled documents at scale, but the current chunk counts are small enough that lexical overlap and LLM reading work.

## Where a vector index would actually help

| Opportunity | Value |
| --- | --- |
| Cross-run knowledge base ("what have we already researched") | High |
| Reusing crawled documents across queries | Medium |
| Semantic dedupe of near-identical sources | Medium |
| Retrieval over a user's uploaded document set | High if attachments grow |
| Claim similarity clustering for contradiction detection | Medium |

None of these are current requirements. They become relevant at the "research workspace" stage.

## Honest positioning

Marketing that implies RAG/embeddings/vector search is false. The correct claim is stronger and more defensible:

> "Live web retrieval with verbatim quote verification and programmatic citations — no pre-built index, no stale corpus."

That is a differentiator, not a gap.

## What the data model already enables

The `evidence` + `claims` + `claim_evidence` tables are a **structured knowledge base** in disguise. Every run already produces:

- atomic claims
- verbatim supporting quotes
- source metadata and credibility
- contradiction links

A future cross-run knowledge layer can be built on this without embeddings: SQL over claims/evidence by entity, date, and source class. Add embeddings later only if semantic recall becomes the bottleneck.

## Recommendations

1. Do not add a vector DB to satisfy a checklist. It would add infrastructure and a second source of truth for no current benefit.
2. If cross-run memory is built, start with SQL over the existing registry.
3. If attachments grow into a document workspace, add embeddings for *that* corpus only, with the existing verification stack unchanged.
4. Correct the docs: state explicitly that retrieval is live-web, not vector-based.
