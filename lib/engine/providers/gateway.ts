import type { AIProviderAdapter, CatalogModelRecord } from "../../core/contracts";
import type {
  ApiKeys,
  LLMRequestOptions,
  LLMResponse,
  ProviderId,
  StreamCallback,
} from "../types";
import { NVIDIA_BASE_URL, OPENROUTER_BASE_URL } from "../config";
import { ResearchError } from "../errors";
import { nvidiaWithRetry } from "./nvidia";
import { openrouterWithRetry } from "./openrouter";
import { anthropicWithRetry, discoverAnthropicModels } from "./anthropic";
import { geminiWithRetry, discoverGeminiModels } from "./gemini";
import { discoverOpenAICompatModels, openaiCompatWithRetry } from "./openai-compat";
import {
  PROVIDER_DESCRIPTORS,
  getEnvApiKeyForProvider,
  getEnvBaseUrlForProvider,
} from "./endpoints";

export function resolveProviderCredentialFromKeys(
  providerId: ProviderId,
  apiKeys: ApiKeys
): { configured: boolean; apiKey: string; baseUrl: string } {
  const descriptor = PROVIDER_DESCRIPTORS[providerId];
  const explicitKey =
    apiKeys.providerKeys?.[providerId] ??
    (providerId === "nvidia"
      ? apiKeys.nvidiaKey
      : providerId === "openrouter"
        ? apiKeys.openrouterKey
        : undefined);
  const resolvedKey = explicitKey ?? getEnvApiKeyForProvider(providerId) ?? "";
  const resolvedBase =
    apiKeys.providerBaseUrls?.[providerId] ??
    getEnvBaseUrlForProvider(providerId) ??
    descriptor.defaultBaseUrl;

  if (!descriptor.requiresApiKey) {
    return {
      configured: Boolean(resolvedBase),
      apiKey: resolvedKey,
      baseUrl: resolvedBase,
    };
  }

  return {
    configured: resolvedKey.trim().length > 0 && (descriptor.supportsCustomBaseUrl ? Boolean(resolvedBase) : true),
    apiKey: resolvedKey,
    baseUrl: resolvedBase,
  };
}

class OpenRouterAdapter implements AIProviderAdapter {
  readonly providerId: ProviderId = "openrouter";

  isConfigured(apiKeys: ApiKeys): boolean {
    return resolveProviderCredentialFromKeys("openrouter", apiKeys).configured;
  }

  complete(apiKey: string, options: LLMRequestOptions): Promise<LLMResponse> {
    return openrouterWithRetry(apiKey, { ...options, stream: false });
  }

  stream(
    apiKey: string,
    options: LLMRequestOptions,
    onChunk: StreamCallback
  ): Promise<LLMResponse> {
    return openrouterWithRetry(apiKey, { ...options, stream: true }, onChunk);
  }

  discoverModels(
    apiKey: string,
    baseUrl: string = OPENROUTER_BASE_URL,
    signal?: AbortSignal
  ): Promise<CatalogModelRecord[]> {
    return discoverOpenAICompatModels("openrouter", baseUrl, apiKey, signal);
  }
}

class NvidiaAdapter implements AIProviderAdapter {
  readonly providerId: ProviderId = "nvidia";

  isConfigured(apiKeys: ApiKeys): boolean {
    return resolveProviderCredentialFromKeys("nvidia", apiKeys).configured;
  }

  complete(apiKey: string, options: LLMRequestOptions): Promise<LLMResponse> {
    return nvidiaWithRetry(apiKey, { ...options, stream: false });
  }

  stream(
    apiKey: string,
    options: LLMRequestOptions,
    onChunk: StreamCallback
  ): Promise<LLMResponse> {
    return nvidiaWithRetry(apiKey, { ...options, stream: true }, onChunk);
  }

  discoverModels(
    apiKey: string,
    baseUrl: string = NVIDIA_BASE_URL,
    signal?: AbortSignal
  ): Promise<CatalogModelRecord[]> {
    return discoverOpenAICompatModels("nvidia", baseUrl, apiKey, signal);
  }
}

class OpenAICompatAdapter implements AIProviderAdapter {
  constructor(readonly providerId: ProviderId) {}

  isConfigured(apiKeys: ApiKeys): boolean {
    return resolveProviderCredentialFromKeys(this.providerId, apiKeys).configured;
  }

  complete(apiKey: string, options: LLMRequestOptions): Promise<LLMResponse> {
    const baseUrl =
      options.baseUrl ?? PROVIDER_DESCRIPTORS[this.providerId].defaultBaseUrl;
    if (!baseUrl) {
      throw new ResearchError(
        `${PROVIDER_DESCRIPTORS[this.providerId].displayName} base URL is missing`,
        "provider_auth",
        { provider: this.providerId, providerCode: "MISSING_CONFIGURATION", retryable: false }
      );
    }
    return openaiCompatWithRetry(this.providerId, baseUrl, apiKey, {
      ...options,
      stream: false,
    });
  }

  stream(
    apiKey: string,
    options: LLMRequestOptions,
    onChunk: StreamCallback
  ): Promise<LLMResponse> {
    const baseUrl =
      options.baseUrl ?? PROVIDER_DESCRIPTORS[this.providerId].defaultBaseUrl;
    if (!baseUrl) {
      throw new ResearchError(
        `${PROVIDER_DESCRIPTORS[this.providerId].displayName} base URL is missing`,
        "provider_auth",
        { provider: this.providerId, providerCode: "MISSING_CONFIGURATION", retryable: false }
      );
    }
    return openaiCompatWithRetry(
      this.providerId,
      baseUrl,
      apiKey,
      { ...options, stream: true },
      onChunk
    );
  }

  discoverModels(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal
  ): Promise<CatalogModelRecord[]> {
    const targetBase = baseUrl || PROVIDER_DESCRIPTORS[this.providerId].defaultBaseUrl;
    if (!targetBase) {
      return Promise.resolve([]);
    }
    return discoverOpenAICompatModels(this.providerId, targetBase, apiKey, signal);
  }
}

class AnthropicAdapter implements AIProviderAdapter {
  readonly providerId: ProviderId = "anthropic";

  isConfigured(apiKeys: ApiKeys): boolean {
    return resolveProviderCredentialFromKeys("anthropic", apiKeys).configured;
  }

  complete(apiKey: string, options: LLMRequestOptions): Promise<LLMResponse> {
    return anthropicWithRetry(apiKey, { ...options, stream: false }, undefined, options.baseUrl);
  }

  stream(
    apiKey: string,
    options: LLMRequestOptions,
    onChunk: StreamCallback
  ): Promise<LLMResponse> {
    return anthropicWithRetry(apiKey, { ...options, stream: true }, onChunk, options.baseUrl);
  }

  discoverModels(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal
  ): Promise<CatalogModelRecord[]> {
    return discoverAnthropicModels(apiKey, baseUrl, signal);
  }
}

class GeminiAdapter implements AIProviderAdapter {
  readonly providerId: ProviderId = "gemini";

  isConfigured(apiKeys: ApiKeys): boolean {
    return resolveProviderCredentialFromKeys("gemini", apiKeys).configured;
  }

  complete(apiKey: string, options: LLMRequestOptions): Promise<LLMResponse> {
    return geminiWithRetry(apiKey, { ...options, stream: false }, undefined, options.baseUrl);
  }

  stream(
    apiKey: string,
    options: LLMRequestOptions,
    onChunk: StreamCallback
  ): Promise<LLMResponse> {
    return geminiWithRetry(apiKey, { ...options, stream: true }, onChunk, options.baseUrl);
  }

  discoverModels(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal
  ): Promise<CatalogModelRecord[]> {
    return discoverGeminiModels(apiKey, baseUrl, signal);
  }
}

const ADAPTERS: Record<ProviderId, AIProviderAdapter> = {
  openrouter: new OpenRouterAdapter(),
  nvidia: new NvidiaAdapter(),
  openai: new OpenAICompatAdapter("openai"),
  anthropic: new AnthropicAdapter(),
  gemini: new GeminiAdapter(),
  deepseek: new OpenAICompatAdapter("deepseek"),
  groq: new OpenAICompatAdapter("groq"),
  mistral: new OpenAICompatAdapter("mistral"),
  together: new OpenAICompatAdapter("together"),
  xai: new OpenAICompatAdapter("xai"),
  cerebras: new OpenAICompatAdapter("cerebras"),
  huggingface: new OpenAICompatAdapter("huggingface"),
  ollama: new OpenAICompatAdapter("ollama"),
  lmstudio: new OpenAICompatAdapter("lmstudio"),
  custom_openai: new OpenAICompatAdapter("custom_openai"),
};

type ProviderExecuteOverrideFn = (params: {
  providerId: ProviderId;
  apiKeys: ApiKeys;
  options: LLMRequestOptions;
  onChunk?: StreamCallback;
}) => Promise<LLMResponse>;

let providerExecuteOverrideForTest: ProviderExecuteOverrideFn | null = null;

export function setProviderExecuteOverrideForTest(fn: ProviderExecuteOverrideFn | null): void {
  providerExecuteOverrideForTest = fn;
}

export class ProviderGateway {
  getAdapter(providerId: ProviderId): AIProviderAdapter {
    const adapter = ADAPTERS[providerId];
    if (!adapter) {
      throw new ResearchError(`Unsupported AI provider: ${providerId}`, "invalid_request", {
        provider: providerId,
        providerCode: "MODEL_NOT_SUPPORTED",
        statusCode: 400,
        retryable: false,
      });
    }
    return adapter;
  }

  async execute(params: {
    providerId: ProviderId;
    apiKeys: ApiKeys;
    options: LLMRequestOptions;
    onChunk?: StreamCallback;
  }): Promise<LLMResponse> {
    if (providerExecuteOverrideForTest) {
      return providerExecuteOverrideForTest(params);
    }
    const { providerId, apiKeys, options, onChunk } = params;
    const descriptor = PROVIDER_DESCRIPTORS[providerId];
    const cred = resolveProviderCredentialFromKeys(providerId, apiKeys);
    if (!cred.configured) {
      throw new ResearchError(
        `${descriptor.displayName} is not configured`,
        "provider_auth",
        {
          provider: providerId,
          providerCode: "MISSING_CONFIGURATION",
          model: options.model,
          statusCode: 400,
          retryable: false,
        }
      );
    }

    const adapter = this.getAdapter(providerId);
    const execOptions: LLMRequestOptions = {
      ...options,
      provider: providerId,
      baseUrl: options.baseUrl ?? cred.baseUrl,
    };

    if (execOptions.stream && onChunk && adapter.stream) {
      return adapter.stream(cred.apiKey, execOptions, onChunk);
    }
    return adapter.complete(cred.apiKey, { ...execOptions, stream: false });
  }

  async discoverModels(params: {
    providerId: ProviderId;
    apiKeys: ApiKeys;
    signal?: AbortSignal;
  }): Promise<CatalogModelRecord[]> {
    const { providerId, apiKeys, signal } = params;
    const cred = resolveProviderCredentialFromKeys(providerId, apiKeys);
    if (!cred.configured) {
      return [];
    }
    const adapter = this.getAdapter(providerId);
    if (!adapter.discoverModels) {
      return [];
    }
    return adapter.discoverModels(cred.apiKey, cred.baseUrl, signal);
  }
}

export const providerGateway = new ProviderGateway();
