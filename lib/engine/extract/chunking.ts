export interface DocumentPassage {
  id: string;
  sourceId: string;
  documentId: string;
  domain: string;
  title: string;
  contentHash: string;
  originKind: "web" | "uploaded_document" | "snippet_fallback";
  location?: string;
  text: string;
  relevanceScore: number;
}

/**
 * Splits markdown/text into heading-aware passages without exceeding maxChars.
 */
export function chunkDocumentIntoPassages(params: {
  sourceId: string;
  documentId: string;
  domain: string;
  title: string;
  contentHash: string;
  originKind: "web" | "uploaded_document" | "snippet_fallback";
  markdownOrText: string;
  maxCharsPerPassage?: number;
}): DocumentPassage[] {
  const maxChars = params.maxCharsPerPassage ?? 1800;
  const lines = params.markdownOrText.split(/\r?\n/);

  const passages: DocumentPassage[] = [];
  let currentHeading: string | undefined;
  let buffer = "";
  let idx = 0;

  const flush = () => {
    const trimmed = buffer.trim();
    if (trimmed.length < 40) {
      buffer = "";
      return;
    }
    idx += 1;
    passages.push({
      id: `${params.documentId}:p${idx}`,
      sourceId: params.sourceId,
      documentId: params.documentId,
      domain: params.domain,
      title: params.title,
      contentHash: params.contentHash,
      originKind: params.originKind,
      location: currentHeading ? `Section: ${currentHeading}` : undefined,
      text: trimmed,
      relevanceScore: 0,
    });
    buffer = "";
  };

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      if (buffer.trim().length > 200) flush();
      currentHeading = headingMatch[1].trim().slice(0, 100);
      continue;
    }

    if (buffer.length + line.length + 1 > maxChars) {
      flush();
      // If a single line is massive, slice cleanly
      if (line.length > maxChars) {
        for (let offset = 0; offset < line.length; offset += maxChars) {
          buffer = line.slice(offset, offset + maxChars);
          flush();
        }
        continue;
      }
    }
    buffer += (buffer ? "\n" : "") + line;
  }
  flush();

  return passages;
}

export function rankPassagesForQuestions(
  passages: DocumentPassage[],
  questions: string[],
  limit: number = 18
): DocumentPassage[] {
  const terms = Array.from(
    new Set(
      questions
        .join(" ")
        .toLowerCase()
        .replace(/[^a-z0-9\u0900-\u097f\s-]/gi, " ")
        .split(/\s+/)
        .filter((t) => t.length > 2)
    )
  );

  const scored = passages.map((p) => {
    const lower = `${p.title} ${p.location ?? ""} ${p.text}`.toLowerCase();
    let hits = 0;
    for (const term of terms) {
      if (lower.includes(term)) hits += 1;
    }
    const density = terms.length > 0 ? hits / terms.length : 0.2;
    const numberBonus = /\d+(\.\d+)?%?/.test(p.text) ? 0.08 : 0;
    const originBonus = p.originKind === "uploaded_document" ? 0.12 : 0;
    return {
      ...p,
      relevanceScore: Number((density + numberBonus + originBonus).toFixed(4)),
    };
  });

  scored.sort((a, b) => b.relevanceScore - a.relevanceScore);
  return scored.slice(0, limit);
}
