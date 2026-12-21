# Technical Architecture

Runtime topology, server and client layers, and the security model. Paths are relative to the repository root.

## 1. Topology

One Node process (`server.ts`) serves the API, proxies Supabase, and serves the SPA (Vite middleware in development, `dist/` in production).

```mermaid
graph TD
    Client["Browser: React 19 SPA (src/main.tsx)"]
    subgraph Server ["Express 4 process (server.ts)"]
        Sec["helmet + CSP, rate limits, body limits"]
        Proxy["/api/supabase/* streaming proxy (allowlisted prefixes)"]
        Api["/api/* route modules (server/routes)"]
        Static["Vite middleware (dev) / static dist/ (prod)"]
    end
    subgraph Ext ["External services"]
        SB["Supabase: Auth (GoTrue), Postgres + RLS, Storage, Edge Functions"]
        Cap["Cloudflare Turnstile"]
        LLM["AI providers (user keys, platform keys)"]
        Sch["Scholarly APIs: OpenAlex, Crossref, Semantic Scholar, DOAJ, DataCite, arXiv, EuropePMC"]
    end
    Client --> Sec
    Sec --> Proxy --> SB
    Sec --> Api
    Sec --> Static
    Api -->|service-role HTTPS Data API| SB
    Api --> Cap
    Api --> LLM
    Api --> Sch
    Client -. direct from browser: local models, some providers .-> LLM
```

Process start order in `server.ts`: helmet and CSP (enforced in both dev and prod), request-header redaction, Supabase proxy (before body parsers so streams stay unbuffered), JSON and URL-encoded body parsers (limit derived from `MAX_UPLOAD_MB`), parser and agent registration (`registerDefaultParsers`, `registerBuiltinAgents`), citation formatter registration, then route registration, `errorHandler`, and finally Vite middleware or static files. Process-level lifecycle guards (`server/src/lifecycle.ts`) gracefully drain in-flight HTTP connections and exit on both `SIGTERM`/`SIGINT` (exit 0) and `uncaughtException` (exit 1, forced after 10 s).

## 2. Technology

| Area | Choice (from `package.json`) |
| :--- | :--- |
| Client | React 19, react-router-dom 7, Vite 7, Tailwind CSS v4 (`@tailwindcss/vite`), TipTap 3, lucide-react, @dnd-kit |
| Server | Express 4 (`express-async-errors`), helmet 8, multer 2, run with `tsx` in development and bundled by esbuild to `dist/server.cjs` (`--packages=external`) |
| Language | TypeScript ~5.8, strict; path aliases `@/*` (repo root) and `@ai-router/*` (`packages/ai-router/src/*`) |
| Validation | zod 4 |
| Client state | zustand 5 for global stores (see [`STATE-MANAGEMENT.md`](STATE-MANAGEMENT.md)); React Context for render-scoped ambient values |
| Logging | pino 9 (`server/src/logging.ts`): JSON logs with credential redaction, `requestLogger` middleware adds requestId + duration |
| AI libraries | None: providers are called through the app's own router adapters (`packages/ai-router/src`), not vendor SDKs |
| Documents | `pdf-parse`, `mammoth`, `docx`, `pdfmake`, `pptxgenjs`, `jszip` |
| Data | `@supabase/supabase-js` (client), Supabase Data API over HTTPS from the server, optional `pg` direct connection |
| Tests | Vitest 4 + Testing Library (unit and route tests), Playwright + axe (end to end) |

## 3. Server layer

### 3.1 Route modules (`server/routes/`)

Registered in `server.ts` in this order: health, admin, auth, `/api/ai/run` and `/api/ai/models`, AI routes, studio, projects, AI access, search, research tools, vault, presentations. Full endpoint list: [`API.md`](API.md).

| Module | Mount |
| :--- | :--- |
| `health.ts` | `GET /api/health` |
| `admin.ts` | `/api/admin/ai/*` (`requireAuth` then `requireAdmin`, scope checks) |
| `auth.ts` | `/api/auth/verify-signup`, `/login`, `/logout`, `/check-availability` |
| `aiRun.ts` | `POST /api/ai/run`, `GET /api/ai/models` |
| `ai.ts` | `/api/ai/*`: status, search, agent (chat, grounded search, deep research), threads |
| `studio.ts` | `/api/studio/*` (voice profile, refine, consent, restrict, egress audit) |
| `project.ts` | `/api/projects/*` and `/api/atlas/output-types`; mounts the sub-routers in `server/routes/project/` |
| `aiAccess.ts` | `/api/ai-access/*` |
| `search.ts` | `/api/search/*` |
| `researchTools.ts` | `/api/research-tools/*` (Sources Finder, Literature & Gap Mapper, Citation Audit & Auto-Cite, Paraphraser) |
| `vault.ts` | `/api/vault/*` and `POST /api/lookup-doi` |
| `presentations.ts` | `/api/presentations/*` |
| `supabaseProxy.ts` | `/api/supabase/*` (HTTP) and WebSocket upgrade |

Project sub-routers (`server/routes/project/`): `agentic/` (journal pipeline, split into blueprint, citation support, drafting, the author's own data, journal profile, references, review routers), `assignment/` (extract, understand, sources, drafting, submission, agent routes), `thesis.ts`, `presentation.ts` (+ `presentationCards.ts`), `claims.ts`, `evidence.ts`, `files.ts`, `activity.ts`, `parse.ts`, `mesh.ts`, `submissions.ts`, and `core/` (manuscript, gate, export handlers).

### 3.2 Middleware (`server/src/middleware/`)

| File | Role |
| :--- | :--- |
| `auth.ts`, `tokenCacheStore.ts` | `requireAuth`: verifies the Supabase access token via GoTrue or local JWT, bounded token cache with immediate logout revocation (`revokeAccessToken`, Redis + in-memory denylist) and repeated `account_status` failure alerting (`securityAlerts.ts`) |
| `requireAdmin.ts` | Admin roster check, `MAIN_ADMIN_EMAIL` super-admin, scope enforcement (`requireScope`, `requireScopeInline`) |
| `rateLimit.ts` | Redis-backed atomic fixed-window limiter (`REDIS_URL`, with bounded in-memory fallback), keyed by Cloudflare-verified client IP |
| `rejectClientCredentials.ts` | Rejects provider credentials in request bodies on AI routes |
| `uploadGuard.ts` | Multer memory storage, `MAX_UPLOAD_MB` (default and hard ceiling 10), heavy-parser detection |
| `errorHandler.ts`, `asyncHandler.ts` | Environment-gated error responses (raw DB/internal error messages hidden in `production`) |

Rate limits actually applied (fixed window, per client IP): AI abuse limit 20/min on `/api/ai/run`, `/api/ai/models` and the `/api/ai/*` router; studio routes 200/min; project routes 600/min; Supabase proxy 300/min; saved AI keys 120 per 15 min (`/api/ai-access/keys`); auth routes use their own limiters (login 5 per 5 min, availability 30 per 15 min, signup verification 20 per 15 min).

### 3.3 Persistence (`src/services/store/projectStore.ts`)

Projects are persisted through `resolveStore()`: (1) Supabase Data API over HTTPS when `VITE_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set (`restProjectStore.ts`, `server/src/supabaseRest.ts`); (2) direct Postgres when `DATABASE_URL` is set (`pgProjectStore.ts`); (3) an on-disk store (`data/.scholar_local_store.json`) in non-production; in production the server throws at start rather than run without durable storage. Tests use an in-memory store. `GET /api/health` reports `persistenceMode` as `supabase-rest`, `postgres`, `in-memory-test` or `in-memory-EPHEMERAL` (the last also appears in an unconfigured development run).

Ownership is enforced in application code: the server holds the service-role key, and `projects` has RLS enabled with no policies (see [`DATA-MODEL.md`](DATA-MODEL.md)).

### 3.4 AI layer

`server/src/services/scholarBrain.ts` is the only AI brain. Routing, credentials and providers are documented in [`AI-SYSTEM.md`](AI-SYSTEM.md); entry layers in [`AI-CALL-MAP.md`](AI-CALL-MAP.md). Prompt text lives in `server/src/services/prompts/` (`courseworkPrompts`, `journalPrompts`, `thesisPrompts`, `researchToolsPrompts`, `paraphraserPrompts`, `presentationPrompts`), reached only through `scholarBrain`; no route file holds prompt text and no module but `scholarBrain` takes a completion from the router bridge (both enforced by `src/__tests__/singleBrainGuardian.test.ts`). Supporting modules: `server/src/aiEngine/` (a user's saved keys in `userKeyVault`, admin roster and user administration, audit log), `server/src/ai/` (router bridge, browser hand-off, account AI settings, live model lists, endpoint guard), `server/src/research/` (web search, deep research, citation validator, scholarly retrieval), `server/src/discovery/` (live search, blueprint scout), `server/src/services/semanticRagEngine.ts`.

### 3.5 Shared code

The server imports from `src/` (citation formatters, `document_intelligence`, mesh agents, `platform/` completion and warden, `config/` catalogs) and from `packages/ai-router/src` (the AI router, via the `@ai-router/*` alias). Those modules must stay free of browser-only APIs. Route modules receive shared services through the `ServiceLayer` interface (`server/src/services/serviceLayer.ts`, built by `createServiceLayer()`) rather than wiring modules directly, so the process can be split into separate services later without touching route code. SSRF-sensitive fetches of user-supplied URLs go through `server/utils/ssrfGuard.ts` (HTTP/HTTPS only, DNS pre-resolution with private-range blocking, connection pinning, per-hop redirect validation, 2 MB and 8 s caps).

## 4. Client layer

### 4.1 Routing

`src/main.tsx` mounts `/admin/*` (lazy `src/admin/AdminApp.tsx`) and `/*` (`src/desk/DeskApp.tsx`).

| Route | Access |
| :--- | :--- |
| `/`, `/signin`, `/signup` | Public (landing or projects list) |
| `/signup/check-email`, `/signup/resend`, `/reset-password` | Public only |
| `/reset-password/confirm`, `/verify-email` | Public |
| `/presentation` | Public: a new deck. Signed in it is a local draft that becomes a project on first save; signed out nothing is sent to the server |
| `/sources-finder`, `/citation-audit` | Public preview when signed out (top 5 sources / up to 5 deterministic citations); full workspaces when signed in |
| `/paraphraser` | Public live client-side cliché & stylometric scanner when signed out; full multi-pass Paraphraser when signed in |
| `/onboarding` | Signed in |
| `/projects`, `/projects/:projectId`, `/projects/:projectId/:view` | Signed in and onboarded |
| `/literature-gap-mapper` | Signed in and onboarded |
| `/vault`, `/ai-access`, `/ai-access/:section`, `/settings` | Signed in and onboarded |
| `/agents` | Redirect to `/projects` |
| anything else | "Page not found" |

`ProjectRoute` loads the project and chooses the workspace from `outputTypeId` ([`PRODUCT.md`](PRODUCT.md) §2). The signed-in routes sit behind `RequireAuth`, `RequireOnboarding` and `OnboardingGate`.

### 4.2 Source layout

| Path | Contents |
| :--- | :--- |
| `src/desk/` | UI by feature: assignment, thesis, journal, workspace (journal studio), proposal, presentation, vault, aiAccess, ai, auth, account, admin, dashboard, intake, setup, claims, evidence, gates, discovery, export, manuscript, editor |
| `src/desk/api/` | Typed client: `client.ts` (authenticated fetch, transient `x-ai-*` headers on AI routes via `routeUsesClientAi`, offline queue), `projectsApi.ts`, `agenticApi.ts`, `claimEvidenceApi.ts`, `studioGenerationApi.ts` |
| `src/app/` | Client engines: `atlas` (output-type catalog), `conductor` (gates), `mesh` (agent registry and executor), `citation`, `manuscript`, `review`, `coherence`, `rubric`, `studio`, `journal`, `coverLetter`, `export` |
| `src/domain/` | Pure models and zod schemas; no React and no I/O |
| `src/features/` | `slides` (Presentation Studio and Gamma card engine), `coursework` (style engine, legacy coursework components), `drafting`, `sources`, `understand` |
| `src/platform/` | `completion.ts` (the `Completer` app modules use), `warden/` (egress policy, used by the mesh agents) |
| `packages/ai-router/` | The one AI engine, as a standalone package (`@scholar/ai-router`, imported via the `@ai-router/*` alias mapped to `packages/ai-router/src/*`): adapters, failover, key rotation, circuit breaker, model listing and curation, SSE bridge |
| `src/services/` | Auth, Supabase client, vault, store, offline queue, crypto, capabilities, AI settings and diagnostics |
| `src/citation_compliance/` | The one citation engine: formatters (the only reference-entry renderer), validation, CSL engine (verifies sources; its entries and in-text citations, like those of Journal and Thesis (`domain/journal/citationStyles.ts`), are rendered by the formatters), BibTeX/RIS importers (the Vault's Add Source dialog reads pasted records through them) |
| `src/config/` | `providerCatalog.ts`, `localRunnerCatalog.ts`, `keySlots.ts`, `askScholarConfig.ts`, `accountSchema.ts` |
| `src/shared/` | Cross-cutting helpers (project state schema, LLM JSON parser, guardrails, style weights) |

### 4.3 State

Coursework state lives in `AssignmentContext` and is saved as keyed answers through `PATCH /api/projects/:id/intake` into `projects.answers`; journal state lives in `ResearchContext`. Typed access to saved answers goes through `src/shared/projectStateSchema.ts`. Global client state is moving to zustand stores (pilot: `src/desk/context/loadingStore.ts`); see [`STATE-MANAGEMENT.md`](STATE-MANAGEMENT.md) for the migration guidance.

### 4.4 Code splitting

`vite.config.ts` splits `react`, `tiptap`, `supabase`, `ui`, `docx`, `pdfmake` and parser dependencies into their own chunks, and workspaces are lazy-loaded in `DeskApp.tsx`. `scripts/verify-chunk-budget.mjs` (run by `npm run build`) fails the build if any JavaScript chunk exceeds 500 kB (`CHUNK_BUDGET_KB` overrides).

## 5. Security model

- **Authentication**: Supabase Auth. `/api/auth/login` accepts email, username or phone and answers failures with one uniform message; Google Sign-In and password login are supported.
- **Authorization**: `requireAuth` on every project, vault, AI-access, search, presentation, drafting and studio route; project ownership checked per request; admin routes require an admin roster entry and the relevant scope.
- **CSP** (development and production, `server.ts`): `connect-src` allows self, the Supabase origin (https and wss), direct-call provider origins from the provider catalog, `localhost`/`127.0.0.1` for local runners (plus loopback `ws:` outside production for Vite HMR), the scholarly APIs (OpenAlex, Crossref, DataCite, EuropePMC, DOAJ, Semantic Scholar, arXiv), World Bank and OECD, Cloudflare challenges, Google Fonts and Google accounts. `script-src` is self, Turnstile, Google accounts and the hashed inline theme script (`INLINE_THEME_SCRIPT_CSP_HASH`, plus `VITE_REACT_REFRESH_CSP_HASH` outside production; both checked by `npm run verify:csp-hash`). `frame-src` is self, Turnstile and Google accounts.
- **Supabase proxy**: only `/auth/v1`, `/rest/v1`, `/storage/v1`, `/functions/v1` and `/realtime/v1` are forwarded; fails closed when no upstream is configured.
- **Credentials**: a user's key is sent per request in the `x-ai-keyring` header and held in memory for that request only; handlers never log it (`x-ai-api-key` is redacted in `server.ts`) and request bodies may not carry credentials (`rejectClientCredentials`). Keys a user chooses to save for device sync (`user_provider_keys`, via `/api/ai-access/keys`) are envelope-encrypted: a per-credential key wrapped under `MASTER_KEY` (`server/src/aiEngine/userKeyVault.ts`). There are no platform-held provider keys. Only the owner's own request can read back saved user keys.
- **Outbound requests**: user-named AI base URLs must be https and public (`server/src/ai/aiEndpointGuard.ts`); the generic provider proxy applies an equivalent check; page fetches use `ssrfGuard`.
- **Uploads**: in-memory, ceiling 10 MB, heavy parsers (PDF, Office) tracked by `uploadGuard`.
- **Database**: all tables have RLS enabled; server-owned tables carry no policies and are reachable only with the service-role key.
- Deeper security history: `ROTATION_RUNBOOK.md` and the dated records in `docs/records/` (`AUDIT.md`, `HOTFIX*_DEPLOY.md`).

## 6. ML style engine (`ml-style-engine/`)

An offline pipeline that trains an archetype classifier; only its exported weights ship in the app.

- **Corpus**: `ml-style-engine/corpus/<archetype>/` holds 10 open-access papers (EuropePMC) for each of 11 archetypes: `essay`, `literature_review`, `research_paper`, `case_study`, `report`, `critical_essay`, `argumentative_essay`, `policy_analysis`, `business_assignment`, `journal_article`, `presentation_slides`. 110 documents, 752,811 words in total (`corpus_manifest.json`).
- **Scripts**: `01_download_exact_90_files.py`, `02_verify_corpus.py`, `03_train_model.py`, `04_expand_corpus_110_files.py` (Python, scikit-learn; not part of `npm` scripts).
- **Model**: `models/archetype_classifier_meta.json` records the selected calibrated LinearSVC (cross-validation accuracy 0.9397, macro F1 0.9397) against multinomial naive Bayes (0.9318) and L2 logistic regression (0.9308), 5,000-term vocabulary, 8,154 training samples. `03_train_model.py` writes the runtime weights to `src/features/coursework/data/archetype_model_weights.json` (the only weights kept in the repo; local training artifacts such as `models/model_weights.json` and `models/archetype_classifier.joblib` are git-ignored).
- **Runtime**: `src/features/coursework/services/styleEngineService.ts` classifies text (`classifyArchetype`), computes style metrics (`extractStyleMetrics`) and builds a compliance report (`auditStyleCompliance`) in TypeScript. It is used by `src/features/coursework/` and `src/desk/manuscript/ManuscriptGenerationPanel.tsx`; `scholarBrain.getArchetypeModelWeights()` exposes the weights to server code.
