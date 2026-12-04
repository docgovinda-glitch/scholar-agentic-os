/**
 * The `x-ai-keyring` header and the router candidates built from it: the one definition every AI route and the
 * router bridge share.
 */
import { z } from "zod";
import { getCloudProvider } from "../../../src/config/providerCatalog.ts";
import { getLocalRunner } from "../../../src/config/localRunnerCatalog.ts";
import { MAX_KEYRING_ENTRIES } from "../../../src/platform/router/keyringAssemble.ts";
import { isRemoteHttpsEndpoint } from "../../../src/platform/router/baseUrl.ts";
import type { Candidate, ProviderId } from "../../../src/platform/router/types.ts";
import { serverCanReachLocalModels } from "./serverLocalAccess.ts";

const PROVIDERS = ["openai", "anthropic", "google", "groq", "deepseek", "mistral", "ollama", "lmstudio", "webllm", "custom"] as const;
export const LOCAL = new Set<ProviderId>(["ollama", "lmstudio", "webllm"]);

const keyringEntry = z.object({
  provider: z.enum(PROVIDERS),
  /** The catalog provider this connection is (e.g. "openrouter"); `provider` is only its wire protocol. */
  via: z.string().regex(/^[a-z0-9_-]{1,40}$/).optional(),
  /** A model id, or "auto" to use the best model the provider lists live. */
  model: z.string().min(1).max(200),
  apiKey: z.string().min(1).max(4096).optional(),
  baseUrl: z.string().url().max(500).optional(),
  contextWindow: z.number().int().positive().max(10_000_000).optional(),
  maxOutputTokens: z.number().int().positive().max(1_000_000).optional(),
  label: z.string().max(120).optional(),
  /** Which of the provider's keys this is (1 = main), so a backup key has its own id and circuit. */
  slot: z.number().int().min(1).max(9).optional(),
  /** Which tier of the person's cascade this key spends from (declared in AI Access). */
  tier: z.enum(["free", "paid", "local"]).optional(),
});
export type KeyringEntry = z.infer<typeof keyringEntry>;

export function parseKeyring(header: unknown): KeyringEntry[] {
  if (typeof header !== "string" || !header) return [];
  try {
    const json = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    return z.array(keyringEntry).max(MAX_KEYRING_ENTRIES).parse(json);
  } catch {
    throw new KeyringError();
  }
}
export class KeyringError extends Error {
  constructor() { super("The AI key header could not be read. Re-save your AI settings."); }
}

// Conservative defaults when the client did not send the model's limits.
const DEFAULT_CONTEXT = 32_000;
/** For a model whose real limit is unknown: accepted by nearly every current model, and room for a reasoning model to think and still answer. */
const DEFAULT_MAX_OUT = 8_192;

const isLocalEntry = (e: KeyringEntry) => LOCAL.has(e.provider);

/**
 * A local runner runs where it is reachable: on this server in development or a
 * self-hosted install (ALLOW_SERVER_LOCAL_AI), on this server when its address is
 * a public https tunnel (screened by `aiEndpointGuard` like any custom endpoint),
 * otherwise in the browser.
 */
function localRunsOnServer(e: KeyringEntry): boolean {
  if (!isLocalEntry(e) || e.provider === "webllm") return false;
  return serverCanReachLocalModels() || isRemoteHttpsEndpoint(e.baseUrl);
}

export function keyringToCandidates(entries: KeyringEntry[]): Candidate[] {
  return entries.map((e) => {
    const local = isLocalEntry(e);
    const runner = local && e.via ? getLocalRunner(e.via) : undefined;
    return {
      id: `${local ? "local" : "byok"}:${e.via ?? e.provider}:${e.model}${e.slot && e.slot > 1 ? `#${e.slot}` : ""}`,
      lane: local ? "local" : "byok",
      provider: e.provider,
      // A backup key is its own group: when one key runs out, the next key of the same provider still gets its turn.
      group: `${e.via ?? e.provider}${e.slot && e.slot > 1 ? `#${e.slot}` : ""}`,
      model: e.model,
      tier: e.tier,
      label: e.label ?? `${e.model}${local ? (isRemoteHttpsEndpoint(e.baseUrl) ? ` · ${runner?.name ?? "your runner"} (remote)` : " on your device") : e.via ? ` · ${getCloudProvider(e.via)?.name ?? e.via} key` : " · your key"}`,
      contextWindow: e.contextWindow ?? DEFAULT_CONTEXT,
      maxOutputTokens: e.maxOutputTokens ?? DEFAULT_MAX_OUT,
      runsIn: local && !localRunsOnServer(e) ? "browser" : "server",
      credential: local ? (e.baseUrl ? { baseUrl: e.baseUrl } : undefined) : { apiKey: e.apiKey, baseUrl: e.baseUrl },
    } satisfies Candidate;
  });
}
