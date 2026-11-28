import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const APP_PORT = 3119;
const BASE_URL = `http://127.0.0.1:${APP_PORT}`;

async function waitForServer(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status > 0) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Server did not respond within ${timeoutMs}ms`);
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Chrome not found at ${CHROME_PATH}`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-e2e-"));
  const dbPath = path.join(tmpDir, "e2e.db");

  // Local mock SearXNG + Crawl4AI + Squid-style HTTP proxy server
  const mockInfra = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/search") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          query: reqUrl.searchParams.get("q"),
          results: [
            {
              url: "https://nextjs.org/docs/app",
              title: "Next.js App Router Documentation",
              content:
                "Next.js App Router provides React Server Components and streaming route handlers.",
              engines: ["duckduckgo"],
            },
          ],
        })
      );
      return;
    }
    if (reqUrl.pathname === "/health" || reqUrl.pathname === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    if (reqUrl.pathname === "/crawl" && req.method === "POST") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          results: [
            {
              url: "https://nextjs.org/docs/app",
              success: true,
              status_code: 200,
              markdown: {
                fit_markdown:
                  "# Next.js App Router\n\n" +
                  "Next.js 16 App Router supports React Server Components, Node.js runtime API routes, and Server-Sent Events streaming. ".repeat(
                    4
                  ),
              },
              metadata: {
                title: "Next.js App Router Documentation",
                published_date: "2026-06-01",
              },
            },
          ],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise((resolve) => mockInfra.listen(0, "127.0.0.1", resolve));
  const infraAddr = mockInfra.address();
  const infraUrl = `http://127.0.0.1:${infraAddr.port}`;

  // Start Next.js production server (next start) on isolated port + temp DB
  const nextProc = spawn("npx", ["next", "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], {
    cwd: process.cwd(),
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(APP_PORT),
      RESEARCH_DATABASE_PATH: dbPath,
      RESEARCH_ACCESS_SECRET: "e2e-test-operator-secret",
      RESEARCH_DEV_ALLOW_UNAUTHENTICATED: "false",
      SEARXNG_URL: infraUrl,
      CRAWL4AI_URL: infraUrl,
      RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY: "false",
      NVIDIA_API_KEY: "nvapi-e2e-placeholder-not-real",
    },
  });

  const consoleErrors = [];
  const pageErrors = [];
  const cspViolations = [];

  try {
    await waitForServer(`${BASE_URL}/api/health`);

    const browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
    });

    try {
      // 1. Desktop 1280x800 checks
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();

      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));
      page.on("securitypolicyviolation", (e) => cspViolations.push(e.violatedDirective));

      await page.goto(BASE_URL, { waitUntil: "networkidle" });

      // Hero heading must render
      await page.getByRole("heading", { name: "What can I help with?" }).waitFor();

      // Operator auth dialog should open because /api/research/history returned 401
      const secretInput = page.getByLabel("Operator access secret");
      await secretInput.waitFor({ timeout: 8000 });
      await secretInput.fill("e2e-test-operator-secret");
      await page.getByRole("button", { name: "Unlock session" }).click();
      await secretInput.waitFor({ state: "detached", timeout: 8000 });

      // Verify Model Selector & Search Controls preserve UI
      await page.getByRole("button", { name: /ResAgent Auto/i }).click();
      await page.getByText("Llama 3.3 70B (Free)").waitFor();
      await page.keyboard.press("Escape");

      // Verify Web Search toggle
      const searchToggle = page.getByRole("button", { name: /Search/i });
      const pressedBefore = await searchToggle.getAttribute("aria-pressed");
      await searchToggle.click();
      const pressedAfter = await searchToggle.getAttribute("aria-pressed");
      if (pressedBefore === pressedAfter) {
        throw new Error("Search toggle aria-pressed did not change");
      }
      await searchToggle.click();

      // Verify legal page navigation & back
      await page.goto(`${BASE_URL}/privacy-policy`, { waitUntil: "networkidle" });
      await page.goto(`${BASE_URL}/about-us`, { waitUntil: "networkidle" });
      await page.goto(BASE_URL, { waitUntil: "networkidle" });

      // 2. Mobile 375x812 overflow & responsive layout check
      const mobilePage = await browser.newPage({ viewport: { width: 375, height: 812 } });
      await mobilePage.goto(BASE_URL, { waitUntil: "networkidle" });
      const overflow = await mobilePage.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      if (overflow) {
        throw new Error("Detected horizontal overflow on 375px mobile viewport");
      }
      await mobilePage.close();

      console.log(
        JSON.stringify({
          e2ePassed: true,
          consoleErrorsCount: consoleErrors.length,
          pageErrorsCount: pageErrors.length,
          cspViolationsCount: cspViolations.length,
          mobileHorizontalOverflow: overflow,
        })
      );

      if (pageErrors.length > 0 || cspViolations.length > 0) {
        throw new Error(
          `Browser runtime errors: pageErrors=${JSON.stringify(pageErrors)} csp=${JSON.stringify(cspViolations)}`
        );
      }
    } finally {
      await browser.close();
    }
  } finally {
    nextProc.kill("SIGTERM");
    mockInfra.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
