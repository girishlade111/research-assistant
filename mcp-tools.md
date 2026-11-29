# MCP Tools & External Integrations (Roadmap)

> **Implementation Status:** **NOT IMPLEMENTED.** ResAgent does **not** currently host or connect to Model Context Protocol (MCP) servers. This document is preserved solely as a **future Phase 1+ roadmap reference**.

---

## Current External Integrations (`IMPLEMENTED`)

In the current codebase, ResAgent integrates directly via typed server adapters with:
- **SearXNG** (`lib/engine/search/searxng.ts`) for self-hosted metasearch
- **arXiv, Crossref, OpenAlex** (`lib/engine/search/academic.ts`) for academic metadata augmentation
- **Crawl4AI + Squid Egress Proxy** (`lib/engine/fetch/crawl4ai.ts`, `url-security.ts`) for SSRF-gated webpage crawling
- **NVIDIA NIM & OpenRouter** (`lib/engine/providers/nvidia.ts`, `openrouter.ts`) for LLM inference

## Planned MCP Architecture (`PROPOSED / ROADMAP`)

Future phases may introduce a governed MCP client/tool registry for external connectors (GitHub, filesystem, databases, productivity suites). None of those MCP servers are wired or supported in Phase 0.
