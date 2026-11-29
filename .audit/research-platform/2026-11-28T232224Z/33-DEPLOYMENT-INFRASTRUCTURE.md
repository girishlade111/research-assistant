# 33 — Deployment & Infrastructure

## Topology (`compose.yml`)

```
┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│   resagent   │──▶│   searxng    │   │              │
│  (Next.js)   │   │  (metasearch)│   │              │
│   node:24    │   └──────────────┘   │              │
│   -alpine    │   ┌──────────────┐   │              │
│              │──▶│   crawl4ai   │──▶│ egress-proxy │──▶ internet
│              │   │  (crawler)   │   │   (squid)    │
└──────────────┘   └──────────────┘   └──────────────┘
       │                  │ internal: true
       ▼                  │
  data/resagent.db        └── no direct egress
  (volume)
```

- `crawl4ai` sits on an `internal: true` network — no direct internet.
- All crawler egress flows through `egress-proxy` (`ubuntu/squid:6.6-24.04_beta`).
- Squid config denies RFC1918, loopback, link-local, metadata, multicast; allows TCP 80/443 only.
- App persists to a mounted volume at `RESEARCH_DATABASE_PATH`.

`VERIFIED_STATIC`.

**Assessment**: the network segmentation is the correct design for a crawler that fetches arbitrary URLs. This is not decoration — it is a real boundary.

## Container

`Dockerfile`: `node:24-alpine`, multi-stage, Next.js `output: "standalone"`.

| Property | Value |
| --- | --- |
| Base | `node:24-alpine` |
| Output mode | standalone |
| Local runtime | Node 26.4.0 |
| Skew | **2 majors** |

`VERIFIED_STATIC`. BUG-011.

**Consequence**: `node:sqlite` is experimental. Its API changed across Node majors. A green typecheck locally proves nothing about the container's runtime behavior. The `types/node-sqlite.d.ts` hand-written declaration compounds this — TypeScript is checking against an authored guess, not the real API.

**Fix**: pin one Node major across local, CI, and container. Add a boot smoke test that opens the DB and runs a `PRAGMA`.

## CI (`ci.yml`)

```
install → typecheck → lint → test → build
```

`VERIFIED_STATIC`, and it passes (`EXIT=0` for all four locally).

**Missing**: E2E, coverage thresholds, `npm audit`, container build, image scan, deploy.

## CodeQL (`codeql.yml`)

Runs CodeQL analysis on the repo. `VERIFIED_STATIC`. Good baseline; no results reviewed during this audit (they live in GitHub Security tab, `BLOCKED`).

## Dependabot (`dependabot.yml`)

```yaml
package-ecosystem: ""
```

Empty string — invalid. Dependabot silently does nothing. `VERIFIED_STATIC`. BUG-006.

## Configuration

`env.example` documents all env keys. `lib/engine/config.ts` reads them lazily with defaults.

| Property | Status |
| --- | --- |
| Documented keys | Yes, comprehensive |
| Startup schema validation | **No** — invalid values fail at first use |
| Fail-closed on missing secret | Partial — dev bypass can mask it |
| Redaction in logs | Yes |

`VERIFIED_STATIC`.

**Gap**: no Zod/env schema validated at boot. A malformed `RESEARCH_MAX_CONCURRENT_RUNS` produces a runtime surprise mid-run instead of a clear startup failure.

## Deployment targets

| Target | Supported | Reason |
| --- | --- | --- |
| Single VM / bare metal | **Yes** | matches the architecture |
| Docker Compose on one host | **Yes** | designed for this |
| Kubernetes (single replica) | Possible | needs volume + `Recreate` strategy |
| Kubernetes (multi-replica) | **No** | SQLite + in-memory maps + in-process worker |
| Vercel / serverless | **No** | needs long-lived process, local FS, background worker |
| Fly.io / Railway (single machine) | Possible | needs a persistent volume |

`VERIFIED_STATIC` / `INFERRED`.

The `AGENTS.md` in the repo states the long-lived-server requirement explicitly. That is correct and should be repeated in `README.md` more prominently.

## Operational gaps

| Gap | Impact |
| --- | --- |
| No deploy workflow | releases are manual |
| No `SIGTERM` handling | in-flight runs killed on redeploy |
| No healthcheck in `compose.yml` (`UNVERIFIED` — verify) | orchestrator cannot detect a hung app |
| No backup/restore | DB loss = total loss |
| No log aggregation | logs go to container stdout only |
| No image scanning | base image CVEs untracked |
| No resource limits on services | one runaway crawl can starve the host |
| No `.dockerignore` verification | `UNVERIFIED` — could bloat build context |

## Recommendations

1. Pin Node to one major in `.nvmrc`/`engines`, `Dockerfile`, and CI.
2. Add `HEALTHCHECK` to the app service in `compose.yml`.
3. Add `stop_grace_period` and `SIGTERM` handling.
4. Add a `deploy.yml` workflow or document the manual runbook.
5. Set CPU/memory limits per service.
6. Add a backup cron in `compose.yml` writing a consistent SQLite snapshot.
7. Fix `dependabot.yml` (BUG-006).
8. Add a container build + Trivy scan job to CI.
