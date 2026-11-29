import type { ProviderDescriptor } from "../../core/contracts";
import type { ProviderId } from "../types";
import { ResearchError } from "../errors";
import { validateOutboundUrl } from "../fetch/url-security";

export const PROVIDER_DESCRIPTORS: Record<ProviderId, ProviderDescriptor> = {
  openrouter: {
    id: "openrouter",
    displayName: "OpenRouter",
    transport: "openrouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["OPENROUTER_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Multi-model router supporting free and paid models with unified API.",
  },
  nvidia: {
    id: "nvidia",
    displayName: "NVIDIA NIM",
    transport: "nvidia",
    defaultBaseUrl: "https://integrate.api.nvidia.com/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["NVIDIA_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: false,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "NVIDIA hosted inference microservices (OpenAI-compatible endpoint).",
  },
  openai: {
    id: "openai",
    displayName: "OpenAI",
    transport: "openai_compat",
    defaultBaseUrl: "https://api.openai.com/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["OPENAI_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: true,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Official OpenAI Chat Completions API.",
  },
  anthropic: {
    id: "anthropic",
    displayName: "Anthropic",
    transport: "anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["ANTHROPIC_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: false,
    docsNote: "Official Anthropic Messages API (anthropic-version: 2023-06-01).",
  },
  gemini: {
    id: "gemini",
    displayName: "Google Gemini",
    transport: "gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: true,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Official Gemini Generative Language API with multimodal inlineData.",
  },
  deepseek: {
    id: "deepseek",
    displayName: "DeepSeek",
    transport: "openai_compat",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["DEEPSEEK_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: false,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "DeepSeek OpenAI-compatible API.",
  },
  groq: {
    id: "groq",
    displayName: "Groq",
    transport: "openai_compat",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["GROQ_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Groq low-latency OpenAI-compatible API.",
  },
  mistral: {
    id: "mistral",
    displayName: "Mistral AI",
    transport: "openai_compat",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["MISTRAL_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Mistral La Plateforme OpenAI-compatible API.",
  },
  together: {
    id: "together",
    displayName: "Together AI",
    transport: "openai_compat",
    defaultBaseUrl: "https://api.together.xyz/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["TOGETHER_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Together inference OpenAI-compatible endpoint.",
  },
  xai: {
    id: "xai",
    displayName: "xAI",
    transport: "openai_compat",
    defaultBaseUrl: "https://api.x.ai/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["XAI_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "xAI Grok OpenAI-compatible API.",
  },
  cerebras: {
    id: "cerebras",
    displayName: "Cerebras",
    transport: "openai_compat",
    defaultBaseUrl: "https://api.cerebras.ai/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["CEREBRAS_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: false,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Cerebras Wafer-Scale OpenAI-compatible inference API.",
  },
  huggingface: {
    id: "huggingface",
    displayName: "Hugging Face Inference",
    transport: "openai_compat",
    defaultBaseUrl: "https://router.huggingface.co/v1",
    supportsCustomBaseUrl: false,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["HF_TOKEN", "HUGGINGFACE_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: false,
    docsNote: "Hugging Face Inference Providers unified OpenAI-compatible router.",
  },
  ollama: {
    id: "ollama",
    displayName: "Ollama (Remote)",
    transport: "openai_compat",
    defaultBaseUrl: "",
    supportsCustomBaseUrl: true,
    requiresApiKey: false,
    isLocalProvider: true,
    envKeyNames: ["OLLAMA_BASE_URL", "OLLAMA_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Remote Ollama OpenAI-compatible endpoint (private/local hosts require server allowlist).",
  },
  lmstudio: {
    id: "lmstudio",
    displayName: "LM Studio (Remote)",
    transport: "openai_compat",
    defaultBaseUrl: "",
    supportsCustomBaseUrl: true,
    requiresApiKey: false,
    isLocalProvider: true,
    envKeyNames: ["LMSTUDIO_BASE_URL", "LMSTUDIO_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: true,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: true,
    docsNote: "Remote LM Studio OpenAI-compatible endpoint (private/local hosts require server allowlist).",
  },
  custom_openai: {
    id: "custom_openai",
    displayName: "Custom OpenAI-Compatible",
    transport: "openai_compat",
    defaultBaseUrl: "",
    supportsCustomBaseUrl: true,
    requiresApiKey: true,
    isLocalProvider: false,
    envKeyNames: ["CUSTOM_OPENAI_BASE_URL", "CUSTOM_OPENAI_API_KEY"],
    supportsModelDiscovery: true,
    supportsVision: false,
    supportsAudio: false,
    supportsTools: true,
    supportsStructuredOutput: false,
    docsNote: "User-configured OpenAI-compatible HTTPS API endpoint.",
  },
};

export function getAllowedLocalModelHosts(): string[] {
  const raw = process.env.RESEARCH_ALLOWED_LOCAL_MODEL_HOSTS || "";
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Validates and normalizes a provider base URL, enforcing SSRF rules for external endpoints
 * and an explicit server-side allowlist for private/local endpoints.
 */
export async function validateProviderBaseUrl(
  providerId: ProviderId,
  rawBaseUrl?: string | null
): Promise<string> {
  const descriptor = PROVIDER_DESCRIPTORS[providerId];
  const candidate = rawBaseUrl?.trim() || "";

  if (!candidate) {
    if (descriptor.defaultBaseUrl) {
      return descriptor.defaultBaseUrl;
    }
    throw new ResearchError(
      `${descriptor.displayName} requires an explicit base URL`,
      "invalid_request",
      { provider: providerId, statusCode: 400, retryable: false }
    );
  }

  if (!descriptor.supportsCustomBaseUrl) {
    // Non-custom providers are pinned to their official base URL to prevent credential exfiltration.
    if (candidate.replace(/\/+$/, "") !== descriptor.defaultBaseUrl) {
      throw new ResearchError(
        `${descriptor.displayName} base URL cannot be overridden for security`,
        "invalid_request",
        { provider: providerId, statusCode: 400, retryable: false }
      );
    }
    return descriptor.defaultBaseUrl;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new ResearchError("Invalid provider base URL", "invalid_request", {
      provider: providerId,
      statusCode: 400,
      retryable: false,
    });
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ResearchError("Provider URL must use https:// or http://", "unsafe_url", {
      provider: providerId,
      statusCode: 400,
      retryable: false,
    });
  }
  if (parsed.username || parsed.password) {
    throw new ResearchError("Provider URL must not contain embedded credentials", "unsafe_url", {
      provider: providerId,
      statusCode: 400,
      retryable: false,
    });
  }

  const normalized = candidate.replace(/\/+$/, "");
  const originLower = parsed.origin.toLowerCase();
  const hostPortLower = parsed.host.toLowerCase();
  const hostnameLower = parsed.hostname.toLowerCase();
  const allowedLocal = getAllowedLocalModelHosts();
  const matchesLocalAllowlist = allowedLocal.some(
    (entry) => entry === originLower || entry === hostPortLower || entry === hostnameLower
  );

  if (matchesLocalAllowlist) {
    return normalized;
  }

  if (parsed.protocol !== "https:") {
    throw new ResearchError(
      "Custom remote provider endpoints must use https:// (or be explicitly listed in RESEARCH_ALLOWED_LOCAL_MODEL_HOSTS)",
      "unsafe_url",
      { provider: providerId, statusCode: 400, retryable: false }
    );
  }

  // Enforce public DNS / non-private-IP SSRF checks
  await validateOutboundUrl(normalized);
  return normalized;
}

export function getEnvApiKeyForProvider(providerId: ProviderId): string | undefined {
  const descriptor = PROVIDER_DESCRIPTORS[providerId];
  for (const envName of descriptor.envKeyNames) {
    if (envName.endsWith("_BASE_URL")) continue;
    const val = process.env[envName]?.trim();
    if (val) return val;
  }
  return undefined;
}

export function getEnvBaseUrlForProvider(providerId: ProviderId): string | undefined {
  const descriptor = PROVIDER_DESCRIPTORS[providerId];
  for (const envName of descriptor.envKeyNames) {
    if (!envName.endsWith("_BASE_URL")) continue;
    const val = process.env[envName]?.trim();
    if (val) return val.replace(/\/+$/, "");
  }
  return descriptor.defaultBaseUrl || undefined;
}
