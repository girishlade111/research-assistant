# 02. Infrastructure, Search, Academic & Deep Research Results

## 1. Host Environment & Resource Measurements
- **OS**: Microsoft Windows 11 Home Insider Preview Single Language Build `26340`
- **CPU**: Intel(R) Core(TM) i5-10200H @ 2.40GHz (`4` cores / `8` threads), `HypervisorPresent: True`
- **Memory**: `7.84 GB` total physical RAM; `638.5 MB` free at initial preflight (`737.0 MB` after closing checks, `728.7 MB` post-E2E; Committed `13,367.1 MB` / `25,437 MB` limit)
- **Disk**: `99.32 GB` free on `C:`
- **Runtime**: Node.js `v26.4.0` (target LTS `v24`, supported `>=24 <27`), npm `11.17.0`
- **WSL / Containers**: WSL `2.7.10.0` (Kernel `6.18.33.2-2`, Default Version `2`, `0` installed Linux distros); `docker` and `podman` absent; ports `3000`, `8080`, `11235`, `3128` free.

## 2. Docker & Compose Status (`BLOCKED`)
- `winget` confirmed `Docker.DockerDesktop` `4.100.1` (`https://desktop.docker.com/win/main/amd64/247138/Docker%20Desktop%20Installer.exe`, SHA256 `98b24fd6f56313899953ca4d2ed05645d69963b598143b75c6585fa4f7f639b2`) is available and does not require a separate Ubuntu distro.
- In the Consolidated Approval Gate, the user **declined** Docker Desktop installation (`APPROVAL B`) and Windows/WSL feature modifications (`APPROVAL C`).
- Accordingly, `SearXNG` (`:8080`), `Crawl4AI` (`:11235`), and `Squid` (`:3128`) remain `BLOCKED` (`ECONNREFUSED`), verified via `LIVE_TEST_AUTHORIZED=true node scripts/live-integration.mjs --mode=infra` (`exit 1`).
- `NEW-001` (`compose.yml` + `squid.conf` loopback mapping) remains `PASS_STATIC` (not live-verified without Docker).

## 3. Academic Search Live Verification (`PASS_LIVE`)
Executed via `LIVE_TEST_AUTHORIZED=true node scripts/live-integration.mjs --mode=search` (`exit 0`, `APPROVAL D` authorized):
- **arXiv** (`https://export.arxiv.org/api/query`): HTTP `200`, `2` entries returned.
- **Crossref** (`https://api.crossref.org/works`): HTTP `200`, `2` works returned.
- **OpenAlex** (`https://api.openalex.org/works`): HTTP `200`, `2` works returned.

## 4. Web Search & Live Deep Research (`BLOCKED`)
- **Live Web Search Mode (SearXNG)**: `BLOCKED` (SearXNG container offline).
- **Live Deep Research (Unmocked)**: `BLOCKED` (requires running SearXNG, Crawl4AI, and Squid egress proxy).
- **Mocked E2E Deep Research (`PASS_MOCKED`)**: `npm run test:e2e` verified UI SSE flow, source drawer, Markdown export, PDF export (`%PDF-` + `pdfjs-dist` verification), and 375px mobile layout with `pageErrorsCount: 0`, `cspViolationsCount: 0`.
