/**
 * One AI endpoint for every feature: POST /api/ai/run streams router events
 * (SSE), GET /api/ai/models returns the curated model list for the user's keys.
 *
 * Chain per request: the user's own keys in their order → their local model
 * (handed to the browser).
 *
 * Keys: BYOK keys arrive per request in the `x-ai-keyring` header (base64url
 * JSON). They live in memory for that request only: never stored, logged or
 * returned. 
 *
 * A base URL the user names is screened (`aiEndpointGuard`): https only, public
 * addresses only, connection pinned. A blocked endpoint is skipped with a reason.
 */
import { randomUUID } from "node:crypto";
import type express from "express";
import { z } from "zod";
import { requireAuth } from "../src/middleware/auth.ts";
import { route, type RouterOptions } from "@ai-router/router.ts";
import { pipeToSse } from "@ai-router/sseBridge.ts";
import { CircuitBreaker, MemoryBreakerStore } from "@ai-router/circuitBreaker.ts";
import { KeyringError, keyringToCandidates, LOCAL, type KeyringEntry } from "../src/ai/keyring.ts";
import { buildChain, platformCandidatesForUser, requestKeyring } from "../src/ai/routerBridge.ts";
import { recordPlatformUsage } from "../src/aiEngine/creditMeter.ts";
import { accountKeyring } from "../src/ai/accountAi.ts";
import { serverBreaker, serverBreakerKeys, serverOutputCaps } from "../src/ai/breaker.ts";
import { assignBadges, curateModels, type MeasuredSpeed } from "@ai-router/modelCuration.ts";
import type { Candidate, RouteRequest, RouterEvent } from "@ai-router/types.ts";
import { screenCandidates, serverAdapters } from "../src/ai/aiEndpointGuard.ts";
import { entryFromCatalog, healthFor, learnFromFailure, liveModelsFor, markModelLimited } from "../src/ai/liveModels.ts";
import { RouteLedger, usageSummary } from "../src/ai/usageLedger.ts";
import { observeQuotaEvent, observeQuotaFailure } from "../src/ai/quotaStore.ts";
import { recommendModels } from "@ai-router/modelRecommendation.ts";

const runBody = z.object({
  task: z.enum(["reasoning", "drafting", "coding", "fast", "long-context"]),
  messages: z.array(z.object({
    role: z.enum(["system", "user", "assistant", "tool"]),
    content: z.string().max(400_000),
    toolCallId: z.string().max(200).optional(),
  })).min(1).max(200),
  tools: z.array(z.object({ name: z.string().max(64), description: z.string().max(2000), parameters: z.record(z.string(), z.unknown()) })).max(32).optional(),
  desiredOutputTokens: z.number().int().positive().max(200_000).default(4096),
  minOutputTokens: z.number().int().positive().max(200_000).default(256),
  temperature: z.number().min(0).max(2).optional(),
});

export interface AiRunDeps {
  adapters?: RouterOptions["adapters"];
  breaker?: CircuitBreaker;
  routerOptions?: Partial<RouterOptions>;
}

/** A key check tries this many models (free tiers meter and refuse per model), within `VERIFY_BUDGET_MS`. */
const MAX_VERIFY_MODELS = 6;
const VERIFY_BUDGET_MS = 45_000;

/** Speeds measured from real requests, feeding the "Fastest" badge. */
const speedSamples = new Map<string, number[]>();
function recordSpeed(modelKey: string, tps: number) {
  const s = speedSamples.get(modelKey) ?? [];
  s.push(tps);
  if (s.length > 200) s.shift();
  speedSamples.set(modelKey, s);
}
export function measuredSpeeds(): MeasuredSpeed[] {
  return [...speedSamples].map(([modelKey, s]) => {
    const sorted = [...s].sort((a, b) => a - b);
    return { modelKey, p50TokensPerSecond: sorted[Math.floor(sorted.length / 2)], samples: s.length };
  });
}

export function registerAiRunRoutes(app: express.Express, deps: AiRunDeps = {}): void {
  const adapters = deps.adapters ?? serverAdapters();
  const breaker = deps.breaker ?? serverBreaker;

  app.post("/api/ai/run", requireAuth, async (req, res) => {
    const userId = (req as express.Request & { user?: { id: string } }).user?.id;
    if (!userId) { res.status(401).json({ error: "Sign in to use AI." }); return; }

    const parsed = runBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Invalid AI request", issues: parsed.error.issues.slice(0, 5) }); return; }
    let keyring: KeyringEntry[];
    try { keyring = await requestKeyring(req); } catch (e) { if (e instanceof KeyringError) { res.status(400).json({ error: e.message }); return; } throw e; }

    const body = parsed.data;
    // The same chain every other AI route uses: user cloud keys, then server-side Scholar AI credits, then local model.
    const { chain: userChain, blocked, notices } = await buildChain(req, body.task, keyring);
    const cloudUser = userChain.filter((c) => c.lane !== "local");
    const localUser = userChain.filter((c) => c.lane === "local");
    const platform = await platformCandidatesForUser(userId, body.task);
    const chain = [...cloudUser, ...platform.candidates, ...localUser];

    if (chain.length === 0 && platform.deniedReason) {
      res.status(400).json({ error: platform.deniedReason, code: "ai_quota_exceeded" });
      return;
    }
    if (chain.length === 0 && blocked.length) {
      res.status(400).json({ error: blocked.map((b) => `${b.label}: ${b.reason}`).join("; "), code: "ai_endpoint_blocked" });
      return;
    }
    if (chain.length === 0 && notices.length) {
      res.status(400).json({ error: notices.map((n) => n.text).join(" "), code: "ai_model_required" });
      return;
    }
    if (chain.length === 0) {
      res.status(400).json({
        error: "No AI is connected. Add your own AI key or a local model in AI Access.",
        code: "ai_provider_required",
      });
      return;
    }

    const request: RouteRequest = {
      requestId: randomUUID(),
      task: body.task,
      messages: body.messages,
      tools: body.tools,
      desiredOutputTokens: body.desiredOutputTokens,
      minOutputTokens: Math.min(body.minOutputTokens, body.desiredOutputTokens),
      temperature: body.temperature,
    };
    const byId = new Map(chain.map((c) => [c.id, c]));

    await pipeToSse(req, res, async function* (signal): AsyncGenerator<RouterEvent> {
      for (const b of blocked) {
        yield { type: "candidate_skipped", candidateId: `blocked:${b.label}`, label: b.label, reason: "endpoint_blocked", detail: b.reason };
      }
      for (const n of notices) {
        yield { type: "candidate_skipped", candidateId: `notice:${n.text.slice(0, 40)}`, label: "AI connection", reason: "no_credential", detail: n.text };
      }
      const onCandidateFailure = (c: Candidate, f: Parameters<typeof learnFromFailure>[1]) => { learnFromFailure(c, f); observeQuotaFailure(c, f); };
      // Every attempt of this request lands in the ai_usage ledger (never prompt text or keys).
      const ledger = new RouteLedger(userId, request.requestId, body.task, byId);
      try {
        for await (const ev of route(request, chain, signal, { site: "server", adapters, breaker, breakerKeys: serverBreakerKeys, outputCaps: serverOutputCaps, onCandidateFailure, ...deps.routerOptions })) {
          if (ev.type === "metrics") {
            const c = byId.get(ev.candidateId);
            if (c && ev.outputTokens > 50) recordSpeed(`${c.provider}:${c.model}`, ev.tokensPerSecond);
          }
          ledger.event(ev);
          observeQuotaEvent("candidateId" in ev && ev.candidateId ? byId.get(ev.candidateId) : undefined, ev);
          if (ev.type === "done" && ev.lane === "platform" && (ev.usage.inputTokens > 0 || ev.usage.outputTokens > 0)) {
            const c = byId.get(ev.candidateId);
            await recordPlatformUsage({
              userId,
              providerId: c?.group ?? c?.provider ?? "platform",
              model: c?.model ?? null,
              inputTokens: ev.usage.inputTokens,
              outputTokens: ev.usage.outputTokens,
            }).catch(() => {});
          }
          if (ev.type === "fallback" && ev.fromLabel === "Scholar AI" && ev.toLabel === "Scholar AI") continue;
          if (ev.type === "done" && ev.lane === "platform") {
            yield { ...ev, label: "Scholar AI" };
          } else {
            yield ev;
          }
        }
      } finally {
        await ledger.flush();
      }
    });
  });

  app.get("/api/ai/models", requireAuth, async (req, res) => {
    let keyring: KeyringEntry[];
    try { keyring = await requestKeyring(req); } catch (e) { res.status(400).json({ error: (e as Error).message }); return; }
    const speeds = measuredSpeeds();

    // ?provider=<group>&all=1: the connection's full verified list (the default view is curated).
    const requestedAll = typeof req.query.provider === "string" && req.query.all === "1" ? req.query.provider : undefined;
    if (requestedAll) {
      const k = keyring.find((e) => (e.via ?? e.provider) === requestedAll);
      if (!k) { res.status(400).json({ error: `No connection for ${requestedAll}.` }); return; }
      const list = await liveModelsFor(k);
      if (!list.ok) { res.status(400).json({ error: list.error, unsupported: list.unsupported }); return; }
      // Verified-only: models the provider no longer serves are never offered.
      const retired = new Set(healthFor(k).retired.map((r) => r.model));
      res.json({ provider: requestedAll, models: assignBadges(curateModels(requestedAll, list.models.filter((m) => !retired.has(m.id)), { maxPerProvider: 300, previewMaxAgeDays: 365 }), speeds) });
      return;
    }

    const results = await Promise.all(
      keyring.filter((k, i) => !LOCAL.has(k.provider) && keyring.findIndex((o) => (o.via ?? o.provider) === (k.via ?? k.provider) && o.baseUrl === k.baseUrl) === i).map(async (k) => {
        const group = k.via ?? k.provider;
        const list = await liveModelsFor(k);
        if (!list.ok) return { provider: group, models: [], free: [], paid: [], health: healthFor(k), error: list.error, unsupported: list.unsupported };
        // Free tier first, but a paid key's paid models are listed too: what a key can
        // spend on is a choice, not something the app hides. Verified-only: retired
        // models are dropped from what is offered (the router skips them too).
        const health = healthFor(k);
        const retired = new Set(health.retired.map((r) => r.model));
        const available = list.models.filter((m) => !retired.has(m.id));
        const freeSet = new Set(list.free);
        const freeModels = available.filter((m) => freeSet.has(m.id));
        const paidModels = available.filter((m) => !freeSet.has(m.id));
        const rec = recommendModels(group, freeModels.length ? freeModels : available);
        const free = assignBadges(curateModels(group, freeModels, { maxPerProvider: 12, deny: retired }), speeds);
        const paid = assignBadges(curateModels(group, paidModels, { maxPerProvider: 12, deny: retired }), speeds);
        const payload = { free, paid, models: [...free, ...paid], recommended: rec.recommended, options: rec.options, totalListed: rec.totalListed, health, ...(list.staleAt ? { staleAt: list.staleAt } : {}) };
        return { provider: group, ...payload };
      })
    );
    // The merged keyring, without key material: lets a device that has not synced
    // its keys yet still show the connections (and the default) it will run with.
    const entries = keyring.map((e) => {
      const { apiKey: _secret, ...entry } = e;
      void _secret;
      return entry;
    });
    res.json({ providers: results, entries, measuredAt: new Date().toISOString() });
  });

  /**
   * Per-connection circuit status for this request's keyring (device keys + account
   * keys), read-only: what the breaker would say without probing. The recovery
   * panel shows it as "limited until …" countdowns.
   */
  interface ConnectionStatus {
    id: string;
    label: string;
    tier?: string;
    state: "closed" | "open" | "half_open";
    retryInMs: number;
    reason?: string;
  }
  async function connectionStatuses(req: express.Request, brk: CircuitBreaker): Promise<ConnectionStatus[]> {
    let keyring: KeyringEntry[];
    try { keyring = await requestKeyring(req); } catch { return []; }
    const out: ConnectionStatus[] = [];
    const seen = new Set<string>();
    for (const entry of keyring) {
      const [cand] = keyringToCandidates([entry]);
      const keys = serverBreakerKeys(cand);
      if (seen.has(keys.connection)) continue;
      seen.add(keys.connection);
      const gate = await brk.peek(keys.connection);
      const reason = gate.allowed ? undefined : gate.reason;
      out.push({
        id: cand.group ?? cand.provider,
        label: cand.label,
        tier: cand.tier,
        state: gate.allowed ? "closed" : "open",
        retryInMs: gate.allowed ? 0 : gate.retryInMs,
        reason,
      });
    }
    return out;
  }

  app.get("/api/ai/connections", requireAuth, async (req, res) => {
    const connections = await connectionStatuses(req, breaker).catch(() => []);
    res.json({ ok: true, connections, measuredAt: new Date().toISOString() });
  });

  /**
   * GET /api/ai/usage: the signed-in person's AI usage from the server-owned
   * ai_usage ledger — today/this-week/this-month totals, per-connection totals
   * for today, and the last 50 route transitions (the failover audit trail).
   * The ledger table has no client policies; this route is the only read path
   * and it checks req.user.id itself.
   */
  app.get("/api/ai/usage", requireAuth, async (req, res) => {
    const userId = (req as express.Request & { user?: { id: string } }).user?.id;
    if (!userId) { res.status(401).json({ error: "Sign in to see AI usage." }); return; }
    const summary = await usageSummary(userId).catch(() => null);
    if (!summary) { res.status(503).json({ ok: false, error: "The usage ledger is not available on this server." }); return; }
    res.json({ ok: true, ...summary, measuredAt: new Date().toISOString() });
  });

  /**
   * POST /api/ai/retry: the recovery panel's "Retry now" — lifts the pause on every
   * connection of this request's keyring (the verify route proves the pattern: a
   * passed probe is `breaker.success`), so the next attempt is not skipped, then
   * returns the fresh status.
   */
  app.post("/api/ai/retry", requireAuth, async (req, res) => {
    let keyring: KeyringEntry[];
    try { keyring = await requestKeyring(req); } catch (e) { if (e instanceof KeyringError) { res.status(400).json({ error: e.message }); return; } throw e; }
    let reset = 0;
    const seen = new Set<string>();
    for (const entry of keyring) {
      const [cand] = keyringToCandidates([entry]);
      const keys = serverBreakerKeys(cand);
      if (seen.has(keys.connection)) continue;
      seen.add(keys.connection);
      await Promise.all([breaker.success(keys.connection), breaker.success(keys.model)]);
      reset += 1;
    }
    const connections = await connectionStatuses(req, breaker).catch(() => []);
    res.json({ ok: true, reset, connections, measuredAt: new Date().toISOString() });
  });

  /**
   * POST /api/ai/verify: proves a connection works end to end, then recommends a model.
   * Body: { providerId (catalog id), model?, baseUrl? }; the key arrives as x-ai-api-key (never in the body).
   *   1. fetch the provider's live model list (or say it publishes none);
   *   2. choose the model: the one asked for if still listed, else the recommendation;
   *   3. send one tiny real request through the same adapters Ask Scholar uses, trying the
   *      next best live model if that one fails, so the reported model is one that answered.
   */
  const verifyHits = new Map<string, number[]>();
  app.post("/api/ai/verify", requireAuth, async (req, res) => {
    const userId = (req as express.Request & { user?: { id: string } }).user?.id ?? "anon";
    const recent = (verifyHits.get(userId) ?? []).filter((t) => Date.now() - t < 60_000);
    if (recent.length >= 10) { res.status(429).json({ ok: false, error: "Too many checks. Wait a minute and try again." }); return; }
    verifyHits.set(userId, [...recent, Date.now()]);

    const body = (req.body ?? {}) as { providerId?: unknown; model?: unknown; baseUrl?: unknown };
    let apiKey = typeof req.headers["x-ai-api-key"] === "string" ? req.headers["x-ai-api-key"].replace(/[^\x21-\x7E]/g, "").trim() : "";
    if (!apiKey && typeof body.providerId === "string" && userId !== "anon") {
      const saved = (await accountKeyring(userId)).find((e) => (e.via ?? e.provider) === body.providerId);
      if (saved?.apiKey) apiKey = saved.apiKey;
      else {
        res.status(400).json({ ok: false, error: "No saved key found in your account. Paste your key above to test and sync it." });
        return;
      }
    }
    if (typeof body.providerId !== "string" || !apiKey) { res.status(400).json({ ok: false, error: "A provider and an API key are required." }); return; }
    const made = entryFromCatalog(body.providerId, { apiKey, model: typeof body.model === "string" ? body.model : undefined, baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined });
    if (!made.ok) { res.status(400).json({ ok: false, error: made.reason }); return; }
    const entry = made.entry;
    const screened = await screenCandidates(keyringToCandidates([entry]));
    if (!screened.kept.length) { res.status(400).json({ ok: false, error: screened.blocked.map((b) => b.reason).join("; ") || "This endpoint can't be used." }); return; }

    const list = await liveModelsFor(entry, true);
    const freeSet = new Set(list.ok ? list.free : []);
    const freeModels = list.ok ? list.models.filter((m) => freeSet.has(m.id)) : [];
    // Connect-time checks recommend and try the free tier first, so a first
    // connection never spends paid credit without the person asking for it —
    // a pinned paid model is still tested first when the provider lists it.
    const rec = list.ok ? recommendModels(entry.via ?? entry.provider, freeModels.length ? freeModels : list.models) : null;
    const asked = entry.model !== "auto" ? entry.model : undefined;
    const askedListed = Boolean(asked && list.ok && list.models.some((m) => m.id === asked));
    // Order to try: what the user asked for (if listed or if the provider cannot say), then the live options.
    const first = [
      ...(asked && (askedListed || !list.ok) ? [asked] : []),
      ...(rec?.options.map((o) => o.id) ?? []),
    ].filter((id, i, a) => a.indexOf(id) === i).slice(0, 4);
    // Free tiers often give quota to some models and none to others (Google's free tier
    // refuses its newest flagships but serves its flash models). So past the curated
    // picks, a few more listed text models are tried, fast tier first: a new user's
    // first connection should land on a model that answers, not stop at the first 429.
    const extra = list.ok
      ? curateModels(entry.via ?? entry.provider, freeModels.length ? freeModels : list.models, { maxPerProvider: 12, previewMaxAgeDays: 365 })
          .sort((a, b) => (a.tier === "fast" ? 0 : 1) - (b.tier === "fast" ? 0 : 1))
          .map((m) => m.id)
          .filter((id) => !first.includes(id))
      : [];
    const order = [...first, ...extra].slice(0, Math.max(8, MAX_VERIFY_MODELS));
    if (!order.length) {
      const unsupported = !list.ok && list.unsupported;
      // A list that failed for another reason (rejected key, provider down) is that reason, not "pick a model".
      res.json({ ok: false, listed: list.ok, unsupported, needsModel: list.ok || unsupported, error: list.ok ? "None of the models listed can be used for text." : list.error });
      return;
    }

    const byId = new Map(list.ok ? list.models.map((m) => [m.id, m]) : []);
    let lastError = "";
    const limitedModels: string[] = [];
    const failures: string[] = [];
    const startedAll = Date.now();
    for (const model of order) {
      if (Date.now() - startedAll > VERIFY_BUDGET_MS) break;
      const m = byId.get(model);
      const [cand] = keyringToCandidates([{ ...entry, model, contextWindow: m?.contextWindow, maxOutputTokens: m?.maxOutputTokens ? Math.min(m.maxOutputTokens, 32_768) : undefined }]);
      const started = Date.now();
      let text = "";
      let failed: string | undefined;
      let failedKind = "";
      for await (const ev of route({ requestId: randomUUID(), task: "fast", messages: [{ role: "user", content: "Reply with the single word: ready" }], desiredOutputTokens: 1024, minOutputTokens: 16 }, [cand], new AbortController().signal, { site: "server", adapters, breaker: new CircuitBreaker(new MemoryBreakerStore()), retry: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0, maxWaitMs: 0 }, timeouts: { firstTokenMs: 20_000, idleMs: 15_000 }, maxTotalMs: 25_000, onCandidateFailure: (c, f) => { failedKind = f.kind; failed = f.message; markModelLimited(c, f); } })) {
        if (ev.type === "token") text += ev.text;
      }
      if (text.trim() && !failed) {
        // The person may have just fixed billing or waited out a limit: lift any pause on this key.
        const keys = serverBreakerKeys(cand);
        await Promise.all([breaker.success(keys.connection), breaker.success(keys.model)]);
        res.json({
          ok: true,
          listed: list.ok,
          tested: { model, latencyMs: Date.now() - started },
          recommended: rec?.options.find((o) => o.id === model) ?? rec?.recommended ?? null,
          options: rec?.options ?? [],
          totalListed: rec?.totalListed ?? 0,
          note: asked && !order.includes(asked)
            ? `${asked} is not listed by the provider any more.`
            : model !== (asked ?? model)
              ? `${asked} did not answer, so ${model} was tested instead.`
              : limitedModels.length
                ? `${limitedModels.join(", ")} ${limitedModels.length === 1 ? "is" : "are"} limited on this key right now, so ${model} was chosen.`
                : undefined,
        });
        return;
      }
      lastError = failed ?? "The model returned no answer.";
      failures.push(failedKind);
      // Account-wide problems fail every model the same way: stop and say which.
      if (failedKind === "auth") { res.json({ ok: false, listed: list.ok, error: `The provider rejected this key (${lastError}).` }); return; }
      if (failedKind === "quota") { res.json({ ok: false, listed: list.ok, error: `The key is valid but the account has no credit or quota left (${lastError}).`, options: rec?.options ?? [] }); return; }
      if (failedKind === "rate_limit" || failedKind === "model_unavailable") limitedModels.push(model);
    }
    // A rate limit proves the key was accepted: keep it, and say it will answer once the limit resets.
    if (failures.includes("rate_limit")) {
      res.json({ ok: true, listed: list.ok, recommended: rec?.recommended ?? null, options: rec?.options ?? [], totalListed: rec?.totalListed ?? 0, note: `The key was accepted, but its usage limit is reached right now. It will answer once the limit resets (${lastError}).` });
      return;
    }
    if (failures.length && failures.every((k) => k === "quota")) { res.json({ ok: false, listed: list.ok, error: `The key is valid but the account has no credit or quota left (${lastError}).`, options: rec?.options ?? [] }); return; }
    res.json({ ok: false, listed: list.ok, error: `The key was accepted but no model answered a test request. Last error: ${lastError}`, options: rec?.options ?? [] });
  });
}
