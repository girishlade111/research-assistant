# 05. Docker Infrastructure Status & Compose Validation

- **Status**: `BLOCKED` (Docker Desktop / Docker Engine unavailable on host).
- **Attempted**: `npm run infra:check` (`scripts/infra.mjs check`) verified `compose.yml` exists and confirmed `dockerCliAvailable=false`, `dockerDaemonRunning=false`, `dockerComposeAvailable=false`, `portsOpen={8080:false, 11235:false, 3128:false}` (`exit 1`).
- **Compose & Squid Bug Discovered (`NEW-001`)**:
  - `compose.yml` bound `127.0.0.1:8080:8080` (`searxng`) and `127.0.0.1:11235:11235` (`crawl4ai`), but `egress-proxy` lacked host port mapping (`127.0.0.1:3128:3128`) even though `.env` sets `RESEARCH_EGRESS_PROXY_URL=http://127.0.0.1:3128` for host Next.js dev/prod runs.
  - **Fix Applied**: Added loopback-only `ports: - "127.0.0.1:3128:3128"` to `egress-proxy` in `compose.yml` and added loopback client ACL (`127.0.0.1/32 ::1/128`) in `squid.conf` without weakening any private/metadata destination `deny_*` rules.
- **Note**: `8 GB` host RAM (`~407 MB` free at baseline) may require raising swap / closing heavy IDE tabs when starting `crawl4ai` (`1536M` limit) + `searxng` (`512M`) + `egress-proxy` (`256M`) concurrently.
