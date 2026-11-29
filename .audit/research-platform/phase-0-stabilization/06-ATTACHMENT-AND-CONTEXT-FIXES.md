# 06. Attachment Safety, Context Budget & Streaming Fixes

## Model-Aware Unified Context Budgeting (`BUG-023`, `BUG-043`)

- **File Parser (`lib/engine/file-parser.ts`)**: Reduced per-file extracted text ceiling from `300,000` chars to `120,000` chars (`FILE_LIMITS`), validated extension + MIME consistency, sanitized filenames, added PNG IHDR / JPEG SOF dimension parsing before OCR (`max 12000px` per edge, `<= 40MP` total pixels), and bounded concurrent heavy file parsing with an async semaphore (`MAX_CONCURRENT_PARSES = 2`).
- **Context Builder (`lib/engine/context-builder.ts`)**: Built `buildUnifiedChatContext` accounting for model context window limits (e.g., `32,768` token models), output reserve (`max(4096, 15%)`), `10%` safety margin, elevated non-ASCII/CJK token estimation (`~1.5` chars/token), structured attachment chunking, and newest-turn history preservation.
- **Explicit Truncation Disclosure**: Both dropped conversation turns (`droppedHistoryMessages`) and omitted/truncated attachment content (`truncatedAttachments`, warnings) are emitted on `ContextBudgetReport` (`metadata.contextBudget`) and rendered directly in the chat UI (`app/page.tsx`, `components/search/search-input.tsx`).

## Explicit 40-Page PDF Truncation Disclosure (`BUG-024`)

- `lib/engine/fetch/pdf-extractor.ts` & `lib/engine/file-parser.ts`: Returned `truncated`, `processedPages`, `pageCount`, and `truncationReason` whenever a PDF exceeds the 40-page extraction cap.
- `lib/engine/orchestrator.ts` & `components/search/search-input.tsx`: Appended truncation disclosures to `stateData.limitations` in deep research runs and rendered a truncation indicator chip on attached files.
- **Verification**: Verified in `tests/context-and-streaming.test.ts` with a dynamically generated 45-page real PDF buffer parsed through `pdfjs-dist`, plus `tests/file-safety.test.ts` (4 tests checking oversized PNG rejection, MIME mismatch rejection, filename sanitization, and semaphore bounds).

## Persist-Before-Emit Streaming (`BUG-027`)

- `lib/engine/run/events.ts` & `lib/engine/run/worker.ts`: Enforced persisting events into SQLite (`research_events`) with monotonic `seq` prior to in-memory hub emission, plus `emitTransient` fallback if persistence errors occur during fatal worker termination.
- `lib/engine/sse-client.ts`: Extracted `readSSEStream` parsing chunked TCP boundaries, CRLF line endings, `id:` deduplication, and terminal `error` / `done` events cleanly.
