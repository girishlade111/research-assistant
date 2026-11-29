# 19 — File Attachments

## Supported formats

| Format | Parser | Notes |
| --- | --- | --- |
| PDF | `pdfjs-dist` v5 | text layer only; 40-page cap |
| DOCX | `mammoth` | converts to text/HTML |
| DOC | `mammoth` (best effort) | legacy binary may fail |
| CSV | `papaparse` | parsed to structured rows/text |
| TXT | native | — |
| MD | native | — |
| JSON | native | pretty-printed/validated |
| PNG / JPG | `tesseract.js` OCR | image → text |

`VERIFIED_STATIC` (`lib/engine/file-parser.ts`).

## Caps

| Limit | Value |
| --- | --- |
| Files per request | 8 |
| Characters per file | 120,000 |
| Total characters | 300,000 |

Enforced in `lib/engine/api/validation.ts` before any parsing. `VERIFIED_STATIC`.

## Processing path

```
client File → base64/text in JSON body
  → Zod schema validation (type, name, size)
  → per-file cap check
  → total cap check
  → parser dispatch by extension/MIME
  → text extraction
  → injected into context as an "attached document" source
```

`VERIFIED_STATIC`.

## How attachments enter research

Attached documents become a corpus available to the run. In `corpus` mode (0 searches, 0 crawls), they are the **only** evidence source. In `deep`/`pro`, they supplement web evidence.

`VERIFIED_STATIC` (`config.ts` corpus budget: `maxSearchQueries: 0`, `maxSelectedCrawls: 0`).

**Important**: attachments are not automatically treated as verified truth. Claims derived from them still go through the evidence/claim/verification pipeline, with the attachment as the source document. `VERIFIED_STATIC`.

## OCR specifics

- `tesseract.js` v7 runs in the Node runtime.
- Language data defaults to English.
- OCR is applied to attached images only, not to images embedded in crawled pages or scanned PDFs.
- OCR latency is non-trivial; large images can consume a meaningful share of the mode duration budget.

`VERIFIED_STATIC` / `INFERRED` for latency impact.

## Failure behavior

| Failure | Result |
| --- | --- |
| Unsupported extension | validation error, request rejected |
| File exceeds 120k chars | validation error |
| Total exceeds 300k chars | validation error |
| PDF encrypted | extraction fails; request returns typed error |
| DOCX corrupt | mammoth throws; typed error |
| OCR returns empty | file accepted but contributes no text |
| PDF over 40 pages | truncated silently |

`VERIFIED_STATIC` / `INFERRED`.

## Security considerations

| Risk | Status |
| --- | --- |
| Malicious file executing code | Parsers are data-only libraries; no macro execution |
| Zip bomb via DOCX | Size caps applied before parsing |
| PDF parser exploit | `pdfjs-dist` runs in Node; a crafted PDF is a real (if low) risk surface |
| OCR DoS via huge image | Character cap does not bound pixel count — `INFERRED` gap |
| Path traversal | Files are in-memory payloads, no filesystem write |

**Gap**: no pixel-dimension cap on images before OCR. A 20,000×20,000 PNG under the byte cap could consume large memory/CPU. Recommend decoding dimensions and rejecting above a threshold.

## UX gaps

1. **No per-file progress indicator.** OCR of a large image gives no feedback until done.
2. **Silent PDF truncation.** Users are not told that pages 41+ were ignored.
3. **No attachment preview** of extracted text before submitting.
4. **No attachment reuse across queries.** Each request re-uploads and re-parses.

## Not supported

`NOT_FOUND`: video, audio, XLSX, PPTX, EPUB, HTML upload, ZIP archives, image formats beyond PNG/JPG (no WEBP/HEIC/TIFF).

## Test coverage

`tests/pdf-and-academic.test.ts` (3 cases) covers PDF extraction and academic search. No OCR test, no DOCX test, no cap-boundary test. **Gap**: add a table-driven suite over every supported extension plus each cap.
