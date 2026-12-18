# Dependency Risk Register

Standing watch list for dependencies that need a planned migration or replacement.
Current state verified on `main` with `npm audit --omit=dev` → **0 production vulnerabilities**.
CI gates this on every PR (`.github/workflows/ci.yml` runs `npm audit --omit=dev --audit-level=high`).

## 1. Express 4 → 5 (planned, not urgent)

- **Current**: `express@4.22.3`, imported in 59 files under `server.ts`, `server/routes/`, `server/src/`.
- **Why wait**: Express 5 changes middleware error semantics and `req.query` parsing; the route layer relies on `express-async-errors` and path-to-regexp v8 wildcard behavior. Migrate deliberately, not via a semver bump.
- **Plan**: (1) upgrade in a dedicated branch, (2) run the full isolated route suite (`npm run test:isolated`), (3) audit wildcard routes (`app.get("*")` in `server.ts` static guard) — Express 5 requires `/*splat` syntax, (4) verify `res.sendFile`/error handler behavior in `server/src/middleware/errorHandler.ts`, (5) deploy behind the Cloud Run primary first, Render backup second.
- **Trigger**: when Express 4 stops receiving security backports, or when a needed middleware requires 5.

## 2. pdf-parse → maintained alternative (evaluate)

- **Current**: `pdf-parse@2.4.5`, used only in `src/document_intelligence/parser/parsers/pdfParser.ts`.
- **Risk**: `pdf-parse` is a thin wrapper whose maintenance cadence is slow; PDF parsing runs on user uploads (10 MB cap, `uploadGuard.ts`).
- **Alternatives**: `pdfjs-dist` (Mozilla, actively maintained, same in-memory model). Migration is contained to the one parser file plus its tests in `src/document_intelligence/parser/__tests__/`.
- **Trigger**: any pdf-parse advisory without a timely upstream fix, or a parsing bug report.

## 3. Watch-only (no action needed today)

| Package | Why watched | Cadence |
| :--- | :--- | :--- |
| `multer` | upload path; 6 CVEs were patched in Oct 2026 (PR #76) | `npm audit` in CI |
| `@tiptap/*` / `prosemirror-view` | rich-text paste XSS surface; patched via #76 | `npm audit` in CI |
| `ioredis` v6 | major version; needs Redis 7+ on the managed instance | on Redis upgrade |
| `xlsx` | **removed** in #76, replaced by `exceljs` — do not reintroduce | n/a |
| `vite` | now on 7.3.x; Vite 8 exists — evaluate after plugin ecosystem settles | quarterly |

## 4. Process

- `npm audit --omit=dev --audit-level=high` is a CI gate; critical findings block merge.
- Review this file quarterly or after any `npm audit` finding; add rows with a trigger condition, never vague "keep an eye on it".
