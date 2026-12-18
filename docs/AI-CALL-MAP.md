# AI Call Map

Where each model call enters the AI stack and where its credentials come from. Concepts are in [`AI-SYSTEM.md`](AI-SYSTEM.md). Re-derive this table with `grep` for `brainRun`, `scholarBrain.`, `requestCompleter`, `runPremium` when you add a call site.

## 1. Layers

| Layer | File | Credentials | Behaviour |
| :--- | :--- | :--- | :--- |
| Router | `packages/ai-router/src/` (`route`, adapters, model listers, curation) | The candidates passed in | Provider adapters, retry, key and provider fallback, circuit breaker. The only place a provider is called |
| Keyring | `server/src/ai/keyring.ts` (`parseKeyring`, `keyringToCandidates`) | `x-ai-keyring` header | The one schema and candidate builder |
| Browser hand-off | `server/src/ai/handoff.ts` (`handOffPayload`, `readVerifiedBrowserResult`, `findBrowserAnswer`, challenge signing) | Signed, 15-minute challenge bound to user and prompt | The only writer of the hand-off payload and the only reader of browser answers |
| Router bridge | `server/src/ai/routerBridge.ts` (`buildChain`, `routedText`, `routedResult`, `routedCompletion`, `chainFor`, `requestKeyring`, `aiRouteDecorator`) | `x-ai-keyring` header, plus the user's account keys (`accountAi.ts`), then local model | One chain and one failover policy per request |
| Completer | `src/platform/completion.ts`; server `server/src/ai/browserHandoff.ts` (`requestCompleter`); browser `src/desk/ai/completer.ts` | Same as the bridge | What `src/app/*` modules receive; hands a local-model step to the browser (426 plus `browserResults`) |
| scholarBrain | `server/src/services/scholarBrain.ts` (`brainRun`, `complete`, `stream`) | Router bridge | The one gateway; voice, guardrails and JSON repair in `complete` / `stream` |
| Browser call | `src/desk/ai/completer.ts` `browserCompleter` over `src/desk/ai/aiRun.ts` | The user's device-local keys or local model | The one browser call: app modules, server hand-offs (task name unchanged), Ask's fallback |

A user's own key reaches the server only on AI routes (`routeUsesClientAi` in `src/desk/api/client.ts`).

## 2. Server call sites

| Route file | Layers used |
| :--- | :--- |
| `server/routes/aiRun.ts` | `/api/ai/run`: `requestKeyring` + `buildChain` (same chain as every route, account keys included), then the router; `/api/ai/models`, `/api/ai/verify`: the keys in the request |
| `server/routes/ai.ts` (Ask Scholar, search, deep research) | scholarBrain, `brainRun` |
| `server/routes/project/agentic/*`, `server/routes/project/assignment/*`, `thesis.ts`, `presentation.ts` | `brainRun` and `scholarBrain.*` (Coursework prompt text: `scholarBrain.courseworkPrompts`, `server/src/services/prompts/courseworkPrompts.ts`; manuscript section drafting for the Journal studio and the desk generation job: `scholarBrain.draftSection`, prompts in `server/src/services/prompts/journalPrompts.ts`) |
| `server/routes/project/core/manuscriptAndGateRoutes.ts`, `server/routes/project.ts`, `server/routes/studio.ts` | `requestCompleter` (`browserHandoff.ts`) |
| `server/src/research/deepResearchEngine.ts`, `server/src/aiEngine/opportunityAgent.ts` | `brainRun` / router bridge |

## 3. Browser call sites

| File | Layer |
| :--- | :--- |
| `src/desk/ProjectListScreen.tsx` (prompt bar fallback), `src/desk/api/client.ts`, `invisibleChunkerService.ts` (hand-offs) | `browserCompleter` |
| `src/desk/regions/StudioPanel.tsx` | `refine` with `browserCompleter` |
| `src/desk/api/studioGenerationApi.ts` (`postAi`) | Server routes, running 426 hand-off prompts in the browser |

## 4. Failure contract

- No credentials: `NoAiConnectedError` ("Add your own AI key or a local model in AI Access"), surfaced through `server/src/ai/aiRouteErrors.ts` (`NoClientAiProviderError`).
- Next candidate is a model on the user's device and the server cannot reach it: browser hand-off (HTTP 426 `requireFrontendLLM` with prompts and a signed challenge, or `BrowserAiRequiredError` for scholarBrain routes with `browserFallback`). The browser result is accepted only with a valid challenge (`readVerifiedBrowserResult`).
- A user-named base URL that is not https or not public: `AiEndpointBlockedError`, candidate skipped with a reason.
- All candidates fail: `RouterExhaustedError` (`exhausted`, `context_overflow`, `non_retryable`); routes answer 503 `ai_unavailable` with `Retry-After` (413 `ai_context_overflow` for overflow).
- Streaming and cancellation: `brainRun(req, { task, systemPrompt, userPrompt, onToken, onReset, signal })` relays router tokens (and a reset when a fallback drops partial output) and aborts the router call with `signal`. Coursework `/stream-section` streams through it; Coursework routes pass `abortOnClose(req)` to `brainRun`.
- Coursework drafting when every provider is out of credit: labelled offline scaffold ([`AI-SYSTEM.md`](AI-SYSTEM.md) §9).

## 5. Known limits

- BYOK and local calls are not metered.
- Prompt text lives in `server/src/services/prompts/`, except the two Presentation prompts and the Scholar voice wrapper still inside `scholarBrain` / its utils.
- A request with images is never handed to the browser (the hand-off carries text only); it fails with `ai_local_model_unreachable`.
