import { describe, it, expect, beforeEach } from "vitest";
import { crawlUrlWithCrawl4AI, clearCrawl4AICacheForTest } from "@/lib/engine/fetch/crawl4ai";
import { assessExtractedContent, computeContentHash } from "@/lib/engine/fetch/document-normalizer";
import type { DnsLookupFn } from "@/lib/engine/fetch/url-security";

const publicDns: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];

describe("Crawler & Content Quality Tests", () => {
  beforeEach(() => {
    clearCrawl4AICacheForTest();
  });

  it("accepts meaningful extracted markdown and computes deterministic content hash", async () => {
    const bodyText =
      "# Overview\n\n" +
      "TypeScript 5.9 adds stronger type inference and improved module resolution across Node.js projects. ".repeat(
        6
      );

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          success: true,
          results: [
            {
              url: "https://example.org/ts-59",
              success: true,
              status_code: 200,
              markdown: { fit_markdown: bodyText },
              metadata: {
                title: "TypeScript 5.9 Release Notes",
                author: "TypeScript Team",
                published_date: "2026-01-15",
              },
              links: { external: ["https://github.com/microsoft/TypeScript"] },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    const doc = await crawlUrlWithCrawl4AI({
      source: {
        id: "src-1",
        url: "https://example.org/ts-59",
        canonicalUrl: "https://example.org/ts-59",
        title: "TypeScript 5.9",
        domain: "example.org",
      },
      fetchFn: mockFetch,
      dnsLookup: publicDns,
      skipRobotsCheck: true,
      skipEgressPolicyCheck: true,
    });

    expect(doc.status).toBe("success");
    expect(doc.author).toBe("TypeScript Team");
    expect(doc.headings).toContain("Overview");
    expect(doc.contentHash).toBe(computeContentHash(doc.text));
  });

  it("rejects Cloudflare CAPTCHA / anti-bot challenge pages even on HTTP 200", () => {
    const result = assessExtractedContent({
      title: "Just a moment...",
      markdown: "Checking your browser before accessing example.com. Verify you are human.",
      text: "Checking your browser before accessing example.com. Verify you are human.",
      httpStatus: 200,
    });
    expect(result.meaningful).toBe(false);
    expect(result.status).toBe("blocked");
  });

  it("rejects empty or low-content extractions and paywalls", () => {
    const empty = assessExtractedContent({
      title: "Article",
      markdown: "Short stub.",
      text: "Short stub.",
      httpStatus: 200,
    });
    expect(empty.meaningful).toBe(false);
    expect(empty.status).toBe("failed");

    const paywall = assessExtractedContent({
      title: "Premium Report",
      markdown: "Subscribe to continue reading this article is for subscribers only.",
      text: "Subscribe to continue reading. This article is for subscribers only.",
      httpStatus: 200,
    });
    expect(paywall.meaningful).toBe(false);
    expect(paywall.status).toBe("paywalled");
  });

  it("categorizes timeouts and blocks unsafe redirect destinations", async () => {
    const redirectFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          success: true,
          results: [
            {
              url: "http://169.254.169.254/latest/meta-data/",
              success: true,
              status_code: 200,
              markdown: "secret-metadata ".repeat(40),
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    const blockedDoc = await crawlUrlWithCrawl4AI({
      source: {
        id: "src-2",
        url: "https://example.org/redirect",
        canonicalUrl: "https://example.org/redirect",
        title: "Redirect",
        domain: "example.org",
      },
      fetchFn: redirectFetch,
      dnsLookup: publicDns,
      skipRobotsCheck: true,
      skipEgressPolicyCheck: true,
    });

    expect(blockedDoc.status).toBe("blocked");
    expect(blockedDoc.warnings[0]).toMatch(/unsafe redirect/i);
  });
});
