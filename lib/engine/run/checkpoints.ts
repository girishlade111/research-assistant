import type {
  ContradictionRecord,
  CrawledDocument,
  Evidence,
  PlannedSearchQuery,
  ResearchCheckpointRecord,
  ResearchClaim,
  ResearchIntent,
  ResearchPlan,
  ResearchSearchResult,
  ResearchState,
  SemanticVerificationResult,
  SourceCredibility,
} from "../types";
import type { ResearchRepository } from "./store";

export interface ResearchCheckpointData {
  round: number;
  intent?: ResearchIntent;
  plan?: ResearchPlan;
  executedQueries: PlannedSearchQuery[];
  discoveredResults: ResearchSearchResult[];
  crawledDocuments: CrawledDocument[];
  evidence: Evidence[];
  claims: ResearchClaim[];
  credibilities: SourceCredibility[];
  verifications: SemanticVerificationResult[];
  contradictions: ContradictionRecord[];
  isDegradedSearch: boolean;
  searchProvider: string;
  limitations: string[];
}

export type ParsedCheckpointResult =
  | { status: "none" }
  | { status: "valid"; state: ResearchState; data: ResearchCheckpointData }
  | { status: "corrupt"; error: string };

function isValidCheckpointPayload(raw: unknown): raw is ResearchCheckpointData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.round !== "number" || !Number.isFinite(obj.round) || obj.round < 0) {
    return false;
  }
  const requiredArrays = [
    "executedQueries",
    "discoveredResults",
    "crawledDocuments",
    "evidence",
    "claims",
    "credibilities",
    "verifications",
    "contradictions",
    "limitations",
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(obj[key])) return false;
  }
  return true;
}

export function saveRunCheckpoint(
  repo: ResearchRepository,
  researchId: string,
  state: ResearchState,
  data: ResearchCheckpointData
): void {
  const record: ResearchCheckpointRecord = {
    researchId,
    state,
    round: data.round,
    payloadJson: JSON.stringify(data),
    updatedAt: new Date().toISOString(),
  };
  repo.saveCheckpoint(record);
}

export function parseRunCheckpoint(
  repo: ResearchRepository,
  researchId: string
): ParsedCheckpointResult {
  const record = repo.getCheckpoint(researchId);
  if (!record) return { status: "none" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(record.payloadJson);
  } catch (err) {
    return {
      status: "corrupt",
      error: `Malformed checkpoint JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isValidCheckpointPayload(parsed)) {
    return {
      status: "corrupt",
      error: "Checkpoint payload failed structural validation",
    };
  }
  return { status: "valid", state: record.state, data: parsed };
}

export function loadRunCheckpoint(
  repo: ResearchRepository,
  researchId: string
): { state: ResearchState; data: ResearchCheckpointData } | null {
  const parsed = parseRunCheckpoint(repo, researchId);
  if (parsed.status !== "valid") return null;
  return { state: parsed.state, data: parsed.data };
}
