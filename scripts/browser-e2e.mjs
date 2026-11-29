import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

function resolveBrowserExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe")
      : "",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function resolvePort() {
  if (process.env.E2E_PORT) {
    return Number.parseInt(process.env.E2E_PORT, 10);
  }
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 3121;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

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
  const executablePath = resolveBrowserExecutable();
  const appPort = await resolvePort();
  const BASE_URL = (process.env.E2E_BASE_URL || `http://127.0.0.1:${appPort}`).replace(/\/+$/, "");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-e2e-"));
  const dbPath = path.join(tmpDir, "e2e.db");

  const mockInfra = http.createServer((req, res) => {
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

  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const nextProc = spawn(
    process.execPath,
    [nextBin, "start", "-p", String(appPort), "-H", "127.0.0.1"],
    {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(appPort),
        RESEARCH_DATABASE_PATH: dbPath,
        RESEARCH_ACCESS_SECRET: "e2e-test-operator-secret",
        RESEARCH_DEV_ALLOW_UNAUTHENTICATED: "false",
        SEARXNG_URL: infraUrl,
        CRAWL4AI_URL: infraUrl,
        RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY: "false",
        NVIDIA_API_KEY: "nvapi-e2e-placeholder-not-real",
        OPENROUTER_API_KEY: "",
      },
    }
  );

  const nextLogs = [];
  nextProc.stdout?.on("data", (d) => nextLogs.push(`[stdout] ${String(d).trimEnd()}`));
  nextProc.stderr?.on("data", (d) => nextLogs.push(`[stderr] ${String(d).trimEnd()}`));

  const consoleErrors = [];
  const pageErrors = [];
  const cspViolations = [];

  try {
    await waitForServer(`${BASE_URL}/api/health`);

    const browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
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

      try {

      await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
      console.log("TITLE:", await page.title(), "CONSOLE_ERRS:", consoleErrors, "PAGE_ERRS:", pageErrors, "CSP:", cspViolations);
      await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 15000 });

      // Operator auth dialog opens on 401
      const secretInput = page.getByLabel("Operator access secret");
      await secretInput.waitFor({ timeout: 8000 });
      await secretInput.fill("e2e-test-operator-secret");
      await page.getByRole("button", { name: "Unlock session" }).click();
      await secretInput.waitFor({ state: "detached", timeout: 8000 });

      // Model Selector check
      await page.getByRole("button", { name: /ResAgent Auto/i }).click();
      await page.getByText("Llama 3.3 70B (Free)").waitFor();
      await page.keyboard.press("Escape");

      // Web Search toggle check
      const searchToggle = page.getByRole("button", { name: "Search", exact: true });
      const pressedBefore = await searchToggle.getAttribute("aria-pressed");
      await searchToggle.click();
      const pressedAfter = await searchToggle.getAttribute("aria-pressed");
      if (pressedBefore === pressedAfter) {
        throw new Error("Search toggle aria-pressed did not change");
      }
      await searchToggle.click();

      // Run an actual Research flow through SSE -> SearXNG -> Crawl4AI -> Evidence -> Verified Sources
      await page.getByRole("button", { name: "Research AI agent patterns" }).click();
      const sourcesToggle = page.getByRole("button", { name: /Sources \(1\)/i });
      await sourcesToggle.waitFor({ timeout: 25000 });
      await sourcesToggle.click();
      await page.getByRole("button", { name: /Next\.js App Router Documentation/i }).click();
      await page.getByRole("link", { name: /Visit source/i }).waitFor({ timeout: 5000 });
      await page.keyboard.press("Escape");

      // Reload page and confirm persisted history restores in sidebar
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText(/Compare single-agent step-by-step execution/i).first().waitFor({ timeout: 10000 });

      // Trigger persisted history selection so response & export controls are active, then test real .md & .pdf exports
      await page.getByText(/Compare single-agent step-by-step execution/i).first().click();
      await page.getByRole("button", { name: "Export response" }).waitFor({ timeout: 8000 });

      await page.getByRole("button", { name: "Export response" }).click();
      const [mdDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("menuitem", { name: "Markdown (.md)" }).click(),
      ]);
      const mdPath = path.join(tmpDir, mdDownload.suggestedFilename() || "report.md");
      await mdDownload.saveAs(mdPath);
      const mdText = fs.readFileSync(mdPath, "utf8");
      if (!mdText.includes("Next.js App Router Documentation") || !mdText.includes("https://nextjs.org/docs/app")) {
        throw new Error("Exported Markdown file did not contain expected sources and URLs");
      }

      await page.getByRole("button", { name: "Export response" }).click();
      const [pdfDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("menuitem", { name: "PDF (.pdf)" }).click(),
      ]);
      const pdfPath = path.join(tmpDir, pdfDownload.suggestedFilename() || "report.pdf");
      await pdfDownload.saveAs(pdfPath);
      const pdfBytes = fs.readFileSync(pdfPath);
      if (!pdfBytes.subarray(0, 5).toString("latin1").startsWith("%PDF-")) {
        throw new Error("Exported PDF does not begin with %PDF- signature");
      }

      // Inspect generated PDF contents with pdfjs-dist to verify text, citations, and source URL
      const pdfjsWorkerPath = path.join(process.cwd(), "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs");
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(pdfjsWorkerPath).href;
      const pdfDoc = await pdfjs.getDocument({
        data: new Uint8Array(pdfBytes),
        isEvalSupported: false,
        useSystemFonts: false,
        disableFontFace: true,
      }).promise;
      let extractedPdfText = "";
      for (let p = 1; p <= pdfDoc.numPages; p++) {
        const pg = await pdfDoc.getPage(p);
        const content = await pg.getTextContent();
        extractedPdfText += content.items.map((item) => item.str || "").join(" ") + "\n";
      }
      await pdfDoc.destroy();
      if (
        !extractedPdfText.includes("RESEARCH REPORT") ||
        !extractedPdfText.includes("https://nextjs.org/docs/app")
      ) {
        throw new Error("Parsed exported PDF missing header or source URL");
      }

      // Legal pages check
      await page.goto(`${BASE_URL}/privacy-policy`, { waitUntil: "domcontentloaded" });
      await page.goto(`${BASE_URL}/about-us`, { waitUntil: "domcontentloaded" });
      await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });

      // 2. Mobile 375x812 overflow check
      const mobilePage = await browser.newPage({ viewport: { width: 375, height: 812 } });
      await mobilePage.goto(BASE_URL, { waitUntil: "domcontentloaded" });
      await mobilePage.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 10000 });
      const overflow = await mobilePage.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      if (overflow) {
        throw new Error("Detected horizontal overflow on 375px mobile viewport");
      }
      await mobilePage.close();

      if (pageErrors.length > 0 || cspViolations.length > 0) {
        throw new Error(
          `Browser runtime errors: pageErrors=${JSON.stringify(pageErrors)} csp=${JSON.stringify(cspViolations)}`
        );
      }

      console.log(
        JSON.stringify({
          e2ePassed: true,
          consoleErrorsCount: consoleErrors.length,
          pageErrorsCount: pageErrors.length,
          cspViolationsCount: cspViolations.length,
          mobileHorizontalOverflow: overflow,
        })
      );
      } catch (innerErr) {
        const bodyText = await page.locator("body").innerText().catch(() => "");
        console.error("E2E BODY TEXT:", bodyText.slice(0, 1500));
        console.error("E2E CONSOLE ERRS:", consoleErrors);
        console.error("E2E SERVER LOGS:\n" + nextLogs.slice(-30).join("\n"));
        throw innerErr;
      }
    } finally {
      await browser.close();
    }
  } finally {
    const exitPromise = new Promise((resolve) => nextProc.once("exit", resolve));
    nextProc.kill();
    await Promise.race([exitPromise, new Promise((r) => setTimeout(r, 3000))]);
    mockInfra.close();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore Windows transient handle release delay
    }
  }
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
