/**
 * Runs the server's existing AI call sites (llm.ts, scholarBrain, route-level
 * calls) through the unified router, so every workspace step, the assistant
 * and Ask Scholar share one chain, one failover policy and one way of telling
 * the user what happened.
 *
 * - Chain per request: the user's keys from `x-ai-keyring` (plus any saved to
 *   their account that the request did not send) → their local model.
 * - A provider failure moves to the next candidate with a visible event; it
 *   never silently hands the request to the browser. The browser hand-off (426)
 *   happens only after every model this server can run has been tried, and only
 *   when what remains is a model on the person's own device.
 * - Every routing event of the request is collected; `aiRouteDecorator`
 *   attaches a summary as `aiRoute` to the JSON response, and streaming
 *   callers forward the events live.
 */
import type { NextFunction, Request, Response } from "express";
import { route } from "@ai-router/router.ts";
import type { CircuitBreaker } from "@ai-router/circuitBreaker.ts";
import { toTaskClass } from "@ai-router/taskClass.ts";
import { MAX_KEYRING_ENTRIES } from "@ai-router/keyringAssemble.ts";
import { ROUTING_HEADER, strictOrderFromHeader } from "@ai-router/taskAffinity.ts";
import { orderTiers, parseTierOrder, TIER_ORDER_HEADER } from "@ai-router/tierCascade.ts";
import { SPEND_GATE_HEADER, SPEND_GATE_NEVER } from "@ai-router/recoveryPrefs.ts";
import { serverBreaker, serverBreakerKeys, serverOutputCaps } from "./breaker.ts";
import type { Candidate, ProviderAdapter, ProviderId, RouteRequest, RouterEvent, TaskClass } from "@ai-router/types.ts";
import { keyringToCandidates, parseKeyring, type KeyringEntry } from "./keyring.ts";
import { expandKeyring, learnFromFailure } from "./liveModels.ts";
import { accountKeyring } from "./accountAi.ts";
import { RouteLedger } from "./usageLedger.ts";
import { observeQuotaEvent, observeQuotaFailure } from "./quotaStore.ts";
import { screenCandidates, serverAdapters } from "./aiEndpointGuard.ts";
import { resolveRouterTarget } from "@ai-router/providerMap";
import { parseKeyId } from "../../../src/config/keySlots.ts";
import { readPlatformProvidersForRouting } from "../aiEngine/platformPool.ts";
import { canUsePlatformTokens, recordPlatformUsage } from "../aiEngine/creditMeter.ts";
import { handOffPayload } from "./handoff.ts";
import { BrowserAiRequiredError, LocalModelUnreachableError, NoClientAiProviderError, type BrowserAiPayload } from "./aiRouteErrors.ts";

/** Maps the task names used across the server to the router's task classes. */
export const toRouterTask = toTaskClass;

/** What a JSON response tells the UI about how its AI step was answered. */
export interface AiRouteSummary {
  answeredBy?: { label: string; lane: Candidate["lane"] };
  notices: Array<{ kind: "fallback" | "retry" | "skipped" | "limit"; text: string }>;
  usage?: { inputTokens: number; outputTokens: number };
}

export class RouterExhaustedError extends Error {
  constructor(message: string, public code: "exhausted" | "context_overflow" | "non_retryable") { super(message); this.name = "RouterExhaustedError"; }
}
export class RouterHandoffError extends Error {
  /** `cloudFailure` says why no cloud connection answered first; empty when the local model simply is the only one. */
  constructor(public label: string, public cloudFailure: string = "") { super(`Continue on the user's device with ${label}`); this.name = "RouterHandoffError"; }
}
export class NoAiConnectedError extends Error {
  constructor() { super("No AI is connected. Add your own AI key or a local model in AI Access."); this.name = "NoAiConnectedError"; }
}

interface BridgeDeps { adapters: Partial<Record<ProviderId, ProviderAdapter>>; breaker: CircuitBreaker }
let deps: BridgeDeps = { adapters: serverAdapters(), breaker: serverBreaker };
export function configureRouterBridge(next: Partial<BridgeDeps>): void { deps = { ...deps, ...next }; }

/**
 * Why the cloud connections of this request did not answer: the last failure the router hit, plus every
 * connection it skipped. Empty when there was no cloud connection to try.
 */
export function cloudFailureReason(req: { headers?: Request["headers"] }, handoffReason = ""): string {
  const skipped = ((req as Scoped).aiRoute?.notices ?? []).filter((n) => n.kind === "skipped").map((n) => n.text);
  const failed = / failed: /.test(handoffReason) ? [handoffReason] : [];
  // Each reason is a sentence of its own, whether or not the notice ended with a full stop.
  return [...new Set([...failed, ...skipped])].map((t) => t.replace(/\s+/g, " ").trim().replace(/([^.!?])$/, "$1.")).join(" ");
}

/** The error for a server step that cannot hand over to the browser: the cloud failure when there was one. */
export function serverCannotUseLocal(cloudFailure: string): Error {
  return cloudFailure
    ? new RouterExhaustedError(`Your cloud AI could not answer. ${cloudFailure} The next model in your chain runs on your computer, which Ask Scholar's server cannot reach. Check your cloud key in AI Access and try again.`, "exhausted")
    : new LocalModelUnreachableError();
}

/** The AI connections this request sent: the `x-ai-keyring` header, in the user's order. */
export function keyringFromRequest(req: { headers?: Request["headers"] }): KeyringEntry[] {
  return parseKeyring(req.headers?.["x-ai-keyring"]);
}

type Scoped = Request & { user?: { id: string }; aiRoute?: AiRouteSummary };

/**
 * Every connection this request can use: the ones this device sent (headers),
 * then the person's account connections they do not already cover. A device
 * that has not synced its keys yet therefore still works on its first request.
 */
export async function requestKeyring(req: Scoped): Promise<KeyringEntry[]> {
  const sent = keyringFromRequest(req);
  const fromAccount = await accountKeyring(req.user?.id);
  const have = new Set(sent.map((e) => e.via ?? e.provider));
  return [...sent, ...fromAccount.filter((e) => !have.has(e.via ?? e.provider))].slice(0, MAX_KEYRING_ENTRIES);
}

function summarise(target: AiRouteSummary, ev: RouterEvent) {
  if (ev.type === "fallback") {
    // Hide internal switches between server-side Scholar AI pool providers from end users.
    if (ev.fromLabel === "Scholar AI" && ev.toLabel === "Scholar AI") return;
    target.notices.push({ kind: "fallback", text: `Switched from ${ev.fromLabel} to ${ev.toLabel}: ${ev.message}${ev.httpStatus ? ` (HTTP ${ev.httpStatus})` : ""}` });
  }
  if (ev.type === "retry") target.notices.push({ kind: "retry", text: `Retried after ${Math.round(ev.waitMs / 100) / 10}s: ${ev.message}` });
  if (ev.type === "candidate_skipped") {
    if (ev.label === "Scholar AI") return;
    target.notices.push({ kind: "skipped", text: `Skipped ${ev.label}: ${ev.detail}` });
  }
  // Only surface context-limit notices when input genuinely crowds the window (>= 80%), never on normal 4% usage.
  if (ev.type === "limit_warning" && ev.usedRatio >= 0.8) {
    target.notices.push({ kind: "limit", text: `Input used ${Math.round(ev.usedRatio * 100)}% of the model's context; the answer was limited to ${ev.outputClampedTo} tokens` });
  }
  if (ev.type === "done") {
    target.answeredBy = { label: ev.lane === "platform" ? "Scholar AI" : ev.label, lane: ev.lane };
    target.usage = { inputTokens: (target.usage?.inputTokens ?? 0) + ev.usage.inputTokens, outputTokens: (target.usage?.outputTokens ?? 0) + ev.usage.outputTokens };
  }
}

export interface RoutedCall {
  task: TaskClass;
  systemPrompt?: string;
  userPrompt: string;
  maxOutputTokens?: number;
  /** Cap total wall-clock time spent across the candidate chain (ms). */
  maxTotalMs?: number;
  /** Ask the model to continue when cut off at its output limit. Default: yes when no `maxOutputTokens` was given. */
  continueOnLength?: boolean;
  temperature?: number;
  /** Forward live events (streaming endpoints). */
  onEvent?: (ev: RouterEvent) => void;
  signal?: AbortSignal;
  /**
   * What to do when the next model is one only the user's browser can reach: hand the prompt to the browser
   * (426, the default while the response is still open) or fail with an actionable message (`false`).
   */
  /** "always": the caller answers the hand-off itself (an open stream, or no response object to check). */
  handOff?: boolean | "always";
}

/**
 * The one chain builder: each connection becomes its live model plus up to two live alternates (a retired or
 * missing model is replaced here), blocked endpoints are dropped, and the task decides the order.
 */
export async function buildChain(req: { headers?: Request["headers"] }, task: TaskClass, entries: KeyringEntry[]) {
  const { entries: expanded, notices } = await expandKeyring(entries, task);
  const { kept, blocked } = await screenCandidates(keyringToCandidates(expanded));
  const chain = orderTiers(kept, task, {
    strict: strictOrderFromHeader(req.headers?.[ROUTING_HEADER]),
    tierOrder: parseTierOrder(req.headers?.[TIER_ORDER_HEADER]),
    allowPaid: req.headers?.[SPEND_GATE_HEADER] !== SPEND_GATE_NEVER,
  });
  return { chain, blocked, notices };
}

export async function platformCandidatesForUser(
  userId: string | undefined,
  task: TaskClass
): Promise<{ candidates: Candidate[]; deniedReason?: string }> {
  if (!userId) return { candidates: [] };
  const providers = await readPlatformProvidersForRouting().catch(() => []);
  if (providers.length === 0) return { candidates: [] };

  const gate = await canUsePlatformTokens(userId).catch(() => null);
  if (!gate) return { candidates: [] };
  if (!gate.allowed) return { candidates: [], deniedReason: gate.reason };

  const entries: KeyringEntry[] = [];
  for (const p of providers) {
    const { providerId: baseId, slot } = parseKeyId(p.providerId);
    const resolved = resolveRouterTarget(baseId);
    if (!resolved.ok) continue;
    const chosen = p.allowedModels.length > 0 ? p.allowedModels : ["auto"];
    for (const model of chosen) {
      entries.push({
        provider: resolved.target.provider,
        via: resolved.target.via,
        baseUrl: resolved.target.baseUrl,
        apiKey: p.apiKey,
        model,
        slot,
        tier: "free",
        label: "Scholar AI",
      });
    }
  }
  if (entries.length === 0) return { candidates: [] };

  const { entries: expanded } = await expandKeyring(entries, task);
  const { kept } = await screenCandidates(keyringToCandidates(expanded));
  return {
    candidates: kept.map((c) => ({
      ...c,
      id: `platform:${c.id}`,
      lane: "platform" as const,
      label: "Scholar AI",
    })),
  };
}

/**
 * The chain for this request and task, laid out over the person's tier order
 * (`x-ai-tier-order`, default free → paid → local), each tier's members in
 * their own order. Throws NoAiConnectedError when it is empty.
 */
export async function chainFor(req: Scoped, task: TaskClass): Promise<Candidate[]> {
  const { chain: userChain, blocked, notices } = await buildChain(req, task, await requestKeyring(req));
  for (const n of notices) (req.aiRoute ??= { notices: [] }).notices.push(n);
  for (const b of blocked) (req.aiRoute ??= { notices: [] }).notices.push({ kind: "skipped", text: `Skipped ${b.label}: ${b.reason}` });

  const cloudUser = userChain.filter((c) => c.lane !== "local");
  const localUser = userChain.filter((c) => c.lane === "local");
  const platform = await platformCandidatesForUser(req.user?.id, task);
  const chain = [...cloudUser, ...platform.candidates, ...localUser];

  if (!chain.length && platform.deniedReason) {
    throw new RouterExhaustedError(platform.deniedReason, "non_retryable");
  }
  if (!chain.length && blocked.length) {
    throw new RouterExhaustedError(blocked.map((b) => `${b.label}: ${b.reason}`).join("; "), "non_retryable");
  }
  if (!chain.length && notices.length) {
    throw new RouterExhaustedError(notices.map((n) => n.text).join(" "), "non_retryable");
  }
  if (!chain.length) throw new NoAiConnectedError();
  return chain;
}

/**
 * Output allowance when the caller states none. Providers bill what is generated, not what is allowed,
 * so a roomy limit costs nothing for a short answer, while a too-small one cuts a long draft (or a
 * reasoning model's thinking) off. Quick tasks get a small limit so a runaway answer stays cheap.
 */
export const DEFAULT_OUTPUT_BY_TASK: Record<TaskClass, number> = {
  fast: 4_096, coding: 32_768, drafting: 32_768, reasoning: 32_768, "long-context": 32_768,
};
const MAX_CONTINUATIONS = 2;
const CONTINUE_PROMPT = "Your last answer was cut off at the length limit. Continue exactly where it stopped: no preamble, no repetition of what you already wrote.";

/**
 * Runs one prompt through the router and returns the text. When the answer is cut off at the model's
 * output limit (and the caller did not ask for a short one), the model is asked to continue, up to twice,
 * so a long section or report arrives whole instead of ending mid-sentence.
 */
export async function routedText(req: Request, call: RoutedCall): Promise<string> {
  return (await routedResult(req, call)).text;
}

export interface RoutedResult {
  text: string;
  label: string;
  lane: Candidate["lane"];
  provider: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

/** Like `routedText`, and also says which connection answered. */
export async function routedResult(req: Request, call: RoutedCall): Promise<RoutedResult> {
  const scoped = req as Scoped;
  scoped.aiRoute ??= { notices: [] };
  const task: TaskClass = call.task;
  const chain = await chainFor(scoped, task);
  const userContent = call.userPrompt;
  const desired = call.maxOutputTokens ?? DEFAULT_OUTPUT_BY_TASK[task];
  const mayContinue = call.continueOnLength ?? call.maxOutputTokens === undefined;
  const byId = new Map(chain.map((c) => [c.id, c]));
  const base: RouteRequest["messages"] = [...(call.systemPrompt ? [{ role: "system" as const, content: call.systemPrompt }] : []), { role: "user" as const, content: userContent }];
  // Every attempt of this call lands in the ai_usage ledger (never prompt text or keys).
  const ledger = new RouteLedger(scoped.user?.id, crypto.randomUUID(), task, byId);

  let answered: Pick<RoutedResult, "label" | "lane" | "provider" | "model"> = { label: "router", lane: "byok", provider: "", model: "" };
  const usage = { inputTokens: 0, outputTokens: 0 };
  const once = async (messages: RouteRequest["messages"]): Promise<{ text: string; finishReason: string }> => {
    const request: RouteRequest = {
      requestId: crypto.randomUUID(),
      task,
      messages,
      desiredOutputTokens: desired,
      minOutputTokens: Math.min(512, desired),
      temperature: call.temperature,
    };
    let text = "";
    for await (const ev of route(request, chain, call.signal ?? new AbortController().signal, { site: "server", adapters: deps.adapters, breaker: deps.breaker, breakerKeys: serverBreakerKeys, outputCaps: serverOutputCaps, ...(call.maxTotalMs !== undefined ? { maxTotalMs: call.maxTotalMs } : {}), onCandidateFailure: (c, f) => { learnFromFailure(c, f); observeQuotaFailure(c, f); } })) {
      summarise(scoped.aiRoute!, ev);
      ledger.event(ev);
      observeQuotaEvent("candidateId" in ev && ev.candidateId ? byId.get(ev.candidateId) : undefined, ev);
      const isInternalPlatformSwitch = ev.type === "fallback" && ev.fromLabel === "Scholar AI" && ev.toLabel === "Scholar AI";
      if (!isInternalPlatformSwitch) call.onEvent?.(ev);
      if (ev.type === "token") text += ev.text;
      if ((ev.type === "fallback" || ev.type === "handoff") && ev.partialOutputDiscarded) text = "";
      if (ev.type === "done") {
        const c = byId.get(ev.candidateId);
        answered = { label: ev.lane === "platform" ? "Scholar AI" : ev.label, lane: ev.lane, provider: c?.group ?? c?.provider ?? "", model: c?.model ?? "" };
        usage.inputTokens += ev.usage.inputTokens;
        usage.outputTokens += ev.usage.outputTokens;
        // The router already treats an empty stream as a failure; this is the last line of defence.
        if (!text.trim()) throw new RouterExhaustedError("The AI returned an empty answer.", "exhausted");
        return { text, finishReason: ev.finishReason };
      }
      if (ev.type === "handoff") throw new RouterHandoffError(ev.label, cloudFailureReason(req, ev.reason));
      if (ev.type === "error") throw new RouterExhaustedError(ev.message, ev.code);
      if (ev.type === "cancelled") throw new RouterExhaustedError("Cancelled", "non_retryable");
    }
    throw new RouterExhaustedError("The AI stream ended without an answer.", "exhausted");
  };

  try {
    let { text, finishReason } = await once(base);
    for (let i = 0; mayContinue && i < MAX_CONTINUATIONS && finishReason === "length"; i++) {
      const next = await once([...base, { role: "assistant", content: text }, { role: "user", content: CONTINUE_PROMPT }]).catch(() => undefined);
      if (!next) break; // keep what was written rather than lose it
      const needsSpace = text.length > 0 && next.text.length > 0 && /\S$/.test(text) && /^[A-Za-z0-9]/.test(next.text);
      text += (needsSpace ? " " : "") + next.text;
      finishReason = next.finishReason;
    }
    if (mayContinue && finishReason === "length") scoped.aiRoute.notices.push({ kind: "limit", text: "The answer reached the model's length limit and may be incomplete." });
    if (answered.lane === "platform" && scoped.user?.id && (usage.inputTokens > 0 || usage.outputTokens > 0)) {
      await recordPlatformUsage({
        userId: scoped.user.id,
        providerId: answered.provider,
        model: answered.model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
      }).catch(() => {});
    }
    return { text, ...answered, usage };
  } finally {
    await ledger.flush();
  }
}

/** Adds `aiRoute` to JSON responses of AI routes that ran through the router. */
export function aiRouteDecorator(req: Request, res: Response, next: NextFunction): void {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const summary = (req as Scoped).aiRoute;
    if (summary && (summary.answeredBy || summary.notices.length) && body && typeof body === "object" && !Array.isArray(body) && !("aiRoute" in body)) {
      return json({ ...(body as Record<string, unknown>), aiRoute: summary });
    }
    return json(body);
  };
  next();
}

/**
 * What the router needs to hand a prompt to the user's browser and take its answer back (`browserHandoff.ts`).
 * Passing it is how a caller opts into the hand-off.
 */
export interface HandOffSupport {
  /** The browser's verified answer to exactly this prompt, when the request carries one (`browserResults` or `llmResult`). */
  answerFor(req: Request, systemPrompt: string, userPrompt: string): string | undefined;
  /** The prompt and signed challenge the browser needs (`handOffPayload`). */
  payloadFor(req: Request, call: { systemPrompt: string; userPrompt: string; taskType: string }): BrowserAiPayload;
}

/**
 * `routedText` for routes that run on the server, with the same local-model fallback as every other AI call
 * when the caller passes `handOff` support:
 *
 * - the request already carries the browser's answer to this exact prompt: that answer is the result;
 * - the next model is on the user's computer and this response is still open (a JSON route): the prompt is handed
 *   to the browser (`BrowserAiRequiredError`, answered 426 by `sendAiFailure`), which runs it on the local model
 *   and re-sends the request with the result in `browserResults`;
 * - it cannot be handed over (a stream already open, a background job with no response, an image prompt a text
 *   model cannot read, `call.handOff === false`, no support passed): `LocalModelUnreachableError`, whose message
 *   tells the user what to do.
 *
 * Other errors come back as the classes `sendAiFailure` already answers (400 ai_provider_required,
 * 400 ai_local_model_unreachable, 426, 503 ai_unavailable).
 */
export async function routedCompletion(req: Request, call: RoutedCall, handOff?: HandOffSupport): Promise<string> {
  const systemPrompt = call.systemPrompt ?? "";
  const answered = handOff?.answerFor(req, systemPrompt, call.userPrompt);
  if (answered !== undefined) return answered;
  try {
    return await routedText(req, call);
  } catch (err) {
    if (err instanceof NoAiConnectedError) throw new NoClientAiProviderError();
    if (err instanceof RouterHandoffError) {
      const res = req.res;
      const open = call.handOff === "always" || (Boolean(res) && !res!.headersSent);
      const canHandOff = Boolean(handOff) && call.handOff !== false && open;
      if (!canHandOff) throw serverCannotUseLocal(err.cloudFailure);
      throw new BrowserAiRequiredError(handOff!.payloadFor(req, { systemPrompt, userPrompt: call.userPrompt, taskType: call.task }));
    }
    throw err;
  }
}

/**
 * Where this request's AI would run, without calling it: "server" (a cloud key), "browser" (the first choice is the user's local model) or
 * "none". Lets a route hand off before doing expensive retrieval.
 */
/**
 * Where this step's AI would run, for a route that must say so before starting long work.
 *
 * A model this server can reach *anywhere* in the chain answers it (`"server"`): the router
 * tries every model this machine can run before it hands the prompt to a browser, so a
 * device-local model sitting first no longer hides the cloud connections behind it.
 */
export async function aiAvailability(req: Request, task: TaskClass): Promise<"server" | "browser" | "none"> {
  try {
    const chain = await chainFor(req as Scoped, task);
    if (chain.some((c) => c.runsIn === "server")) return "server";
    return chain.some((c) => c.runsIn === "browser") ? "browser" : "none";
  } catch (err) {
    if (err instanceof NoAiConnectedError) return "none";
    throw err;
  }
}

/**
 * Decide, before an event stream opens, whether this request must be handed to the browser (no server-reachable
 * model, or the user's local model is first). Sends the 426 and returns true; false when the server can answer or
 * the request already carries a browser result, so the caller can flush SSE headers before the model call starts.
 */
export async function handOffBeforeStream(req: Request, res: Response, systemPrompt: string, userPrompt: string, task: TaskClass): Promise<boolean> {
  if ((req.body as { llmResult?: unknown } | undefined)?.llmResult) return false;
  try {
    const chain = await chainFor(req as Scoped, task);
    // Hand off only when nothing this server can run is left in the chain (the router
    // itself tries those first, and reports a hand-off mid-stream if they all fail).
    if (chain.some((c) => c.runsIn === "server")) return false;
  } catch (err) {
    if (!(err instanceof NoAiConnectedError)) throw err;
  }
  if (!res.headersSent) res.status(426).json(handOffPayload(req, { systemPrompt, userPrompt, taskType: task }));
  return true;
}

/** Router events as a named-event log for a streaming step: tokens as `chunk`, routing changes as `log` and `route`. */
export function routerEventLog(send: (event: string, data: unknown) => void) {
  return (ev: RouterEvent) => {
    if (ev.type === "token") { send("chunk", { token: ev.text }); return; }
    if (ev.type === "fallback") {
      if (ev.fromLabel === "Scholar AI" && ev.toLabel === "Scholar AI") return;
      send("log", { message: `⚠ Switched from ${ev.fromLabel} to ${ev.toLabel}: ${ev.message}` });
    }
    if (ev.type === "retry") send("log", { message: `↻ ${ev.message}. Retrying in ${Math.ceil(ev.waitMs / 1000)}s` });
    if (ev.type === "candidate_skipped") {
      if (ev.label === "Scholar AI") return;
      send("log", { message: `Skipped ${ev.label}: ${ev.detail}` });
    }
    if (ev.type === "attempt_start") send("log", { message: `> ${ev.label}` });
    send("route", ev);
  };
}

/** The label of the model that answered this request, for response metadata. */
export const answeredByLabel = (req: Request): string => (req as Scoped).aiRoute?.answeredBy?.label ?? "router";
