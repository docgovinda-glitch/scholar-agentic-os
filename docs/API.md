# HTTP API

Every endpoint registered by `server.ts` (modules in `server/routes/`). All paths are under one origin. This file lists paths and behaviour; request and response bodies are defined by zod schemas and types next to each handler.

## 1. Conventions

- **Auth**: `Authorization: Bearer <Supabase access token>`. `requireAuth` answers 401 `{ "error": "Missing or invalid authorization header" }` or `{ "error": "Invalid or expired token" }`, 403 for a suspended account, 503 when the token cannot be verified right now, and 500 if auth is not configured. "Public" below means no `requireAuth`.
- **Errors**: JSON `{ "error": string }`. Validation failures through `errorHandler` return 400 `{ "error": "Validation failed", "details": [...] }`; an oversized upload returns 413 with the limit in the message.
- **Project ownership**: every `/api/projects/:id/*` route loads the project for the signed-in owner; another user's project returns 404 (never 403) so existence is not revealed.
- **AI routes** also read transient headers `x-ai-provider`, `x-ai-model`, `x-ai-api-key`, `x-ai-base-url` (and `x-ai-keyring`, up to 24 entries, plus the optional `x-ai-routing: manual`, for `/api/ai/run` and the router bridge). Request bodies must not carry provider credentials (`rejectClientCredentials` on the agentic, assignment, thesis, proposal and presentation routers). When the user's only AI is a local model, some routes answer 426 with prompts for the browser to run (see [`AI-CALL-MAP.md`](AI-CALL-MAP.md)). JSON responses on AI routes may include an `aiRoute` summary.
- **Streaming**: AI streaming endpoints use Server-Sent Events.
- **Limits**: see [`ARCHITECTURE.md`](ARCHITECTURE.md) §3.2. JSON body limit is derived from `MAX_UPLOAD_MB`; multipart uploads are capped at `MAX_UPLOAD_MB` (default and maximum 10).

## 2. Health

| Method | Path | Auth | Notes |
| :--- | :--- | :--- | :--- |
| GET | `/api/health` | Public | `{ status, timestamp, persistenceMode, persistenceDurable, commit }`. `?deep=1` adds `checks.database` (`ok`, `unreachable`, `not-configured`) and returns 503 with `status: "degraded"` when the database is unreachable |

## 3. Auth (`server/routes/auth.ts`)

| Method | Path | Auth | Notes |
| :--- | :--- | :--- | :--- |
| POST | `/api/auth/verify-signup` | Public | Verifies the Turnstile `captchaToken`; 20 per 15 min per IP |
| POST | `/api/auth/login` | Public | Resolves email, username or phone to a sign-in; uniform failure message; 5 per 5 min per IP |
| POST | `/api/auth/check-availability` | Public | Username, email and phone availability; 30 per 15 min per IP |

## 4. Supabase proxy (`server/routes/supabaseProxy.ts`)

`ANY /api/supabase/*` (and a WebSocket upgrade) streams to the Supabase project. Only `/auth/v1`, `/rest/v1`, `/storage/v1`, `/functions/v1` and `/realtime/v1` are forwarded; anything else, or a missing upstream, is refused. 300 requests per minute per IP.

## 5. Projects (`server/routes/project.ts`, all `requireAuth`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| GET | `/api/atlas/output-types`, `/api/atlas/output-types/:id` | Output-type catalog |
| POST | `/api/projects` | Create `{ outputTypeId }` |
| GET | `/api/projects`, `/api/projects/:id` | List, read |
| PATCH | `/api/projects/:id` | Update project |
| PATCH | `/api/projects/:id/intake` | Merge `{ answers }` into the project's answers (also how coursework state is saved) |
| DELETE | `/api/projects/:id` | Delete |
| PUT | `/api/projects/:id/authors` | Replace authors |
| GET, PUT | `/api/projects/:id/document` | Canonical document (PUT recomputes the rubric) |
| GET | `/api/projects/:id/rubric` | Rubric report; POST `/rubric/waive` waives a rule |
| GET, PUT | `/api/projects/:id/journal-requirements` | Target-journal requirements; POST `/journal-requirements/extract` extracts them with AI |
| POST | `/api/projects/:id/sync` | Apply queued offline `mutations` (such as `approve_source`) plus optional `document` and `answers` |
| POST | `/api/projects/:id/draft` | Save a draft `document` and merge `answers` |
| DELETE | `/api/projects/:id/sources/:sourceId` | Remove a source |
| GET | `/api/projects/:id/sources/:sourceId/claims` | Claims for a source |
| POST | `/api/projects/:id/gates/G2/accept-smaller-corpus` | Accept a smaller corpus at G2 |

### 5.1 Gates, manuscript and export (`server/routes/project/core/manuscriptAndGateRoutes.ts`)

| Method | Path |
| :--- | :--- |
| POST | `/api/projects/:id/gates/:gate/signoff`, `/gates/:gate/invalidate` |
| GET | `/api/projects/:id/manuscript/job` |
| POST | `/api/projects/:id/manuscript/start`, `/next-section`, `/pause`, `/resume`, `/coherence-check`, `/resolve-citations` |
| GET, POST | `/api/projects/:id/manuscript/peer-review` |
| GET, POST | `/api/projects/:id/cover-letter` |
| POST | `/api/projects/:id/export`, `/export/:format`; GET `/export/:format` |

Export formats: `docx`, `odt`, `pdf`, `latex`, `typst`, `camera_ready_pdf`, `markdown` (`md`), `rebuttal_letter` (`rebuttal-letter`). 400 when the project has no document or the format is invalid.

### 5.2 Project sub-routers

| Mount (under `/api/projects/:id`) | Endpoints |
| :--- | :--- |
| `/claims` | POST `/`; POST `/:claimId/evidence`; GET `/`, `/unsupported`, `/conflicts` |
| `/evidence`, `/evidence-ledger` | GET `/`; POST `/sources`, `/discover`, `/sources/:sourceId/extract`, `/items/:evidenceId/verify`, `/propose`, `/approve`, `/reject` |
| `/activity` | GET `/` |
| `/files` | GET `/`; POST `/`; GET `/:fileId/signed-url` |
| `/parse-file` | POST `/` (multipart), `/url`, `/text` |
| `/submissions` | GET, POST `/`; PATCH, DELETE `/:submissionId` |
| `/mesh` | GET `/agents`; POST `/run` |

### 5.3 Journal pipeline (`/api/projects/:id/agentic/*`)

Every endpoint listed here has a caller in the app. The older pipeline steps with no caller (gap, title and journal discovery, evidence extraction and analysis, citation audit, originality check, critique listing) were removed on 2026-11-17; the Blueprint endpoints cover those steps.

Requests to the old `/api/projects/:id/agent/*` address (browser tabs from before 2026-11-17) are rewritten to `/agentic/*` by `server/src/middleware/legacyAgentPath.ts` before routing, and answered with a `Deprecation: true` header.

`server/routes/project/agentic/`, all POST unless noted.

- The author's own data: `/upload-user-data` (multipart); PUT `/user-data/:dataId`.
- Blueprint: `/blueprint/gaps`, `/blueprint/questions`, `/blueprint/journals`, `/blueprint/outline`.
- Drafting: `/allocate-budget`, `/draft-subsection`, `/copilot-chat`. `/draft-subsection` (zod body, `journalStudioSchemas.ts`) drafts one Writing Studio section from `sectionBrief`, `authorGuidance`, `writtenSections` and `assignedSources` (when sent, even empty, the only citable sources); it returns the text with verified citations kept as `[CITE:id]` tokens and saves nothing.
- Review: `/peer-review`, `/rebuttal-matrix` (also GET), `/final-editor` (`{ text }` polishes a passage and returns `polishedText` without saving; `{ manuscript }` or an empty body polishes and saves the whole manuscript; an AI rewrite that changes a citation, figure reference, DOI or statistic is discarded), `/publication-readiness`, `/export` (the rebuttal letter itself is downloaded from `/api/projects/:id/export/rebuttal-letter`).
- Other: `/journal-profile/extract`, `/references/lookup`, `/references/check`, `/citations/support`.

### 5.4 Coursework (`/api/projects/:id/assignment/*`)

`server/routes/project/assignment/`, all POST unless noted.

Every body is validated with zod (`schemas.ts`); a bad body is a 400 `{ code: "invalid_body", fields }`.

- Extract: `/parse-brief` (multipart; reads the file, no AI call), `/build` (`{ force? }`; SSE `{ step, status, message }`, then `{ done, cached? }` or `{ error, step, recoverable }`; 409 `build_running`; 400 `ai_provider_required` / `ai_local_model_unreachable` before streaming), `/outline` (`{ instruction? }`), `/outline/section` (`{ headingId, instruction? }`; one section rewritten, budget kept), `/thesis/refine` (`{ thesis, instruction? }` → `{ thesis, note }`; saves nothing).
- Sources: `/sources/search` (`{ queries?, topic?, limit? (≤50), includePrescribed? }` → `{ sources, queries, searched, providers }`; runs `retrieveSources` on the server, one record per work, verification and measured relevance; saves and approves nothing), `/agent/sources` (the AI's reading).
- Drafting: `/stream-section` (SSE opened before the model call, `: keep-alive` every 5 s; events `{ chunk }` (model tokens as they arrive), `{ replace }` (text to show instead, e.g. after a model switch), `{ fullText }` (final, citations formatted), `{ fallback }`, `{ error, recoverable: true }`, then `[DONE]`; a 426 hand-off before the stream opens, and once it is open a `{ requireFrontendLLM, challengeToken, systemPrompt, userPrompt }` event the browser runs on the user's own model and sends back as `llmResult` + `challengeToken`; accepts `allocatedWords` and `continueFrom` (resume a stopped draft). Closing the connection stops the model).
- Submission: `/export-pdf`, `/copilot-chat` (the student's AI answers or a 503 `{ code: "ai_unavailable" }` with `Retry-After`; never canned advice).
- When no AI provider can answer, AI routes reply **503** `{ code: "ai_unavailable" }` with `Retry-After: 10` (`sendAiFailure`), never 502, so provider outages are not mistaken for gateway failures.
- Stage agents: `/agent/extract`, `/agent/understand`, `/agent/sources`, `/agent/review`, `/agent/evidence` (excerpts from an uploaded document, kept only when found word for word).

### 5.5 Thesis, presentation

| Mount | Endpoints |
| :--- | :--- |
| `/thesis` | POST `/viva-simulate`, `/chapter-audit`, `/draft-chapter` (JSON, or SSE with `stream: true`); GET `/gate-status` |
| `/presentation` | POST `/generate-deck`, `/qa-simulate`; GET, PUT `/deck` |

## 6. AI

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| POST | `/api/ai/run` | Yes | Unified streaming (SSE) call through the router; see [`AI-SYSTEM.md`](AI-SYSTEM.md) §2.1 |
| GET | `/api/ai/models` | Yes | Curated live model list for the keys in the request, with `recommended` and `options` per connection |
| POST | `/api/ai-access/models` | Yes | Live model list for a catalog provider with the key in the request; a typed address is normalised and fetched only through the guarded client (https, public addresses, pinned, no redirects) |
| POST | `/api/ai/verify` | Yes | Tests a key end to end (live model list + one real request) and recommends a model; key in `x-ai-api-key`; see [`AI-SYSTEM.md`](AI-SYSTEM.md) §2.0 |
| GET | `/api/ai/status` | Public | AI availability |
| GET | `/api/ai/usage` | Yes | The signed-in user's AI usage from the server-owned `ai_usage` ledger: today/week/month totals, per-connection totals, last 50 route transitions (powers the AI Access "Usage" tab, `/ai-access/usage`) |
| GET | `/api/ai/connections` | Yes | Read-only per-connection circuit status (paused? reason, cooldown left) for the request's keyring — the recovery panel's countdowns |
| POST | `/api/ai/retry` | Yes | "Retry now": lifts the circuit pause on every connection of the request's keyring, returns fresh status |
| POST | `/api/ai/deep-research/plan` | Yes | Low-token AI Deep Research plan (`{ question, discipline? }` → `{ fromModel, subQuestions }` via `"fast"` task with compact token budget; returns 503 `ai_unavailable` or fallback error state without static templates when AI fails) |
| POST | `/api/ai/agent` | Yes | Ask Scholar: Quick (`chat` / `search`) and Research (`deep-research`) via `mode`, plus `discipline`, `filters`, `customYearRange`, and `approvedPlan` (preserving pinned preview sources, including undated ones); `streamTokens: true` streams Quick answers (`token`, `reset`, `complete`, or SSE `error` if a failure occurs after stream open); deep research with `Accept: text/event-stream` sends `stage` (emitting `status: "running"` at the start of Stages 1–6 as well as completion/error), `sources`, `activity` (`{ kind: search\|read\|check\|write, text }`), `token`, `reset`, `complete` (`claimPassages`), or `error`, and aborts cleanly via `sse.signal` on disconnect/Stop |
| POST | `/api/ai/ask/plan` | Yes | Ask Scholar: the model decides whether an unclear question needs a search and writes a standalone query (`{ plan: { search, query } \| null }`; null = use the routing rules) |
| GET, POST, DELETE | `/api/ai/threads`, `/api/ai/threads/:threadId` | Yes | Ask Scholar threads persisted per user in `public.ask_threads` (in-memory fallback when unconfigured); stores `citation_style`, `messages`, `files`, and `deleted_at` tombstones |
| POST | `/api/studio/voice-profile`, `/refine` | Yes | Studio voice and refine (`/refine` runs on the keyring) |

### 6.1 AI Access (`/api/ai-access`, all `requireAuth`, user-scoped)

GET `/status` (returns `503` if upstream database is unavailable); POST `/connections` (tier `local` or `byok`); DELETE `/connections/:providerId`; GET `/keys`, `/keys/sync`; PUT, DELETE `/keys/:keyId` (a provider id, or `provider#2` / `#3` for a backup key).

## 7. Search and Vault

| Method | Path | Notes |
| :--- | :--- | :--- |
| GET | `/api/search?q=` | Searches the user's projects and up to 100 owned projects' claims |
| POST, GET | `/api/search/live` | Live scholarly search (every `/api/search/*` route is `requireAuth`) |

`/api/vault/*` (`requireAuth`): POST `/parse-file` (multipart), `/parse-url` (SSRF-guarded), `/lookup-doi`, `/search-semantic`; GET `/drive/files`, `/onedrive/files`; GET, POST `/cloud/connections`; DELETE `/cloud/connections/:provider`. `POST /api/lookup-doi` is an alias of `/api/vault/lookup-doi`.

## 7a. Research tools (`server/routes/researchTools.ts`, rate-limited)

The HTTP surface behind Sources Finder, Literature & Gap Mapper, Citation Audit & Auto-Cite, and Paraphraser. Every scholarly record comes from the one retrieval path; the AI steps run through `scholarBrain` with prompt text in `server/src/services/prompts/researchToolsPrompts.ts` and `server/src/services/prompts/paraphraserPrompts.ts`.

Public unauthenticated preview routes (`previewLimiter`, 10/min/IP, zero LLM calls):
- `POST /api/research-tools/preview/find-sources` — returns up to 5 verified sources (`totalMatched`, `preview: true`).
- `POST /api/research-tools/preview/audit-citations` — deterministically verifies up to 5 citations (`preview: true`, `truncated`, `claims: []`).

Authenticated workspace routes (`requireAuth`, `researchLimiter`):

| Method | Path | Notes |
| :--- | :--- | :--- |
| POST | `/api/research-tools/find-sources` | `{ title, objectives?, questions?, recency?, limit? }` → verified, deduplicated, authority-ranked `VerifiedSource[]` with abstract-grounded summaries and objective/RQ tags |
| POST | `/api/research-tools/extract-setup` | `{ text }` (a parsed dropped file) → `{ title, objectives, questions }` |
| POST | `/api/research-tools/generate-objectives` | `{ title }` → 3-4 research objectives |
| POST | `/api/research-tools/generate-questions` | `{ title, objectives? }` → 3-4 aligned research questions |
| POST | `/api/research-tools/synthesize` | `{ title, sources[] }` → themes, methods matrix, consensus/contradiction findings, all citing corpus records by id |
| POST | `/api/research-tools/map-gaps` | `{ title, sources[] }` → categorized, evidence-locked research gaps |
| POST | `/api/research-tools/audit-citations` | `{ text, citationStyle?, verifyCitations?, detectClaims? }` (`citationStyle`: APA, MLA, Chicago, Chicago Notes, Harvard, IEEE, Vancouver; at least one of `verifyCitations`/`detectClaims` required) → per-citation verification against scholarly indexes (retracted / not-found / claim-unsupported; IEEE/Vancouver numeric citations included), unsupported claims with 2-3 verified supporting sources, the audit health score, plus `totalCitationsFound`/`truncated` when a draft exceeds the audit cap and `aiNotice` (structured `ai_provider_required`/`ai_unavailable`/`ai_local_model_unreachable`) when no AI could run the matcher/classifier; provider lookups are timeout-bounded and run with bounded concurrency, and a citation whose indexes are unreachable is flagged retryable instead of failing the audit |
| POST | `/api/research-tools/literature-review` | `{ title, sources[], synthesis?, gaps? }` → SSE (`chunk` tokens streamed live, final `done` with the guardrail-checked text): a long-form, submission-ready literature review grounded in the screened corpus and the existing synthesis/gap map |
| POST | `/api/research-tools/paraphrase` | `{ text, tone?, strength?, dialect?, preserveCitations?, styleSample? }` (`paraphraseLimiter`, 12/min/IP+user) → multi-pass diagnostic-guided paraphrasing via `scholarBrain.paraphraseText`; returns `{ result, passesUsed, before, after, citationIntegrity, model }` with measured stylometric metrics (burstiness CV, clichés, repetitive openers, lexical diversity), clean NFC Unicode (0 hidden chars), and preserved citation/figure audit |
| POST | `/api/research-tools/paraphrase-alternatives` | `{ sentence, surroundingContext?, tone?, dialect?, preserveCitations? }` (`paraphraseLimiter`) → `{ alternatives, model }` with up to 3 syntactically distinct rewrites for a single clicked sentence in context |

The pure-AI endpoints (`extract-setup`, `generate-objectives`, `generate-questions`, `synthesize`, `map-gaps`, `paraphrase`, `paraphrase-alternatives`) answer with the app-wide structured AI failure payload (`{ error, code }` with `ai_provider_required`, `ai_local_model_unreachable` or `ai_unavailable`) when no AI could answer, so the client can offer AI Access. The audit keeps its structural results in that case and reports the reason in `aiNotice` instead.

## 8. Presentations library (`/api/presentations`, all `requireAuth`)

GET `/`, `/:id`; POST `/`; PUT `/:id`; DELETE `/:id`; POST `/parse-document` (multipart); POST `/:id/copilot`.

## 9. Admin (`/api/admin/ai`, `requireAuth` then `requireAdmin`; scopes in [`PRODUCT.md`](PRODUCT.md) §1)

- Read: GET `/whoami`, `/admins`, `/users`, `/users/search`, `/audit-log` (`limit` clamped to `1..500`, default `100`).
- People: POST `/admins`; DELETE `/admins/:userId`; PATCH `/admins/:userId/scopes`, `/users/:userId/status`, `/users/:userId/credits`; DELETE `/users/:userId`.
- AI Pool (main admin only): GET `/pool`; PUT `/pool/settings`; POST `/pool/providers`, `/pool/providers/import-admin`; PATCH `/pool/providers/:providerId`; DELETE `/pool/providers/:providerId`.
- User Credits (`/api/ai-access`, `requireAuth`): GET `/credits`; POST `/premium-request`.

## 10. Static and SPA

In production `server.ts` serves `dist/`: files under `/assets/` are cached immutably for a year; `index.html`, `sw.js` and `registerSW.js` are never cached. A missing file with a static extension (`.js`, `.css`, `.png`, …) or a missing `/robots.txt`, `/llms.txt`, `/ai-catalog.json`, `/favicon.ico` returns 404 text instead of the SPA; every other GET returns `index.html`. In development Vite middleware serves the app.
