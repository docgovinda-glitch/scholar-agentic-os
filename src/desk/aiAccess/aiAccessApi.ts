/**
 * Client for the AI Access and admin routes
 * (server/routes/aiAccess.ts, server/routes/admin.ts).
 *
 * Same authed-fetch shape as src/desk/api.ts — duplicated rather than
 * imported because api.ts's helpers are module-private, and this is a
 * separate route family (/api/ai-access, /api/admin/ai) with its own
 * response shapes.
 */

import { getSupabaseClient, isSupabaseConfigured } from "../../services/supabaseClient";
import { buildKeyring } from "../ai/keyring";
import { loadUserAiSettings } from "../../services/userAiSettings";
import { orderChain } from "@ai-router/taskAffinity";
import { manualRouting } from "@ai-router/privacyPolicy";
import { isRemoteHttpsEndpoint } from "@ai-router/baseUrl";
import { clientVerifyProviderKey } from "../../services/clientProviderVerifier";

async function authHeaders(): Promise<Record<string, string>> {
  if (!isSupabaseConfigured()) return {};
  const { data } = await getSupabaseClient().auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

interface ApiOptions extends RequestInit {
  retries?: number;
}

async function api<T>(path: string, init: ApiOptions = {}): Promise<T> {
  const method = (init.method || "GET").toUpperCase();
  const maxRetries = init.retries ?? (method === "GET" ? 2 : 0);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const rawHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
      ...(await authHeaders()),
    };
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v === "string") {
        const cleanVal = v.replace(/[^\x20-\x7E]/g, "").trim();
        if (cleanVal) headers[k] = cleanVal;
      }
    }

    try {
      const res = await fetch(path, { ...init, headers });
      const body = await res.json().catch(() => null);

      if (!res.ok) {
        const isRetryable = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
        if (isRetryable && attempt < maxRetries) {
          const retryAfterHeader = res.headers.get("retry-after");
          const retryAfterSec = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
          const delayMs = !isNaN(retryAfterSec) && retryAfterSec > 0 && retryAfterSec <= 10
            ? retryAfterSec * 1000
            : Math.min(3000, 500 * Math.pow(2, attempt) + Math.random() * 200);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }

        const rawMessage =
          body && typeof body === "object" && !Array.isArray(body)
            ? (body as { error?: string; message?: string }).error ||
              (body as { error?: string; message?: string }).message
            : undefined;

        let message = rawMessage;
        if (!message) {
          if (res.status === 429) {
            message = "Rate limit reached (429). Please wait a moment.";
          } else {
            message = `Request failed (${res.status})`;
          }
        }
        throw new Error(message);
      }

      return body as T;
    } catch (err) {
      if (attempt < maxRetries && (err as Error).name !== "AbortError") {
        const isNetworkErr = err instanceof TypeError || (err as Error).message.includes("fetch");
        if (isNetworkErr) {
          const delayMs = 500 * Math.pow(2, attempt) + Math.random() * 200;
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
      }
      throw err;
    }
  }

  throw new Error("Request failed after retries");
}

// ── User-facing AI Access ──────────────────────────────────────────────

export interface AiAccessStatus {
  connections: Array<{ provider_id: string; tier: "local" | "byok"; status: string; models_detected: number | null }>;
}

export const getAiAccessStatus = () => api<AiAccessStatus>("/api/ai-access/status");

export const addConnection = (providerId: string, tier: "local" | "byok", modelsDetected?: number) =>
  api<{ success: true }>("/api/ai-access/connections", { method: "POST", body: JSON.stringify({ providerId, tier, modelsDetected }) });

export const removeConnection = (providerId: string) =>
  api<{ success: true }>(`/api/ai-access/connections/${encodeURIComponent(providerId)}`, { method: "DELETE" });

/** One model the provider lists live for this key, with the reason it is suggested. */
export interface LiveModelOption {
  id: string;
  displayName?: string;
  role: "recommended" | "most_capable" | "fastest" | "option";
  why: string;
  contextWindow?: number;
}

export interface VerifyKeyResult {
  ok: boolean;
  modelsDetected?: number;
  error?: string;
  deferred?: boolean;
  note?: string;
  /** The model that really answered a test request, and how long it took. */
  tested?: { model: string; latencyMs: number };
  /** Live, best-first model suggestions; the first is the recommendation. Empty when the provider publishes no list. */
  options?: LiveModelOption[];
  /** The provider lists no usable model, so the person has to name one. */
  needsModel?: boolean;
  /** Where the answer came from: the server's real test call, or the browser's list-only check. */
  checkedBy?: "server-test" | "browser-list";
}

interface ServerVerifyBody {
  ok: boolean;
  error?: string;
  note?: string;
  needsModel?: boolean;
  totalListed?: number;
  tested?: { model: string; latencyMs: number };
  options?: Array<{ id: string; displayName?: string; role: LiveModelOption["role"]; why: string; contextWindow?: number }>;
}

/**
 * Proves the key works the way Ask Scholar will use it: the server lists the
 * provider's live models, tests one with a real one-line request (trying the
 * next best model if it fails) and recommends what answered. The key travels
 * only in the `x-ai-api-key` header of this one AI request and is never stored
 * there. If the server cannot be reached the browser's list-only check is used
 * instead, and the result says so.
 */
export const verifyProviderKey = async (providerId: string, apiKey: string, baseUrlOverride?: string, model?: string): Promise<VerifyKeyResult> => {
  try {
    const res = await fetch("/api/ai/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ai-api-key": apiKey.replace(/[^\x21-\x7E]/g, ""), ...(await authHeaders()) },
      body: JSON.stringify({ providerId, model: model || undefined, baseUrl: baseUrlOverride || undefined }),
    });
    const body = (await res.json().catch(() => null)) as ServerVerifyBody | null;
    if (body && typeof body.ok === "boolean") {
      return {
        ok: body.ok,
        error: body.error,
        note: body.note,
        needsModel: body.needsModel,
        tested: body.tested,
        modelsDetected: body.totalListed,
        options: body.options?.map((o) => ({ id: o.id, displayName: o.displayName, role: o.role, why: o.why, contextWindow: o.contextWindow })),
        checkedBy: "server-test",
      };
    }
  } catch {
    // Server unreachable: fall through to the browser check.
  }
  return { ...(await clientVerifyProviderKey(providerId, apiKey, baseUrlOverride)), checkedBy: "browser-list" };
};

export interface UserCreditsSummary {
  tier: "free" | "premium";
  status: "active" | "queued" | "exhausted";
  creditsBalance: number;
  creditsAllowance?: number;
  weeklyCreditsLimit: number;
  queuePosition: number | null;
  periodResetAt: string | null;
  nextPoolResetAt: string;
  poolAvailable?: boolean;
  referralCode?: string;
  contact?: { whatsapp: string; viber: string };
}
export const getMyCredits = () => api<UserCreditsSummary>("/api/ai-access/credits", { cache: "no-store", retries: 0 });
export const claimReferralBonus = (referrerId: string) =>
  api<{ claimed: boolean; bonusCredits: number; reason?: string }>("/api/ai-access/claim-referral", {
    method: "POST",
    body: JSON.stringify({ referrerId }),
  });
export const requestPremiumUpgrade = (paymentMethod: "khalti" | "esewa", channel: "whatsapp" | "viber") =>
  api<{ success: true }>("/api/ai-access/premium-request", {
    method: "POST",
    body: JSON.stringify({ paymentMethod, channel }),
  });

export type RoutingTier = "local" | "byok";
export type RoutingTaskType = "simple" | "multimodal" | "reasoning" | "coding" | "long-context" | "literatureDiscovery";

export interface RoutingChoice {
  tier: RoutingTier;
  providerId: string;
  modelId?: string;
  /** Human-readable, safe to show directly; never contains a credential. */
  reasoning: string;
}

export type RoutingDecision = { ok: true; choice: RoutingChoice; fallbacks: RoutingChoice[] } | { ok: false; reasoning: string };

/**
 * Which connection will answer first and which follow it, from this device's
 * own keyring (the same list sent with every AI request, in the same order:
 * own keys, then the local model). Nothing is executed.
 */
let routingContextInFlight: Promise<{ settings: Awaited<ReturnType<typeof loadUserAiSettings>>; ring: Awaited<ReturnType<typeof buildKeyring>> }> | null = null;

/**
 * Settings + keyring for a routing preview. Concurrent previews (the Overview
 * checks four task types at once) share one read instead of racing four
 * auth/settings round trips and key decryptions against each other.
 */
function loadRoutingContext() {
  if (!routingContextInFlight) {
    routingContextInFlight = (async () => {
      const settings = await loadUserAiSettings();
      return { settings, ring: await buildKeyring(settings) };
    })().finally(() => {
      routingContextInFlight = null;
    });
  }
  return routingContextInFlight;
}

export async function routeDecision(taskType?: RoutingTaskType): Promise<RoutingDecision> {
  const { settings, ring } = await loadRoutingContext();
  // The same order the server uses for this kind of task (quick work tries the free workhorses first).
  const ordered = orderChain(
    ring.map((e) => ({ e, lane: (e.provider === "ollama" || e.provider === "lmstudio" ? "local" : "byok") as "local" | "byok", provider: e.provider, model: e.model, group: e.via ?? e.provider, runsIn: isRemoteHttpsEndpoint(e.baseUrl) ? ("server" as const) : ("browser" as const) })),
    taskType === "simple" ? "fast" : "reasoning",
    { strict: manualRouting(settings.preferences) },
  ).map((o) => o.e);
  const choices = ordered.map<RoutingChoice>((e) => {
    const local = e.provider === "ollama" || e.provider === "lmstudio";
    const id = e.via ?? e.provider;
    return {
      tier: local ? "local" : "byok",
      providerId: id,
      modelId: e.model,
      reasoning: local ? `Using your local ${id}. Nothing leaves your device.` : `Using your own ${id} key.`,
    };
  });
  if (!choices.length) return { ok: false, reasoning: "No AI source is available. Connect a provider in AI Access to continue." };
  return { ok: true, choice: choices[0], fallbacks: choices.slice(1) };
}

// ── Admin ───────────────────────────────────────────────────────────────

/** Mirrors server/src/middleware/requireAdmin.ts's SCOPES — kept in sync by hand, same pattern as RoutingTier above. */
export const SCOPES = ["manage_users", "manage_admins"] as const;
export type Scope = (typeof SCOPES)[number];

export interface AdminWhoAmI {
  isAdmin: boolean;
  isMainAdmin: boolean;
  scopes: Scope[];
}
/** Never throws: a non-admin (or a logged-out caller) gets {isAdmin:false, ...} rather than a rejected promise, since "am I an admin" is a status check, not an action that can fail. */
export const getAdminWhoAmI = (): Promise<AdminWhoAmI> =>
  api<AdminWhoAmI>("/api/admin/ai/whoami").catch(() => ({ isAdmin: false, isMainAdmin: false, scopes: [] }));

export interface AdminRosterEntry {
  userId: string;
  grantedBy: string | null;
  grantedAt: string;
  note: string | null;
  scopes: Scope[];
  username: string | null;
  fullName: string | null;
}
export const getAdmins = () => api<AdminRosterEntry[]>("/api/admin/ai/admins");
export const grantAdminAccess = (userId: string, scopes?: Scope[], note?: string) =>
  api<{ success: true }>("/api/admin/ai/admins", { method: "POST", body: JSON.stringify({ userId, scopes, note }) });
export const revokeAdminAccess = (userId: string) =>
  api<{ success: true }>(`/api/admin/ai/admins/${encodeURIComponent(userId)}`, { method: "DELETE" });
export const setAdminScopes = (userId: string, scopes: Scope[]) =>
  api<{ success: true }>(`/api/admin/ai/admins/${encodeURIComponent(userId)}/scopes`, { method: "PATCH", body: JSON.stringify({ scopes }) });

export interface UserWallet {
  userId: string;
  tier: "free" | "premium";
  status: "active" | "queued" | "exhausted";
  tokenBalance: number;
  creditsBalance: number;
  creditsAllowance?: number;
  weeklyTokenLimit: number;
  weeklyCreditsLimit: number;
  queuePosition: number | null;
  queuedAt: string | null;
  periodResetAt: string | null;
  nextPoolResetAt: string;
}

export interface UserSearchResult {
  userId: string;
  email: string | null;
  username: string | null;
  fullName: string | null;
  accountStatus: string | null;
  wallet?: UserWallet | null;
}
export const listUsers = () => api<UserSearchResult[]>("/api/admin/ai/users");
export const searchUsers = (q: string) => api<UserSearchResult[]>(`/api/admin/ai/users/search?q=${encodeURIComponent(q)}`);
export const setUserAccountStatus = (userId: string, status: "active" | "suspended", reason?: string) =>
  api<{ success: true }>(`/api/admin/ai/users/${encodeURIComponent(userId)}/status`, { method: "PATCH", body: JSON.stringify({ status, reason }) });
export const updateUserCredits = (
  userId: string,
  patch: { tier?: "free" | "premium"; setTokens?: number; addTokens?: number; extendDays?: number; revokePremium?: boolean }
) => api<UserWallet>(`/api/admin/ai/users/${encodeURIComponent(userId)}/credits`, { method: "PATCH", body: JSON.stringify(patch) });

export interface PoolSettings {
  freeMonthlyCapUsd: number;
  premiumSeedCapUsd: number;
  freeGrantTokens: number;
  premiumWeeklyTokens: number;
  creditsPerToken: number;
  freeSpentUsd: number;
  premiumSpentUsd: number;
  periodStart: string;
  nextPoolResetAt: string;
}

export interface PlatformProviderSummary {
  id: string;
  providerId: string;
  baseProviderId: string;
  slot: number;
  label: string | null;
  maskedPreview: string;
  allowedModels: string[];
  inputCostPer1mUsd: number;
  outputCostPer1mUsd: number;
  priority: number;
  isEnabled: boolean;
  updatedAt: string;
}

export interface PoolTokenStats {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokensUsed: number;
  freeTokensUsed: number;
  premiumTokensUsed: number;
  estFreeTokensRemaining: number;
  estPremiumTokensRemaining: number;
  blendedCostPer1mUsd: number;
}

export interface AnalyticsSnapshot {
  startedAt: string;
  totalPageViews: number;
  totalEvents: number;
  topPaths: Array<{ path: string; views: number }>;
  events: Record<string, number>;
}

export interface AdminPoolState {
  settings: PoolSettings;
  providers: PlatformProviderSummary[];
  queuedCount: number;
  tokenStats: PoolTokenStats;
  analytics?: AnalyticsSnapshot;
}

export const getAdminPool = () => api<AdminPoolState>("/api/admin/ai/pool");
export const updateAdminPoolSettings = (patch: Partial<PoolSettings>) =>
  api<PoolSettings>("/api/admin/ai/pool/settings", { method: "PUT", body: JSON.stringify(patch) });
export const saveAdminPoolProvider = (input: {
  providerId: string;
  slot?: number;
  apiKey?: string;
  label?: string;
  allowedModels?: string[];
  inputCostPer1mUsd?: number;
  outputCostPer1mUsd?: number;
  priority?: number;
  isEnabled?: boolean;
}) => api<PlatformProviderSummary>("/api/admin/ai/pool/providers", { method: "POST", body: JSON.stringify(input) });
export const importAdminPoolKeys = () =>
  api<{ importedCount: number; providers: string[] }>("/api/admin/ai/pool/providers/import-admin", { method: "POST" });
export const toggleAdminPoolProvider = (providerId: string, isEnabled: boolean) =>
  api<{ success: true }>(`/api/admin/ai/pool/providers/${encodeURIComponent(providerId)}`, {
    method: "PATCH",
    body: JSON.stringify({ isEnabled }),
  });
export const deleteAdminPoolProvider = (providerId: string) =>
  api<{ success: true }>(`/api/admin/ai/pool/providers/${encodeURIComponent(providerId)}`, { method: "DELETE" });
/** confirmEmail must match the account's actual current email — checked again server-side, never trusted from the client alone. Irreversible. */
export const deleteUserPermanently = (userId: string, confirmEmail: string) =>
  api<{ success: true }>(`/api/admin/ai/users/${encodeURIComponent(userId)}`, { method: "DELETE", body: JSON.stringify({ confirmEmail }) });

export interface AuditLogEntry {
  id: string;
  admin_id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  created_at: string;
}
export const getAuditLog = () => api<AuditLogEntry[]>("/api/admin/ai/audit-log");

// ── AI keys saved to the user's account ──────────────────────────────────
// So the AI set up on one device works on every device the person signs in
// on (server/src/aiEngine/userKeyVault.ts). Each call acts on the signed-in
// user's own keys only.

export interface AccountKeySummary {
  providerId: string;
  maskedPreview: string;
  updatedAt: string;
}
export interface AccountKey {
  providerId: string;
  apiKey: string;
  updatedAt: string;
}
export const pullAccountKeys = () => api<{ keys: AccountKey[] }>("/api/ai-access/keys/sync", { cache: "no-store", retries: 0 });
export const saveAccountKey = (providerId: string, key: string) =>
  api<AccountKeySummary>(`/api/ai-access/keys/${encodeURIComponent(providerId)}`, { method: "PUT", body: JSON.stringify({ key }), cache: "no-store" });
export const deleteAccountKey = (providerId: string) =>
  api<{ success: true }>(`/api/ai-access/keys/${encodeURIComponent(providerId)}`, { method: "DELETE" });
