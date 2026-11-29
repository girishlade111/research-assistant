export type ErrorKind =
  | "invalid_request"
  | "unauthorized"
  | "rate_limited"
  | "provider_unavailable"
  | "provider_auth"
  | "provider_timeout"
  | "provider_rate_limit"
  | "search_unavailable"
  | "search_empty"
  | "crawl_unavailable"
  | "crawl_blocked"
  | "unsafe_url"
  | "invalid_extracted_content"
  | "invalid_model_response"
  | "insufficient_evidence"
  | "citation_validation_failed"
  | "budget_exhausted"
  | "research_cancelled"
  | "worker_failure"
  | "persistence_failure"
  | "internal_error"
  // Legacy aliases preserved for backward compatibility
  | "rate_limit"
  | "auth"
  | "network"
  | "provider_down"
  | "token_exceeded"
  | "parse_error"
  | "unknown";

export type ProviderErrorCode =
  | "INVALID_CREDENTIALS"
  | "MISSING_CONFIGURATION"
  | "MODEL_UNAVAILABLE"
  | "MODEL_NOT_SUPPORTED"
  | "RATE_LIMITED"
  | "QUOTA_EXHAUSTED"
  | "BILLING_REQUIRED"
  | "PROVIDER_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "REQUEST_TIMEOUT"
  | "CONTEXT_LIMIT_EXCEEDED"
  | "INVALID_PROVIDER_RESPONSE"
  | "STREAM_INTERRUPTED"
  | "REQUEST_CANCELLED"
  | "UNKNOWN_PROVIDER_ERROR";

export class ResearchError extends Error {
  readonly kind: ErrorKind;
  readonly provider?: string;
  readonly providerCode?: ProviderErrorCode;
  readonly model?: string;
  readonly statusCode?: number;
  readonly retryAfterMs?: number;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    kind: ErrorKind,
    options?: {
      provider?: string;
      providerCode?: ProviderErrorCode;
      model?: string;
      statusCode?: number;
      retryAfterMs?: number;
      retryable?: boolean;
      details?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = "ResearchError";
    this.kind = kind;
    this.provider = options?.provider;
    this.providerCode = options?.providerCode;
    this.model = options?.model;
    this.statusCode = options?.statusCode;
    this.retryAfterMs =
      options?.retryAfterMs ??
      (typeof options?.details?.retryAfterMs === "number"
        ? options.details.retryAfterMs
        : undefined);
    this.details = options?.details;
    this.retryable =
      options?.retryable !== undefined
        ? options.retryable
        : isRetryable(kind, options?.statusCode);
  }
}

function isRetryable(kind: ErrorKind, statusCode?: number): boolean {
  if (
    kind === "rate_limit" ||
    kind === "rate_limited" ||
    kind === "provider_rate_limit" ||
    kind === "network" ||
    kind === "provider_down" ||
    kind === "provider_unavailable" ||
    kind === "provider_timeout" ||
    kind === "search_unavailable" ||
    kind === "crawl_unavailable" ||
    kind === "parse_error" ||
    kind === "invalid_model_response"
  ) {
    return true;
  }
  if (statusCode && statusCode >= 500) return true;
  return false;
}

export function classifyError(error: unknown, provider?: string): ResearchError {
  if (error instanceof ResearchError) return error;

  if (error instanceof DOMException && error.name === "TimeoutError") {
    return new ResearchError("Request timed out", "provider_timeout", {
      provider,
      providerCode: "REQUEST_TIMEOUT",
    });
  }
  if (error instanceof Error && error.name === "AbortError") {
    return new ResearchError("Request cancelled", "research_cancelled", {
      provider,
      providerCode: "REQUEST_CANCELLED",
      retryable: false,
    });
  }

  if (error instanceof TypeError && error.message.toLowerCase().includes("fetch")) {
    return new ResearchError("Network error: could not reach service", "provider_unavailable", {
      provider,
      providerCode: "NETWORK_ERROR",
    });
  }

  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    if (msg.includes("cancelled") || msg.includes("aborted")) {
      return new ResearchError("Research cancelled", "research_cancelled", {
        provider,
        providerCode: "REQUEST_CANCELLED",
        retryable: false,
      });
    }
    if (msg.includes("quota") || msg.includes("exhausted")) {
      return new ResearchError("Provider quota exhausted", "provider_rate_limit", {
        provider,
        providerCode: "QUOTA_EXHAUSTED",
        statusCode: 429,
        retryable: false,
      });
    }
    if (msg.includes("billing") || msg.includes("402") || msg.includes("insufficient credits")) {
      return new ResearchError("Provider billing or credits required", "provider_rate_limit", {
        provider,
        providerCode: "BILLING_REQUIRED",
        statusCode: 402,
        retryable: false,
      });
    }
    if (msg.includes("rate limit") || msg.includes("429")) {
      return new ResearchError("Rate limit exceeded", "provider_rate_limit", {
        provider,
        providerCode: "RATE_LIMITED",
        statusCode: 429,
      });
    }
    if (msg.includes("unauthorized") || msg.includes("401") || msg.includes("403") || msg.includes("api key")) {
      return new ResearchError("Authentication failed: check credentials", "provider_auth", {
        provider,
        providerCode: "INVALID_CREDENTIALS",
        statusCode: 401,
        retryable: false,
      });
    }
    if (msg.includes("502") || msg.includes("503") || msg.includes("504")) {
      return new ResearchError("Provider temporarily unavailable", "provider_unavailable", {
        provider,
        providerCode: "PROVIDER_UNAVAILABLE",
      });
    }
    if (
      msg.includes("context length") ||
      msg.includes("max_tokens") ||
      msg.includes("token limit") ||
      msg.includes("too many tokens")
    ) {
      return new ResearchError("Context window exceeded: try a shorter query", "token_exceeded", {
        provider,
        providerCode: "CONTEXT_LIMIT_EXCEEDED",
        retryable: false,
      });
    }
    if (
      msg.includes("invalid json") ||
      msg.includes("unexpected token") ||
      (msg.includes("json") && msg.includes("parse"))
    ) {
      return new ResearchError("Failed to parse model response", "invalid_model_response", {
        provider,
        providerCode: "INVALID_PROVIDER_RESPONSE",
      });
    }
    return new ResearchError(error.message, "internal_error", {
      provider,
      providerCode: provider ? "UNKNOWN_PROVIDER_ERROR" : undefined,
      retryable: false,
    });
  }

  return new ResearchError("An unknown error occurred", "internal_error", {
    provider,
    providerCode: provider ? "UNKNOWN_PROVIDER_ERROR" : undefined,
    retryable: false,
  });
}

export function userFacingMessage(error: ResearchError): string {
  switch (error.providerCode) {
    case "MISSING_CONFIGURATION":
      return `AI provider configuration missing${error.provider ? ` (${error.provider})` : ""}. Configure an API key in .env.local.`;
    case "INVALID_CREDENTIALS":
      return `Authentication failed for ${error.provider ?? "AI provider"}. Verify your API key.`;
    case "QUOTA_EXHAUSTED":
      return `Free-tier quota exhausted on ${error.provider ?? "provider"}. Wait for reset or enable paid fallback if authorized.`;
    case "BILLING_REQUIRED":
      return `Provider credits or billing required on ${error.provider ?? "provider"} (paid fallback remains disabled by default).`;
    case "MODEL_NOT_SUPPORTED":
      return `Selected model${error.model ? ` (${error.model})` : ""} is not supported by ${error.provider ?? "provider"}.`;
    case "MODEL_UNAVAILABLE":
      return `Selected model${error.model ? ` (${error.model})` : ""} is currently unavailable.`;
    case "CONTEXT_LIMIT_EXCEEDED":
      return "Prompt and attachment content exceeded the model's context window.";
    case "STREAM_INTERRUPTED":
      return "AI response stream was interrupted before completion.";
    case "INVALID_PROVIDER_RESPONSE":
      return "Received a malformed response from the AI provider.";
    case "REQUEST_TIMEOUT":
      return "AI provider request timed out.";
    case "NETWORK_ERROR":
      return "Network error while contacting the AI provider.";
    case "RATE_LIMITED":
      return "Provider rate limit reached; retrying or rotating to an available free model.";
  }

  switch (error.kind) {
    case "invalid_request":
      return "Invalid research request. Check your query and attachments.";
    case "unauthorized":
      return "Unauthorized request. Please authenticate your session.";
    case "rate_limit":
    case "rate_limited":
    case "provider_rate_limit":
      return "Too many requests: retrying or switching to an alternative provider.";
    case "auth":
    case "provider_auth":
      return "API key is missing or invalid. Please check your configuration.";
    case "provider_timeout":
    case "network":
      return "Service request timed out or could not connect.";
    case "provider_down":
    case "provider_unavailable":
      return "The AI provider is temporarily unavailable.";
    case "search_unavailable":
      return "Search service is unavailable right now.";
    case "search_empty":
      return "Search returned no useful results for this query.";
    case "crawl_unavailable":
      return "Web crawler service is unavailable.";
    case "crawl_blocked":
      return "Target page blocked automated access.";
    case "unsafe_url":
      return "Blocked unsafe or internal URL.";
    case "invalid_extracted_content":
      return "Source did not yield readable research content.";
    case "parse_error":
    case "invalid_model_response":
      return "Received a malformed model response.";
    case "insufficient_evidence":
      return "Available sources do not provide enough verified evidence.";
    case "citation_validation_failed":
      return "Report citation validation found unsupported claims.";
    case "budget_exhausted":
      return "Research budget reached; returning verified partial results.";
    case "research_cancelled":
      return "Research was cancelled.";
    case "worker_failure":
      return "Background research worker encountered an unexpected error.";
    case "persistence_failure":
      return "Failed to persist research state.";
    case "token_exceeded":
      return "Context window exceeded. Try a narrower question or fewer files.";
    default:
      return "Something went wrong. Please try again.";
  }
}
