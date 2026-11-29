# 35 — Privacy & Data Handling

## Data inventory

| Data class | Where stored | Retention | Encrypted at rest |
| --- | --- | --- | --- |
| Research queries | `research_runs.query` | `RESEARCH_RETENTION_DAYS` | No |
| Uploaded file text | `crawled_documents` (as attachment sources) | same | No |
| Crawled page text | `crawled_documents` | same | No |
| Extracted quotes | `evidence` | same | No |
| Final reports | `research_reports` | same | No |
| SSE event log | `research_events` | same | No |
| Budget counters | `budget_usage`, `daily_usage` | same | No |
| Session cookie | client | 30 days | signed, not encrypted |
| Provider API keys | env only | n/a | env/host |
| Logs | container stdout | host policy | No |

`VERIFIED_STATIC`.

**Encryption at rest**: none. The SQLite file is plaintext. This is a deliberate, defensible choice for a localhost workstation tool, and a serious issue the moment it runs anywhere shared.

## What leaves the machine

| Destination | Data sent |
| --- | --- |
| NVIDIA NIM | prompts containing query, evidence quotes, conversation history, attachment excerpts |
| OpenRouter | same |
| SearXNG (self-hosted) | search queries |
| Crossref / OpenAlex | search queries |
| Arbitrary crawled sites | HTTP GET for the target URL only |
| Squid egress proxy | all crawler traffic |

`VERIFIED_STATIC`.

**Key point**: SearXNG and Crawl4AI are self-hosted, so search queries and page fetches stay inside the operator's infrastructure. Only the **LLM prompts** leave to a third party. That is a materially better privacy posture than tools that call a hosted search API.

**Disclosure gap**: nothing in the UI tells the user that their query and document excerpts are sent to NVIDIA/OpenRouter. For a research tool handling possibly-sensitive documents, this should be explicit at attachment time.

## Third-party data processor posture

| Provider | Data | Free tier caveat |
| --- | --- | --- |
| NVIDIA NIM | prompts | terms govern retention/training — **UNVERIFIED**, not reviewed here |
| OpenRouter | prompts | free models may have different data policies per upstream — **UNVERIFIED** |

`UNVERIFIED` — provider data-retention terms were not fetched during this audit. This is a real gap for anyone using the tool on confidential material: **free tiers frequently reserve broader usage rights than paid tiers.**

**Recommendation**: document which provider tier is in use and link the applicable data policy. Warn before attaching confidential files when a free-tier model is selected.

## PII handling

| Control | Status |
| --- | --- |
| PII detection/redaction in attachments | **None** |
| PII detection in crawled content | **None** |
| Redaction in logs | Only known secret key names |
| Data subject export | **None** |
| Data subject deletion | Only whole-run retention |
| Right-to-erasure endpoint | **None** |

`NOT_FOUND` for PII tooling.

A user who uploads a document containing personal data has no way to selectively delete it short of deleting the whole run, and no way to export it in a structured form beyond the report.

## Multi-tenancy and isolation

| Property | Status |
| --- | --- |
| Runs tagged with `session_id` | Yes |
| Route-level ownership check | Yes |
| Identity behind the session | **No** — shared secret |
| Per-user encryption | No |
| Per-user deletion | No |
| Cross-user leak via shared secret | Possible if a cookie is copied |

`VERIFIED_STATIC`. See 21.

## Log hygiene

`logger.ts` redacts known secret env names. It does **not** redact:

- query text
- evidence quotes
- file names
- URLs

So logs contain research content. If logs ship to an aggregator, the aggregator sees the research.

`VERIFIED_STATIC` / `INFERRED` for what is actually logged per line.

## Backup privacy

No backup procedure exists (20). If one is added, it must be encrypted — an unencrypted SQLite dump of research runs is a data breach waiting to happen.

## Compliance posture

| Regime | Status |
| --- | --- |
| GDPR (EU personal data) | Not addressed — no DSR, no erasure endpoint, no processor documentation |
| HIPAA | Not applicable / not addressed |
| SOC 2 | Not addressed |
| Data residency | Not addressed — provider region unknown |

`NOT_FOUND`. Not a defect for a personal tool; a blocker for enterprise sale.

## Recommendations

1. **Disclose provider data flow in the UI** at attachment/submit time, naming the provider.
2. **Document free-tier data policies** and warn when a free model is selected with attachments present.
3. **Encrypt the DB at rest** when not on a trusted single-user host (SQLCipher or full-disk).
4. **Add a run-delete endpoint** so a user can erase one run without waiting for retention.
5. **Add attachment-level deletion** for uploaded documents.
6. **Stop logging query text and quotes** at `info` level; keep them at `debug`.
7. **Encrypt backups** by default when the backup script is written.
8. **Add PII detection** as a pre-flight warning on attachments (not auto-redaction — warn and let the user decide).

## Honest positioning

> "Self-hosted search and crawl. Only the LLM prompts leave your infrastructure. Nothing is encrypted at rest, so run it on a machine you control."

That is truthful. The current docs do not say any of it.
