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
  embeddingProviderConfigured?: boolean;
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
  { id: "plugins", name: "Plugins", phase: 7, dependencies: ["tools", "auth"] },
  { id: "connectors", name: "External Connectors", phase: 7, dependencies: ["plugins", "projects", "knowledge_bases", "auth"] },
  { id: "automations", name: "Research Automations", phase: 8, dependencies: ["deep_research", "projects", "knowledge_bases", "jobs"] },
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
    knowledge_bases: {
      id: "knowledge_bases",
      name: "Knowledge Bases",
      phase: 5,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "projects", "file_processing"],
      reason: "Personal, workspace, and project knowledge bases active with SQLite document registry and FTS5/BM25 keyword retrieval",
    },
    knowledge_ingestion: {
      id: "knowledge_ingestion",
      name: "Document Ingestion & Chunking",
      phase: 5,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["knowledge_bases", "file_processing"],
    },
    knowledge_keyword_search: {
      id: "knowledge_keyword_search",
      name: "Knowledge Keyword Search",
      phase: 5,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["knowledge_bases", "database"],
    },
    knowledge_embeddings: {
      id: "knowledge_embeddings",
      name: "Embedding Provider Gateway",
      phase: 5,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.embeddingProviderConfigured
          ? "LIVE_VERIFICATION_DEFERRED"
          : "NOT_CONFIGURED",
      dependencies: ["provider_gateway"],
      reason: inputs.embeddingProviderConfigured
        ? "Embedding adapters configured; external vector API verification deferred pending explicit billable run"
        : "Configure an embedding-capable provider (OpenAI, Gemini, NVIDIA, Mistral, Ollama, or OpenAI-compatible) to generate vectors",
    },
    knowledge_semantic_search: {
      id: "knowledge_semantic_search",
      name: "Semantic Vector Search",
      phase: 5,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.embeddingProviderConfigured
          ? "LIVE_VERIFICATION_DEFERRED"
          : "NOT_CONFIGURED",
      dependencies: ["knowledge_embeddings", "database"],
      reason: inputs.embeddingProviderConfigured
        ? "SQLite bounded cosine vector store ready; live remote embedding verification deferred"
        : "Semantic search requires configured embedding provider and indexed document vectors",
    },
    knowledge_hybrid_search: {
      id: "knowledge_hybrid_search",
      name: "Hybrid Retrieval (RRF & Rerank)",
      phase: 5,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["knowledge_keyword_search"],
      reason: "Active with Reciprocal Rank Fusion + deterministic reranking; automatically falls back to keyword retrieval if embeddings are unavailable",
    },
    knowledge_chat_rag: {
      id: "knowledge_chat_rag",
      name: "Knowledge-Grounded Chat (RAG)",
      phase: 5,
      category: "core",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.anyProviderConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["normal_chat", "knowledge_bases"],
    },
    knowledge_research_rag: {
      id: "knowledge_research_rag",
      name: "Knowledge Corpus Deep Research",
      phase: 5,
      category: "research",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.anyProviderConfigured
          ? "LIVE_VERIFICATION_DEFERRED"
          : "NOT_CONFIGURED",
      dependencies: ["knowledge_bases", "research_planning"],
      reason: "Knowledge-only corpus discovery and verification wired; unmocked live run verification deferred",
    },
    memory_personal: {
      id: "memory_personal",
      name: "Persistent Personal Memory",
      phase: 5,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "settings"],
    },
    memory_project: {
      id: "memory_project",
      name: "Project & Workspace Memory",
      phase: 5,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["projects", "memory_personal"],
    },
    memory_suggestions: {
      id: "memory_suggestions",
      name: "Opt-In Memory Suggestions",
      phase: 5,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["memory_personal"],
    },
    conversation_summaries: {
      id: "conversation_summaries",
      name: "Conversation Branch Summaries",
      phase: 5,
      category: "core",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["conversations"],
    },
    agents: {
      id: "agents",
      name: "Built-In & Custom Agents",
      phase: 6,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "provider_gateway", "knowledge_bases"],
      reason: inputs.anyProviderConfigured
        ? "12 built-in agents, custom agent builder, versioning, delegation, and execution runtime active; live third-party model execution deferred where external keys are absent"
        : "Agent management and deterministic local tools active; configure an AI provider for live LLM agent completions",
    },
    skills: {
      id: "skills",
      name: "Reusable Skills & SKILL.md",
      phase: 6,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database"],
      reason: "24 built-in skills, SKILL.md parser, safe package import/export, variable validation, and progressive loading active; imported scripts remain inert non-executable references",
    },
    tool_registry: {
      id: "tool_registry",
      name: "Unified Tool Registry & Executor",
      phase: 6,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "knowledge_bases", "projects"],
      reason: "Typed tool registry, risk classification, argument validation, safe math/data tools, and service-backed read/write tools active; Docker search/crawl and sandboxes report UNAVAILABLE locally",
    },
    tool_approvals: {
      id: "tool_approvals",
      name: "Tool Permission & Approval Workflow",
      phase: 6,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["tool_registry", "database"],
      reason: "Pending invocation argument-bound approvals, replay prevention, and single-use consumption active",
    },
    workflows: {
      id: "workflows",
      name: "Multi-Agent Workflows & Templates",
      phase: 6,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["agents", "skills", "tool_registry"],
      reason: "8 workflow templates, DAG cycle validation, condition schema, sequential/parallel/supervisor/reviewer orchestration, and execution history active",
    },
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
