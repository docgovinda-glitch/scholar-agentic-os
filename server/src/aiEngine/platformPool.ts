/**
 * Admin-managed platform AI provider key pool.
 *
 * Stores server-owned API keys encrypted at rest with MASTER_KEY (same
 * envelope encryption as userKeyVault.ts). Plaintext keys are decrypted only
 * in server memory for routing and are never returned to any client.
 */

import { decryptToString, encrypt, generateCEK, getMasterKeyFromEnv, unwrapKey, wrapKey } from "../../../src/services/crypto/crypto";
import type { EncryptedPayload } from "../../../src/services/crypto/types";
import { keyIdFor, parseKeyId } from "../../../src/config/keySlots";
import { getSupabaseRestConfig, SupabaseTable } from "../supabaseRest";
import { checkKeyShape, checkProviderId, readUserKeys, vaultAvailable } from "./userKeyVault";
import { writeAuditLog } from "./auditLog";

interface PlatformProviderRow extends Record<string, unknown> {
  id: string;
  provider_id: string;
  label: string | null;
  encrypted_cek: EncryptedPayload;
  encrypted_key: EncryptedPayload;
  masked_preview: string;
  allowed_models_free: string[] | null;
  allowed_models_premium: string[] | null;
  input_cost_per_1m_usd: number | string;
  output_cost_per_1m_usd: number | string;
  priority: number;
  is_enabled: boolean;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PlatformProviderSummary {
  id: string;
  /** Stored key id (e.g. "groq" for slot 1, "groq#2" for slot 2). */
  providerId: string;
  /** Base catalog provider id (e.g. "groq"). */
  baseProviderId: string;
  /** 1-indexed key slot for this provider. */
  slot: number;
  label: string | null;
  maskedPreview: string;
  allowedModels: string[];
  allowedModelsFree: string[];
  allowedModelsPremium: string[];
  inputCostPer1mUsd: number;
  outputCostPer1mUsd: number;
  priority: number;
  isEnabled: boolean;
  updatedAt: string;
}

export interface PlatformProviderSecret extends PlatformProviderSummary {
  apiKey: string;
}

export interface SavePlatformProviderInput {
  providerId: string;
  slot?: number;
  apiKey?: string;
  label?: string | null;
  allowedModels?: string[];
  allowedModelsFree?: string[];
  allowedModelsPremium?: string[];
  inputCostPer1mUsd?: number;
  outputCostPer1mUsd?: number;
  priority?: number;
  isEnabled?: boolean;
}

const CACHE_TTL_MS = 30_000;
let routingCache: { at: number; items: PlatformProviderSecret[] } | null = null;

export function clearPlatformPoolCache(): void {
  routingCache = null;
}

function table() {
  const config = getSupabaseRestConfig();
  if (!config) throw new Error("Supabase is not configured.");
  return new SupabaseTable<PlatformProviderRow>(config, "platform_ai_providers");
}

function toSummary(row: PlatformProviderRow): PlatformProviderSummary {
  const free = Array.isArray(row.allowed_models_free) ? row.allowed_models_free : [];
  const prem = Array.isArray(row.allowed_models_premium) ? row.allowed_models_premium : [];
  const allowedModels = free.length > 0 ? free : prem;
  const parsed = parseKeyId(row.provider_id);
  return {
    id: row.id,
    providerId: row.provider_id,
    baseProviderId: parsed.providerId,
    slot: parsed.slot,
    label: row.label ?? null,
    maskedPreview: row.masked_preview,
    allowedModels,
    allowedModelsFree: allowedModels,
    allowedModelsPremium: allowedModels,
    inputCostPer1mUsd: Number(row.input_cost_per_1m_usd) || 0,
    outputCostPer1mUsd: Number(row.output_cost_per_1m_usd) || 0,
    priority: Number(row.priority) || 100,
    isEnabled: Boolean(row.is_enabled),
    updatedAt: row.updated_at,
  };
}

export async function listPlatformProviders(): Promise<PlatformProviderSummary[]> {
  const rows = await table().select(
    "select=id,provider_id,label,masked_preview,allowed_models_free,allowed_models_premium,input_cost_per_1m_usd,output_cost_per_1m_usd,priority,is_enabled,updated_at&order=priority.asc,provider_id.asc"
  );
  return rows.map(toSummary);
}

export async function readPlatformProvidersForRouting(): Promise<PlatformProviderSecret[]> {
  if (!vaultAvailable()) return [];
  if (routingCache && Date.now() - routingCache.at < CACHE_TTL_MS) {
    return routingCache.items;
  }
  const masterKey = getMasterKeyFromEnv();
  const rows = await table().select("is_enabled=eq.true&order=priority.asc,provider_id.asc");
  const items: PlatformProviderSecret[] = [];
  for (const row of rows) {
    try {
      const cek = unwrapKey(row.encrypted_cek, masterKey);
      const apiKey = decryptToString(row.encrypted_key, cek);
      items.push({ ...toSummary(row), apiKey });
    } catch {
      // Skip corrupted/unreadable row without crashing routing
    }
  }
  routingCache = { at: Date.now(), items };
  return items;
}

export async function savePlatformProvider(
  input: SavePlatformProviderInput,
  adminId: string
): Promise<PlatformProviderSummary> {
  const rawId = input.providerId.trim().toLowerCase();
  const parsedInput = parseKeyId(rawId);
  const slot = input.slot !== undefined ? Math.max(1, Math.min(9, Math.floor(input.slot))) : parsedInput.slot;
  const providerId = keyIdFor(parsedInput.providerId, slot);
  checkProviderId(providerId);

  const existing = await table().selectOne(`provider_id=eq.${encodeURIComponent(providerId)}`).catch(() => undefined);
  const now = new Date().toISOString();

  let encryptedCek = existing?.encrypted_cek;
  let encryptedKey = existing?.encrypted_key;
  let maskedPreview = existing?.masked_preview;

  if (input.apiKey !== undefined && input.apiKey.trim() !== "") {
    const cleanKey = checkKeyShape(input.apiKey);
    const masterKey = getMasterKeyFromEnv();
    const cek = generateCEK();
    encryptedCek = wrapKey(cek, masterKey);
    encryptedKey = encrypt(cleanKey, cek);
    maskedPreview = `••••${cleanKey.slice(-4)}`;
  }

  if (!encryptedCek || !encryptedKey || !maskedPreview) {
    throw new Error("An API key is required when adding a new provider.");
  }

  const unifiedModels = input.allowedModels ?? input.allowedModelsFree ?? input.allowedModelsPremium;
  const payload = {
    provider_id: providerId,
    label: input.label !== undefined ? input.label : existing?.label ?? null,
    encrypted_cek: encryptedCek,
    encrypted_key: encryptedKey,
    masked_preview: maskedPreview,
    allowed_models_free: unifiedModels ?? existing?.allowed_models_free ?? [],
    allowed_models_premium: unifiedModels ?? existing?.allowed_models_premium ?? [],
    input_cost_per_1m_usd: input.inputCostPer1mUsd ?? (existing ? Number(existing.input_cost_per_1m_usd) : 0.15),
    output_cost_per_1m_usd: input.outputCostPer1mUsd ?? (existing ? Number(existing.output_cost_per_1m_usd) : 0.60),
    priority: input.priority ?? existing?.priority ?? 100,
    is_enabled: input.isEnabled ?? existing?.is_enabled ?? true,
    updated_by: adminId,
    updated_at: now,
  };

  if (existing) {
    await table().update(`provider_id=eq.${encodeURIComponent(providerId)}`, payload);
  } else {
    await table().insert({ ...payload, created_at: now });
  }

  clearPlatformPoolCache();
  await writeAuditLog(adminId, "save_platform_provider", "platform_ai_provider", providerId, {
    isEnabled: payload.is_enabled,
    priority: payload.priority,
  });

  const saved = await table().selectOne(`provider_id=eq.${encodeURIComponent(providerId)}`);
  if (!saved) throw new Error("Saved provider could not be read back.");
  return toSummary(saved);
}

export async function setPlatformProviderEnabled(
  providerId: string,
  isEnabled: boolean,
  adminId: string
): Promise<void> {
  const cleanId = providerId.trim().toLowerCase();
  await table().update(`provider_id=eq.${encodeURIComponent(cleanId)}`, {
    is_enabled: isEnabled,
    updated_by: adminId,
    updated_at: new Date().toISOString(),
  });
  clearPlatformPoolCache();
  await writeAuditLog(adminId, isEnabled ? "enable_platform_provider" : "disable_platform_provider", "platform_ai_provider", cleanId, {});
}

export async function deletePlatformProvider(providerId: string, adminId: string): Promise<void> {
  const cleanId = providerId.trim().toLowerCase();
  await table().delete(`provider_id=eq.${encodeURIComponent(cleanId)}`);
  clearPlatformPoolCache();
  await writeAuditLog(adminId, "delete_platform_provider", "platform_ai_provider", cleanId, {});
}

async function findUserIdByEmail(email: string): Promise<string | null> {
  const config = getSupabaseRestConfig();
  if (!config) return null;
  const target = email.trim().toLowerCase();
  for (let page = 1; page <= 5; page++) {
    const res = await fetch(
      `${config.supabaseUrl.replace(/\/+$/, "")}/auth/v1/admin/users?page=${page}&per_page=200`,
      {
        headers: {
          apikey: config.serviceRoleKey,
          Authorization: `Bearer ${config.serviceRoleKey}`,
        },
      }
    );
    if (!res.ok) break;
    const body = (await res.json()) as { users?: Array<{ id: string; email?: string }> } | Array<{ id: string; email?: string }>;
    const users = Array.isArray(body) ? body : body.users ?? [];
    const hit = users.find((u) => u.email?.trim().toLowerCase() === target);
    if (hit) return hit.id;
    if (users.length < 200) break;
  }
  return null;
}

/**
 * Copies the main admin's saved `user_provider_keys` into `platform_ai_providers`
 * so existing configured keys immediately power the server pool without re-typing.
 * Falls back to looking up `fallbackEmail` (e.g. `doc.govinda@gmail.com`) when
 * running under local dev auth bypass where `adminUserId` is a synthetic UUID.
 */
export async function importKeysFromAdminUser(
  adminUserId: string,
  fallbackEmail = "doc.govinda@gmail.com"
): Promise<{ importedCount: number; providers: string[]; sourceEmail?: string }> {
  if (!vaultAvailable()) throw new Error("MASTER_KEY is not configured on the server.");
  let userKeys = await readUserKeys(adminUserId).catch(() => []);
  let usedEmail: string | undefined;

  if (userKeys.length === 0 && fallbackEmail) {
    const resolvedId = await findUserIdByEmail(fallbackEmail);
    if (resolvedId) {
      userKeys = await readUserKeys(resolvedId);
      usedEmail = fallbackEmail;
    }
  }

  const imported: string[] = [];

  for (const k of userKeys) {
    const keyId = k.providerId.trim().toLowerCase();
    await savePlatformProvider({ providerId: keyId, apiKey: k.apiKey, isEnabled: true }, adminUserId);
    imported.push(keyId);
  }

  return { importedCount: imported.length, providers: imported, sourceEmail: usedEmail };
}
