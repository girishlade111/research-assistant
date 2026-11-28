import crypto from "node:crypto";
import type { CrawlStatus } from "../types";
import { sanitizeUntrustedText } from "../security/prompt-defense";

const BLOCKED_OR_CHALLENGE_PATTERNS = [
  /\bverify you are human\b/i,
  /\bjust a moment\b.*\bcloudflare\b/i,
  /\battention required!\s*\|\s*cloudflare\b/i,
  /\bchecking your browser before accessing\b/i,
  /\benable javascript and cookies to continue\b/i,
  /\bg-recaptcha\b|\bhcaptcha\b|\bturnstile\b/i,
  /\baccess denied\b.*\berror\s*(403|1020)\b/i,
  /\brequest blocked\b.*\bsecurity\b/i,
];

const PAYWALL_PATTERNS = [
  /\bsubscribe to continue reading\b/i,
  /\bthis article is for subscribers only\b/i,
  /\bsign in to read the full\b/i,
  /\bcreate a free account to continue\b/i,
  /\byou have reached your limit of free articles\b/i,
];

const LOGIN_OR_ERROR_TITLES = [
  /^403\s+forbidden/i,
  /^404\s+not\s+found/i,
  /^500\s+internal\s+server\s+error/i,
  /^502\s+bad\s+gateway/i,
  /^503\s+service\s+unavailable/i,
  /^sign\s*in\b/i,
  /^log\s*in\b/i,
  /^access\s+denied\b/i,
];

const COOKIE_NOISE_LINES = [
  /we use cookies/i,
  /accept all cookies/i,
  /manage cookie preferences/i,
  /privacy preference center/i,
];

export function computeContentHash(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim().toLowerCase();
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

export function extractHeadingsFromMarkdown(markdown: string): string[] {
  const headings: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^#{1,4}\s+(.+)$/);
    if (match) {
      const text = match[1].trim();
      if (text && headings.length < 40) headings.push(text);
    }
  }
  return headings;
}

export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-zA-Z0-9_-]*\n?/g, "").replace(/```/g, ""))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~`>#]/g, " ")
    .replace(/\r?\n{3,}/g, "\n\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function cleanExtractedMarkdown(rawMarkdown: string): string {
  const safe = sanitizeUntrustedText(rawMarkdown, 120_000);
  const lines = safe.split(/\r?\n/);
  const filtered: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    // Skip noisy single-line cookie banner boilerplate
    if (trimmed.length < 180 && COOKIE_NOISE_LINES.some((re) => re.test(trimmed))) {
      continue;
    }
    filtered.push(line);
  }

  return filtered.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export interface ContentQualityAssessment {
  meaningful: boolean;
  status: CrawlStatus;
  warnings: string[];
}

/**
 * Evaluates whether crawled output is genuine research content rather than a
 * CAPTCHA, login wall, paywall, HTTP error page, cookie stub, or empty extraction.
 */
export function assessExtractedContent(params: {
  title: string;
  markdown: string;
  text: string;
  httpStatus?: number;
}): ContentQualityAssessment {
  const warnings: string[] = [];
  const combined = `${params.title}\n${params.text.slice(0, 4000)}`;

  if (params.httpStatus && (params.httpStatus === 401 || params.httpStatus === 403 || params.httpStatus === 429)) {
    return {
      meaningful: false,
      status: "blocked",
      warnings: [`HTTP ${params.httpStatus} blocked access`],
    };
  }

  if (params.httpStatus && params.httpStatus >= 400) {
    return {
      meaningful: false,
      status: "failed",
      warnings: [`HTTP ${params.httpStatus} error page`],
    };
  }

  if (BLOCKED_OR_CHALLENGE_PATTERNS.some((re) => re.test(combined))) {
    return {
      meaningful: false,
      status: "blocked",
      warnings: ["Detected anti-bot challenge or access-denied page"],
    };
  }

  if (PAYWALL_PATTERNS.some((re) => re.test(combined)) && params.text.length < 1200) {
    return {
      meaningful: false,
      status: "paywalled",
      warnings: ["Detected paywall or subscriber-only gate"],
    };
  }

  if (LOGIN_OR_ERROR_TITLES.some((re) => re.test(params.title.trim())) && params.text.length < 1200) {
    return {
      meaningful: false,
      status: "blocked",
      warnings: [`Page title indicates error or login wall: ${params.title}`],
    };
  }

  const words = params.text.split(/\s+/).filter((w) => w.length > 1);
  if (words.length < 45 || params.text.trim().length < 220) {
    return {
      meaningful: false,
      status: "failed",
      warnings: [`Insufficient meaningful content extracted (${words.length} words)`],
    };
  }

  // Cookie-only check
  const cookieHits = COOKIE_NOISE_LINES.filter((re) => re.test(combined)).length;
  if (cookieHits >= 2 && words.length < 120) {
    return {
      meaningful: false,
      status: "failed",
      warnings: ["Page appears to contain only cookie consent text"],
    };
  }

  if (words.length < 100) {
    warnings.push("Short extracted document; evidence coverage may be limited.");
  }

  return {
    meaningful: true,
    status: "success",
    warnings,
  };
}
