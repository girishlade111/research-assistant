# Security Policy

## Commitment to Security
ResAgent enforces defense-in-depth across URL crawling, prompt handling, API access control, and persistent storage.

## Supported Versions
| Version | Supported |
| --- | --- |
| 0.2.x | Yes |
| < 0.2 | No |

## Reporting a Vulnerability
Please do not open public issues for security vulnerabilities. Contact: `girishlade@ladestack.in` with subject `SECURITY VULNERABILITY - [Short Description]`.

## Implemented Security Controls
- **SSRF & Crawler Egress Enforcement**:
  - `lib/engine/fetch/url-security.ts` rejects non-HTTP(S) schemes, URL credentials, non-80/443 ports, numeric/hex/octal hostnames, loopback, RFC1918, CGNAT, link-local/cloud metadata (`169.254.169.254`, `metadata.google.internal`), multicast, and unsafe IPv6 / IPv4-mapped IPv6 addresses, including DNS rebinding checks and redirect target validation.
  - `compose.yml` isolates `crawl4ai` on `research_internal` (`internal: true`) and routes all outbound crawler traffic through `egress-proxy` (`infrastructure/security/crawler-egress-policy/squid.conf`).
  - Application-layer crawling fails closed when `RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=true` and no egress proxy is configured.
- **Prompt Injection Defense**:
  - Retrieved webpages and uploaded documents are wrapped in `<untrusted_source_content trust="untrusted">` envelopes (`lib/engine/security/prompt-defense.ts`), control characters and override directives are neutralized, and LLMs have no arbitrary tool execution access.
  - Output Markdown is sanitized (`sanitizeMarkdown`) to strip executable HTML and `javascript:`/`data:` links.
- **Access Control & Rate Limiting**:
  - Production mode (`NODE_ENV=production`) fails closed if `RESEARCH_ACCESS_SECRET` is not set.
  - Sessions are scoped via HMAC-SHA256 signed `HttpOnly; SameSite=Lax` cookies or Bearer tokens (`lib/engine/security/access.ts`), with same-origin POST validation and per-IP sliding-window rate limiting.
- **Data Privacy & Secret Redaction**:
  - Structured logs (`lib/engine/logger.ts`) redact `Bearer`, `nvapi-`, `sk-or-v1-`, tokens, and secrets.
  - SQLite research persistence defaults to `./data/resagent.db` (outside `public/`, gitignored).
