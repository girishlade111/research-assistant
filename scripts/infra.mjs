import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

function hasCommand(cmd, args = ["--version"]) {
  const res = spawnSync(cmd, args, { encoding: "utf8", stdio: "pipe" });
  return {
    available: res.status === 0,
    status: res.status,
    output: `${res.stdout || ""}\n${res.stderr || ""}`.trim(),
  };
}

async function isPortBound(port, host = "127.0.0.1") {
  return await new Promise((resolve) => {
    const socket = net.createConnection({ port, host, timeout: 800 }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => resolve(false));
  });
}

async function pollHttpReady(url, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      // retry until bound expires
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

async function checkPrereqs() {
  const dockerCli = hasCommand("docker", ["--version"]);
  const dockerDaemon = dockerCli.available
    ? hasCommand("docker", ["info", "--format", "{{.ServerVersion}}"])
    : { available: false, status: 1, output: "Docker CLI unavailable" };
  const composePlugin = dockerCli.available
    ? hasCommand("docker", ["compose", "version"])
    : { available: false, status: 1, output: "Docker CLI unavailable" };
  const composeValid = dockerDaemon.available && composePlugin.available
    ? hasCommand("docker", ["compose", "config", "-q"])
    : { available: false, status: 1, output: "Skipped (Docker daemon unavailable)" };

  const wslCheck = process.platform === "win32" ? hasCommand("wsl", ["--status"]) : null;
  const ports = {
    searxng8080: await isPortBound(8080),
    crawl4ai11235: await isPortBound(11235),
    squid3128: await isPortBound(3128),
  };

  const composeFileExists = fs.existsSync(path.join(process.cwd(), "compose.yml"));
  const result = {
    platform: process.platform,
    composeFileExists,
    dockerCliAvailable: dockerCli.available,
    dockerDaemonRunning: dockerDaemon.available,
    dockerComposeAvailable: composePlugin.available,
    composeConfigValid: composeValid.available,
    portsOpen: ports,
    ...(wslCheck ? { wslStatus: wslCheck.available ? "installed" : "unavailable" } : {}),
  };

  console.log(JSON.stringify(result, null, 2));
  return result;
}

async function main() {
  const action = (process.argv[2] || "check").toLowerCase();
  const status = await checkPrereqs();

  if (action === "check") {
    if (!status.dockerCliAvailable || !status.dockerDaemonRunning || !status.dockerComposeAvailable) {
      console.error(
        "Infrastructure check: Docker Engine / Docker Compose is unavailable. Install and start Docker Desktop (or Linux Docker) to run SearXNG, Crawl4AI, and Squid."
      );
      process.exit(1);
    }
    if (!status.composeConfigValid) {
      console.error("compose.yml failed validation.");
      process.exit(1);
    }
    return;
  }

  if (!status.dockerCliAvailable || !status.dockerDaemonRunning || !status.dockerComposeAvailable) {
    console.error(`Cannot run 'infra:${action}': Docker Engine / Compose is not available on this host.`);
    process.exit(1);
  }

  if (action === "up") {
    const up = spawnSync(
      "docker",
      ["compose", "up", "-d", "egress-proxy", "searxng", "crawl4ai"],
      { stdio: "inherit" }
    );
    if (up.status !== 0) process.exit(up.status ?? 1);

    const searxUrl = (process.env.SEARXNG_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
    const crawlUrl = (process.env.CRAWL4AI_URL || "http://127.0.0.1:11235").replace(/\/+$/, "");
    const [searxOk, crawlOk, squidOk] = await Promise.all([
      pollHttpReady(`${searxUrl}/healthz`, 45_000),
      pollHttpReady(`${crawlUrl}/health`, 60_000),
      (async () => {
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
          if (await isPortBound(3128)) return true;
          await new Promise((r) => setTimeout(r, 1000));
        }
        return false;
      })(),
    ]);
    console.log(JSON.stringify({ searxReady: searxOk, crawl4aiReady: crawlOk, squidReady: squidOk }, null, 2));
    if (!searxOk || !crawlOk || !squidOk) process.exit(1);
    return;
  }

  if (action === "down") {
    const down = spawnSync("docker", ["compose", "stop"], { stdio: "inherit" });
    process.exit(down.status ?? 0);
  }

  if (action === "logs") {
    const logs = spawnSync(
      "docker",
      ["compose", "logs", "--tail=80", "egress-proxy", "searxng", "crawl4ai"],
      { stdio: "inherit" }
    );
    process.exit(logs.status ?? 0);
  }

  console.error(`Unknown infra action '${action}'. Use check|up|down|logs.`);
  process.exit(2);
}

main().catch((err) => {
  console.error("Infra command failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
