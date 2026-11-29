# 36 — Dependencies & Supply Chain

## Measured

| Metric | Value |
| --- | --- |
| Direct dependencies | 21 |
| Direct devDependencies | 11 |
| Packages resolved in `package-lock.json` | 966 |
| Lockfile present | Yes (`package-lock.json`, ~500 KB) |
| Lockfile committed | Yes |
| Automated updates | **Broken** (BUG-006) |

`VERIFIED_RUNTIME` (`node -e` over `package.json`) / `VERIFIED_STATIC` (lockfile).

## Production dependencies

| Package | Version | Role | Risk note |
| --- | --- | --- | --- |
| `next` | 16.2.4 | framework | pinned exact — good |
| `react` / `react-dom` | 19.2.4 | UI runtime | pinned exact |
| `@base-ui/react` | ^1.4.0 | headless primitives | young major, API churn possible |
| `zod` | ^4.6.7 | validation | v4 — major bump, watch for API drift |
| `react-markdown` | ^10.1.0 | report rendering | no `rehype-raw` — HTML escaped (good) |
| `remark-gfm` | ^4.0.1 | tables/strikethrough | low risk |
| `pdfjs-dist` | ^5.6.205 | PDF parsing | **largest attack surface** — parses untrusted files |
| `tesseract.js` | ^7.0.0 | OCR | loads WASM + traineddata at runtime |
| `mammoth` | ^1.12.0 | DOCX→text | parses untrusted zip/xml |
| `papaparse` | ^5.5.3 | CSV | low risk |
| `jspdf` / `jspdf-autotable` | ^4.2.1 / ^5.0.7 | PDF export | output-only |
| `html-to-image` | ^1.11.13 | PNG export | DOM serialization |
| `framer-motion` | ^12.38.0 | animation | bundle weight |
| `lucide-react` | ^1.8.0 | icons | tree-shaken |
| `class-variance-authority`, `clsx`, `tailwind-merge`, `tw-animate-css` | — | styling utils | low risk |
| **`shadcn`** | ^4.2.0 | **scaffolding CLI** | **wrong section** (BUG-013) |

`VERIFIED_STATIC`.

## Dev dependencies

`@tailwindcss/postcss ^4`, `@types/node ^20` (BUG-012), `@types/papaparse`, `@types/react ^19`, `@types/react-dom ^19`, `eslint ^9`, `eslint-config-next 16.2.4`, `playwright-core ^1.65.1`, `tailwindcss ^4`, `typescript ^5`, `vitest ^3.2.7`.

## Pinning discipline

| Pattern | Packages | Assessment |
| --- | --- | --- |
| Exact pin | `next`, `react`, `react-dom`, `eslint-config-next` | correct for a framework |
| Caret range | everything else | normal |
| Lockfile | committed | correct |

`VERIFIED_STATIC`. Reasonable.

## The three real supply-chain findings

### 1. Dependabot is dead (BUG-006)

```yaml
package-ecosystem: ""
```

Invalid value. GitHub silently ignores the config. **No automated security updates for 966 packages.** For a project whose parsers handle untrusted files (`pdfjs-dist`, `mammoth`, `tesseract.js`), this is the most consequential supply-chain defect in the repo.

### 2. A CLI shipped to production (BUG-013)

`shadcn` is a component-scaffolding CLI. It belongs in `devDependencies` or nowhere. It pulls a transitive tree into the production image for zero runtime benefit.

### 3. Types target an older Node (BUG-012)

`@types/node ^20` against a Node 24 container and Node 26 local runtime. Combined with the hand-written `types/node-sqlite.d.ts`, TypeScript is validating against a partly fictional API surface (BUG-011).

## Untrusted-input parsers — the real risk surface

| Parser | Input | Historical CVE class |
| --- | --- | --- |
| `pdfjs-dist` | arbitrary PDF | parser memory bugs, JS execution in embedded contexts |
| `mammoth` | arbitrary DOCX (zip + XML) | zip bombs, XML entity expansion |
| `tesseract.js` | arbitrary image | WASM heap exhaustion |
| `papaparse` | arbitrary CSV | low |

Mitigations present:

- Byte-size caps before parsing (10 MB PDF, 120k chars/file, 300k total).
- Parsers run in the Node process (no sandbox).
- No filesystem write from parsed content.

`VERIFIED_STATIC`.

**Gap**: no pixel-dimension cap before OCR (19). A decompression bomb image under the byte cap can exhaust memory. **Gap**: no per-parse timeout enforced at the parser level for DOCX/CSV (PDF has 15 s).

**Recommendation**: run untrusted-file parsing in a worker thread or child process with a hard memory and time budget. This is the single highest-value hardening step for a tool that accepts uploads.

## Audit status

`npm audit` was **not run** — the audit was scoped read-only and advisory data changes over time. `BLOCKED` by scope decision, not by environment.

**Recommended**: run `npm audit --omit=dev` and record the result; add it to CI as a non-blocking report initially, then blocking on `high`.

## Build integrity

| Control | Status |
| --- | --- |
| Lockfile committed | Yes |
| `npm ci` used in CI | `UNVERIFIED` — verify `ci.yml` install step |
| Container build reproducible | `UNVERIFIED` — no digest pin on base image |
| Base image pinned by digest | No (`node:24-alpine` is a floating tag) |
| SBOM generated | No |
| Image signing | No |

`VERIFIED_STATIC` for absence; `UNVERIFIED` for CI install command.

**Fixes**: pin the base image by digest, generate an SBOM in CI (`syft`), add a Trivy scan.

## Recommendations, ranked

1. **Fix `dependabot.yml`** — `package-ecosystem: "npm"`, weekly, grouped. (BUG-006)
2. **Sandbox untrusted parsers** — worker thread with memory + time caps.
3. **Add a pixel-dimension cap** before OCR.
4. Move `shadcn` out of `dependencies`. (BUG-013)
5. Align `@types/node` to the runtime major. (BUG-012)
6. Pin the container base image by digest.
7. Add `npm audit` and Trivy to CI.
8. Generate an SBOM per release.
9. Verify `npm ci` is used in CI.
