# 29 — Security Assessment

## Posture summary

Security is **uneven but deliberate**. The crawl/SSRF layer is stronger than most production code. The auth and rate-limit layers are appropriate only for a single-operator deployment. No `CRITICAL` finding; no remote code execution or auth bypass path identified.

## Findings by area

### 1. SSRF / crawl safety — STRONG

`fetch/url-security.ts` (623 lines) implements:

- scheme allowlist (`http:`, `https:`)
- IPv4 private/reserved rejection (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 0.0.0.0/8, 100.64/10, multicast, reserved)
- IPv6 private rejection (`::1`, `fc00::/7, fe80::/10`, `::`, `::ffff:` mapped v4 re-checked)
- cloud metadata endpoint block (`169.254.169.254`)
- **DNS pinning** — resolve once, validate every A/AAAA, pin the validated IP (defeats rebinding)
- per-hop redirect re-validation, cap 5
- `robots.txt` enforcement
- per-domain rate limit and concurrency cap
- credentials-in-URL rejection
- egress-proxy requirement gate (`RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY`)

Plus network-level defense: Crawl4AI on an `internal: true` Docker network, egress via Squid with an explicit deny for RFC1918/metadata and an allow only for TCP 80/443 (`infrastructure/security/crawler-egress-policy/squid.conf`).

`VERIFIED_STATIC`. Two independent layers; either alone would be defensible. This is the best-executed security work in the repository.

### 2. Prompt injection — PARTIAL

`security/prompt-defense.ts` (68 lines) wraps untrusted crawled content with explicit delimiters and instructions not to follow embedded directives.

| Property | Status |
| --- | --- |
| Structural delimiting of untrusted text | Yes |
| Instruction to ignore embedded directives | Yes |
| Output-side enforcement (does the model obey?) | **No** — no post-check |
| Exfiltration control | **Partial** — no outbound channel from the model, which is the real mitigation |
| Tool-use injection | N/A — the model has no tools |

`VERIFIED_STATIC`. The architecture is the main defense: the synthesis model cannot call tools, cannot fetch, and its output is citation-validated before display. A successful injection can still produce misleading prose, but it cannot cause an action.

**Residual risk**: an injected instruction could cause the model to omit or distort a finding. Nothing detects that today.

### 3. XSS via rendered Markdown — PARTIAL

`react-markdown` 10 with `remark-gfm` renders report content. Raw HTML is not enabled by default in `react-markdown` (no `rehype-raw`), so `<script>` in a report is escaped.

`VERIFIED_STATIC` (no `rehype-raw` in dependencies or usage).

**But** the CSP permits `unsafe-inline` and `unsafe-eval` in `script-src` (`next.config.ts`), which removes the second layer of defense. See BUG-002. With no `rehype-raw`, there is no known injection vector — the CSP weakness is defense-in-depth loss, not an active hole.

### 4. Authentication — WEAK for multi-user

Shared secret + HMAC cookie. No accounts. See 21 and BUG-003/BUG-014.

| Control | Status |
| --- | --- |
| Access gate | Yes |
| Per-user identity | No |
| Revocation granularity | All-or-nothing (rotate secret) |
| Central enforcement | **No `middleware.ts`** — per-route opt-in |
| Session lifetime | 30 days, no rotation |
| Dev bypass | `RESEARCH_DEV_ALLOW_UNAUTHENTICATED=true` — must be off in prod |

`VERIFIED_STATIC`.

### 5. Rate limiting — WEAK

In-memory `Map`, 60 s fixed window, per-IP+suffix. Resets on restart, not shared. BUG-003.

### 6. Secrets — ADEQUATE

- Env-only; no secrets in source, no secrets in SQLite.
- `logger.ts` redacts known secret keys.
- `.env*` gitignored; `.env`/`.env.local` present locally and not read beyond key names during this audit.
- Provider keys read at call time, never persisted.

`VERIFIED_STATIC`.

### 7. Security headers

`next.config.ts` sets CSP, `X-Frame-Options`/frame-ancestors, `Referrer-Policy`, `X-Content-Type-Options`, `Permissions-Policy`.

`VERIFIED_STATIC`. CSP is the weak one (BUG-002).

### 8. Error disclosure

`errors.ts` (198) maps to `{ success:false, error:{ kind, message } }` with safe messages. Upstream provider bodies are not echoed. `VERIFIED_STATIC`.

### 9. Supply chain

No `npm audit` run during this audit (`BLOCKED` — would need network and is a state-changing check on the registry cache only; not performed to keep the audit read-only). Dependabot is **broken** (BUG-006), so automated advisory tracking is off.

`VERIFIED_STATIC` for the config defect.

### 10. Health endpoint disclosure

Unauthenticated `/api/health` returns DB health, provider-configured boolean, SearXNG/Crawl4AI health + latency, active job count. No secrets, no URLs, no keys. Minor reconnaissance value. BUG-018.

## Threat model

| Threat | Mitigation | Residual |
| --- | --- | --- |
| Unauthenticated API use | cookie gate | dev-bypass misconfiguration |
| Secret brute force | in-memory rate limit | weak; no lockout |
| SSRF to internal network | app gate + Squid | low |
| DNS rebinding | DNS pinning | low |
| Cloud metadata theft | explicit block + network deny | low |
| Malicious crawled content → model | delimiters + no tools | content distortion undetected |
| XSS in report | react-markdown escaping | CSP weakened |
| Cookie theft | HttpOnly, SameSite=Lax, Secure in prod | no rotation |
| Cross-user data access | session-scoped ownership | shared secret collapses identity |
| Cost abuse | budgets + daily caps | per-process caps |
| Parser exploit (PDF/DOCX/OCR) | data-only parsers, size caps | no pixel cap on images |

## Verified absent

`NOT_FOUND` across the repo: OAuth, NextAuth/Auth.js, Auth0, Clerk, Stripe, Sentry, OpenTelemetry, WebSocket, Redis, ORM (Prisma/Drizzle), vector DB, CSRF token library, WAF integration.

## Priority fixes

1. `middleware.ts` default-deny with an explicit public allowlist (BUG-014).
2. Remove `unsafe-eval`; nonce-based `script-src` (BUG-002).
3. Persistent rate limiter with lockout on `/api/auth/session` (BUG-003).
4. Image pixel-dimension cap before OCR (19).
5. Post-generation check that no instruction-like text from a source appears verbatim in the report (injection residue detection).
6. Fix Dependabot and enable advisory alerts (BUG-006).
