# 04. Runtime Version Alignment (`BUG-011`, `BUG-012`)

- **Container & CI Target**: `Dockerfile` (`FROM node:24-alpine`) and `.github/workflows/ci.yml` (`node-version: "24"`) standardize on **Node.js 24 LTS**.
- **Local Host Runtime**: `Node.js v26.4.0` (compatible with `node:sqlite`, passing all 21 Vitest suites and `next build`).
- **Phase 0.5 Alignment Changes**:
  - Added `.nvmrc` pinned to `24`.
  - Added `"engines": { "node": ">=24 <27" }` to `package.json`.
  - Added runtime version checks to `lib/engine/config-schema.ts` and `scripts/diagnose.mjs` (failing below Node 24 and warning when not on target `v24` LTS).
  - Retained `types/node-sqlite.d.ts` (`DatabaseSync` declarations) because `@types/node` remains `^20` (`BUG-012` remains open until dependency upgrade in Phase 1).
