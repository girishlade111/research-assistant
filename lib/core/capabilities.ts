import type {
  CapabilityDefinition,
  CapabilityId,
  CapabilityRegistrySnapshot,
} from "./contracts";

export interface CapabilityProbeInputs {
  databaseReady: boolean;
  recoveryOk: boolean;
  anyProviderConfigured: boolean;
  byokEncryptionConfigured?: boolean;
  searxngReady: boolean;
  crawl4aiReady: boolean;
  egressProxyReady: boolean;
  crawlRequireEgressProxy: boolean;
}

const PLANNED_FEATURES: Array<{
  id: CapabilityId;
  name: string;
  phase: number;
  dependencies: string[];
}> = [
  { id: "knowledge_bases", name: "Knowledge Bases", phase: 5, dependencies: ["projects", "file_processing", "database"] },
  { id: "agents", name: "Custom Agents", phase: 6, dependencies: ["normal_chat", "projects", "settings"] },
  { id: "skills", name: "Skills Runtime", phase: 6, dependencies: ["agents"] },
  { id: "plugins", name: "Plugins", phase: 7, dependencies: ["tools", "auth"] },
  { id: "connectors", name: "External Connectors", phase: 7, dependencies: ["plugins", "projects", "auth"] },
  { id: "automations", name: "Research Automations", phase: 8, dependencies: ["deep_research", "projects", "jobs"] },
];

export function buildCapabilityRegistry(
  inputs: CapabilityProbeInputs
): CapabilityRegistrySnapshot {
  const coreDbReady = inputs.databaseReady && inputs.recoveryOk;
  const egressSatisfied = !inputs.crawlRequireEgressProxy || inputs.egressProxyReady;
  const infraMissing = !inputs.searxngReady || !inputs.crawl4aiReady || !egressSatisfied;

  const capabilities: Record<CapabilityId, CapabilityDefinition> = {
    normal_chat: {
      id: "normal_chat",
      name: "Normal Chat",
      phase: 1,
      category: "core",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.anyProviderConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["database", "ai_provider"],
      ...(inputs.anyProviderConfigured
        ? {}
        : { reason: "Configure at least one AI provider or environment API key" }),
    },
    research_planning: {
      id: "research_planning",
      name: "Research Planning & Task DAG",
      phase: 3,
      category: "research",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.anyProviderConfigured
          ? "AVAILABLE"
          : "AVAILABLE",
      dependencies: ["database"],
      ...(inputs.anyProviderConfigured
        ? {}
        : {
            reason:
              "Deterministic structured intake, clarifying prompts, and editable task DAGs available locally; AI enrichment requires a provider key",
          }),
    },
    web_search: {
      id: "web_search",
      name: "Web Search",
      phase: 1,
      category: "research",
      status: !inputs.anyProviderConfigured
        ? "NOT_CONFIGURED"
        : inputs.searxngReady
          ? "AVAILABLE"
          : "LIVE_VERIFICATION_DEFERRED",
      dependencies: ["ai_provider", "searxng"],
      ...(inputs.searxngReady
        ? {}
        : { reason: "SearXNG unreachable locally (Docker deferred to AWS EC2)" }),
    },
    deep_research: {
      id: "deep_research",
      name: "Deep Research & Verification",
      phase: 3,
      category: "research",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : !inputs.anyProviderConfigured
          ? "NOT_CONFIGURED"
          : !infraMissing
            ? "AVAILABLE"
            : "LIVE_VERIFICATION_DEFERRED",
      dependencies: ["database", "ai_provider", "searxng", "crawl4ai", "egress_proxy"],
      ...(infraMissing
        ? {
            reason:
              "Plan governance, task graphs, exports, and citation tools ready; live SearXNG / Crawl4AI / Squid execution deferred to AWS EC2",
          }
        : {}),
    },
    file_processing: {
      id: "file_processing",
      name: "File Processing",
      phase: 1,
      category: "core",
      status: "AVAILABLE",
      dependencies: ["pdfjs", "mammoth", "papaparse", "ooxml_reader"],
    },
    provider_gateway: {
      id: "provider_gateway",
      name: "Unified Provider Gateway & BYOK",
      phase: 2,
      category: "core",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.byokEncryptionConfigured
          ? "AVAILABLE"
          : inputs.anyProviderConfigured
            ? "DEGRADED"
            : "NOT_CONFIGURED",
      dependencies: ["database", "encryption_key"],
      ...(!inputs.byokEncryptionConfigured
        ? {
            reason:
              "Environment providers enabled; set RESEARCH_ENCRYPTION_KEY (32+ chars) to enable encrypted DB BYOK key storage",
          }
        : {}),
    },
    model_registry: {
      id: "model_registry",
      name: "Dynamic Model Registry & Routing",
      phase: 2,
      category: "core",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "provider_gateway"],
    },
    prompt_library: {
      id: "prompt_library",
      name: "Prompt Templates & Instructions",
      phase: 2,
      category: "core",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database"],
    },
    multimodal_vision: {
      id: "multimodal_vision",
      name: "Multimodal Images & Vision Routing",
      phase: 2,
      category: "core",
      status: inputs.anyProviderConfigured ? "AVAILABLE" : "NOT_CONFIGURED",
      dependencies: ["provider_gateway", "file_processing"],
      reason:
        "Native image vision & OCR fallback supported; local audio transcription & video understanding deferred to EC2 media pipeline",
    },
    attachments: {
      id: "attachments",
      name: "Persistent Attachment Management",
      phase: 2,
      category: "core",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "local_storage"],
    },
    usage_tracking: {
      id: "usage_tracking",
      name: "Token Usage & Cost Ledger",
      phase: 2,
      category: "core",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database"],
    },
    conversations: {
      id: "conversations",
      name: "Persistent Conversations & Branching",
      phase: 1,
      category: "core",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database"],
    },
    settings: {
      id: "settings",
      name: "Operator Settings",
      phase: 1,
      category: "core",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database"],
    },
    projects: {
      id: "projects",
      name: "Projects & Project Context",
      phase: 4,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["workspaces", "conversations", "database"],
      reason: "Single-operator personal projects, folders, notes, saved sources, collections, and project context active; multi-user collaboration deferred to Phase 10",
    },
    workspaces: {
      id: "workspaces",
      name: "Workspaces",
      phase: 4,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database"],
      reason: "Personal workspace scoping and switching active; multi-user membership deferred to Phase 10",
    },
    knowledge_bases: undefined as unknown as CapabilityDefinition,
    agents: undefined as unknown as CapabilityDefinition,
    skills: undefined as unknown as CapabilityDefinition,
    plugins: undefined as unknown as CapabilityDefinition,
    connectors: undefined as unknown as CapabilityDefinition,
    automations: undefined as unknown as CapabilityDefinition,
  };

  for (const planned of PLANNED_FEATURES) {
    capabilities[planned.id] = {
      id: planned.id,
      name: planned.name,
      phase: planned.phase,
      category: "platform",
      status: "PLANNED",
      dependencies: planned.dependencies,
      reason: `Planned for Phase ${planned.phase}`,
    };
  }

  return {
    timestamp: new Date().toISOString(),
    capabilities,
  };
}
