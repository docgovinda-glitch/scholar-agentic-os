# AI Routing, Discovery, Tiered Cascade & Observability — Engineering Plan

> **Dated record (2026-12-04, not kept in sync).** This is the engineering plan for the AI-access revamp that follows the 2026-12-04 AI-access review. It is a plan, not a description of current behaviour. Nothing here is built until its PR lands; the code is the authority.

## 0. Objective

Uninterrupted mission completion (a workspace run, a drafted section, an Ask Scholar answer) across **free-tier cloud keys, paid-tier cloud keys and local runtimes**, with:

- verified-only model exposure (background discovery + health filtering),
- Auto-Mode as the recommended default (lightest model with the most remaining quota in the highest available tier),
- a **customizable tiered cascade** (default: Free → Paid → Local) with multi-key rotation per provider,
- **non-intrusive** rotation toasts (never modal mid-work),
- manual override of model/key/tier at any time without losing mission state,
- a **hard stop** with an actionable recovery panel when everything is exhausted (no silent fallbacks, no silent downgrades),
- end-to-end observability: mode, provider, tier, key alias, model, live tokens, quota estimates, reset countdowns, spend estimate, and a full failover audit trail.

Existing assets this plan builds on (do not rebuild): the router and its event model (`src/platform/router/router.ts`), per-credential circuit breakers (`circuitBreaker.ts`, `server/src/ai/breaker.ts`), live model listing with quarantine/limited maps (`server/src/ai/liveModels.ts`), keyring assembly (`src/platform/router/keyringAssemble.ts`), the single gateway (`brainRun` → `routedCompletion`, `server/src/ai/routerBridge.ts`), the browser continuation (`src/desk/ai/aiRun.ts`), and the stage-state persistence that already gives every workspace checkpointing (`projectStore.patchAnswers`, `assignment_build` hashes, `assignment_section_partials`).

## 1. Review findings this plan fixes (root causes)

| # | Finding | Where |
|---|---|---|
| F1 | `GET /api/ai/models` reads only the device keyring; `/api/ai/run` merges account keys. A device that has not synced shows "No AI connected" while AI calls work. | `server/routes/aiRun.ts` (models handler) vs `routerBridge.requestKeyring` |
| F2 | `splitFreeTier` hides paid models even for paid keys; `expandKeyring` replaces a user-pinned paid model with a free recommendation. | `src/platform/router/freeTier.ts`, `server/src/ai/liveModels.ts` |
| F3 | `curateModels` caps at 4 models per provider; rich providers look empty. | `src/platform/router/modelCuration.ts` |
| F4 | Quota/auth circuits open ≥30 min and double to 6 h; no user-visible "check again now". | `src/platform/router/circuitBreaker.ts` |
| F5 | A transient `network` failure is treated as connection-wide for the rest of the request. | `src/platform/router/router.ts` (`CONNECTION_WIDE`) |
| F6 | Mid-stream fallback silently discards streamed text. | router `partialOutputDiscarded` handling |
| F7 | No usage ledger, no spend/quota observability, no failover audit trail beyond the per-request `trace`. | — |
| F8 | Tier (free/paid/local) is not a first-class ordering concept; only "workhorse" ordering exists. | `src/platform/router/taskAffinity.ts` |
| F9 | The 426 browser hand-off binds its answer to a 15-minute challenge TTL and (in dev) a boot-ephemeral HMAC secret. A local generation outliving 15 minutes, a server restart, or a second instance behind a load balancer invalidates the browser's answer (403; local work lost). | `server/src/ai/handoff.ts` |
| F10 | `requestKeyring` dedupes by `via`, so a stale device key wins over a newer account key until the device re-syncs (sync runs only when AI Access opens). | `routerBridge.requestKeyring` |
| F11 | On a 426 replay the route handler re-runs from the top; safety rests on side-effect idempotence (cached discovery, atomic answer merges) without an explicit test. | `server/src/ai/browserHandoff.ts` |

## 2. Target architecture

```
                        ┌────────────────────────────────────────────────┐
                        │                AI Access (UI)                  │
                        │  connections · tier order · spend caps · usage │
                        └───────────────▲────────────────────────────────┘
                                        │ /api/ai-access/*, /api/ai/usage
┌───────────────┐   x-ai-keyring  ┌────┴───────────────────────────────────┐
│ Browser        │───────────────▶│           Server AI plane              │
│  device keys   │                │  ┌────────────────┐  ┌───────────────┐ │
│  model cache   │                │  │ DiscoverySvc   │  │ ModelHealth   │ │
│  local runners │◀───426/SSE─────│  │ (background)   │─▶│ Store         │ │
└───────────────┘                 │  └────────────────┘  └──────┬────────┘ │
                                  │  ┌──────────────────────────▼────────┐ │
                                  │  │ ChainBuilder: tiers → keys →      │ │
                                  │  │ models (verified only)            │ │
                                  │  └──────────────┬────────────────────┘ │
                                  │  ┌──────────────▼────────────────────┐ │
                                  │  │ Router (unchanged core) + usage   │ │
                                  │  │ sink → ai_usage ledger            │ │
                                  │  └───────────────────────────────────┘ │
                                  └────────────────────────────────────────┘
```

New modules (all pure where the repo's tests demand it):

| Module | Purpose |
|---|---|
| `src/platform/router/tierCascade.ts` (pure) | Classifies entries into tiers, applies user tier order, builds the tiered queue: `buildTierQueue(entries, prefs, task)`. |
| `src/platform/router/quotaEstimator.ts` (pure) | Rolling per-connection quota state (RPM/TPM/TPD + remaining), updated from provider headers, 429 `retry-after`, and observed usage. |
| `server/src/ai/discovery.ts` | Background discovery/health-check service (§4). |
| `server/src/ai/usageLedger.ts` | Writes `ai_usage` rows from router events (§8); also reads aggregates for the UI. |
| `src/desk/ai/RecoveryPanel.tsx` | Blocking recovery UX replacing today's `AiExhaustedModal` content (§7). |
| `src/desk/ai/rotationToasts.ts` | Structured, non-intrusive rotation notifications (§6). |

## 2b. Dual-plane (client/server) role split — invariants the design must keep

The same router runs in two places, and the split is load-bearing. The design keeps these invariants explicit and tested:

1. **Same keyring from same inputs.** Browser (`src/desk/ai/keyring.ts`) and server (`server/src/ai/keyring.ts`, `accountAi.ts`) both build keyrings through the pure `assembleKeyring`. Any new per-entry field (tier, quota) must be computed identically on both sides — which is why tier classification and the quota estimator live in pure shared modules, not server or client code.
2. **Key precedence (F10).** Today `requestKeyring` dedupes by `via`, so a stale device key wins over a newer account key until the device re-syncs (sync runs only when AI Access opens). Fix: keyring entries carry the account `updatedAt`; `requestKeyring` prefers the newer copy, so a key rotated on another device does not keep failing here.
3. **One execution per prompt (F11).** On a 426 replay the route handler re-runs from the top; correctness rests on side-effect idempotence (cached discovery, atomic answer merges). This invariant becomes explicit and tested: a replayed two-call route must produce one save per answer key and one ledger row per executed call.
4. **Challenge lifetime vs generation time (F9).** The 426 challenge binds browser answers to (user, route, prompt) with a 15-minute TTL and an HMAC secret (required persistent secret in production). A long local generation outliving 15 minutes, a server restart in dev, or a second instance behind a load balancer invalidates the browser's answer (403; local work lost). Fix: configurable TTL, refreshed on re-handoff of the same prompt, and the RecoveryPanel offers "run this step on the server instead" when a challenge fails validation.
5. **Two breakers, one user-visible truth.** The browser's local-runner breaker and the server's credential breakers are separate by design (the server cannot observe loopback runners). What must stay consistent is what the user sees: the recovery panel and status dock read the server store, and the browser reports local-runner failures in the replayed request so the server's store learns them too.

## 3. Tiered cascade and key-rotation queue (F8)

**Tier classification.** Each keyring entry gets `tier: "free" | "paid" | "local"`:

- `local`: local runners (existing `lane: "local"`).
- `free` vs `paid`: the user declares the tier per key at connect time in AI Access (new preference keys `${providerId}Tier`, default from `providerCatalog.freeTier`: `"freemium"` → free, others → paid). The catalog default is only a hint; the user's declaration wins, because the same provider can hold a free key (main slot) and a paid key (backup slot).

**Default priority (matches the requirement):**

1. **Free-tier cloud keys** — rotate through all keys (slots 1..N) of the active provider, then across other free-tier providers.
2. **Paid-tier cloud keys** — only keys under their spend cap (§8); a key past its cap is treated as quota-exhausted for routing but stays visible in AI Access as "cap reached".
3. **Local models** — unchanged handoff semantics (server → 426 → browser continues local runners).

**User customization.** `tierOrder` is a saved preference (AI Access drag-list, default `["free","paid","local"]`), validated by zod and applied in `buildTierQueue`. "Use my order exactly" (existing `x-ai-routing: manual`) now means: the user's tier order, then their provider order, no workhorse reordering.

**Within-tier ordering.** The user's provider order first; task-affinity ordering (workhorses first for `fast`, undersized-local-last for prose) applies *inside* the tier only, never across tiers.

**Rotation triggers.** All existing `FailureKind`s already trigger the next candidate: `rate_limit` (429), `quota` (credit/billing depletion), `auth` (rejected key), `timeout` (first-token/idle), `server_error` (5xx), `network`, `empty_output`, `model_unavailable`, `context_too_small` (skip). One change (F5): `network` moves out of `CONNECTION_WIDE` — a transient network error fails only the model attempt, so one DNS blip no longer benches the connection for the whole request.

**Multi-key rotation.** Backup keys already ride per provider with their own circuits (`keySlots`, `keyringAssemble`); rotation must now cross providers *inside the tier* in the user's order (it already does) and cross tiers only when the whole tier is dead (new: the router's chain is already flat, so `buildTierQueue` encodes tier order into chain order — no router change needed for tiering).

## 4. Background discovery & health filtering (F1, F2, F3)

**DiscoverySvc** (`server/src/ai/discovery.ts`):

- Registry of connections (per user, from the account keyring + the request keyring seen in traffic), keyed like `liveModelsFor` today: `hash(provider, via, baseUrl, apiKey)`.
- **On registration** (key connected/verified/synced): fetch the provider's model list; classify each model into the `ModelHealthStore`:
  - `verified` — listed now, text-capable, not deprecated, not quarantined;
  - `limited` — a rate limit is known (per-minute: brief; zero-allowance/daily: long) — reuse `markModelLimited` semantics;
  - `retired` — provider no longer lists it (existing quarantine);
  - `unreachable` — list call failed (keep the last good list with a `staleAt` marker rather than dropping it).
- **Refresh loop**: one sweeper (jittered, env-gated `AI_DISCOVERY_SWEEP_MS`, default 6 h, disabled in tests and when `NODE_ENV=test`), plus event-driven refresh on connect/verify/fallback-miss. Free tiers are never pinged for health beyond `GET /models`; reachability of a *model* is learned only from real attempts (as today via `learnFromFailure`).
- **Exposure**: `/api/ai/models` and `expandKeyring` read **verified-only** from the store. The UI shows per connection: verified count, limited (with reset time), retired (collapsed), and "show all N models" (F3: raise `maxPerProvider` to 12 for auto-pools and add a UI toggle for the full verified list).

**Paid-model visibility (F2).** `splitFreeTier` becomes informational, not exclusionary: `expandKeyring` receives both lists. Rules:

- Auto-Mode prefers free-tier models of the connection first (cost discipline).
- A **user-pinned model is never replaced by the curation** — if the provider still lists it (free or paid), it leads the connection's candidates; the free/paid lists only rank alternates. The "is not on the free tier" replacement notice is removed for paid keys whose tier declaration is `paid`.
- `/api/ai/models` returns `{ free: [...], paid: [...] }` sections (both verified), so the switcher can render "Free tier" and "Pay-as-you-go" groups.

**Account-aware model list (F1).** `GET /api/ai/models` merges the device keyring with the account keyring exactly like `/api/ai/run` (`requestKeyring`), and the switcher's "active connection" becomes account-aware (falls back to the account's default provider when the device has no keys). This removes the "connected but shows nothing" state on unsynced devices.

## 5. Auto-Mode (always-recommended default)

- **UX**: "Auto · Best for each task (Recommended)" stays the first, preselected option everywhere (setup, switcher); new badge copy states it "maximises token availability and mission continuity". Choosing a specific model shows a subtle "Auto is recommended" hint, never a blocker.
- **Selection rule (new, quota-aware)**: within the highest-priority tier with verified models, prefer the **lightest-weight model with the most remaining quota**:
  1. candidates = verified models of the connection (auto pool, `maxPerProvider: 12` as today);
  2. filter to those whose estimated remaining quota (from `quotaEstimator`) covers the request's preflight estimate;
  3. rank by (tier rank → task rank → remaining-quota headroom → context window → max output), which subsumes today's `TIER_ORDER_FOR_TASK` and the `LOW_BALANCE_OUTPUT_TOKENS` light-first behaviour;
  4. if nothing is known about quota (fresh connection), fall back to today's ordering — no invented data.
- `quotaEstimator` state lives next to the breaker (per-credential). The `BreakerStore` interface (`src/platform/router/circuitBreaker.ts`) was designed for shared stores but only `MemoryBreakerStore` is implemented; a `RedisBreakerStore` using the existing Redis client (`server/src/redisClient.ts`, already used by the rate-limit and token-cache middleware with a test-injectable fake) serves both the breaker and the quota state on multi-instance deployments, with the memory store as the no-Redis fallback.

## 6. Non-intrusive rotation notifications (F6-adjacent)

`rotationToasts.ts` turns router events into **one toast per transition, non-blocking, auto-dismissing (~6 s), stacked, never modal**:

- Content: **what failed** → **what it switched to**, e.g. "Groq (free) hit its daily limit → rotated to Gemini Flash (free)". Tier changes say so: "…→ switched to your paid OpenAI key" with a spend note when a paid key is first engaged in a session.
- Quick action: "Manage" opens the workspace model switcher (or AI Access) — never stealing focus; "Pin this model" pins the model that answered.
- Severity: `info` within-tier rotation, `warning` tier change or repeated rotation; `error` is reserved for the hard-stop recovery panel (§7).
- Reuses the existing dedupe/quiet windows (`aiRouteNotices.ts`) so parallel calls don't toast-storm; streamed routes get the same treatment from forwarded router events.
- Mid-stream fallback (F6): the router keeps the `partialOutputDiscarded` contract for correctness, but the **UI keeps the partial text visible** with an inline "Model X failed after N words — continuing with Y" line instead of wiping it, and `onReset` clears only the unverified remainder. (Server-side, a fresh candidate rewrites the whole answer; the workspace render shows the continuation replacing the partial when the new stream passes its first flush.)

## 7. Hard stop, recovery UX, and checkpointed resume

**Hard stop.** The router already ends with `error: exhausted` after the chain (no invented candidates, no silent provider substitution). Two tightening changes:

- The OT-01 offline scaffold (`server/src/utils/sectionScaffold.ts`) becomes **opt-in** (setting, default off) so a labelled scaffold is never a surprise "mock" answer; the labelled, never-saved contract stays.
- When a tier boundary is crossed into paid keys, the request carries a notice; a user-set "never spend without asking" flag (default off) turns paid-tier entry into a hard stop with recovery instead.

**RecoveryPanel** (replaces `AiExhaustedModal`'s content, same host):

- **Exact failure point**: from the router `trace` — candidate label, failure kind, HTTP status, which attempt, total elapsed.
- **Key/provider status table**: every connection with its state — `limited until 14:32 (12 m)` with a live countdown, `quota exhausted`, `cap reached`, `key rejected`, `unreachable` — built from the breaker records, `limited` map, and quota estimator.
- **One-click recovery**:
  - **Add a key** — deep-links AI Access's connect flow (provider preselected; free-tier suggestions from `aiGrants.ts` when the user has no paid intent).
  - **Connect/start a local model** — deep-links the local runner flow (Ollama/vLLM/LM Studio), with the runner detection the AI Access page already has.
  - **Adjust limits** — inline spend-cap and tier-order controls.
  - **Retry now** — resets this connection's circuits (the verify route already proves the pattern: `breaker.success(...)` on a passing probe) and re-runs the failed step.
- **Checkpointed resume.** The mission's checkpoint is the stage state the workspaces already persist (`projectStore.patchAnswers` atomic merges, `assignment_build` `{state, step, hash}`, `assignment_section_partials` for streaming sections, Ask Scholar's message thread). RecoveryPanel's "Resume" re-dispatches the exact failed step with the same parameters:
  - non-streaming routes: re-POST with the saved body (idempotent because results are keyed by the stage answer hash and saved per step);
  - streaming section drafts: `continueFrom` the last full sentence from `assignment_section_partials` (existing mechanism);
  - Ask Scholar: "Try again" on the failed message (existing in-chat pattern);
  - nothing re-runs upstream steps that already succeeded — `assignment_build`'s unchanged-hash guard already prevents that.

**Never-silent guarantee.** Every fallback is an event; every event is either a toast (§6), a route notice, or a ledger row (§8). No path writes a model's answer that no event explains.

## 8. End-to-end observability (F7)

**Ledger.** New migration `supabase/migrations/<ts>_ai_usage_ledger.sql`:

```
ai_usage(id bigint pk, user_id uuid, request_id uuid, ts timestamptz,
         provider text, via text, key_alias text, key_slot int, tier text,
         model text, task text, lane text,            -- byok | local
         outcome text,                                -- success | <failure kind> | exhausted
         http_status int, input_tokens int, output_tokens int,
         ttft_ms int, duration_ms int, fallback_from text,
         est_cost_usd numeric(12,6))
```

- RLS on, **no client policies**; the server writes with the service role (repo's standard pattern for server-owned tables).
- Written from one sink wired into `brainRun`/`/api/ai/run` (the only two model paths — the single-brain invariant makes this complete): `done`, `fallback`, `candidate_skipped`, `retry`, `error` events → rows. No prompt text, no key material (alias = `${provider}#${slot}` + hash prefix only).
- `est_cost_usd` from provider-reported prices: the OpenRouter lister already parses `pricing.prompt` / `pricing.completion` (`src/platform/router/modelListers.ts:88-93`) but keeps only the derived `free` flag on `LiveModel` — PR-B retains prompt/completion prices on `LiveModel` so estimates are exact where the provider publishes them. `null` when unknown (never invented).

**Live status (UI).** `LiveAiStatusDock` + AI Access gain:

- **Routing mode**: `Auto (Recommended)` vs `Manual override`, and the active tier order;
- **Current answer line**: provider, tier badge, key alias, model id;
- **Live tokens** per request (already in `metrics`/`usage` events) and **today/this-week totals** from the ledger;
- **Quota & countdowns**: per connection — remaining-quota estimate, rate-limit reset countdown (from breaker `retryInMs` / `retryAfterMs`), daily-cap state;
- **Spend**: paid-tier estimated spend this month vs the user's caps;
- **Route log**: last 50 transitions (time, from → to, reason, HTTP status, latency) — the failover audit trail, rendered from the ledger, not memory, so it survives reloads.

**Dedicated AI Usage page** (`/ai-usage`, linked from AI Access and the status dock). One page answers "how much do I have left, free and paid":

- **Header tiles**: tokens used today (free / paid split), estimated spend this month vs caps, requests today, and the next reset countdown (the soonest daily-window reset across connections).
- **Per-connection cards** (one per key): provider, key alias, tier badge, model count verified; **tokens left** as a percentage bar — exact where the provider reports it (OpenAI/Anthropic/Groq/Mistral response headers, OpenRouter `/api/v1/credits`, DeepSeek `/user/balance`), estimated ("cap − what Scholar spent this window", labelled *estimate*, since Gemini-family project quotas can be consumed by other apps) otherwise; **unmetered** for local runtimes, showing tokens served instead. Each card also shows its reset countdown and last-used time.
- **Continuous informing outside the page**: the dock keeps a compact always-visible state — a small ring per tier (free/paid) filling as the day's allowance is consumed, turning amber at 80% and red at exhaustion, with the reset countdown on hover; a single toast warns at 80% of a tier's daily budget (once per window per tier, reusing the notice dedupe), so the user learns about exhaustion before it happens, not only after.
- **Budget warnings**: optional soft daily/weekly budgets per tier (default off); at the threshold the same toast fires and the recovery panel pre-arms with the spend controls.

**Structured logs.** `runGatewayCall` logs gain a `route={answeredBy, rotations, skipped, outcome, tokens}` JSON line (task and outcome only, never prompt text or credentials — matching the existing logging rule).

## 9. Delivery plan (PRs, in order)

| PR | Scope | Main risk | Tests |
|---|---|---|---|
| **A — correctness fixes** | F1 (account-aware models + switcher), F5 (`network` model-level) | none behavioural for existing flows | extend `aiRun.test.ts` (models merges account keyring), router unit for network failure |
| **B — paid visibility** | F2 (free/paid sections; pinned paid never replaced), F3 (`maxPerProvider` 12 + "show all") | free-key users now seeing paid models: keep auto-preferring free; label sections | `freeTier`/`liveModels` unit tests; `AiAccessPage` test updates |
| **C — tiered cascade** | `tierCascade.ts`, tier prefs + zod, tier-order UI, chain grouping, tier-change notices | header-size: tier data adds nothing per entry (tier is derived) | pure `tierCascade` tests incl. multi-key rotation; `taskAffinity` interaction tests |
| **D — discovery & health** | `discovery.ts` + `ModelHealthStore`, verified-only exposure, sweeper, "show all N" | background probes on free tiers: `GET /models` only, jittered, env-gated | `discovery.test.ts` with fake listers; sweep disabled in vitest |
| **E — recovery UX** | `RecoveryPanel`, retry-now circuit reset, resume wiring, scaffold opt-in, spend-gate flag | resume semantics per workspace | workspace-level tests for resume-from-checkpoint; breaker-reset test |
| **F — observability** | `ai_usage` migration + `usageLedger.ts` + **AI Usage page** (`/ai-usage`: token-left bars per key, free/paid tiles, spend vs caps, route log) + live dock telemetry | write volume: batch upserts, cap per request | ledger writer tests with fake Supabase; SQL migration replayed by `scripts/db/replay-migrations.sh` |
| **G — Auto-Mode quota-aware** | `quotaEstimator.ts`, selection rule, Auto (Recommended) badging | bad estimates mis-ranking: conservative floors, never blocks when unknown | pure estimator tests; `expandEntry` integration |

Guardian rules respected throughout: no model names in code (lists come from providers), no prompt text under `server/routes/`, `scholarBrain` remains the only gateway, zod-validated bodies, `abortOnClose` on waits, atomic per-key saves (`saveChangedAnswers`), and docs updated in the same PR as the code they describe (docs/README rule).

## 10. Decisions (resolved 2026-12-04)

1. **Paid-tier entry consent**: **auto-fail into paid is on by default** (the requirement mandates automatic paid failover), bounded by a **spend cap that is required for any key declared paid** — AI Access suggests a cap (default $5/month) at connect time and a key without a cap is routed but flagged in AI Access until capped. A per-session first-use toast announces the first paid spend; an explicit "never spend without asking" opt-in flag exists for users who want a hard stop at the paid boundary.
2. **Spend accounting**: **estimated first, exact where the provider exposes it.** The OpenRouter lister already parses `pricing.prompt`/`pricing.completion` (`src/platform/router/modelListers.ts:88-93`) but keeps only the derived `free` flag — PR-B retains prompt/completion prices on `LiveModel` so estimates are exact there; a follow-up uses OpenRouter's per-key usage endpoint for exact billed spend where the user opted in.
3. **Ledger retention**: **90 days of raw rows, then monthly per-user aggregates kept indefinitely** (a nightly purge/rollup step in the sweeper). Covers the observability needs at a bounded table size.
4. **Tier declaration granularity**: **per key**, stored in `user_ai_settings.preferences` as `${providerId}#${slot}Tier` (synced to every device through the existing settings sync; no schema change to `user_provider_keys`).
