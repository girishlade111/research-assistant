import type {
  CrawledDocument,
  Evidence,
  ResearchSearchResult,
  SourceCategory,
  SourceCredibility,
} from "../types";
import { classifySourceCategory } from "../search/ranking";

/**
 * Assesses source credibility using transparent, explainable categories.
 * Avoids arbitrary percentage scores and keeps unknown metadata unknown.
 */
export function assessSourceCredibility(params: {
  source: ResearchSearchResult;
  document?: CrawledDocument;
  evidenceForSource: Evidence[];
  seenContentHashes: Map<string, string>; // contentHash -> first sourceId
  isContradicted?: boolean;
}): SourceCredibility {
  const { source, document, evidenceForSource, seenContentHashes, isContradicted } = params;
  const sourceType: SourceCategory =
    source.sourceCategory ?? classifySourceCategory(source.url, source.domain);

  const reasons: string[] = [];
  const hasAuthor = Boolean(document?.author);
  const hasPublicationDate = Boolean(document?.publishedAt || source.publishedAt);
  const crawlSucceeded = document?.status === "success";
  const verifiedQuoteCount = evidenceForSource.filter((e) => e.quoteVerified).length;

  let primarySourceProximity: SourceCredibility["primarySourceProximity"] = "unknown";
  if (
    sourceType === "official_docs" ||
    sourceType === "government" ||
    sourceType === "academic" ||
    sourceType === "repository"
  ) {
    primarySourceProximity = "primary";
    reasons.push(`Primary or authoritative domain category (${sourceType})`);
  } else if (sourceType === "news" || sourceType === "general") {
    primarySourceProximity = "secondary";
    reasons.push(`Secondary web source (${sourceType})`);
  } else if (sourceType === "reference") {
    primarySourceProximity = "tertiary";
    reasons.push("Reference aggregator source");
  }

  if (hasAuthor) reasons.push(`Named author: ${document!.author}`);
  if (hasPublicationDate) {
    reasons.push(`Publication date recorded: ${document?.publishedAt || source.publishedAt}`);
  } else {
    reasons.push("Publication date unknown");
  }

  let isDuplicateOfSourceId: string | undefined;
  let independentGroupId = source.id;
  if (document?.contentHash) {
    const firstOwner = seenContentHashes.get(document.contentHash);
    if (firstOwner && firstOwner !== source.id) {
      isDuplicateOfSourceId = firstOwner;
      independentGroupId = firstOwner;
      reasons.push("Content hash matches an earlier retrieved source (not independent corroboration)");
    } else {
      seenContentHashes.set(document.contentHash, source.id);
    }
  }

  let category: SourceCredibility["category"];
  if (isContradicted) {
    category = "contradictory";
    reasons.push("Contains claims conflicting with other retrieved evidence");
  } else if (!crawlSucceeded || verifiedQuoteCount === 0) {
    category = "unverified";
    reasons.push(
      crawlSucceeded
        ? "No verified verbatim quotes extracted"
        : `Full page retrieval did not succeed (${document?.status ?? "not crawled"})`
    );
  } else if (primarySourceProximity === "primary" && verifiedQuoteCount >= 1) {
    category = "strong_supporting";
    reasons.push(`Verified ${verifiedQuoteCount} verbatim quote(s) from retrieved full content`);
  } else if (verifiedQuoteCount >= 1 && !isDuplicateOfSourceId) {
    category = "useful_secondary";
    reasons.push(`Verified ${verifiedQuoteCount} verbatim quote(s)`);
  } else {
    category = "limited_supporting";
    reasons.push("Duplicate or limited evidence depth");
  }

  return {
    sourceId: source.id,
    category,
    reasons,
    sourceType,
    primarySourceProximity,
    hasAuthor,
    hasPublicationDate,
    independentGroupId,
    isDuplicateOfSourceId,
  };
}
