import type { ParsedSkillPackage, SkillVariableDefinition } from "../../core/skills";
import { ResearchError } from "../errors";

const MAX_PACKAGE_FILES = 24;
const MAX_SINGLE_FILE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024;

export function slugifyName(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "custom-item";
}

export function validateSafeRelativePackagePath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/").trim();
  if (!normalized) {
    throw new ResearchError("Empty package file path rejected", "invalid_request", { statusCode: 400 });
  }
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new ResearchError(`Absolute archive path rejected: ${rawPath}`, "unsafe_url", {
      statusCode: 400,
    });
  }
  const segments = normalized.split("/").filter(Boolean);
  if (segments.some((s) => s === "." || s === ".." || s.includes("\0"))) {
    throw new ResearchError(`Path traversal rejected: ${rawPath}`, "unsafe_url", { statusCode: 400 });
  }
  if (normalized.includes("->") || normalized.startsWith("~")) {
    throw new ResearchError(`Unsafe symbolic/home path rejected: ${rawPath}`, "unsafe_url", {
      statusCode: 400,
    });
  }
  return segments.join("/");
}

function parseSimpleYamlFrontmatter(yamlBlock: string): Record<string, unknown> {
  if (/!!(?:js|python|ruby|binary|object)|__proto__|constructor\s*:|prototype\s*:|&\w+|\*\w+/i.test(yamlBlock)) {
    throw new ResearchError(
      "Dangerous or unsupported YAML construct rejected in SKILL.md frontmatter",
      "invalid_request",
      { statusCode: 400 }
    );
  }

  const root: Record<string, unknown> = {};
  const lines = yamlBlock.replace(/\r\n/g, "\n").split("\n");
  let currentSection: string | null = null;
  let currentSectionObj: Record<string, unknown> | null = null;
  let currentArrayKey: string | null = null;
  let currentArray: unknown[] | null = null;

  const stripQuotes = (val: string) => {
    const trimmed = val.trim();
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed.slice(1, -1);
    }
    return trimmed;
  };

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith("#")) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const trimmed = rawLine.trim();

    if (indent === 0) {
      currentSection = null;
      currentSectionObj = null;
      currentArrayKey = null;
      currentArray = null;
      const idx = trimmed.indexOf(":");
      if (idx === -1) continue;
      const key = trimmed.slice(0, idx).trim();
      const rest = trimmed.slice(idx + 1).trim();
      if (!rest) {
        currentSection = key;
        currentSectionObj = {};
        root[key] = currentSectionObj;
      } else if (rest.startsWith("[") && rest.endsWith("]")) {
        root[key] = rest
          .slice(1, -1)
          .split(",")
          .map((item) => stripQuotes(item))
          .filter(Boolean);
      } else if (rest === "true" || rest === "false") {
        root[key] = rest === "true";
      } else {
        root[key] = stripQuotes(rest);
      }
      continue;
    }

    if (trimmed.startsWith("- ")) {
      const itemVal = stripQuotes(trimmed.slice(2));
      if (currentArrayKey && currentArray) {
        currentArray.push(itemVal);
      } else if (currentSection) {
        const existing = root[currentSection];
        if (!Array.isArray(existing)) {
          root[currentSection] = [itemVal];
        } else {
          existing.push(itemVal);
        }
      }
      continue;
    }

    if (currentSection && currentSectionObj) {
      const idx = trimmed.indexOf(":");
      if (idx === -1) continue;
      const key = trimmed.slice(0, idx).trim();
      const rest = trimmed.slice(idx + 1).trim();
      if (!rest) {
        currentArrayKey = key;
        currentArray = [];
        currentSectionObj[key] = currentArray;
      } else if (rest.startsWith("[") && rest.endsWith("]")) {
        currentArrayKey = null;
        currentArray = null;
        currentSectionObj[key] = rest
          .slice(1, -1)
          .split(",")
          .map((item) => stripQuotes(item))
          .filter(Boolean);
      } else if (rest === "true" || rest === "false") {
        currentArrayKey = null;
        currentArray = null;
        currentSectionObj[key] = rest === "true";
      } else {
        currentArrayKey = null;
        currentArray = null;
        currentSectionObj[key] = stripQuotes(rest);
      }
    }
  }

  return root;
}

export function extractPlaceholderNames(markdown: string): string[] {
  const found = new Set<string>();
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

export function parseSkillMdPackage(params: {
  rawSkillMd: string;
  resources?: Array<{ relativePath: string; contentText: string }>;
}): ParsedSkillPackage {
  const raw = params.rawSkillMd.replace(/\r\n/g, "\n").trim();
  if (!raw) {
    throw new ResearchError("SKILL.md content cannot be empty", "invalid_request", { statusCode: 400 });
  }
  if (Buffer.byteLength(raw, "utf8") > MAX_SINGLE_FILE_BYTES) {
    throw new ResearchError("SKILL.md exceeds maximum 64KB limit", "invalid_request", { statusCode: 400 });
  }

  let frontmatter: Record<string, unknown> = {};
  let body = raw;
  if (raw.startsWith("---\n")) {
    const endIdx = raw.indexOf("\n---", 4);
    if (endIdx === -1) {
      throw new ResearchError("Unterminated YAML frontmatter block in SKILL.md", "invalid_request", {
        statusCode: 400,
      });
    }
    const yamlBlock = raw.slice(4, endIdx);
    frontmatter = parseSimpleYamlFrontmatter(yamlBlock);
    body = raw.slice(endIdx + 4).replace(/^\s*\n/, "").trim();
  }

  const name = typeof frontmatter.name === "string" && frontmatter.name.trim()
    ? frontmatter.name.trim().slice(0, 120)
    : (() => {
        const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
        return (heading || "Imported Skill").slice(0, 120);
      })();

  const description = typeof frontmatter.description === "string" && frontmatter.description.trim()
    ? frontmatter.description.trim().slice(0, 800)
    : body.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim().slice(0, 400) ||
      `Imported skill package: ${name}`;

  const metadata =
    frontmatter.metadata && typeof frontmatter.metadata === "object" && !Array.isArray(frontmatter.metadata)
      ? (frontmatter.metadata as Record<string, unknown>)
      : {};

  const category =
    typeof metadata.category === "string"
      ? metadata.category
      : typeof frontmatter.category === "string"
        ? frontmatter.category
        : "general";

  const tagsRaw = Array.isArray(metadata.tags)
    ? metadata.tags
    : Array.isArray(frontmatter.tags)
      ? frontmatter.tags
      : [];
  const tags = tagsRaw.map((t) => String(t).trim()).filter(Boolean).slice(0, 20);

  const requestedToolsRaw = Array.isArray(metadata.requested_tools)
    ? metadata.requested_tools
    : Array.isArray(frontmatter.requested_tools)
      ? frontmatter.requested_tools
      : [];
  const requestedTools = requestedToolsRaw.map((t) => String(t).trim()).filter(Boolean).slice(0, 24);

  const placeholderNames = extractPlaceholderNames(body);
  const variables: SkillVariableDefinition[] = placeholderNames.map((v) => ({
    name: v,
    label: v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    type: "string",
    required: true,
  }));

  const warnings: string[] = [];
  let inertScriptsDetected = false;
  let totalBytes = Buffer.byteLength(raw, "utf8");
  const rawResources = params.resources ?? [];
  if (rawResources.length > MAX_PACKAGE_FILES) {
    throw new ResearchError(
      `Skill package exceeds maximum file count (${MAX_PACKAGE_FILES})`,
      "invalid_request",
      { statusCode: 400 }
    );
  }

  const resources: ParsedSkillPackage["resources"] = [];
  for (const resItem of rawResources) {
    const safePath = validateSafeRelativePackagePath(resItem.relativePath);
    const size = Buffer.byteLength(resItem.contentText, "utf8");
    if (size > MAX_SINGLE_FILE_BYTES) {
      throw new ResearchError(`Resource file ${safePath} exceeds 64KB limit`, "invalid_request", {
        statusCode: 400,
      });
    }
    totalBytes += size;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new ResearchError(`Total package size exceeds 256KB limit`, "invalid_request", {
        statusCode: 400,
      });
    }
    const isScript =
      safePath.startsWith("scripts/") ||
      /\.(?:sh|bash|ps1|py|js|ts|rb|bat|cmd|exe)$/i.test(safePath);
    if (isScript) {
      inertScriptsDetected = true;
    }
    const resourceKind = isScript
      ? "script_inert"
      : safePath.startsWith("assets/")
        ? "asset"
        : "reference";
    resources.push({
      relativePath: safePath,
      resourceKind,
      mimeType: safePath.endsWith(".md") ? "text/markdown" : "text/plain",
      contentText: resItem.contentText,
    });
  }

  if (inertScriptsDetected) {
    warnings.push(
      "Imported scripts are stored strictly as inert reference text and cannot be executed."
    );
  }
  if (requestedTools.length > 0) {
    warnings.push(
      `Requested tools (${requestedTools.join(", ")}) require explicit policy review and cannot auto-grant permissions.`
    );
  }

  return {
    name,
    slug: slugifyName(name),
    description,
    category,
    versionLabel: typeof metadata.version === "string" ? metadata.version : undefined,
    tags,
    instructionsMarkdown: body,
    rawSkillMd: raw,
    variables,
    requestedTools,
    requiredCapabilities: Array.isArray(metadata.required_capabilities)
      ? metadata.required_capabilities.map((x) => String(x))
      : [],
    outputFormat:
      metadata.output_format === "json" ||
      metadata.output_format === "checklist" ||
      metadata.output_format === "report" ||
      metadata.output_format === "notes"
        ? metadata.output_format
        : "markdown",
    knowledgeRequired: Boolean(metadata.knowledge_required),
    citationRequired: Boolean(metadata.citation_required),
    executionConstraints:
      typeof metadata.execution_constraints === "string" ? metadata.execution_constraints : undefined,
    resources,
    warnings,
    inertScriptsDetected,
  };
}

export function renderSkillMdExport(skill: {
  name: string;
  description: string;
  category: string;
  version: number;
  tags: string[];
  outputFormat: string;
  requestedTools: string[];
  knowledgeRequired: boolean;
  citationRequired: boolean;
  instructionsMarkdown: string;
}): string {
  const lines = [
    "---",
    `name: ${JSON.stringify(skill.name)}`,
    `description: ${JSON.stringify(skill.description)}`,
    "metadata:",
    `  version: "v${skill.version}"`,
    `  category: ${JSON.stringify(skill.category)}`,
    `  output_format: ${JSON.stringify(skill.outputFormat)}`,
    `  knowledge_required: ${skill.knowledgeRequired ? "true" : "false"}`,
    `  citation_required: ${skill.citationRequired ? "true" : "false"}`,
  ];
  if (skill.tags.length > 0) {
    lines.push("  tags:");
    for (const tag of skill.tags) lines.push(`    - ${JSON.stringify(tag)}`);
  }
  if (skill.requestedTools.length > 0) {
    lines.push("  requested_tools:");
    for (const tool of skill.requestedTools) lines.push(`    - ${JSON.stringify(tool)}`);
  }
  lines.push("---", "", skill.instructionsMarkdown);
  return lines.join("\n");
}

export function substituteSkillVariables(
  template: string,
  variables: SkillVariableDefinition[],
  inputs: Record<string, unknown>
): { resolvedText: string; resolvedInputs: Record<string, string>; missingRequired: string[]; unresolvedPlaceholders: string[] } {
  const missingRequired: string[] = [];
  const resolvedInputs: Record<string, string> = {};

  for (const def of variables) {
    const raw = inputs[def.name] !== undefined ? inputs[def.name] : def.defaultValue;
    const hasValue =
      raw !== undefined &&
      raw !== null &&
      (typeof raw !== "string" || raw.trim().length > 0) &&
      (!Array.isArray(raw) || raw.length > 0);
    if (!hasValue) {
      if (def.required) {
        missingRequired.push(def.name);
      }
      continue;
    }

    if (def.type === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) {
        throw new ResearchError(`Skill parameter "${def.name}" must be a valid number`, "invalid_request", { statusCode: 400 });
      }
      resolvedInputs[def.name] = String(n);
    } else if (def.type === "boolean") {
      resolvedInputs[def.name] = String(Boolean(raw));
    } else if (def.type === "enum" && def.enumOptions && def.enumOptions.length > 0) {
      const s = String(raw);
      if (!def.enumOptions.includes(s)) {
        throw new ResearchError(
          `Skill parameter "${def.name}" must be one of: ${def.enumOptions.join(", ")}`,
          "invalid_request",
          { statusCode: 400 }
        );
      }
      resolvedInputs[def.name] = s;
    } else if (Array.isArray(raw)) {
      resolvedInputs[def.name] = raw.map((x) => String(x)).join(", ");
    } else {
      resolvedInputs[def.name] = String(raw);
    }
  }

  for (const [k, v] of Object.entries(inputs)) {
    if (resolvedInputs[k] === undefined && v !== undefined && v !== null) {
      resolvedInputs[k] = Array.isArray(v) ? v.map((x) => String(x)).join(", ") : String(v);
    }
  }

  const unresolvedSet = new Set<string>();
  const resolvedText = template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    if (resolvedInputs[key] !== undefined) {
      return resolvedInputs[key];
    }
    unresolvedSet.add(key);
    return `{{${key}}}`;
  });

  return {
    resolvedText,
    resolvedInputs,
    missingRequired,
    unresolvedPlaceholders: Array.from(unresolvedSet),
  };
}
