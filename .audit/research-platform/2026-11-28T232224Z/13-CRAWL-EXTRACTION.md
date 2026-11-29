# 13 — Crawl & Extraction

## Layers

```
source-selector → crawl4ai client → url-security gate → Squid egress → target site
                                          │
                                          ├─ scheme allowlist (http/https)
                                          ├─ DNS resolve + private-IP reject (v4 + v6)
                                          ├─ DNS pinning (rebinding defense)
                                          ├─ robots.txt check
                                          ├─ per-domain rate limit
                                          └─ redirect re-validation (max 5)

response → size cap (10 MB) → document-normalizer → chunking → evidence/claims
                                              │
                                              └─ PDF? → pdf-extractor (10 MB / 40 pages / 15 s)
```

## Crawl4AI client (`fetch/crawl4ai.ts`, 621 lines)

| Property | Value |
| --- | --- |
| Endpoint | `${CRAWL4AI_URL}/crawl` |
| Auth | optional `CRAWL4AI_API_TOKEN` |
| Deep crawl | gated by `CRAWL4AI_ALLOW_DEEP_CRAWL` (default false) |
| Response validation | Zod schema for markdown/html/metadata |
| Redirects | max 5, each re-validated |
| Body size | 10 MB cap |
| Timeout | `RESEARCH_CRAWL_TIMEOUT_MS` |
| Health check | `checkCrawl4AIHealth()` |

`VERIFIED_STATIC`.

## URL security gate (`fetch/url-security.ts`, 623 lines)

This is the most security-dense file in the repo.

| Control | Implementation |
| --- | --- |
| Scheme allowlist | `http:`, `https:` only |
| IPv4 private ranges | 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 0.0.0.0/8, 100.64/10, multicast, reserved |
| IPv6 private ranges | `::1`, `fc00::/7`, `fe80::/10`, `::ffff:` mapped v4 re-checked, `::` |
| Cloud metadata | `169.254.169.254` explicitly blocked |
| DNS rebinding | resolve once, validate every A/AAAA, pin the validated IP for the request |
| Redirects | re-validate each hop, cap at 5 |
| robots.txt | fetched and enforced per user-agent |
| Per-domain rate limit | minimum interval + max concurrency |
| Egress policy | when `RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=true`, refuse unless proxy is configured/verified |
| Credentials in URL | rejected |
| Non-default ports | restricted |

`VERIFIED_STATIC`.

**Assessment**: this is better SSRF defense than most production codebases. The DNS-pinning step is the part most implementations skip, and it is exactly the step that defeats rebinding.

## Network-level egress policy

`compose.yml` places Crawl4AI on an `internal: true` network and routes outbound traffic through `egress-proxy` (`ubuntu/squid:6.6-24.04_beta`). `infrastructure/security/crawler-egress-policy/squid.conf`:

- deny RFC1918, loopback, link-local, metadata, multicast
- allow only TCP 80/443 outbound
- deny everything else

`VERIFIED_STATIC`. Defense in depth: application gate + network gate. Either alone would be reasonable; both is correct.

## PDF extraction (`fetch/pdf-extractor.ts`, 199 lines)

- `pdfjs-dist` v5, worker served from `public/pdf.worker.min.mjs`.
- Caps: 10 MB file, 40 pages, 15 s timeout.
- Extracts text per page, preserves page number for citation locators.
- Scanned/image-only PDFs yield little text; OCR is applied to **image attachments**, not PDF pages. `VERIFIED_STATIC` / `INFERRED` for scanned-PDF quality.

## Normalization (`fetch/document-normalizer.ts`, 154 lines)

- Strips navigation/boilerplate, collapses whitespace, normalizes line endings.
- Preserves headings and list structure where possible.
- Produces a canonical `text` plus metadata used by chunking.

`VERIFIED_STATIC`.

## Chunking (`extract/chunking.ts`, 107 lines)

- Bounded passage size with overlap.
- Stable passage IDs so evidence locators remain valid across re-runs.
- Sentence-boundary aware, not fixed-width.

`VERIFIED_STATIC`.

## Failure handling

| Failure | Behavior |
| --- | --- |
| DNS resolves to private IP | rejected before request |
| robots.txt disallows | skipped, `source_failed` event |
| Timeout | retried within crawl attempt budget, then `source_failed` |
| Oversize body | truncated at cap / rejected |
| Crawl4AI down | attempt fails; run continues with remaining sources |
| Zero successful crawls | orchestrator goes to `PARTIAL`/`FAILED` |

`VERIFIED_STATIC` / `INFERRED`.

## Limits worth stating to users

1. **40-page PDF cap** silently truncates long reports. A 200-page PDF yields only the first 40 pages of evidence. This is a correctness limit, not a bug — but it must be disclosed.
2. **No JavaScript-heavy page guarantee.** Crawl4AI handles many SPA pages, but client-rendered content behind interaction is not extracted.
3. **No paywall/login handling.** Correctly out of scope.
4. **No image OCR inside crawled pages.** Only attached images are OCR'd.
5. **robots.txt fetched per host**, adding latency on first contact.

## Test coverage

`tests/crawler.test.ts` — 4 cases covering SSRF rejection, redirect validation, size caps, robots handling. `VERIFIED_RUNTIME`.

**Gap**: no test exercises a real Crawl4AI instance. The client contract is tested with mocks; the wire format is asserted against the Zod schema, not against the server.
