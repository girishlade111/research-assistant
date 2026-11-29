# 08. Security Regression Results

## Controls Implemented & Hardened

1. **Central Default-Deny API Proxy (`BUG-014`)**: Created Next.js 16 `proxy.ts` (`matcher: ["/api/:path*"]`) enforcing same-origin validation on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) and requiring session cookie, Bearer header, or local dev mode on non-allowlisted endpoints (`/api/health`, `/api/auth/session`). Built and reported cleanly as `ƒ Proxy (Middleware)` in `next build`.
2. **Persistent SQLite Rate Limiting (`BUG-003`)**: Replaced process-local rate limit maps in `lib/engine/security/access.ts` with `checkAndIncrementRateLimit` persisted in SQLite `rate_limits` (`v2`), adding an `auth_login` brute-force lockout (`10` attempts per `5` minutes) and returning HTTP `429` with `Retry-After` (`lib/engine/api/validation.ts`).
3. **CSRF / Cross-Site Guard (`BUG-036`)**: Both `proxy.ts` and `validateSameOrigin` in `lib/engine/security/access.ts` reject `Sec-Fetch-Site: cross-site` alongside `Origin` vs `Host` mismatches.
4. **CSP Hardening (`BUG-002` partial)**: `next.config.ts` drops `'unsafe-eval'` from `script-src` when `NODE_ENV === "production"` and enforces `form-action 'self'` (full nonce replacement of `'unsafe-inline'` deferred to Phase 1).
5. **Health Redaction (`BUG-018`)**: `app/api/health/route.ts` strips internal DB, provider, crawler, search, and worker details for unauthenticated HTTP requests while exposing capability booleans cleanly.
6. **Log Content Redaction (`BUG-039`)**: `lib/engine/logger.ts` redacts sensitive payload fields (`exactquote`, `rawcontent`, `attachmentcontent`, `prompt`) below `debug` level alongside secret redaction and `AsyncLocalStorage` request correlation (`withLogContext`).

## Regression Tests (`tests/security-routes.test.ts` & `tests/security-hardening.test.ts`)

- Enumerated all API route files (`app/api/**/route.ts`) asserting explicit access-control coverage (`PASS_MOCKED`).
- Tested `proxy.ts` directly for `401` unauthenticated `/api/*` rejection, `403` cross-origin rejection, and `/api/health` + `/api/auth/session` allowlisting (`PASS_MOCKED`).
- Verified `rate_limits` persistence across repository reloads and `auth_login` lockout enforcement (`PASS_MOCKED`).
- Preserved session isolation (`403` cross-session rejection), HMAC timing-safe auth, SSRF validation, and egress proxy enforcement (`PASS_MOCKED`).
