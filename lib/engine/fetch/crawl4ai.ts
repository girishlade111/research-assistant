import crypto from "node:crypto";
import { z } from "zod";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { logWarn } from "../logger";
import { BoundedTTLCache } from "../search/cache";
import { extractDomain, normalizeUrl } from "../search/normalization";
import type { CrawledDocument, ResearchSearchResult } from "../types";
import {
  assessExtractedContent,
  cleanExtractedMarkdown,
  computeContentHash,
  extractHeadingsFromMarkdown,
  markdownToPlainText,
} from "./document-normalizer";
import {
  assertCrawlerEgressPolicy,
  egressFetch,
  enforceDomainRateLimit,
  isAllowedByRobotsTxt,
  validateOutboundUrl,
  type DnsLookupFn,
} from "./url-security";
import { parsePdfBufferSafely } from "./pdf-extractor";

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_REDIRECTS = 5;

const Crawl4AIMarkdownObjectSchema = z.union([
  z.string(),
  z.object({
    raw_markdown: z.string().optional(),
    fit_markdown: z.string().optional(),
    markdown_with_citations: z.string().optional(),
  }),
]);

const Crawl4AIResultItemSchema = z.object({
  url: z.string().optional(),
  success: z.boolean().optional(),
  status_code: z.number().optional(),
  error_message: z.string().nullable().optional(),
  markdown: Crawl4AIMarkdownObjectSchema.nullable().optional(),
  fit_markdown: z.string().nullable().optional(),
  cleaned_html: z.string().nullable().optional(),
  metadata: z
    .object({
      title: z.string().nullable().optional(),
      author: z.string().nullable().optional(),
      language: z.string().nullable().optional(),
      published_date: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
  links: z
    .object({
      internal: z.array(z.union([z.string(), z.object({ href: z.string().optional() })])).optional(),
      external: z.array(z.union([z.string(), z.object({ href: z.string().optional() })])).optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
});

const Crawl4AIResponseSchema = z.object({
  success: z.boolean().optional(),
  results: z.array(Crawl4AIResultItemSchema).optional(),
  result: Crawl4AIResultItemSchema.optional(),
  markdown: Crawl4AIMarkdownObjectSchema.nullable().optional(),
});

const crawlCache = new BoundedTTLCache<CrawledDocument>(200, 30 * 60 * 1000);

function extractMarkdownString(
  raw: z.infer<typeof Crawl4AIMarkdownObjectSchema> | null | undefined,
  fitMarkdown?: string | null
): string {
  if (fitMarkdown && fitMarkdown.trim().length > 150) return fitMarkdown;
  if (!raw) return "";
  if (typeof raw === "string") return raw;
  return raw.fit_markdown || raw.raw_markdown || raw.markdown_with_citations || "";
}

function extractDiscoveredLinks(
  links: z.infer<typeof Crawl4AIResultItemSchema>["links"]
): string[] {
  if (!links) return [];
  const rawList = [...(links.internal ?? []), ...(links.external ?? [])];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const href = typeof item === "string" ? item : item.href ?? "";
    const norm = normalizeUrl(href);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
      if (out.length >= 40) break;
    }
  }
  return out;
}

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!external) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeoutSignal, external]);
  }
  return external;
}

function failedDocument(params: {
  sourceId: string;
  requestedUrl: string;
  title: string;
  status: CrawledDocument["status"];
  warning: string;
  httpStatus?: number;
}): CrawledDocument {
  const canonicalUrl = normalizeUrl(params.requestedUrl) || params.requestedUrl;
  return {
    id: crypto.randomUUID(),
    sourceId: params.sourceId,
    requestedUrl: params.requestedUrl,
    finalUrl: params.requestedUrl,
    canonicalUrl,
    title: params.title || extractDomain(params.requestedUrl),
    domain: extractDomain(canonicalUrl),
    fetchedAt: new Date().toISOString(),
    markdown: "",
    text: "",
    headings: [],
    discoveredLinks: [],
    contentHash: computeContentHash(params.requestedUrl),
    status: params.status,
    warnings: [params.warning],
    httpStatus: params.httpStatus,
  };
}

/**
 * Safely checks whether a direct PDF/text URL is readable without assuming Crawl4AI handles raw PDFs.
 */
async function tryFetchPlainOrPdfSafe(
  url: string,
  sourceId: string,
  title: string,
  options: {
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    timeoutMs: number;
    dnsLookup?: DnsLookupFn;
    skipEgressPolicyCheck?: boolean;
  }
): Promise<CrawledDocument | null> {
  const lower = url.toLowerCase();
  const isTextLike = /\.(txt|md|json|csv)(\?|$)/i.test(lower);
  const isPdf = /\.pdf(\?|$)/i.test(lower);
  if (!isTextLike && !isPdf) return null;

  let currentUrl = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await egressFetch(currentUrl, {
      method: "GET",
      headers: {
        "User-Agent": "ResAgentBot/2.0",
        Accept: isPdf ? "application/pdf,*/*;q=0.5" : "text/plain,text/markdown,application/json,*/*;q=0.5",
      },
      timeoutMs: options.timeoutMs,
      maxBytes: MAX_RESPONSE_BYTES,
      signal: options.signal,
      fetchFn: options.fetchFn,
      dnsLookup: options.dnsLookup,
      skipEgressPolicyCheck: options.skipEgressPolicyCheck,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) break;
      currentUrl = new URL(location, currentUrl).toString();
      await validateOutboundUrl(currentUrl, { dnsLookup: options.dnsLookup });
      continue;
    }

    const contentLength = Number(res.headers.get("content-length") || "0");
    if (contentLength > MAX_RESPONSE_BYTES) {
      return failedDocument({
        sourceId,
        requestedUrl: url,
        title,
        status: "failed",
        warning: "Document exceeded maximum byte limit",
      });
    }

    const ctype = (res.headers.get("content-type") ?? "").toLowerCase();
    if (isPdf || ctype.includes("application/pdf")) {
      if (!res.ok) {
        return failedDocument({
          sourceId,
          requestedUrl: url,
          title,
          status: res.status === 401 || res.status === 403 ? "blocked" : "failed",
          warning: `Remote PDF returned HTTP ${res.status}`,
          httpStatus: res.status,
        });
      }
      const ab = await res.arrayBuffer();
      const extracted = await parsePdfBufferSafely({
        buffer: new Uint8Array(ab),
        sourceId,
        requestedUrl: url,
        finalUrl: currentUrl,
        title,
        httpStatus: res.status,
      });
      return extracted.document;
    }

    const rawText = (await res.text()).slice(0, 120_000);
    const cleaned = cleanExtractedMarkdown(rawText);
    const plain = markdownToPlainText(cleaned);
    const assessment = assessExtractedContent({
      title,
      markdown: cleaned,
      text: plain,
      httpStatus: res.status,
    });

    return {
      id: crypto.randomUUID(),
      sourceId,
      requestedUrl: url,
      finalUrl: currentUrl,
      canonicalUrl: normalizeUrl(currentUrl) || currentUrl,
      title: title || extractDomain(currentUrl),
      domain: extractDomain(currentUrl),
      fetchedAt: new Date().toISOString(),
      markdown: assessment.meaningful ? cleaned : "",
      text: assessment.meaningful ? plain : "",
      headings: extractHeadingsFromMarkdown(cleaned),
      discoveredLinks: [],
      contentHash: computeContentHash(plain || currentUrl),
      status: assessment.status,
      warnings: assessment.warnings,
      httpStatus: res.status,
      contentType: res.headers.get("content-type") ?? undefined,
      byteLength: Buffer.byteLength(rawText, "utf8"),
    };
  }

  return failedDocument({
    sourceId,
    requestedUrl: url,
    title,
    status: "failed",
    warning: "Exceeded maximum redirect limit",
  });
}

export interface CrawlSingleOptions {
  source: Pick<ResearchSearchResult, "id" | "url" | "title" | "canonicalUrl" | "domain">;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  skipRobotsCheck?: boolean;
  skipEgressPolicyCheck?: boolean;
}

export async function crawlUrlWithCrawl4AI(
  options: CrawlSingleOptions
): Promise<CrawledDocument> {
  const env = getEngineEnvConfig();
  const fetcher = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? env.crawlTimeoutMs;
  const targetUrl = options.source.url;

  if (options.signal?.aborted) {
    throw new ResearchError("Crawl cancelled", "research_cancelled", { retryable: false });
  }

  // 1. Egress policy fail-closed check
  if (!options.skipEgressPolicyCheck) {
    assertCrawlerEgressPolicy();
  }

  // 2. SSRF URL & DNS validation
  const validated = await validateOutboundUrl(targetUrl, { dnsLookup: options.dnsLookup });
  const cacheKey = BoundedTTLCache.hashKey({ url: options.source.canonicalUrl || validated.normalizedUrl });
  const cached = crawlCache.get(cacheKey);
  if (cached && cached.value.status === "success") {
    return {
      ...cached.value,
      sourceId: options.source.id,
      requestedUrl: targetUrl,
    };
  }

  // 3. robots.txt compliance + per-domain rate limiting
  if (!options.skipRobotsCheck) {
    const allowed = await isAllowedByRobotsTxt(validated.normalizedUrl, {
      signal: options.signal,
      fetchFn: options.fetchFn,
      dnsLookup: options.dnsLookup,
      skipEgressPolicyCheck: options.skipEgressPolicyCheck,
    });
    if (!allowed) {
      return failedDocument({
        sourceId: options.source.id,
        requestedUrl: targetUrl,
        title: options.source.title,
        status: "blocked",
        warning: "Disallowed by target robots.txt",
      });
    }
  }

  await enforceDomainRateLimit(validated.hostname, 500, options.signal);

  // 4. Safe path for non-HTML text or PDF URLs (routes through egress proxy)
  const nonHtmlDoc = await tryFetchPlainOrPdfSafe(
    validated.normalizedUrl,
    options.source.id,
    options.source.title,
    {
      signal: options.signal,
      fetchFn: options.fetchFn,
      timeoutMs,
      dnsLookup: options.dnsLookup,
      skipEgressPolicyCheck: options.skipEgressPolicyCheck,
    }
  );
  if (nonHtmlDoc) {
    if (nonHtmlDoc.status === "success") crawlCache.set(cacheKey, nonHtmlDoc);
    return nonHtmlDoc;
  }

  // 5. Dispatch to Crawl4AI self-hosted /crawl API
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (env.crawl4aiApiToken) {
    headers.Authorization = `Bearer ${env.crawl4aiApiToken}`;
  }

  const payload = {
    urls: [validated.normalizedUrl],
    browser_config: {
      type: "BrowserConfig",
      params: {
        headless: true,
      },
    },
    crawler_config: {
      type: "CrawlerRunConfig",
      params: {
        cache_mode: "bypass",
        page_timeout: Math.min(timeoutMs, 25_000),
        word_count_threshold: 20,
        remove_overlay_elements: true,
      },
    },
  };

  let res: Response;
  try {
    res = await fetcher(`${env.crawl4aiUrl}/crawl`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: combineSignals(timeoutMs, options.signal),
    });
  } catch (err) {
    if (options.signal?.aborted) {
      throw new ResearchError("Crawl cancelled", "research_cancelled", { retryable: false });
    }
    if (
      (err instanceof DOMException && err.name === "TimeoutError") ||
      (err instanceof Error && (err.name === "TimeoutError" || /timeout|timed out/i.test(err.message)))
    ) {
      return failedDocument({
        sourceId: options.source.id,
        requestedUrl: targetUrl,
        title: options.source.title,
        status: "timeout",
        warning: `Crawl4AI timed out after ${timeoutMs}ms`,
      });
    }
    throw new ResearchError(
      `Crawl4AI service unreachable: ${err instanceof Error ? err.message : String(err)}`,
      "crawl_unavailable",
      { provider: "crawl4ai" }
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new ResearchError("Crawl4AI authentication failed", "provider_auth", {
      provider: "crawl4ai",
      statusCode: res.status,
      retryable: false,
    });
  }

  if (!res.ok) {
    return failedDocument({
      sourceId: options.source.id,
      requestedUrl: targetUrl,
      title: options.source.title,
      status: "failed",
      warning: `Crawl4AI returned HTTP ${res.status}`,
      httpStatus: res.status,
    });
  }

  const rawText = await res.text();
  if (Buffer.byteLength(rawText, "utf8") > MAX_RESPONSE_BYTES) {
    return failedDocument({
      sourceId: options.source.id,
      requestedUrl: targetUrl,
      title: options.source.title,
      status: "failed",
      warning: "Crawl4AI response exceeded byte limit",
    });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return failedDocument({
      sourceId: options.source.id,
      requestedUrl: targetUrl,
      title: options.source.title,
      status: "failed",
      warning: "Invalid JSON from Crawl4AI",
    });
  }

  const parsed = Crawl4AIResponseSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return failedDocument({
      sourceId: options.source.id,
      requestedUrl: targetUrl,
      title: options.source.title,
      status: "failed",
      warning: "Crawl4AI response did not match expected schema",
    });
  }

  const item = parsed.data.results?.[0] ?? parsed.data.result;
  if (!item) {
    return failedDocument({
      sourceId: options.source.id,
      requestedUrl: targetUrl,
      title: options.source.title,
      status: "failed",
      warning: "Crawl4AI returned empty results array",
    });
  }

  const finalUrl = item.url || validated.normalizedUrl;
  // Re-validate final URL after any browser redirects!
  if (finalUrl !== validated.normalizedUrl) {
    try {
      await validateOutboundUrl(finalUrl, { dnsLookup: options.dnsLookup });
    } catch {
      return failedDocument({
        sourceId: options.source.id,
        requestedUrl: targetUrl,
        title: options.source.title,
        status: "blocked",
        warning: `Blocked unsafe redirect destination: ${finalUrl}`,
      });
    }
  }

  if (item.success === false) {
    return failedDocument({
      sourceId: options.source.id,
      requestedUrl: targetUrl,
      title: options.source.title,
      status: item.status_code === 403 || item.status_code === 401 ? "blocked" : "failed",
      warning: item.error_message || "Crawl4AI reported crawl failure",
      httpStatus: item.status_code,
    });
  }

  const rawMarkdown = extractMarkdownString(item.markdown ?? parsed.data.markdown, item.fit_markdown);
  const cleanedMarkdown = cleanExtractedMarkdown(rawMarkdown);
  const plainText = markdownToPlainText(cleanedMarkdown);
  const docTitle = (item.metadata?.title || options.source.title || extractDomain(finalUrl)).trim();

  const quality = assessExtractedContent({
    title: docTitle,
    markdown: cleanedMarkdown,
    text: plainText,
    httpStatus: item.status_code,
  });

  if (!quality.meaningful) {
    return failedDocument({
      sourceId: options.source.id,
      requestedUrl: targetUrl,
      title: docTitle,
      status: quality.status,
      warning: quality.warnings[0] || "Extracted content failed quality check",
      httpStatus: item.status_code,
    });
  }

  const doc: CrawledDocument = {
    id: crypto.randomUUID(),
    sourceId: options.source.id,
    requestedUrl: targetUrl,
    finalUrl,
    canonicalUrl: normalizeUrl(finalUrl) || finalUrl,
    title: docTitle,
    domain: extractDomain(finalUrl),
    author: item.metadata?.author ?? undefined,
    publishedAt: item.metadata?.published_date ?? undefined,
    fetchedAt: new Date().toISOString(),
    language: item.metadata?.language ?? undefined,
    markdown: cleanedMarkdown,
    text: plainText,
    headings: extractHeadingsFromMarkdown(cleanedMarkdown),
    discoveredLinks: extractDiscoveredLinks(item.links),
    contentHash: computeContentHash(plainText),
    status: "success",
    warnings: quality.warnings,
    httpStatus: item.status_code ?? 200,
    byteLength: Buffer.byteLength(plainText, "utf8"),
  };

  crawlCache.set(cacheKey, doc);
  return doc;
}

/**
 * Batch-crawls candidate sources with bounded global and per-domain concurrency.
 */
export async function crawlSourcesBatch(
  sources: ResearchSearchResult[],
  options: {
    maxConcurrent?: number;
    maxAttempts?: number;
    maxSuccess?: number;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    dnsLookup?: DnsLookupFn;
    skipRobotsCheck?: boolean;
    skipEgressPolicyCheck?: boolean;
    onCrawling?: (source: ResearchSearchResult) => void;
    onFetched?: (doc: CrawledDocument, source: ResearchSearchResult) => void;
    onFailed?: (doc: CrawledDocument, source: ResearchSearchResult) => void;
    beforeAttempt?: () => boolean;
  }
): Promise<{ documents: CrawledDocument[]; serviceUnavailable: boolean }> {
  const maxConcurrent = Math.max(1, Math.min(6, options.maxConcurrent ?? 3));
  const maxAttempts = options.maxAttempts ?? sources.length;
  const maxSuccess = options.maxSuccess ?? sources.length;

  const documents: CrawledDocument[] = [];
  const seenContentHashes = new Set<string>();
  let attemptCount = 0;
  let successCount = 0;
  let serviceUnavailable = false;
  let cursor = 0;

  async function worker() {
    while (cursor < sources.length) {
      if (options.signal?.aborted || serviceUnavailable) return;
      if (attemptCount >= maxAttempts || successCount >= maxSuccess) return;

      const idx = cursor++;
      const source = sources[idx];
      if (!source) return;

      if (options.beforeAttempt && !options.beforeAttempt()) return;
      attemptCount += 1;
      options.onCrawling?.(source);

      try {
        const doc = await crawlUrlWithCrawl4AI({
          source,
          signal: options.signal,
          fetchFn: options.fetchFn,
          dnsLookup: options.dnsLookup,
          skipRobotsCheck: options.skipRobotsCheck,
          skipEgressPolicyCheck: options.skipEgressPolicyCheck,
        });

        if (doc.status === "success") {
          if (seenContentHashes.has(doc.contentHash)) {
            doc.warnings.push("Duplicate content hash detected; deduplicating body.");
          } else {
            seenContentHashes.add(doc.contentHash);
            successCount += 1;
          }
          documents.push(doc);
          options.onFetched?.(doc, source);
        } else {
          documents.push(doc);
          options.onFailed?.(doc, source);
        }
      } catch (err) {
        if (err instanceof ResearchError && err.kind === "research_cancelled") {
          throw err;
        }
        if (err instanceof ResearchError && err.kind === "crawl_unavailable") {
          serviceUnavailable = true;
          logWarn("Crawl4AI service unavailable during batch", { error: err.message });
          const doc = failedDocument({
            sourceId: source.id,
            requestedUrl: source.url,
            title: source.title,
            status: "failed",
            warning: err.message,
          });
          documents.push(doc);
          options.onFailed?.(doc, source);
          return;
        }
        const doc = failedDocument({
          sourceId: source.id,
          requestedUrl: source.url,
          title: source.title,
          status: err instanceof ResearchError && err.kind === "unsafe_url" ? "blocked" : "failed",
          warning: err instanceof Error ? err.message : String(err),
        });
        documents.push(doc);
        options.onFailed?.(doc, source);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(maxConcurrent, sources.length) }, () => worker())
  );

  return { documents, serviceUnavailable };
}

export async function checkCrawl4AIHealth(
  fetchFn: typeof fetch = fetch
): Promise<{ healthy: boolean; url: string; latencyMs: number; error?: string }> {
  const env = getEngineEnvConfig();
  const start = Date.now();
  try {
    const res = await fetchFn(`${env.crawl4aiUrl}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(3500),
    });
    const latencyMs = Date.now() - start;
    return {
      healthy: res.ok,
      url: env.crawl4aiUrl,
      latencyMs,
      ...(res.ok ? {} : { error: `HTTP ${res.status}` }),
    };
  } catch (err) {
    return {
      healthy: false,
      url: env.crawl4aiUrl,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function clearCrawl4AICacheForTest(): void {
  crawlCache.clear();
}
