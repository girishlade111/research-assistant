# 04. Research Engine, Verification & Recovery Results

## Startup Recovery & Resume FSM Fix (`BUG-001`, `BUG-028`)

During Phase 0 testing (`tests/startup-recovery.test.ts`), resuming a run interrupted mid-round exposed a real FSM bug in `lib/engine/orchestrator.ts`: resuming from `PLANNING` or mid-round attempted invalid transitions (`PLANNING -> UNDERSTANDING`, or empty `SEARCHING -> COLLECTING -> EXTRACTING -> VERIFYING`).

**Fixes Applied**:
- `lib/engine/run/checkpoints.ts`: Added `parseRunCheckpoint` validating JSON structure and required arrays, rejecting corrupt payloads cleanly.
- `lib/engine/run/worker.ts`: Replaced swallowed startup recovery errors with `StartupRecoveryStatus` exposed via `getStartupRecoveryStatus()`/`setStartupRecoveryStatus()`, capped automatic startup recovery retries at `MAX_STARTUP_RECOVERY_ATTEMPTS = 2` via `startup_recovery` warning events, marked corrupt-checkpoint runs permanently `FAILED`, and preserved active leases and terminal runs.
- `lib/engine/orchestrator.ts`: Guarded `transitionTo("UNDERSTANDING")` / `transitionTo("PLANNING")` on resume and skipped empty sub-stages safely when round artifacts were already checkpointed.

## Adversarial Citation & Numerical Verification (`BUG-032`)

30 adversarial tests were added in `tests/verification-adversarial.test.ts` against hardened verification logic:
1. **Quote Character Offsets (`lib/engine/extract/evidence.ts`)**: `locateQuoteOffsets` and `verifyQuoteOffsets` verify exact substring slices (`startOffset`, `endOffset`) and detect tampered offsets.
2. **Cross-Source Evidence Spoofing (`lib/engine/verify/citations.ts`)**: Rejects claims referencing evidence whose `sourceId` mismatches the attributed `crawled_documents.sourceId`.
3. **Scale Multipliers, Units, Currency & Years (`lib/engine/verify/numerical.ts`)**: Normalizes word multipliers (`thousand`, `million`, `billion`, `trillion`) and suffixes (`K`, `M`, `B`, `T`), rejects mismatched currencies (`USD` vs `EUR`), units (`ms` vs `MB`), incompatible percentages, mismatched 4-digit years, and ungrounded standalone numbers.
4. **Topical Grounding**: Tightened `hasTopicalSupportForSentence` so off-topic numbers or claims cannot attach to unrelated passages sharing incidental digits.

## Deep Research Quality Gate Preservation

All fail-closed research integrity gates (`runReportQualityGate`, programmatic bibliography generation, post-synthesis citation integrity validation, `PARTIAL`/`FAILED` enforcement) remain active and unweakened.
