import type {
  ArtifactTemplateRecord,
  PresentationContentModel,
  SpreadsheetWorkbookModel,
} from "../../core/artifacts";

export interface BuiltinArtifactTemplateSeed {
  id: string;
  artifactType: ArtifactTemplateRecord["artifactType"];
  name: string;
  category: string;
  description: string;
  structureOutline: string[];
  systemGuidance: string;
  defaultContent: unknown;
}

const ts = "2026-11-29T00:00:00.000Z";

export const BUILTIN_DOCUMENT_TEMPLATES: BuiltinArtifactTemplateSeed[] = [
  {
    id: "tpl_doc_research_report",
    artifactType: "DOCUMENT",
    name: "Research Report",
    category: "research",
    description: "Structured evidence-backed research report with methodology, findings, and references.",
    structureOutline: ["Executive Overview", "Methodology & Scope", "Key Findings", "Detailed Analysis", "Limitations", "References"],
    systemGuidance: "Synthesize verified findings clearly. Cite sources accurately without inventing claims or metrics.",
    defaultContent: {
      markdown: "# Research Report Title\n\n## Executive Overview\nSummarize core question and scope.\n\n## Methodology & Scope\nDescribe sources and criteria.\n\n## Key Findings\n- Finding 1\n- Finding 2\n\n## Detailed Analysis\n\n## Limitations\n\n## References\n",
    },
  },
  {
    id: "tpl_doc_executive_summary",
    artifactType: "DOCUMENT",
    name: "Executive Summary",
    category: "business",
    description: "Concise decision-ready brief covering problem, key insights, risks, and recommendations.",
    structureOutline: ["Decision Context", "Top Takeaways", "Strategic Options", "Recommended Action Plan", "Risks"],
    systemGuidance: "Be concise and action-oriented. Ground recommendations strictly in provided inputs.",
    defaultContent: {
      markdown: "# Executive Summary\n\n## Decision Context\n\n## Top Takeaways\n- \n\n## Strategic Options\n| Option | Pros | Cons |\n|---|---|---|\n| Option A | | |\n\n## Recommended Action Plan\n\n## Key Risks\n",
    },
  },
  {
    id: "tpl_doc_literature_review",
    artifactType: "DOCUMENT",
    name: "Academic Literature Review",
    category: "academic",
    description: "Thematic synthesis of peer-reviewed papers, consensus areas, open debates, and citations.",
    structureOutline: ["Research Questions", "Inclusion Criteria", "Thematic Synthesis", "Methodological Comparison", "Research Gaps", "Bibliography"],
    systemGuidance: "Organize by research theme rather than simple chronological summaries. Flag conflicting evidence.",
    defaultContent: {
      markdown: "# Literature Review\n\n## Research Questions\n\n## Inclusion & Selection Criteria\n\n## Thematic Synthesis\n\n## Consensus & Disagreements\n\n## Open Research Gaps\n\n## Bibliography\n",
    },
  },
  {
    id: "tpl_doc_business_proposal",
    artifactType: "DOCUMENT",
    name: "Business Proposal",
    category: "business",
    description: "Structured proposal detailing objectives, deliverables, timeline, and investment.",
    structureOutline: ["Problem Statement", "Proposed Solution", "Scope & Deliverables", "Timeline & Milestones", "Budget & Resources", "Next Steps"],
    systemGuidance: "Clearly distinguish verified requirements from optional recommendations.",
    defaultContent: {
      markdown: "# Business Proposal\n\n## Problem Statement\n\n## Proposed Solution\n\n## Scope & Deliverables\n1. \n\n## Timeline & Milestones\n\n## Resource Assumptions\n\n## Approval & Next Steps\n",
    },
  },
  {
    id: "tpl_doc_market_research",
    artifactType: "DOCUMENT",
    name: "Market Research Report",
    category: "business",
    description: "Industry dynamics, buyer segments, growth drivers, constraints, and cited indicators.",
    structureOutline: ["Market Overview", "Demand & Segments", "Key Drivers & Trends", "Barriers & Risks", "Source Index"],
    systemGuidance: "Never invent TAM/CAGR numbers. State source provenance for every numerical metric.",
    defaultContent: {
      markdown: "# Market Research Report\n\n## Market Overview\n\n## Target Segments\n\n## Growth Drivers & Restraints\n\n## Signals & Evidence\n\n## References\n",
    },
  },
  {
    id: "tpl_doc_competitive_analysis",
    artifactType: "DOCUMENT",
    name: "Competitive Analysis",
    category: "business",
    description: "Feature, positioning, pricing, and capability matrix across compared alternatives.",
    structureOutline: ["Comparison Criteria", "Competitor Matrix", "Strengths & Weaknesses", "Differentiation Opportunities", "Sources"],
    systemGuidance: "Use objective comparison criteria and mark missing competitor facts as unavailable.",
    defaultContent: {
      markdown: "# Competitive Analysis\n\n## Evaluation Criteria\n\n## Comparison Matrix\n| Criterion | Alternative A | Alternative B |\n|---|---|---|\n| Capabilities | | |\n\n## Strengths & Gaps\n\n## Strategic Implications\n",
    },
  },
  {
    id: "tpl_doc_technical_docs",
    artifactType: "DOCUMENT",
    name: "Technical Documentation",
    category: "engineering",
    description: "System specification covering architecture, interfaces, constraints, and operations.",
    structureOutline: ["Overview", "System Architecture", "Interfaces & Data Contracts", "Security & Failure Modes", "Operations & Verification"],
    systemGuidance: "Include accurate code/API structures and explicit boundary conditions.",
    defaultContent: {
      markdown: "# Technical Specification\n\n## Overview\n\n## Architecture & Components\n\n## Interfaces & Schemas\n```json\n{}\n```\n\n## Security & Constraints\n\n## Verification & Operations\n",
    },
  },
  {
    id: "tpl_doc_project_plan",
    artifactType: "DOCUMENT",
    name: "Project Plan",
    category: "planning",
    description: "Execution roadmap with objectives, workstreams, owners, dependencies, and risk log.",
    structureOutline: ["Objectives", "Workstreams & Milestones", "Dependencies", "Risk Register", "Acceptance Criteria"],
    systemGuidance: "Break milestones into measurable deliverables and explicit dependencies.",
    defaultContent: {
      markdown: "# Project Plan\n\n## Objectives & Success Criteria\n\n## Phases & Milestones\n- [ ] Phase 1: \n\n## Dependencies\n\n## Risk Register\n| Risk | Likelihood | Mitigation |\n|---|---|---|\n| | | |\n",
    },
  },
  {
    id: "tpl_doc_case_study",
    artifactType: "DOCUMENT",
    name: "Case Study",
    category: "research",
    description: "Context, challenge, implementation approach, observed outcomes, and lessons learned.",
    structureOutline: ["Background", "Challenge", "Solution Approach", "Observed Outcomes", "Key Lessons"],
    systemGuidance: "Only cite metrics explicitly present in source materials.",
    defaultContent: {
      markdown: "# Case Study\n\n## Background\n\n## Challenge\n\n## Implementation Approach\n\n## Observed Outcomes\n\n## Lessons Learned\n",
    },
  },
  {
    id: "tpl_doc_meeting_notes",
    artifactType: "DOCUMENT",
    name: "Meeting Notes",
    category: "productivity",
    description: "Structured summary of agenda topics, key decisions, open questions, and action items.",
    structureOutline: ["Context & Participants", "Discussion Summary", "Decisions Made", "Action Items", "Open Questions"],
    systemGuidance: "Separate confirmed decisions from tentative discussion points and capture owners where given.",
    defaultContent: {
      markdown: "# Meeting Notes\n\n## Agenda & Context\n\n## Key Discussion Points\n\n## Decisions\n\n## Action Items\n- [ ] Action item (Owner / Target Date)\n\n## Open Questions\n",
    },
  },
  {
    id: "tpl_doc_study_guide",
    artifactType: "DOCUMENT",
    name: "Study Guide",
    category: "education",
    description: "Concept definitions, mental models, worked comparisons, and self-check review questions.",
    structureOutline: ["Core Concepts", "Definitions & Formulas", "Compare & Contrast", "Practice Questions", "Further Reading"],
    systemGuidance: "Explain concepts clearly from source material and provide grounded review prompts.",
    defaultContent: {
      markdown: "# Study Guide\n\n## Core Concepts\n\n## Key Definitions\n\n## Concept Comparisons\n\n## Review Questions\n1. \n",
    },
  },
  {
    id: "tpl_doc_professional_letter",
    artifactType: "DOCUMENT",
    name: "Professional Letter",
    category: "communication",
    description: "Clear formal correspondence structured around purpose, supporting context, and next step.",
    structureOutline: ["Recipient & Subject", "Opening Purpose", "Supporting Context", "Specific Request", "Closing"],
    systemGuidance: "Use clear respectful prose without placeholders masquerading as sent facts.",
    defaultContent: {
      markdown: "# Formal Correspondence\n\n**Subject:** \n\n**Opening**\nState purpose concisely.\n\n**Supporting Details**\nProvide verified background.\n\n**Requested Next Step**\n\n**Closing**\n",
    },
  },
];

function buildPresentationTemplate(
  id: string,
  name: string,
  category: string,
  description: string,
  slides: PresentationContentModel["slides"],
  theme: PresentationContentModel["theme"] = "slate"
): BuiltinArtifactTemplateSeed {
  const model: PresentationContentModel = {
    title: name,
    subtitle: description,
    theme,
    slideSize: "16:9",
    slides,
  };
  return {
    id,
    artifactType: "PRESENTATION",
    name,
    category,
    description,
    structureOutline: slides.map((s) => s.title),
    systemGuidance: `Generate a structured slide deck adhering strictly to source evidence for "${name}".`,
    defaultContent: model,
  };
}

export const BUILTIN_PRESENTATION_TEMPLATES: BuiltinArtifactTemplateSeed[] = [
  buildPresentationTemplate(
    "tpl_ppt_research",
    "Research Presentation",
    "research",
    "Evidence-first research deck with methodology, findings, table, and references.",
    [
      { id: "s1", layout: "title", title: "Research Findings Overview", subtitle: "Evidence & Analysis" },
      { id: "s2", layout: "section", title: "Scope & Research Questions", bullets: ["Primary research objective", "Corpus & verification constraints"] },
      { id: "s3", layout: "two_column", title: "Evidence Comparison", leftColumn: ["Supporting signals", "Verified claims"], rightColumn: ["Counter-evidence", "Open gaps"] },
      { id: "s4", layout: "table", title: "Source Summary Matrix", table: { headers: ["Source", "Type", "Key Finding"], rows: [["Source 1", "Primary", "Key observation"]] } },
      { id: "s5", layout: "conclusion", title: "Conclusions & Confidence" },
      { id: "s6", layout: "references", title: "References & Provenance", sourceRefs: [] },
    ],
    "cobalt"
  ),
  buildPresentationTemplate(
    "tpl_ppt_academic",
    "Academic Presentation",
    "academic",
    "Formal academic seminar deck covering hypothesis, methods, results, and bibliography.",
    [
      { id: "s1", layout: "title", title: "Academic Study Overview", subtitle: "Literature & Empirical Review" },
      { id: "s2", layout: "text", title: "Research Gap & Motivation", bullets: ["Prior literature baseline", "Unresolved question"] },
      { id: "s3", layout: "text", title: "Methodology", bullets: ["Dataset / corpus definition", "Analytical criteria"] },
      { id: "s4", layout: "chart", title: "Quantitative Results" },
      { id: "s5", layout: "conclusion", title: "Limitations & Future Work" },
      { id: "s6", layout: "references", title: "Bibliography", sourceRefs: [] },
    ],
    "ivory"
  ),
  buildPresentationTemplate(
    "tpl_ppt_executive",
    "Executive Briefing",
    "business",
    "Concise leadership briefing highlighting decision trade-offs and actions.",
    [
      { id: "s1", layout: "title", title: "Executive Briefing", subtitle: "Decision Overview" },
      { id: "s2", layout: "text", title: "Headline Takeaways", bullets: ["Takeaway 1", "Takeaway 2", "Takeaway 3"] },
      { id: "s3", layout: "two_column", title: "Options & Trade-Offs", leftColumn: ["Recommended option benefits"], rightColumn: ["Risks & dependencies"] },
      { id: "s4", layout: "conclusion", title: "Next Steps & Owners" },
    ],
    "slate"
  ),
  buildPresentationTemplate(
    "tpl_ppt_business_pitch",
    "Business Pitch",
    "business",
    "Structured proposal presentation covering problem, solution, differentiation, and execution plan.",
    [
      { id: "s1", layout: "title", title: "Strategic Proposal", subtitle: "Opportunity & Value Case" },
      { id: "s2", layout: "text", title: "Problem & Opportunity", bullets: ["Core pain point", "Evidence of demand"] },
      { id: "s3", layout: "text", title: "Solution Architecture", bullets: ["Key capabilities", "Differentiation"] },
      { id: "s4", layout: "table", title: "Execution Milestones", table: { headers: ["Phase", "Deliverable", "Metric"], rows: [["Phase 1", "Pilot", "Target KPI"]] } },
      { id: "s5", layout: "conclusion", title: "Summary & Ask" },
    ],
    "cobalt"
  ),
  buildPresentationTemplate(
    "tpl_ppt_market",
    "Market Research Deck",
    "business",
    "Market landscape, buyer segments, growth drivers, and cited data tables.",
    [
      { id: "s1", layout: "title", title: "Market Research Briefing", subtitle: "Landscape & Trends" },
      { id: "s2", layout: "text", title: "Key Market Drivers", bullets: ["Structural shift", "Adoption catalyst"] },
      { id: "s3", layout: "chart", title: "Segment Comparison" },
      { id: "s4", layout: "conclusion", title: "Implications & References" },
    ],
    "forest"
  ),
  buildPresentationTemplate(
    "tpl_ppt_competitive",
    "Competitive Analysis Deck",
    "business",
    "Objective competitor matrix comparing capabilities, positioning, and strategic whitespace.",
    [
      { id: "s1", layout: "title", title: "Competitive Landscape", subtitle: "Capability Benchmark" },
      { id: "s2", layout: "table", title: "Competitor Feature Matrix", table: { headers: ["Area", "Peer A", "Peer B"], rows: [["Coverage", "Yes", "Partial"]] } },
      { id: "s3", layout: "two_column", title: "Competitive Strengths & Gaps", leftColumn: ["Strengths observed"], rightColumn: ["Unaddressed gaps"] },
      { id: "s4", layout: "conclusion", title: "Positioning Takeaways" },
    ],
    "slate"
  ),
  buildPresentationTemplate(
    "tpl_ppt_architecture",
    "Technical Architecture Presentation",
    "engineering",
    "Engineering design deck covering system topology, contracts, security, and rollout.",
    [
      { id: "s1", layout: "title", title: "Technical Architecture Review", subtitle: "System Design & Contracts" },
      { id: "s2", layout: "text", title: "Design Goals & Constraints", bullets: ["Reliability & latency bounds", "Security & isolation rules"] },
      { id: "s3", layout: "two_column", title: "Component Topology", leftColumn: ["Core Engine & Storage"], rightColumn: ["Integrations & UI"] },
      { id: "s4", layout: "table", title: "API & Verification Matrix", table: { headers: ["Boundary", "Control", "Status"], rows: [["AuthZ", "Default-Deny", "Active"]] } },
      { id: "s5", layout: "conclusion", title: "Operational Readiness" },
    ],
    "slate"
  ),
  buildPresentationTemplate(
    "tpl_ppt_project_status",
    "Project Status Presentation",
    "planning",
    "Recurring status update covering completed milestones, active work, blockers, and next sprint.",
    [
      { id: "s1", layout: "title", title: "Project Status Update", subtitle: "Milestone & Risk Review" },
      { id: "s2", layout: "two_column", title: "Completed vs In Progress", leftColumn: ["Completed deliverables"], rightColumn: ["Active priorities"] },
      { id: "s3", layout: "table", title: "Risks & Blockers", table: { headers: ["Item", "Severity", "Mitigation"], rows: [["Item 1", "Low", "Monitored"]] } },
      { id: "s4", layout: "conclusion", title: "Next Period Plan" },
    ],
    "forest"
  ),
];

export const BUILTIN_SPREADSHEET_TEMPLATES: BuiltinArtifactTemplateSeed[] = [
  {
    id: "tpl_sheet_source_comparison",
    artifactType: "SPREADSHEET",
    name: "Source & Evidence Comparison",
    category: "research",
    description: "Structured research matrix comparing sources, credibility, claims, and scores.",
    structureOutline: ["Sources", "Summary Stats"],
    systemGuidance: "Compare verified sources without fabricating missing columns.",
    defaultContent: {
      title: "Source Comparison Workbook",
      activeSheetId: "sheet_sources",
      sheets: [
        {
          id: "sheet_sources",
          name: "Sources",
          freezeHeader: true,
          columns: [
            { key: "title", label: "Source Title", width: 28 },
            { key: "domain", label: "Domain", width: 20 },
            { key: "score", label: "Relevance", width: 12 },
          ],
          rows: [
            {
              title: { raw: "Primary Spec", valueType: "string" },
              domain: { raw: "example.org", valueType: "string" },
              score: { raw: 90, valueType: "number" },
            },
            {
              title: { raw: "Average Score", valueType: "string" },
              domain: { raw: "", valueType: "string" },
              score: { raw: "=AVERAGE(C2:C2)", formula: "=AVERAGE(C2:C2)", valueType: "formula" },
            },
          ],
        },
      ],
    } satisfies SpreadsheetWorkbookModel,
  },
];

export function listAllBuiltinArtifactTemplates(): ArtifactTemplateRecord[] {
  const all = [
    ...BUILTIN_DOCUMENT_TEMPLATES,
    ...BUILTIN_PRESENTATION_TEMPLATES,
    ...BUILTIN_SPREADSHEET_TEMPLATES,
  ];
  return all.map((t) => ({
    ...t,
    ownerScope: "BUILTIN_GLOBAL",
    isBuiltin: true,
    createdAt: ts,
    updatedAt: ts,
  }));
}
