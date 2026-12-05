/**
 * Model choice, shared by every workspace.
 *
 * The list of models comes from each connected provider's own API
 * (GET /api/ai/models, curated by src/platform/router/modelCuration.ts), so no
 * model name is written here. Recommendations are rules over what the provider
 * reports (tier, context window), never a list of names. Choosing a model is one
 * account-wide setting: the choice is made in AI Access, on the provider's own model
 * control, and every workspace reads it from there.
 */
import type { CuratedModel } from "../../platform/router/modelCuration";
import { authedFetch, json } from "../api/client";
import { resolveRouterTarget } from "../../platform/router/providerMap";
import { buildKeyring, encodeKeyring, type KeyringEntry } from "./keyring";

export type WorkspaceId = "ask-scholar" | "coursework" | "journal" | "presentation";

export interface ProviderModels {
  provider: string;
  /** Combined curated list (free section first, then paid) — kept for callers that do not split. */
  models: CuratedModel[];
  /** The key's free-tier models. */
  free?: CuratedModel[];
  /** Models the key can spend paid credit on. */
  paid?: CuratedModel[];
  /** Text models the provider listed, before curation. */
  totalListed?: number;
  error?: string;
}

/** What each workspace asks of a model, in terms of the provider-reported tiers. */
const WORKSPACE_NEEDS: Record<WorkspaceId, { tiers: Array<CuratedModel["tier"]>; why: string }> = {
  "ask-scholar": { tiers: ["balanced", "fast"], why: "quick, grounded answers in conversation" },
  coursework: { tiers: ["balanced", "flagship"], why: "structured essays with consistent citations" },
  journal: { tiers: ["flagship", "balanced"], why: "long, rigorous manuscript sections" },
  presentation: { tiers: ["fast", "balanced"], why: "short slide copy generated quickly" },
};

/** What each workspace is called where a choice is made, in AI Access and in its link. */
export const WORKSPACE_LABEL: Record<WorkspaceId, string> = {
  "ask-scholar": "Ask Scholar",
  coursework: "Coursework",
  journal: "Journal",
  presentation: "Presentation",
};

/** Ranks models for a workspace: the preferred tier first, then larger context. Pure. */
export function recommendFor(workspace: WorkspaceId, models: CuratedModel[]): { recommended: CuratedModel | undefined; why: string; ranked: CuratedModel[] } {
  const { tiers, why } = WORKSPACE_NEEDS[workspace];
  const rank = (m: CuratedModel) => {
    const t = tiers.indexOf(m.tier);
    return t === -1 ? tiers.length : t;
  };
  const ranked = [...models].sort((a, b) => rank(a) - rank(b) || (b.contextWindow ?? 0) - (a.contextWindow ?? 0));
  const best = ranked[0];
  return { recommended: best && rank(best) < tiers.length ? best : undefined, why, ranked };
}

let cache: { at: number; providers: ProviderModels[]; entries: KeyringEntry[] } | null = null;
const CACHE_MS = 10 * 60_000;

/** Live models for every connection this request will run with (device keys first, then account keys). `force` bypasses the 10-minute cache. */
export async function fetchLiveModels(force = false): Promise<ProviderModels[]> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.providers;
  const res = await authedFetch("/api/ai/models");
  const body = await json<{ providers: ProviderModels[]; entries?: KeyringEntry[] }>(res);
  cache = { at: Date.now(), providers: body.providers, entries: body.entries ?? [] };
  return body.providers;
}

/**
 * The connection that answers first today (the keyring's first entry). Falls back
 * to the server's merged view when this device has no keys of its own yet, so a
 * workspace never says "No AI connected" while account keys answer requests.
 */
export async function activeConnection(): Promise<KeyringEntry | undefined> {
  const ring = await buildKeyring();
  if (ring.length) return ring[0];
  if (!cache) await fetchLiveModels().catch(() => undefined);
  return cache?.entries[0];
}

/** A connection's full verified model list, for the switcher's "Show all" (beyond the curated picks). */
export async function fetchAllModelsFor(provider: string): Promise<CuratedModel[]> {
  const res = await authedFetch(`/api/ai/models?provider=${encodeURIComponent(provider)}&all=1`);
  const body = await json<{ models: CuratedModel[]; error?: string }>(res);
  if (body.error) throw new Error(body.error);
  return body.models;
}

/** Models a provider offers for a key the user is about to connect (nothing is saved). */
export async function fetchModelsForKey(catalogProviderId: string, apiKey: string, baseUrl?: string): Promise<{ models: CuratedModel[]; error?: string }> {
  const target = resolveRouterTarget(catalogProviderId, baseUrl);
  if (!target.ok) return { models: [], error: target.reason };
  const entry: KeyringEntry = { provider: target.target.provider, via: target.target.via, model: "auto", apiKey, ...(target.target.baseUrl ? { baseUrl: target.target.baseUrl } : {}) };
  const res = await authedFetch("/api/ai/models", { headers: { "x-ai-keyring": encodeKeyring([entry]) } });
  const body = await json<{ providers: ProviderModels[] }>(res);
  const first = body.providers[0];
  return { models: first?.models ?? [], error: first?.error };
}
