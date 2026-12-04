/**
 * Tiered cascade ordering: the person's free, paid and local connections form
 * tiers that fail over in the order they set, so token exhaustion on one tier
 * hands the mission to the next instead of ending the work.
 *
 * Default order: free cloud keys first (they cost nothing, so they are spent
 * first), then paid keys under their spend caps, then the models on the
 * person's own machine. A person who would rather spend before rationing can
 * put paid first; a privacy-first person can put local first.
 *
 * Nothing here names a provider or a model: the tier comes from the entry
 * itself, or from the catalog's free-tier declaration for its provider.
 *
 * Pure: shared by the browser, the server and the tests.
 */
import { getCloudProvider } from "../../config/providerCatalog";
import { orderChain } from "./taskAffinity";
import type { AiTier, TaskClass } from "./types";

export type { AiTier } from "./types";

export const TIERS: readonly AiTier[] = ["free", "paid", "local"];
export const DEFAULT_TIER_ORDER: readonly AiTier[] = ["free", "paid", "local"];

/** Request header carrying the person's tier order ("free,paid,local"), built from the `tierOrder` preference. */
export const TIER_ORDER_HEADER = "x-ai-tier-order";

export const TIER_LABEL: Record<AiTier, string> = { free: "Free tier", paid: "Paid", local: "Local" };

export const isAiTier = (v: unknown): v is AiTier => v === "free" || v === "paid" || v === "local";

/** Wire-provider ids whose catalog id differs (the router speaks "google"/"anthropic"; the catalog says "gemini"/"claude"). */
const WIRE_TO_CATALOG: Record<string, string> = { google: "gemini", anthropic: "claude" };

/** The catalog's hint for a provider (by catalog id or wire protocol id): a freemium provider defaults to free, the rest are paid. */
export function catalogTier(providerId: string): AiTier {
  const spec = getCloudProvider(providerId) ?? getCloudProvider(WIRE_TO_CATALOG[providerId] ?? "");
  return !spec || spec.freeTier === "freemium" ? "free" : "paid";
}

/**
 * The tier of a keyring id ("openai", "openai#2"): the person's declaration
 * (`<id>Tier` preference) wins, else the catalog's free-tier declaration.
 */
export function keyTierFor(keyId: string, prefs: Record<string, string | undefined> | undefined): AiTier {
  const declared = prefs?.[`${keyId}Tier`];
  if (declared === "free" || declared === "paid") return declared;
  return catalogTier(keyId.replace(/#\d+$/, ""));
}

/** Parses a tier order ("paid,free,local"); undefined when absent or not a full permutation of the three tiers. */
export function parseTierOrder(raw: unknown): AiTier[] | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const parts = raw.split(",").map((s) => s.trim().toLowerCase());
  if (parts.length !== TIERS.length) return undefined;
  if (!parts.every((p) => (TIERS as readonly string[]).includes(p))) return undefined;
  if (new Set(parts).size !== TIERS.length) return undefined;
  return parts as AiTier[];
}

export const tierOrderHeader = (order: AiTier[]): string => order.join(",");

export function tierOrderFromPrefs(prefs: Record<string, string | undefined> | undefined): AiTier[] | undefined {
  return parseTierOrder(prefs?.tierOrder);
}

/** What ordering needs to know about one candidate. */
export interface Tierable {
  lane: "byok" | "local";
  provider: string;
  /** The catalog connection ("openrouter", "cerebras#2"); falls back to `provider`. */
  group?: string;
  tier?: AiTier;
  model?: string;
  runsIn?: "server" | "browser";
}

/** The tier of one candidate: local lanes are the local tier; cloud entries carry their declared tier (default free, from the catalog). */
export function tierOf(c: Tierable): AiTier {
  if (c.lane === "local") return "local";
  if (c.tier) return c.tier;
  return catalogTier((c.group ?? c.provider).replace(/#\d+$/, ""));
}

/**
 * Orders candidates across tiers: the tiers in the person's order (default
 * free, paid, local), each tier's members kept in their own order — with the
 * task's workhorse-first and undersized-local-last rules applied inside a tier
 * (never across tiers). This wraps `orderChain`, which orders one flat list.
 */
export function orderTiers<T extends { lane: "byok" | "local"; provider: string; group?: string; tier?: AiTier; model?: string; runsIn?: "server" | "browser" }>(
  candidates: T[],
  task: TaskClass,
  opts: { strict?: boolean; tierOrder?: AiTier[]; /** False when the person set "never spend without asking": the paid tier is a hard stop, not a failover target. Default true. */ allowPaid?: boolean } = {},
): T[] {
  const order = opts.tierOrder ?? DEFAULT_TIER_ORDER;
  const allowPaid = opts.allowPaid ?? true;
  const out: T[] = [];
  for (const tier of order) {
    if (tier === "paid" && !allowPaid) continue;
    const group = candidates.filter((c) => tierOf(c) === tier);
    if (!group.length) continue;
    out.push(...orderChain(group, task, { strict: opts.strict }));
  }
  return out;
}
