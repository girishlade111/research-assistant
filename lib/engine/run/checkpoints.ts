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

export function loadRunCheckpoint(
  repo: ResearchRepository,
  researchId: string
): { state: ResearchState; data: ResearchCheckpointData } | null {
  const record = repo.getCheckpoint(researchId);
  if (!record) return null;
  try {
    const data = JSON.parse(record.payloadJson) as ResearchCheckpointData;
    return { state: record.state, data };
  } catch {
    return null;
  }
}
