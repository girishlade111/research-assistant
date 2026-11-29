# 21 — Auth & Access Control

## Model

**Single shared secret, two transports:** an HMAC-signed `HttpOnly` cookie for browsers, and a `Authorization: Bearer <secret>` header for direct API clients. There are no user accounts.

| Element | Value |
| --- | --- |
| Cookie name | `resagent_session` |
| Cookie value | `sessionId.hmac` signed with `RESEARCH_ACCESS_SECRET` |
| Flags | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=2592000` (30 days), `Secure` in production |
| Bearer transport | `Authorization: Bearer <RESEARCH_ACCESS_SECRET>`, compared with `crypto.timingSafeEqual` |
| Issue | `POST /api/auth/session` with `{ secret }` |
| Inspect | `GET /api/auth/session` → `{ success, authenticated, isLocalDevMode }` |
| Clear | `DELETE /api/auth/session` |
| Same-origin check | enforced when an `Origin` header is present; absent `Origin` is treated as a non-browser client |
| Dev bypass | `RESEARCH_DEV_ALLOW_UNAUTHENTICATED=true` |

`VERIFIED_STATIC` (`security/access.ts:17-21,37,69,89,107-119,205`).

### Note on the Bearer transport

The bearer credential **is the master secret**, not a per-client token. Every direct API call transmits the secret itself. Consequences:

- The secret must be TLS-protected on the wire.
- It cannot be scoped, expired, or revoked per client.
- Logging a request with an `Authorization` header leaks full access — verify the logger never records that header.

`VERIFIED_STATIC` for the mechanism; `INFERRED` for the logging risk. This is a reasonable convenience for a single-operator tool and a design limit for anything shared.

## What this actually provides

| Property | Provided |
| --- | --- |
| Gate access to the app | Yes |
| Per-user identity | **No** — every session is the same principal |
| Per-user data isolation | **Partial** — runs are tagged with a `session_id`, and routes check ownership |
| Revocation of one user | **No** — rotating the shared secret revokes everyone |
| Audit trail of who did what | **No** |
| Password reset / MFA | **No** |
| Session expiry | Yes (30 days, cookie `Max-Age`) |

`VERIFIED_STATIC`.

## Ownership checks

Each run stores `session_id`. Read/cancel/resume/stream/report/sources routes verify the requesting session matches the run's session. `VERIFIED_STATIC`.

**Consequence**: if two people share the secret, they receive **different** session IDs (the cookie is issued per login), so they do **not** see each other's runs. That is accidental multi-tenancy by cookie, not by identity. It works until someone copies a cookie or the secret leaks.

## Rate limiting

- Per-IP + suffix, 60 s fixed window.
- In-memory `Map`. Resets on restart. Not shared across instances.
- Throws `ResearchError("rate_limited", statusCode 429, retryable true)`.

`VERIFIED_STATIC`. See BUG-003.

## Route protection matrix

| Route | Auth |
| --- | --- |
| `POST /api/research` | required |
| `GET /api/research/history` | required (scoped to session) |
| `GET /api/research/[id]` | required + ownership |
| `POST /api/research/[id]/cancel` | required + ownership |
| `POST /api/research/[id]/resume` | required + ownership |
| `GET /api/research/[id]/report` | required + ownership |
| `GET /api/research/[id]/sources` | required + ownership |
| `GET /api/research/[id]/stream` | required + ownership |
| `POST/GET/DELETE /api/auth/session` | public by design |
| `GET /api/health` | public |

`VERIFIED_STATIC`.

**Structural risk**: no `middleware.ts`. Protection is opt-in per route (BUG-014). A new route that forgets the guard is public.

## Threat model

| Threat | Mitigation | Residual |
| --- | --- | --- |
| Unauthenticated access | cookie gate | dev bypass if env misconfigured |
| Secret brute force | rate limit (in-memory) | weak; no lockout, no backoff |
| Cookie theft | `HttpOnly`, `SameSite=Lax`, `Secure` in prod | no rotation, 30-day lifetime |
| CSRF | `SameSite=Lax` + non-GET actions are JSON POSTs | no explicit CSRF token; `Lax` covers most vectors |
| Session fixation | new session id issued per login | — |
| Cross-user run access | ownership check | shared secret collapses identity |
| Replay of signed cookie | HMAC over session id | no expiry inside the token beyond cookie age |
| Timing attack on secret compare | `crypto.timingSafeEqual` expected | verify implementation |

`VERIFIED_STATIC` / `INFERRED`.

## Secrets handling

- `RESEARCH_ACCESS_SECRET` read from env.
- Provider keys read from env at call time.
- No secrets in logs (logger redacts known key names).
- `.env*` gitignored; `.env` and `.env.local` exist locally with keys — **not** read during this audit beyond key names.

`VERIFIED_STATIC`.

## Verdict

Appropriate for a **single-operator, localhost-bound workstation**. Not appropriate for anything reachable from the internet or shared by a team. The upgrade path is explicit: add a real identity provider, per-user records, and server-side sessions before exposing it.

## Recommendations

1. Add `middleware.ts` with a public allowlist; default-deny.
2. Replace the shared secret with an identity provider (Auth.js/OIDC) when multi-user is needed.
3. Add a persistent rate limiter with lockout/backoff on the auth endpoint.
4. Add CSRF tokens for state-changing requests, or move to `SameSite=Strict` if the UX allows.
5. Shorten session lifetime and add rotation on privilege change.
6. Log auth failures with IP and timestamp (no secret material).
