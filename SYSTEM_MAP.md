# System Map

A navigational map of the repository: where things live and where to start when changing something. Behaviour is described in [`docs/`](docs/README.md); this file only points at files.

## 1. Top level

| Path | Contents |
| :--- | :--- |
| `server.ts` | Express entry: helmet and CSP, header redaction, Supabase proxy, body parsers, route registration, Vite middleware (dev) or static `dist/` (prod), process guards, graceful shutdown |
| `server/` | API: `routes/` (HTTP modules), `src/` (middleware, AI engine, research, discovery, services, utils), `utils/ssrfGuard.ts`, `db/` |
| `src/` | The React SPA plus code shared with the server (see section 3) |
| `supabase/` | `schema*.sql`, `migrations/`, `functions/` (Deno Edge Functions) |
| `ml-style-engine/` | Offline Python corpus, training scripts and exported model |
| `e2e/` | Playwright specs and the stand-in AI server (`stub-ai/`) |
| `scripts/` | Verification, operations and migration scripts |
| `public/`, `index.html` | Static assets (PWA `manifest.json` with Apex Monogram SVG icons) and the SPA shell (Apex Monogram SVG favicon and hashed inline theme script) |
| `.github/workflows/` | `ci.yml`, `e2e.yml`, `ai-routing.yml`, `db-migrate.yml`, `slide-parity.yml`, `deploy.yml`, `deploy-oracle.yml`, `uptime.yml` |
| `.claude/`, `.agents/`, `.husky/` | Agent definitions and skills (single-brain guardian), an IDE assistant rule file, the pre-commit hook (`npm run lint`) |
| `Dockerfile`, `render.yaml` | Container build and Render service |
| `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `tsconfig.test.json`, `playwright.config.ts` | Tooling |
| `README.md`, `CLAUDE.md`, `SETUP.md`, `RUNBOOK.md`, `SYSTEM_MAP.md`, `CHANGELOG.md`, `docs/` | Documentation; dated records live in `docs/records/` ([`docs/README.md`](docs/README.md)) |

## 2. Server

| Path | Contents |
| :--- | :--- |
| `server/routes/index.ts` | Re-exports every `register*Routes` |
| `server/routes/{health,auth,admin,ai,aiRun,aiAccess,studio,project,search,parse,researchTools,vault,presentations,supabaseProxy}.ts` | Route modules ([`docs/API.md`](docs/API.md)) |
| `server/routes/project/` | Per-workflow routers: `agentic/` (journal), `assignment/` (coursework), `thesis.ts`, `presentation.ts`, `presentationCards.ts`, `claims.ts`, `evidence.ts`, `files.ts`, `activity.ts`, `parse.ts`, `mesh.ts`, `submissions.ts`, `core/` (manuscript, gates, export, shared helpers) |
| `server/src/aiEngine/` | `userKeyVault` (a user's saved keys), `rewrapKeys`, `adminUsers`, `userAdmin`, `auditLog`, `platformPool` (admin AI keys), `creditMeter` (Free queue + Premium weekly credits) |
| `server/src/ai/` | `routerBridge` (request chain), `browserHandoff`, `accountAi`, `liveModels`, `serverLocalAccess`, `aiEndpointGuard`, `aiRouteErrors` |
| `server/src/services/` | `scholarBrain.ts` (the only AI brain), `sectionDrafter.ts`, `semanticRagEngine.ts`, `prompts/` (all workspace prompt text) |
| `server/src/research/`, `server/src/discovery/` | Web search, deep research, citation validation, scholarly retrieval, live search, blueprint scout |
| `server/src/middleware/` | `auth`, `requireAdmin`, `rateLimit`, `rejectClientCredentials`, `uploadGuard`, `errorHandler`, `asyncHandler` |
| `server/src/utils/` | `citationLock`, `citationLockScrubber`, `scholarlyVoiceGuard`, `sectionBudget`, `sectionContract`, `sectionScaffold`, `sectionStream`, `wordBudgetAllocator` |
| `server/src/supabaseRest.ts`, `syncRelational.ts`, `concurrency/projectLock.ts` | Data API client, relational mirroring, per-project lock |

## 3. Client and shared code (`src/`)

| Path | Contents |
| :--- | :--- |
| `main.tsx` | SPA entry: `/admin/*` (lazy) and `/*` (`DeskApp`) |
| `desk/` | UI by feature; `DeskApp.tsx` routes, `DeskShell.tsx` generic shell, `ProjectListScreen.tsx`, workspaces `assignment/`, `thesis/`, `workspace/` (journal studio), `journal/`, `presentation/`, plus `vault/`, `sourcesFinder/`, `literatureGap/`, `citationAudit/`, `paraphraser/`, `researchTools/` (shared hand-off and formatting for those standalone tools), `aiAccess/`, `ai/`, `auth/`, `account/`, `admin/`, `dashboard/`, `setup/`, `regions/`, `api/` (typed client) |
| `app/` | Engines: `atlas` (output-type catalog), `conductor` (project store and gates), `mesh`, `citation`, `manuscript`, `review`, `coherence`, `rubric`, `studio`, `journal`, `coverLetter`, `export` |
| `domain/` | Pure models and zod schemas |
| `features/` | `slides` (Gamma engine, Presentation Studio steps), `coursework` (style engine, legacy components), `drafting`, `sources`, `understand` |
| `platform/` | `completion.ts`, `warden/` |
| `packages/ai-router/` (repo root) | The one AI engine as a standalone package (`@scholar/ai-router`, imported as `@ai-router/*`): router, adapters, failover, circuit breaker |
| `services/` | Supabase client and auth, vault, project store clients (`store/`), crypto, offline queue, capabilities, AI settings, hardware and local-runner probes |
| `citation_compliance/` | Formatters (APA 7, IEEE, MLA 9, Chicago, Chicago notes, Harvard, Vancouver), validation, CSL engine, BibTeX and RIS importers |
| `document_intelligence/` | Parsers registered at server start (`registerDefaultParsers`) |
| `config/` | Provider, model and local-runner catalogs; account schema |
| `shared/`, `utils/`, `hooks/`, `components/`, `types/` | Cross-cutting helpers (brief parsing is in `utils/briefQuestions.ts`, `briefSourceQueries.ts`, `briefExtractor.ts`), hooks, shared UI |
| `index.css` | Design tokens and base styles |
| `__tests__/` | Repository-level tests: `singleBrainGuardian`, `render.costGuard`, `authIntegration`, and others |

## 4. Supabase (`supabase/`)

- `schema.sql`, `schema_ai_engine.sql`, `schema_store.sql`, `schema_user_settings.sql`: base schemas (user_settings includes `user_ai_settings`, `user_vaults`, and `user_preferences` for cross-device UI sync).
- `migrations/`: timestamped SQL, applied in order; see [`docs/DATA-MODEL.md`](docs/DATA-MODEL.md).
- `functions/`: `search-proxy`, `arxiv-proxy`, `request-profile-update`, shared helpers in `_shared/`.

## 5. Scripts (`scripts/`)

| Group | Files |
| :--- | :--- |
| Lint gates | `verify-contrast.mjs`, `verify-csp-hash.mjs`, `verify-no-pure-black.mjs`, `verify-no-raw-hex-classes.mjs` |
| Build | `verify-chunk-budget.mjs`, `slide-parity/` |
| Database | `db/replay-migrations.sh`, `db/schema-diff.sh`, `db/schema-fingerprint.sql`, `db/supabase-stub.sql`, `verify-local-supabase.sh`, `migrate-jsonb-to-relational.ts`, `create_bucket.ts` |
| Operations | `smoke-prod.mjs`, `smoke-prod.sh`, `clean-orphaned-project-files.mjs`, `verify-deployment-readiness.sh`, `rewrap-user-keys.ts`, `reset-all-vaults.ts`, `migrate-users-to-supabase.ts`, `e2e-setup.mjs`, `oci/` |

## 6. Where to start

| Task | Start here |
| :--- | :--- |
| New or changed HTTP endpoint | `server/routes/` module, then [`docs/API.md`](docs/API.md) |
| New AI capability | A method on `scholarBrain`, prompt text in `server/src/services/prompts/` (read `.claude/skills/single-brain-guardian/SKILL.md` first) |
| Provider change | `src/config/providerCatalog.ts`; adapters in `packages/ai-router/src/adapters.ts` (models are listed live, never named in code) |
| Coursework stage | `src/desk/assignment/stages/` and `server/routes/project/assignment/` |
| Journal stage | `src/desk/workspace/types.ts` (stage list) and `server/routes/project/agentic/` |
| Slide layout or theme | `src/features/slides/gamma/geometry.ts`, `theme.ts` ([`docs/presentation-studio.md`](docs/presentation-studio.md)) |
| Output type | `src/app/atlas/catalogData.ts` |
| Design token | `src/index.css`, then `npm run verify:contrast` |
| Database change | New timestamped file in `supabase/migrations/`, then [`docs/DATA-MODEL.md`](docs/DATA-MODEL.md) |
| Deploy or CI | `.github/workflows/`, `render.yaml`, [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) |
