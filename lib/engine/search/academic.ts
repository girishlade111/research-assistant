import crypto from "node:crypto";
import { z } from "zod";
import type { ResearchSearchResult } from "../types";
import { extractDomain, normalizeUrl, stripHtmlEntities } from "./normalization";

const ACADEMIC_TIMEOUT_MS = 6500;

export interface AcademicSearchItem extends ResearchSearchResult {
  doi?: string;
  authors?: string[];
  publicationStatus?: "preprint" | "peer_reviewed" | "unknown";
  isRetracted?: boolean;
}

const CrossrefResponseSchema = z.object({
  message: z
    .object({
      items: z
        .array(
          z.object({
            DOI: z.string().optional(),
            URL: z.string().optional(),
            title: z.array(z.string()).optional(),
            abstract: z.string().optional(),
            type: z.string().optional(),
            author: z
              .array(
                z.object({
                  given: z.string().optional(),
                  family: z.string().optional(),
                })
              )
              .optional(),
            published: z
              .object({
                "date-parts": z.array(z.array(z.number())).optional(),
              })
              .optional(),
            "update-to": z
              .array(
                z.object({
                  type: z.string().optional(),
                })
              )
              .optional(),
          })
        )
        .default([]),
    })
    .optional(),
});

const OpenAlexResponseSchema = z.object({
  results: z
    .array(
      z.object({
        id: z.string().optional(),
        doi: z.string().nullable().optional(),
        title: z.string().nullable().optional(),
        publication_year: z.number().nullable().optional(),
        publication_date: z.string().nullable().optional(),
        is_retracted: z.boolean().optional(),
        type: z.string().nullable().optional(),
        open_access: z
          .object({
            is_oa: z.boolean().optional(),
            oa_url: z.string().nullable().optional(),
          })
          .optional(),
        primary_location: z
          .object({
            landing_page_url: z.string().nullable().optional(),
            pdf_url: z.string().nullable().optional(),
          })
          .nullable()
          .optional(),
        authorships: z
          .array(
            z.object({
              author: z.object({ display_name: z.string().optional() }).optional(),
            })
          )
          .optional(),
      })
    )
    .default([]),
});

function combineSignals(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const t = AbortSignal.timeout(timeoutMs);
  if (!external) return t;
  return typeof AbortSignal.any === "function" ? AbortSignal.any([t, external]) : t;
}

export async function searchCrossrefWorks(
  query: string,
  limit: number = 4,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch
): Promise<AcademicSearchItem[]> {
  try {
    const url = `https://api.crossref.org/works?query=${encodeURIComponent(
      query
    )}&rows=${Math.min(10, limit)}&select=DOI,URL,title,abstract,type,author,published,update-to`;
    const res = await fetchFn(url, {
      headers: {
        "User-Agent": "ResAgent/2.0 (mailto:girishlade@ladestack.in)",
        Accept: "application/json",
      },
      signal: combineSignals(ACADEMIC_TIMEOUT_MS, signal),
    });
    if (!res.ok) return [];
    const parsed = CrossrefResponseSchema.safeParse(await res.json());
    if (!parsed.success || !parsed.data.message) return [];

    const now = new Date().toISOString();
    const out: AcademicSearchItem[] = [];

    for (let i = 0; i < parsed.data.message.items.length; i++) {
      const item = parsed.data.message.items[i];
      const rawUrl = item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : "");
      const title = item.title?.[0]?.trim();
      if (!rawUrl || !title) continue;

      const canonicalUrl = normalizeUrl(rawUrl) || rawUrl;
      const isRetracted = Boolean(
        item["update-to"]?.some((u) => u.type?.toLowerCase().includes("retract"))
      );
      if (isRetracted) continue; // Exclude retracted papers from candidate discovery

      const dateParts = item.published?.["date-parts"]?.[0];
      const publishedAt =
        dateParts && dateParts.length > 0
          ? dateParts.map((n) => String(n).padStart(2, "0")).join("-")
          : undefined;
      const authors = item.author
        ?.map((a) => [a.given, a.family].filter(Boolean).join(" ").trim())
        .filter(Boolean)
        .slice(0, 5);
      const publicationStatus: AcademicSearchItem["publicationStatus"] =
        item.type === "posted-content"
          ? "preprint"
          : item.type === "journal-article" || item.type === "proceedings-article"
            ? "peer_reviewed"
            : "unknown";

      const snippetBase = item.abstract
        ? stripHtmlEntities(item.abstract).slice(0, 380)
        : `DOI: ${item.DOI ?? "N/A"} | Status: ${publicationStatus}`;

      out.push({
        id: crypto.createHash("sha256").update(canonicalUrl).digest("hex").slice(0, 16),
        title,
        url: rawUrl,
        canonicalUrl,
        snippet: `[${publicationStatus}${item.DOI ? ` | DOI: ${item.DOI}` : ""}] ${snippetBase}`,
        domain: extractDomain(canonicalUrl) || "doi.org",
        engines: ["crossref"],
        query,
        rank: i + 1,
        discoveredAt: now,
        publishedAt,
        sourceCategory: "academic",
        doi: item.DOI,
        authors,
        publicationStatus,
        isRetracted,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchOpenAlexWorks(
  query: string,
  limit: number = 4,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch
): Promise<AcademicSearchItem[]> {
  try {
    const url = `https://api.openalex.org/works?search=${encodeURIComponent(
      query
    )}&per-page=${Math.min(10, limit)}&filter=is_retracted:false`;
    const res = await fetchFn(url, {
      headers: {
        "User-Agent": "ResAgent/2.0 (mailto:girishlade@ladestack.in)",
        Accept: "application/json",
      },
      signal: combineSignals(ACADEMIC_TIMEOUT_MS, signal),
    });
    if (!res.ok) return [];
    const parsed = OpenAlexResponseSchema.safeParse(await res.json());
    if (!parsed.success) return [];

    const now = new Date().toISOString();
    const out: AcademicSearchItem[] = [];

    for (let i = 0; i < parsed.data.results.length; i++) {
      const item = parsed.data.results[i];
      if (item.is_retracted) continue;
      const targetUrl =
        item.open_access?.oa_url ||
        item.primary_location?.pdf_url ||
        item.primary_location?.landing_page_url ||
        item.doi ||
        "";
      if (!targetUrl || !item.title) continue;

      const canonicalUrl = normalizeUrl(targetUrl) || targetUrl;
      const doi = item.doi ? item.doi.replace(/^https?:\/\/doi\.org\//i, "") : undefined;
      const authors = item.authorships
        ?.map((a) => a.author?.display_name)
        .filter((n): n is string => Boolean(n))
        .slice(0, 5);
      const publicationStatus: AcademicSearchItem["publicationStatus"] =
        item.type === "preprint"
          ? "preprint"
          : item.type === "article"
            ? "peer_reviewed"
            : "unknown";

      out.push({
        id: crypto.createHash("sha256").update(canonicalUrl).digest("hex").slice(0, 16),
        title: item.title,
        url: targetUrl,
        canonicalUrl,
        snippet: `[${publicationStatus}${item.open_access?.is_oa ? " | Open Access" : ""}${doi ? ` | DOI: ${doi}` : ""}]`,
        domain: extractDomain(canonicalUrl) || "openalex.org",
        engines: ["openalex"],
        query,
        rank: i + 1,
        discoveredAt: now,
        publishedAt: item.publication_date ?? (item.publication_year ? String(item.publication_year) : undefined),
        sourceCategory: "academic",
        doi,
        authors,
        publicationStatus,
        isRetracted: false,
      });
    }
    return out;
  } catch {
    return [];
  }
}
