# 17. File Parser Isolation (`BUG-026`, `NEW-005`)

- **Server Remote PDF Worker Thread Isolation (`lib/engine/fetch/pdf-extractor.ts`, `lib/engine/fetch/pdf-worker-script.mjs`)**:
  - `parsePdfBufferSafely` executes `pdfjs-dist/legacy/build/pdf.mjs` inside a dedicated `node:worker_threads` `Worker` (`maxOldGenerationSizeMb: 256`, `maxYoungGenerationSizeMb: 64`, `isEvalSupported: false`, concurrency semaphore `MAX_CONCURRENT_PDF_WORKERS = 2`).
  - Timeouts call `worker.terminate()` immediately to halt runaway CPU parsing instead of relying on un-cancellable Promises.
  - `next.config.ts` adds `"pdfjs-dist"` to `serverExternalPackages` and worker path bypass (`/*turbopackIgnore: true*/`) for clean production builds.
- **Client Image OCR Worker Cleanup (`lib/engine/file-parser.ts`)**:
  - Replaced uncleaned `Tesseract.recognize()` with explicit `Tesseract.createWorker("eng")`, `FILE_LIMITS.ocrTimeoutMs` race, and `await worker.terminate()` in `finally`.
- **Honest Boundary**: Worker threads isolate heap/CPU termination on server PDFs but do not substitute for OS/seccomp container sandboxing (`mammoth` DOCX and browser `File` parsing still execute inside JS runtimes).
- **Verification**: Multi-page worker extraction and `1ms` worker termination timeout verified in `tests/shutdown-and-isolation.test.ts` (`PASS_MOCKED`).
