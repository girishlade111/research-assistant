import type { SkillRecord, SkillVariableDefinition } from "../../core/skills";

interface BuiltinSkillSeed {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  tags: string[];
  instructionsMarkdown: string;
  variables?: SkillVariableDefinition[];
  outputFormat?: SkillRecord["outputFormat"];
  requestedTools?: string[];
  requiredCapabilities?: string[];
  knowledgeRequired?: boolean;
  citationRequired?: boolean;
  executionConstraints?: string;
}

const SEEDS: BuiltinSkillSeed[] = [
  // RESEARCH SKILLS (01-09)
  {
    id: "builtin_skill_deep_research",
    name: "Deep Research",
    slug: "deep-research",
    description: "Structured multi-source investigation producing verified claims and inline citations.",
    category: "research",
    tags: ["research", "evidence", "report"],
    outputFormat: "report",
    requestedTools: ["research_plan_create", "web_search", "academic_search", "knowledge_search"],
    citationRequired: true,
    variables: [
      { name: "topic", label: "Research Topic", type: "string", required: true },
      { name: "language", label: "Response Language", type: "string", required: false, defaultValue: "English" },
    ],
    instructionsMarkdown:
      "Conduct a structured evidence-based investigation on {{topic}} in {{language}}.\n1. Decompose the topic into sub-questions.\n2. Cross-check claims across independent sources or KB documents.\n3. Report gaps, contradictions, and inline citations.",
  },
  {
    id: "builtin_skill_research_planning",
    name: "Research Planning",
    slug: "research-planning",
    description: "Decomposes complex topics into prioritized sub-questions, source criteria, and DAG steps.",
    category: "research",
    tags: ["planning", "questions", "dag"],
    outputFormat: "checklist",
    requestedTools: ["research_plan_create"],
    variables: [{ name: "topic", label: "Topic", type: "string", required: true }],
    instructionsMarkdown:
      "Produce an explicit research plan for {{topic}} listing core sub-questions, required source categories, completion criteria, and potential ambiguities.",
  },
  {
    id: "builtin_skill_academic_literature_review",
    name: "Academic Literature Review",
    slug: "academic-literature-review",
    description: "Synthesizes peer-reviewed studies and preprints with methodology and limitation notes.",
    category: "research",
    tags: ["academic", "papers", "literature"],
    outputFormat: "report",
    requestedTools: ["academic_search", "knowledge_search"],
    citationRequired: true,
    variables: [{ name: "topic", label: "Academic Topic", type: "string", required: true }],
    instructionsMarkdown:
      "Review academic literature on {{topic}}. Group findings by methodology, consensus themes, contradictions, and open research questions.",
  },
  {
    id: "builtin_skill_technical_documentation_research",
    name: "Technical Documentation Research",
    slug: "technical-documentation-research",
    description: "Evaluates APIs, RFCs, configuration behaviors, and official version constraints.",
    category: "research",
    tags: ["docs", "technical", "specifications"],
    outputFormat: "markdown",
    requestedTools: ["knowledge_search", "web_search"],
    citationRequired: true,
    variables: [{ name: "subject", label: "Technical Subject", type: "string", required: true }],
    instructionsMarkdown:
      "Inspect official specifications and KB docs for {{subject}}. Call out exact versions, failure modes, and security guarantees.",
  },
  {
    id: "builtin_skill_fact_checking",
    name: "Fact Checking",
    slug: "fact-checking",
    description: "Evaluates discrete claims against retrieved evidence and highlights contradictions.",
    category: "research",
    tags: ["fact-check", "verification", "claims"],
    outputFormat: "json",
    requestedTools: ["research_claims_list", "research_evidence_search", "knowledge_search"],
    citationRequired: true,
    variables: [{ name: "claim", label: "Claim to Verify", type: "multiline", required: true }],
    instructionsMarkdown:
      "Audit the claim:\n{{claim}}\nClassify as VERIFIED, CONTRADICTED, MIXED, or INSUFFICIENT_EVIDENCE using retrieved sources only.",
  },
  {
    id: "builtin_skill_source_verification",
    name: "Source Verification",
    slug: "source-verification",
    description: "Evaluates source authority, freshness, domain independence, and corroboration.",
    category: "research",
    tags: ["sources", "credibility"],
    outputFormat: "checklist",
    requestedTools: ["research_sources_list", "knowledge_document_read"],
    instructionsMarkdown:
      "Inspect candidate sources for primary authorship, publication recency, potential bias, and whether multiple sources truly share an underlying primary origin.",
  },
  {
    id: "builtin_skill_comparative_research",
    name: "Comparative Research",
    slug: "comparative-research",
    description: "Side-by-side structured comparison across systems, options, or methodologies.",
    category: "research",
    tags: ["comparison", "tradeoffs"],
    outputFormat: "markdown",
    requestedTools: ["knowledge_search", "document_compare", "web_search"],
    citationRequired: true,
    variables: [{ name: "subjects", label: "Subjects to Compare", type: "string", required: true }],
    instructionsMarkdown:
      "Compare {{subjects}} across objective criteria: architecture, capabilities, constraints, cost/latency characteristics, and decision recommendations.",
  },
  {
    id: "builtin_skill_market_research",
    name: "Market Research",
    slug: "market-research",
    description: "Examines market segments, demand drivers, adoption barriers, and competitive dynamics.",
    category: "research",
    tags: ["market", "business", "trends"],
    outputFormat: "report",
    requestedTools: ["knowledge_search", "web_search", "calculator"],
    instructionsMarkdown:
      "Analyze market structure, buyer segments, constraints, and cited data points without fabricating financial figures.",
  },
  {
    id: "builtin_skill_competitive_analysis",
    name: "Competitive Analysis",
    slug: "competitive-analysis",
    description: "Structured differentiation matrix evaluating strengths, weaknesses, and moats.",
    category: "research",
    tags: ["competitors", "matrix", "strategy"],
    outputFormat: "report",
    requestedTools: ["knowledge_search", "document_compare", "web_search"],
    instructionsMarkdown:
      "Produce an evidence-backed competitor comparison matrix noting verified capabilities and explicitly stating unverified claims.",
  },

  // DOCUMENT SKILLS (10-15)
  {
    id: "builtin_skill_document_summarization",
    name: "Document Summarization",
    slug: "document-summarization",
    description: "Concise executive and section-by-section summaries grounded in document chunks.",
    category: "documents",
    tags: ["summary", "kb", "documents"],
    outputFormat: "notes",
    knowledgeRequired: true,
    citationRequired: true,
    requestedTools: ["knowledge_search", "knowledge_document_read", "knowledge_document_summarize"],
    instructionsMarkdown:
      "Summarize the selected documents preserving key figures, constraints, decisions, and [K#] citations.",
  },
  {
    id: "builtin_skill_multi_document_comparison",
    name: "Multi-Document Comparison",
    slug: "multi-document-comparison",
    description: "Identifies agreements, deltas, and contradictions across multiple authorized documents.",
    category: "documents",
    tags: ["compare", "documents", "delta"],
    outputFormat: "markdown",
    knowledgeRequired: true,
    citationRequired: true,
    requestedTools: ["knowledge_search", "document_compare", "knowledge_chunk_read"],
    instructionsMarkdown:
      "Compare selected documents across overlapping claims, highlight explicit deltas and contradictions, and cite both documents accurately.",
  },
  {
    id: "builtin_skill_key_information_extraction",
    name: "Key Information Extraction",
    slug: "key-information-extraction",
    description: "Extracts named entities, requirements, dates, metrics, and risks with citations.",
    category: "documents",
    tags: ["extraction", "entities", "requirements"],
    outputFormat: "checklist",
    knowledgeRequired: true,
    citationRequired: true,
    requestedTools: ["knowledge_search", "knowledge_chunk_read", "attachment_text_read"],
    instructionsMarkdown:
      "Extract core facts, numeric thresholds, open risks, and owners from authorized materials with exact chunk references.",
  },
  {
    id: "builtin_skill_structured_data_extraction",
    name: "Structured Data Extraction",
    slug: "structured-data-extraction",
    description: "Converts unstructured source passages or CSV/JSON files into clean JSON schemas.",
    category: "documents",
    tags: ["json", "csv", "schema"],
    outputFormat: "json",
    requestedTools: ["bounded_csv_analysis", "bounded_json_analysis", "attachment_text_read"],
    instructionsMarkdown:
      "Normalize authorized input records into strictly valid JSON matching requested keys. Never invent missing numeric fields; use null when absent.",
  },
  {
    id: "builtin_skill_study_notes_generation",
    name: "Study Notes Generation",
    slug: "study-notes-generation",
    description: "Creates concise study notes, definitions, mental models, and review questions.",
    category: "documents",
    tags: ["study", "notes", "learning"],
    outputFormat: "notes",
    requestedTools: ["knowledge_search", "attachment_text_read"],
    instructionsMarkdown:
      "Distill source material into structured study notes: Core Concepts, Mechanisms, Key Terms, and 5 Verification Questions.",
  },
  {
    id: "builtin_skill_research_report_generation",
    name: "Research Report Generation",
    slug: "research-report-generation",
    description: "Formats verified findings into publication-ready Markdown or executive briefs.",
    category: "documents",
    tags: ["report", "writing", "synthesis"],
    outputFormat: "report",
    citationRequired: true,
    requestedTools: ["knowledge_search", "research_report_read", "research_claims_list"],
    variables: [{ name: "report_format", label: "Report Format", type: "string", required: false, defaultValue: "executive brief" }],
    instructionsMarkdown:
      "Synthesize verified findings into a {{report_format}} preserving citation tags, key insights, evidence caveats, and recommendations.",
  },

  // DEVELOPMENT SKILLS (16-20)
  {
    id: "builtin_skill_code_explanation",
    name: "Code Explanation",
    slug: "code-explanation",
    description: "Walks through data flow, invariants, and architectural responsibilities in code text.",
    category: "development",
    tags: ["code", "explanation", "architecture"],
    outputFormat: "markdown",
    requestedTools: ["attachment_text_read", "project_note_read", "knowledge_search"],
    executionConstraints: "Read-only explanation; never claim to modify disk files or run shell commands.",
    instructionsMarkdown:
      "Explain module boundaries, state transitions, error handling, and security assumptions in the supplied code.",
  },
  {
    id: "builtin_skill_code_review",
    name: "Code Review",
    slug: "code-review",
    description: "Audits supplied code for correctness, security flaws, race conditions, and edge cases.",
    category: "development",
    tags: ["review", "security", "quality"],
    outputFormat: "checklist",
    requestedTools: ["attachment_text_read", "knowledge_search"],
    executionConstraints: "Static review of provided text only.",
    instructionsMarkdown:
      "Review provided code prioritizing correctness bugs, injection/authz risks, boundary checks, and concrete remediation steps.",
  },
  {
    id: "builtin_skill_debugging_analysis",
    name: "Debugging Analysis",
    slug: "debugging-analysis",
    description: "Root-cause hypotheses and verification steps derived from stack traces and code.",
    category: "development",
    tags: ["debugging", "errors", "triage"],
    outputFormat: "checklist",
    requestedTools: ["attachment_text_read", "knowledge_search"],
    instructionsMarkdown:
      "Analyze supplied error logs or code snippets, isolate minimal hypotheses ordered by likelihood, and list non-destructive verification checks.",
  },
  {
    id: "builtin_skill_software_architecture_planning",
    name: "Software Architecture Planning",
    slug: "software-architecture-planning",
    description: "Designs modular schemas, API contracts, failure boundaries, and rollout order.",
    category: "development",
    tags: ["architecture", "design", "apis"],
    outputFormat: "report",
    requestedTools: ["knowledge_search", "project_search", "project_note_read"],
    instructionsMarkdown:
      "Define explicit data models, trust boundaries, API surfaces, persistence strategy, and phased verification steps.",
  },
  {
    id: "builtin_skill_technical_documentation_writing",
    name: "Technical Documentation Writing",
    slug: "technical-documentation-writing",
    description: "Produces clear READMEs, API guides, runbooks, and architecture manifests.",
    category: "development",
    tags: ["documentation", "readme", "api-docs"],
    outputFormat: "markdown",
    requestedTools: ["text_statistics", "knowledge_search", "project_note_create"],
    instructionsMarkdown:
      "Write concise, accurate technical documentation describing actual implemented behavior, parameters, constraints, and examples.",
  },

  // PRODUCTIVITY SKILLS (21-24)
  {
    id: "builtin_skill_business_analysis",
    name: "Business Analysis",
    slug: "business-analysis",
    description: "Structured decision framing, ROI sensitivity ranges, and operational risk review.",
    category: "productivity",
    tags: ["business", "strategy", "risks"],
    outputFormat: "report",
    requestedTools: ["calculator", "knowledge_search", "project_search"],
    instructionsMarkdown:
      "Frame problem context, options, quantifiable trade-offs, operational dependencies, and clear next milestones.",
  },
  {
    id: "builtin_skill_idea_brainstorming",
    name: "Idea Brainstorming",
    slug: "idea-brainstorming",
    description: "Generates diverse, constraint-aware options grouped by effort vs impact.",
    category: "productivity",
    tags: ["ideation", "options"],
    outputFormat: "checklist",
    requestedTools: ["memory_search", "knowledge_search"],
    variables: [{ name: "audience", label: "Target Audience", type: "string", required: false, defaultValue: "engineering team" }],
    instructionsMarkdown:
      "Generate diverse practical approaches tailored for {{audience}}, noting assumptions and top validation risks for each option.",
  },
  {
    id: "builtin_skill_professional_writing",
    name: "Professional Writing",
    slug: "professional-writing",
    description: "Clear, concise executive communications, memos, and structured revisions.",
    category: "productivity",
    tags: ["writing", "editing", "memos"],
    outputFormat: "markdown",
    requestedTools: ["text_statistics"],
    variables: [{ name: "audience", label: "Audience", type: "string", required: false, defaultValue: "stakeholders" }],
    instructionsMarkdown:
      "Write or revise content for {{audience}} maximizing clarity, brevity, active voice, and factual accuracy.",
  },
  {
    id: "builtin_skill_kb_qa",
    name: "Knowledge Base Question Answering",
    slug: "knowledge-base-qa",
    description: "Answers specific user queries strictly from indexed Knowledge Base passages with [K#] tags.",
    category: "productivity",
    tags: ["rag", "kb", "qa"],
    outputFormat: "markdown",
    knowledgeRequired: true,
    citationRequired: true,
    requestedTools: ["knowledge_search", "knowledge_chunk_read", "memory_search"],
    instructionsMarkdown:
      "Search authorized Knowledge Bases first, synthesize a direct answer grounded exclusively in retrieved passages, cite each claim using [K#], and state clearly if evidence is absent.",
  },
];

export const BUILTIN_SKILLS: ReadonlyArray<
  Omit<SkillRecord, "ownerScope" | "ownerActorId" | "createdAt" | "updatedAt">
> = SEEDS.map((s) => ({
  id: s.id,
  scope: "PERSONAL",
  skillType: "BUILTIN",
  name: s.name,
  slug: s.slug,
  description: s.description,
  category: s.category,
  tags: s.tags,
  instructionsMarkdown: s.instructionsMarkdown,
  variables: s.variables ?? [],
  outputFormat: s.outputFormat ?? "markdown",
  requestedTools: s.requestedTools ?? [],
  requiredCapabilities: s.requiredCapabilities ?? [],
  knowledgeRequired: Boolean(s.knowledgeRequired),
  citationRequired: Boolean(s.citationRequired),
  executionConstraints: s.executionConstraints,
  examples: [],
  resourcePaths: [],
  status: "ACTIVE",
  version: 1,
  activeVersion: 1,
  favorite: false,
}));
