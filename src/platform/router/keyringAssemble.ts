/**
 * Turns a person's AI settings (default provider + per-provider preferences)
 * and their keys into the keyring the router uses. Pure, so the browser (keys
 * from this device) and the server (keys from the person's encrypted account
 * vault) build the same keyring from the same inputs: that is what makes AI
 * Access work identically on every device after sign-in.
 *
 * Privacy settings are applied here too (`privacyPolicy.ts`), so a connection the person has excluded is never
 * sent to the server by any device.
 *
 * No model name appears here: a provider with a key but no saved model is
 * included as "auto" and the server picks from the provider's live list.
 */
import { keyIdsFor, parseKeyId } from "../../config/keySlots";
import { localRunnerTarget, LOCAL_RUNNER_IDS } from "./localRunners";
import { cloudAllowed } from "./privacyPolicy";
import { resolveRouterTarget } from "./providerMap";
import { keyTierFor, type AiTier } from "./tierCascade";
import type { ProviderId } from "./types";

export interface KeyringEntry {
  provider: ProviderId;
  /** The catalog provider this is (e.g. "openrouter"); `provider` is only its wire protocol. */
  via?: string;
  /** A model id, or "auto": the server then uses the best model the provider lists live. */
  model: string;
  apiKey?: string;
  baseUrl?: string;
  label?: string;
  /** Which of the provider's keys this is (1 = main). A backup key has its own circuit, so one spent key never skips the next. */
  slot?: number;
  /** Which tier this key spends from: the cascade's order is over tiers. */
  tier?: AiTier;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface AssembleSettings { provider: string; preferences?: Record<string, string> }

/**
 * The server accepts at most this many connections per request: room for a dozen
 * free-tier providers with their backup keys (`MAX_KEYS_PER_PROVIDER`) and every
 * local runner. The `x-ai-keyring` header stays well under the server's 32 KB
 * header limit at this size (about 350 bytes per entry before base64).
 */
export const MAX_KEYRING_ENTRIES = 24;

export function cleanModelChoice(rawModel: string): string {
  const stripped = rawModel
    .split(/\s*(?:—|–|—|–|·)\s*/)[0]
    .replace(/\s*\((?:Live Discovered|deprecated|preview|unverified)\)\s*$/i, "")
    .replace(/[^\x20-\x7E]/g, "")
    .trim();
  return stripped || rawModel.replace(/[^\x20-\x7E]/g, "").trim();
}

export const cleanApiKey = (raw: string | null | undefined): string | null => {
  const key = raw ? raw.replace(/^\s*bearer\s+/i, "").replace(/[^\x21-\x7E]/g, "").trim() : "";
  return key || null;
};

/**
 * `keyOf` returns the key for a catalog provider id (or null). Order: the
 * default provider first, then the other providers that have a key, then
 * enabled local runners (the offline fallback).
 */
export function assembleKeyring(settings: AssembleSettings, providersWithKey: string[], keyOf: (id: string) => string | null | undefined): KeyringEntry[] {
  const prefs = settings.preferences ?? {};
  const pick = (id: string) => {
    const rawModel = prefs[`${id}Model`];
    if (!rawModel) return null;
    const model = cleanModelChoice(rawModel);
    if (!model) return null;
    const ctx = Number(prefs[`${id}ContextWindow`]);
    const out = Number(prefs[`${id}MaxOutput`]);
    return { model, contextWindow: Number.isFinite(ctx) && ctx > 0 ? ctx : undefined, maxOutputTokens: Number.isFinite(out) && out > 0 ? out : undefined };
  };
  const endpointOf = (id: string) => {
    const endpoint = prefs[`${id}Endpoint`] || prefs[`${id}BaseUrl`];
    return endpoint ? endpoint.replace(/[^\x20-\x7E]/g, "").trim() : "";
  };

  // Backup keys ("openai#2") ride along with their provider; they are not providers of their own.
  const order = [settings.provider, ...providersWithKey.filter((p) => p !== settings.provider && parseKeyId(p).slot === 1)];
  const entries: KeyringEntry[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    if (!id || LOCAL_RUNNER_IDS.includes(id)) continue;
    if (!cloudAllowed(id, prefs)) continue; // "Local AI only" and Confidential mode (privacyPolicy.ts)
    const target = resolveRouterTarget(id, endpointOf(id));
    if (!target.ok || seen.has(target.target.via)) continue; // e.g. Cloudflare without its address
    const choice = pick(id);
    let added = false;
    // The main key first, then any backup keys: a key that runs out hands over to the next.
    for (const [index, keyId] of keyIdsFor(id).entries()) {
      const key = cleanApiKey(keyOf(keyId));
      if (!key) continue;
      added = true;
      entries.push({
        provider: target.target.provider,
        via: target.target.via,
        apiKey: key,
        model: choice?.model ?? "auto",
        tier: keyTierFor(keyId, prefs),
        ...(choice?.contextWindow ? { contextWindow: choice.contextWindow } : {}),
        ...(choice?.maxOutputTokens ? { maxOutputTokens: choice.maxOutputTokens } : {}),
        ...(target.target.baseUrl ? { baseUrl: target.target.baseUrl } : {}),
        ...(index > 0 ? { slot: index + 1, label: `${choice?.model && choice.model !== "auto" ? choice.model : target.target.name} · backup key ${index + 1}` } : {}),
      });
    }
    if (added) seen.add(target.target.via);
  }
  // Every catalog runner (Ollama, LM Studio, Jan, vLLM, ...) rides along as the offline fallback.
  const local: KeyringEntry[] = [];
  for (const id of LOCAL_RUNNER_IDS) {
    const choice = pick(id);
    if (!choice) continue;
    if (id !== settings.provider && !prefs[`${id}Enabled`]) continue;
    const target = localRunnerTarget(id, endpointOf(id));
    if (!target) continue;
    local.push({
      provider: target.provider,
      via: target.via,
      model: choice.model,
      baseUrl: target.baseUrl,
      tier: "local",
      ...(choice.contextWindow ? { contextWindow: choice.contextWindow } : {}),
      ...(choice.maxOutputTokens ? { maxOutputTokens: choice.maxOutputTokens } : {}),
    });
  }
  // A long cloud list gives way before the local fallbacks do: they are what keeps work going when every cloud key is spent.
  return [...entries.slice(0, Math.max(0, MAX_KEYRING_ENTRIES - local.length)), ...local].slice(0, MAX_KEYRING_ENTRIES);
}
