# 14. Citation and Evidence Validation

- **Live Citation Audit Status**: `BLOCKED` (awaiting live Deep Research execution).
- **Mocked & Adversarial Verification Status**: `PASS_MOCKED` (`30` adversarial tests in `tests/verification-adversarial.test.ts` + `tests/citations.test.ts` + `tests/verification-and-worker.test.ts`).
- **Distinguished Integrity Layers Preserved**:
  - **Evidence Existence & Quote Authenticity (`lib/engine/extract/evidence.ts`)**: `locateQuoteOffsets` and `verifyQuoteOffsets` validate exact span slice matches.
  - **Source Identity (`lib/engine/verify/citations.ts`)**: Rejects cross-source evidence spoofing (`doc.sourceId !== ev.sourceId`).
  - **Numerical Consistency (`lib/engine/verify/numerical.ts`)**: Normalizes scale words/suffixes, rejects mismatched currencies, units, percentages, 4-digit years, and ungrounded standalone digits.
  - **Semantic Support & Source Independence**: `hasTopicalSupportForSentence` blocks topical drift; 5-gram shingle clustering deduplicates syndicated content before counting independent corroboration.
  - **Programmatic Bibliography & Fail-Closed Gate**: `runReportQualityGate` prevents `COMPLETED` status when evidence thresholds fail.
