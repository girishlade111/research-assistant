import type { ExternalRerankerAdapter, KnowledgeSearchHit } from "../../core/knowledge";

let externalReranker: ExternalRerankerAdapter | null = null;

export function registerExternalReranker(adapter: ExternalRerankerAdapter | null): void {
  externalReranker = adapter;
}

function tokenizeQuery(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9_\s-]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 16);
}

function jaccardSimilarity(aTokens: Set<string>, bTokens: Set<string>): number {
  if (aTokens.size === 0 || bTokens.size === 0) return 0;
  let intersect = 0;
  for (const t of aTokens) {
    if (bTokens.has(t)) intersect += 1;
  }
  return intersect / (aTokens.size + bTokens.size - intersect);
}

/**
 * Deterministic relevance reranking + diversity & duplicate passage suppression.
 * NOTE: Reranking scores measure query relevance only — they never establish factual truth.
 */
export async function rerankRetrievalCandidates(params: {
  query: string;
  hits: KnowledgeSearchHit[];
  topK: number;
  diversifyByDocument?: boolean;
  maxChunksPerDocument?: number;
  mode?: "deterministic" | "none" | "external_optional";
  signal?: AbortSignal;
}): Promise<KnowledgeSearchHit[]> {
  if (params.hits.length === 0) return [];
  const mode = params.mode ?? "deterministic";
  const topK = Math.max(1, Math.min(30, params.topK));
  const maxPerDoc = Math.max(1, params.maxChunksPerDocument ?? 3);

  let scored = params.hits.map((h) => ({ ...h }));

  if (mode === "external_optional" && externalReranker) {
    const ext = await externalReranker.rerank({
      query: params.query,
      passages: scored.map((h) => ({ id: h.chunk.id, text: h.chunk.originalText.slice(0, 2000) })),
      topK,
      signal: params.signal,
    });
    const extScoreMap = new Map(ext.map((e) => [e.id, e.score]));
    scored = scored
      .map((h) => ({
        ...h,
        rerankScore: extScoreMap.get(h.chunk.id) ?? h.score,
      }))
      .sort((a, b) => (b.rerankScore ?? 0) - (a.rerankScore ?? 0));
  } else if (mode === "deterministic") {
    const terms = tokenizeQuery(params.query);
    const phraseLower = params.query.trim().toLowerCase();

    scored = scored
      .map((h) => {
        const textLower = h.chunk.normalizedText || h.chunk.originalText.toLowerCase();
        const titleLower = (h.document.title || "").toLowerCase();
        const sectionLower = (h.chunk.sectionPath || "").toLowerCase();

        let matchedTerms = 0;
        let titleHits = 0;
        for (const term of terms) {
          if (textLower.includes(term)) matchedTerms += 1;
          if (titleLower.includes(term) || sectionLower.includes(term)) titleHits += 1;
        }
        const termCoverage = terms.length > 0 ? matchedTerms / terms.length : 0;
        const titleBoost = terms.length > 0 ? (titleHits / terms.length) * 0.22 : 0;
        const exactPhraseBoost = phraseLower.length >= 4 && textLower.includes(phraseLower) ? 0.25 : 0;
        const baseNorm = Math.min(1, Math.max(0, h.score));

        const rerankScore = Number(
          (baseNorm * 0.5 + termCoverage * 0.35 + titleBoost + exactPhraseBoost).toFixed(4)
        );
        return {
          ...h,
          rerankScore,
        };
      })
      .sort((a, b) => (b.rerankScore ?? b.score) - (a.rerankScore ?? a.score));
  } else {
    scored.sort((a, b) => b.score - a.score);
  }

  // Deduplicate near-identical chunk hashes & enforce document diversity
  const selected: KnowledgeSearchHit[] = [];
  const seenHashes = new Set<string>();
  const selectedTokenSets: Array<Set<string>> = [];
  const countPerDoc = new Map<string, number>();

  for (const hit of scored) {
    if (seenHashes.has(hit.chunk.contentHash)) continue;

    if (params.diversifyByDocument !== false) {
      const currentDocCount = countPerDoc.get(hit.chunk.documentId) ?? 0;
      if (currentDocCount >= maxPerDoc) continue;
    }

    const tokSet = new Set(
      (hit.chunk.normalizedText || "")
        .split(/\s+/)
        .filter((w) => w.length >= 3)
        .slice(0, 80)
    );
    const tooSimilar = selectedTokenSets.some((prev) => jaccardSimilarity(prev, tokSet) > 0.85);
    if (tooSimilar) continue;

    seenHashes.add(hit.chunk.contentHash);
    selectedTokenSets.push(tokSet);
    countPerDoc.set(hit.chunk.documentId, (countPerDoc.get(hit.chunk.documentId) ?? 0) + 1);
    selected.push(hit);
    if (selected.length >= topK) break;
  }

  return selected;
}
