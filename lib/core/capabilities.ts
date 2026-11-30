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
  mcpRemoteConnected?: boolean;
  mcpServersConfigured?: boolean;
  googleConfigured?: boolean;
  microsoftConfigured?: boolean;
  notionConfigured?: boolean;
  githubConfigured?: boolean;
  slackConfigured?: boolean;
  openaiConfigured?: boolean;
}

const PLANNED_FEATURES: Array<{
  id: CapabilityId;
  name: string;
  phase: number;
  dependencies: string[];
}> = [];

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
    plugins: {
      id: "plugins",
      name: "Declarative Plugins & Catalog",
      phase: 7,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "tool_registry"],
      reason: "Curated plugin catalog, manifest validation, versioning, import/export, and declarative execution active; arbitrary imported scripts disallowed",
    },
    custom_plugins: {
      id: "custom_plugins",
      name: "Custom Declarative HTTP Plugins",
      phase: 7,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["plugins", "tool_approvals"],
      reason: "Validated base URL + approved path templates active with SSRF prevention and approval gates",
    },
    mcp_client: {
      id: "mcp_client",
      name: "Model Context Protocol (MCP) Client",
      phase: 7,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["tool_registry"],
      reason: "Remote Streamable HTTP / legacy SSE MCP client active; local stdio subprocess MCP execution disallowed locally",
    },
    mcp_remote: {
      id: "mcp_remote",
      name: "Remote MCP Server Connections",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.mcpRemoteConnected
          ? "AVAILABLE"
          : inputs.mcpServersConfigured
            ? "DEGRADED"
            : "NOT_CONFIGURED",
      dependencies: ["mcp_client"],
      reason: inputs.mcpRemoteConnected
        ? "Remote MCP server connection established"
        : "Remote MCP client ready; add and connect an authorized remote Streamable HTTP or SSE MCP server",
    },
    mcp_tools: {
      id: "mcp_tools",
      name: "MCP Dynamic Tool Discovery",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.mcpRemoteConnected
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["mcp_remote", "tool_registry"],
      reason: "Discovered MCP tools require explicit permission assignment and revalidation on schema change",
    },
    mcp_resources: {
      id: "mcp_resources",
      name: "MCP Resources & Prompts",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.mcpRemoteConnected
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["mcp_remote"],
      reason: "MCP resources and prompts treated as untrusted external data routed through authorized client sessions",
    },
    connectors: {
      id: "connectors",
      name: "External Connector Platform",
      phase: 7,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "knowledge_bases", "tool_approvals"],
      reason: "Connector framework, encrypted credential storage, resource browser, KB sync, and approval gates active; individual accounts NOT_CONFIGURED until connected",
    },
    oauth_connectors: {
      id: "oauth_connectors",
      name: "OAuth 2.0 Connector Service",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.byokEncryptionConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["connectors"],
      reason: "Authorization code + PKCE + state binding active when RESEARCH_ENCRYPTION_KEY and provider OAuth env credentials are configured",
    },
    api_key_connectors: {
      id: "api_key_connectors",
      name: "API-Key & Token Connectors",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.byokEncryptionConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["connectors"],
      reason: inputs.byokEncryptionConfigured
        ? "AES-256-GCM actor-bound connector token storage active"
        : "Set RESEARCH_ENCRYPTION_KEY (16+ chars) to encrypt connector API tokens",
    },
    connector_google_workspace: {
      id: "connector_google_workspace",
      name: "Google Workspace Connectors",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.googleConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["oauth_connectors"],
      reason: inputs.googleConfigured
        ? "Google Workspace connection configured"
        : "Drive, Docs, Sheets, Gmail, Calendar, and Slides adapters ready; connect an OAuth Google account to enable",
    },
    connector_microsoft_365: {
      id: "connector_microsoft_365",
      name: "Microsoft 365 Connectors",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.microsoftConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["oauth_connectors"],
      reason: inputs.microsoftConfigured
        ? "Microsoft 365 Graph connection configured"
        : "OneDrive, SharePoint, Outlook, Word, Excel, and Teams Graph adapters ready; connect a Microsoft account to enable",
    },
    connector_notion: {
      id: "connector_notion",
      name: "Notion Connector",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.notionConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["connectors"],
    },
    connector_github: {
      id: "connector_github",
      name: "GitHub Connector",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.githubConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["connectors"],
    },
    connector_slack: {
      id: "connector_slack",
      name: "Slack Connector",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.slackConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["connectors"],
    },
    connector_openai_resources: {
      id: "connector_openai_resources",
      name: "OpenAI API Resources Connector",
      phase: 7,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.openaiConfigured
          ? "AVAILABLE"
          : "NOT_CONFIGURED",
      dependencies: ["api_key_connectors"],
      reason: "Supports official OpenAI API files and vector stores only; consumer ChatGPT account history/memories are not accessible",
    },
    external_resource_browser: {
      id: "external_resource_browser",
      name: "Unified External Resource Browser",
      phase: 7,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["connectors", "mcp_resources"],
    },
    connector_knowledge_sync: {
      id: "connector_knowledge_sync",
      name: "Connector Knowledge Sync & Provenance",
      phase: 7,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["connectors", "knowledge_ingestion"],
    },
    artifacts: {
      id: "artifacts",
      name: "Persistent AI Artifacts & Versioning",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "projects"],
      reason: "Persistent documents, spreadsheets, presentations, datasets, charts, diagrams, and code artifacts active with immutable version history",
    },
    documents_studio: {
      id: "documents_studio",
      name: "AI Document Studio & Templates",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["artifacts"],
      reason: "12 document templates, Markdown/block editing, and AI revisions active",
    },
    docx_export: {
      id: "docx_export",
      name: "DOCX Export",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["documents_studio"],
      reason: "Pure JS Office Open XML (.docx) generator active",
    },
    pdf_export: {
      id: "pdf_export",
      name: "PDF Export",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["documents_studio"],
      reason: "Bounded jsPDF multi-page export active (standard Helvetica Latin charset)",
    },
    spreadsheets: {
      id: "spreadsheets",
      name: "Spreadsheet Studio & Safe Formulas",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["artifacts"],
      reason: "Multi-sheet workbooks, CSV/XLSX import, and non-eval formula parser active",
    },
    xlsx_export: {
      id: "xlsx_export",
      name: "XLSX Workbook Export",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["spreadsheets"],
      reason: "Pure JS ExcelJS Office Open XML (.xlsx) export active",
    },
    presentations: {
      id: "presentations",
      name: "Presentation Studio & Templates",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["artifacts"],
      reason: "Structured slides, 8 presentation templates, reordering, and notes active",
    },
    pptx_export: {
      id: "pptx_export",
      name: "PPTX Presentation Export",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["presentations"],
      reason: "Editable Open XML (.pptx) presentation generation active via PptxGenJS",
    },
    data_analysis: {
      id: "data_analysis",
      name: "Deterministic TypeScript Data Analysis",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["spreadsheets"],
      reason: "Deterministic CSV/JSON/XLSX profiling, statistics, transforms, and pivot summaries active",
    },
    charts: {
      id: "charts",
      name: "Charts & Visualizations",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["data_analysis"],
      reason: "SVG bar/line/area/pie/donut/scatter/histogram charts and specs active",
    },
    diagrams: {
      id: "diagrams",
      name: "Safe Diagram Artifacts",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["artifacts"],
      reason: "Bounded declarative flowchart/architecture/workflow diagrams active",
    },
    code_artifacts: {
      id: "code_artifacts",
      name: "Code Artifacts & Versioning",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["artifacts"],
    },
    html_preview: {
      id: "html_preview",
      name: "Restricted Sandboxed HTML Preview",
      phase: 8,
      category: "platform",
      status: "AVAILABLE",
      dependencies: ["code_artifacts"],
      reason: "Sandbox iframe with scripts and same-origin privileges disabled",
    },
    code_execution_sandbox: {
      id: "code_execution_sandbox",
      name: "Isolated Code Execution Sandbox",
      phase: 8,
      category: "platform",
      status: "UNAVAILABLE",
      dependencies: [],
      reason: "Arbitrary server-side code execution unavailable locally; use deterministic TypeScript data analysis or future AWS EC2 sandbox",
    },
    automations: {
      id: "automations",
      name: "Research Automations & Scheduler",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database", "jobs", "notifications"],
      reason: "Persistent SQLite schedules, atomic lease claiming, and duplicate prevention active while server/worker runs",
    },
    scheduled_research: {
      id: "scheduled_research",
      name: "Scheduled Deep Research",
      phase: 8,
      category: "research",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["automations", "deep_research"],
    },
    scheduled_workflows: {
      id: "scheduled_workflows",
      name: "Scheduled Workflows",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["automations", "workflows"],
    },
    scheduled_connector_sync: {
      id: "scheduled_connector_sync",
      name: "Scheduled Connector Synchronization",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["automations", "connector_knowledge_sync"],
    },
    event_automations: {
      id: "event_automations",
      name: "Event-Triggered Automations",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["automations"],
      reason: "Loop-guarded internal ApplicationEventBus triggers active; public inbound webhooks deferred",
    },
    notifications: {
      id: "notifications",
      name: "In-App Notification Center",
      phase: 8,
      category: "platform",
      status: coreDbReady ? "AVAILABLE" : "UNAVAILABLE",
      dependencies: ["database"],
    },
    external_notifications: {
      id: "external_notifications",
      name: "External Notification Delivery",
      phase: 8,
      category: "platform",
      status: !coreDbReady
        ? "UNAVAILABLE"
        : inputs.slackConfigured || inputs.googleConfigured || inputs.microsoftConfigured
          ? "LIVE_VERIFICATION_DEFERRED"
          : "NOT_CONFIGURED",
      dependencies: ["notifications", "connectors", "tool_approvals"],
      reason: "Disabled by default; requires explicit connector write authorization and single-use approval",
    },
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
