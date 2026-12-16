/**
 * User-scoped AI configuration for Desk.
 *
 * Replaces the legacy arrangement, where `AISettings` lived on `PaperProject`
 * (src/types.ts) — so every project carried its own copy of the user's
 * provider choice and API keys. Provider configuration is a property of the
 * person, not of a thesis; the legacy shape meant configuring AI once per
 * project and gave Desk's `ProjectRecord`, which has no such field, nowhere to
 * read it from. `refinePassage()` in src/desk/api.ts accepts `provider` and
 * `apiKey` and until now had no source for either.
 *
 * WHAT LIVES WHERE, and why:
 *
 *   API keys      → this device's localStorage, encrypted at rest. Since
 *                   2026-11 they are also saved to the user's account
 *                   (server/src/aiEngine/userKeyVault.ts) and copied to each
 *                   device the user signs in on (accountKeySync.ts), so keys do
 *                   follow the user. AI calls still read the device copy and send
 *                   it only in transient request headers (x-ai-api-key).
 *   Provider/model → public.user_ai_settings, so the choice follows the user
 *                   to another device even though the key does not.
 *
 * The legacy path encrypted keys and stored them in `api_credentials`. Its own
 * history is the argument against repeating it here: the encryption secret was
 * originally the login passcode hash, kept in the same localStorage blob as
 * the ciphertext, so the encryption protected nothing. Earlier revisions
 * fixed that by holding a passphrase in memory only — correct, but it means
 * re-entering a passphrase every session to read your own keys. Not sending
 * the secret at all is simpler and strictly stronger; the cost is that keys do
 * not sync, which the UI states rather than hides.
 *
 * See supabase/schema_user_settings.sql.
 */

import type { AISettings } from "./aiSettingsTypes";
import { getSupabaseClient, isSupabaseConfigured } from "./supabaseClient";
import {
  decryptDataAsync,
  decryptWithCryptoKey,
  encryptWithCryptoKey,
  generateNonExtractableDeviceKey,
} from "../utils/crypto";

const KEYS_STORAGE = "scholar-provider-keys";
const LEGACY_DEVICE_SECRET_STORAGE = "scholar-device-secret";
const KEY_DB_NAME = "ScholarCore_DeviceKeyDB";
const KEY_STORE_NAME = "crypto_keys";
const DEVICE_CRYPTO_KEY_ID = "byok-aes-gcm-v3";

export interface UserAiSettings {
  provider: string;
  /** Non-secret: chosen model names, custom base URLs. */
  preferences: Record<string, string>;
}

export const DEFAULT_AI_SETTINGS: UserAiSettings = { provider: "gemini", preferences: {} };

/* -------------------------------------------------------------------------
 * Device-local key storage (Non-extractable WebCrypto CryptoKey + AES-GCM)
 * ---------------------------------------------------------------------- */

let deviceKeyPromise: Promise<CryptoKey> | null = null;

function hasIndexedDb(): boolean {
  return typeof globalThis !== "undefined" && typeof globalThis.indexedDB !== "undefined";
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = globalThis.indexedDB.open(KEY_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEY_STORE_NAME)) {
        db.createObjectStore(KEY_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadCryptoKeyFromIdb(): Promise<CryptoKey | null> {
  if (!hasIndexedDb()) return null;
  const db = await openKeyDb();
  try {
    return await new Promise<CryptoKey | null>((resolve, reject) => {
      const tx = db.transaction(KEY_STORE_NAME, "readonly");
      const req = tx.objectStore(KEY_STORE_NAME).get(DEVICE_CRYPTO_KEY_ID);
      req.onsuccess = () => {
        const result = req.result;
        resolve(result && typeof result === "object" && "type" in result ? (result as CryptoKey) : null);
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function saveCryptoKeyToIdb(key: CryptoKey): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openKeyDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEY_STORE_NAME, "readwrite");
      const req = tx.objectStore(KEY_STORE_NAME).put(key, DEVICE_CRYPTO_KEY_ID);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Resolves the device's non-extractable AES-GCM-256 CryptoKey.
 *
 * Persisted via structured clone in IndexedDB so raw key bytes never touch
 * localStorage or sessionStorage and `crypto.subtle.exportKey()` is rejected
 * by the browser's WebCrypto implementation (`extractable === false`). When
 * IndexedDB is unavailable (e.g. restricted private browsing), falls back to
 * a session-scoped in-memory non-extractable CryptoKey.
 */
function getOrCreateDeviceKey(): Promise<CryptoKey> {
  if (!deviceKeyPromise) {
    deviceKeyPromise = (async () => {
      try {
        const existing = await loadCryptoKeyFromIdb();
        if (existing) return existing;
      } catch {
        // Fall through to generate a fresh non-extractable key.
      }
      const generated = await generateNonExtractableDeviceKey();
      try {
        await saveCryptoKeyToIdb(generated);
      } catch {
        // IndexedDB unavailable or blocked; key stays non-extractable in memory for this session.
      }
      return generated;
    })();
  }
  return deviceKeyPromise;
}

/** Test-only helper: inspects the active CryptoKey to verify `extractable === false`. */
export function __getDeviceKeyForTests(): Promise<CryptoKey> {
  return getOrCreateDeviceKey();
}

/** Test-only helper: drops only the in-memory CryptoKey handle to simulate a page reload. */
export function __clearMemoryDeviceKeyCacheForTests(): void {
  deviceKeyPromise = null;
}

/** Test-only helper: clears both the in-memory handle and the IndexedDB CryptoKey. */
export async function __resetDeviceKeyForTests(): Promise<void> {
  deviceKeyPromise = null;
  if (!hasIndexedDb()) return;
  try {
    const db = await openKeyDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(KEY_STORE_NAME, "readwrite");
        const req = tx.objectStore(KEY_STORE_NAME).delete(DEVICE_CRYPTO_KEY_ID);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch {
    // Ignore cleanup errors in restricted environments.
  }
}

function readStoredKeys(): Record<string, string> {
  try {
    const raw =
      (typeof sessionStorage !== "undefined" && sessionStorage.getItem(KEYS_STORAGE)) ||
      localStorage.getItem(KEYS_STORAGE) ||
      "{}";
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

function writeStoredKeys(keys: Record<string, string>): void {
  const serialized = JSON.stringify(keys);
  try {
    if (hasIndexedDb()) {
      localStorage.setItem(KEYS_STORAGE, serialized);
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem(KEYS_STORAGE);
      }
    } else if (typeof sessionStorage !== "undefined") {
      // Without IndexedDB persistence for the CryptoKey, scope ciphertext to sessionStorage too.
      sessionStorage.setItem(KEYS_STORAGE, serialized);
      try {
        localStorage.removeItem(KEYS_STORAGE);
      } catch {
        /* ignore */
      }
    } else {
      localStorage.setItem(KEYS_STORAGE, serialized);
    }
  } catch {
    try {
      sessionStorage.setItem(KEYS_STORAGE, serialized);
    } catch {
      // Nothing actionable; the caller's in-memory settings still work for now.
    }
  }
}

function purgeLegacySecretIfDone(keys: Record<string, string>): void {
  const hasLegacyEntries = Object.values(keys).some((v) => typeof v === "string" && v.startsWith("v2:"));
  if (!hasLegacyEntries) {
    try {
      localStorage.removeItem(LEGACY_DEVICE_SECRET_STORAGE);
    } catch {
      /* ignore */
    }
  }
}

/** Provider ids that have a key stored on THIS device. Values never leave here. */
export function providersWithStoredKey(): string[] {
  return Object.keys(readStoredKeys());
}

export async function storeProviderKey(providerId: string, apiKey: string): Promise<void> {
  const key = await getOrCreateDeviceKey();
  const keys = readStoredKeys();
  keys[providerId] = await encryptWithCryptoKey(apiKey, key);
  writeStoredKeys(keys);
  purgeLegacySecretIfDone(keys);
}

export function forgetProviderKey(providerId: string): void {
  const keys = readStoredKeys();
  delete keys[providerId];
  writeStoredKeys(keys);
  purgeLegacySecretIfDone(keys);
}

export async function readProviderKey(providerId: string): Promise<string | null> {
  const keys = readStoredKeys();
  const stored = keys[providerId];
  if (!stored) return null;

  // Transparent one-time migration from legacy v2 (localStorage secret) to v3 (non-extractable CryptoKey).
  if (stored.startsWith("v2:")) {
    let legacySecret: string | null = null;
    try {
      legacySecret = localStorage.getItem(LEGACY_DEVICE_SECRET_STORAGE);
    } catch {
      legacySecret = null;
    }
    if (!legacySecret) {
      forgetProviderKey(providerId);
      return null;
    }
    try {
      const deviceKey = await getOrCreateDeviceKey();
      let targetPlaintext: string | null = null;
      for (const [id, cipher] of Object.entries(keys)) {
        if (typeof cipher === "string" && cipher.startsWith("v2:")) {
          try {
            const plain = await decryptDataAsync(cipher, legacySecret);
            keys[id] = await encryptWithCryptoKey(plain, deviceKey);
            if (id === providerId) targetPlaintext = plain;
          } catch {
            delete keys[id];
          }
        }
      }
      writeStoredKeys(keys);
      try {
        localStorage.removeItem(LEGACY_DEVICE_SECRET_STORAGE);
      } catch {
        /* ignore */
      }
      return targetPlaintext;
    } catch {
      forgetProviderKey(providerId);
      return null;
    }
  }

  try {
    const key = await getOrCreateDeviceKey();
    return await decryptWithCryptoKey(stored, key);
  } catch {
    // Ciphertext written under a device CryptoKey that has since been cleared —
    // unreadable, and no amount of retrying changes that. Drop it so the UI
    // shows "no key" and prompts for a new one, rather than reporting a
    // configured provider whose key silently fails on every request.
    forgetProviderKey(providerId);
    return null;
  }
}

/* -------------------------------------------------------------------------
 * Synced, non-secret preferences
 * ---------------------------------------------------------------------- */

export async function loadUserAiSettings(): Promise<UserAiSettings> {
  if (!isSupabaseConfigured()) return DEFAULT_AI_SETTINGS;
  const supabase = getSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return DEFAULT_AI_SETTINGS;

  const { data, error } = await supabase
    .from("user_ai_settings")
    .select("provider, preferences")
    .eq("user_id", userData.user.id)
    .maybeSingle();

  // A missing row is the normal state for someone who has not finished setup;
  // it is not an error and must not be reported as one.
  if (error || !data) return DEFAULT_AI_SETTINGS;
  return {
    provider: data.provider ?? DEFAULT_AI_SETTINGS.provider,
    preferences: (data.preferences as Record<string, string>) ?? {},
  };
}

export async function saveUserAiSettings(settings: UserAiSettings): Promise<{ success: boolean; error?: string }> {
  if (!isSupabaseConfigured()) return { success: false, error: "Supabase is not configured." };
  const supabase = getSupabaseClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return { success: false, error: "Not signed in." };

  const { error } = await supabase.from("user_ai_settings").upsert(
    {
      user_id: userData.user.id,
      provider: settings.provider,
      preferences: settings.preferences,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  return error ? { success: false, error: error.message } : { success: true };
}

/* -------------------------------------------------------------------------
 * Runtime assembly
 * ---------------------------------------------------------------------- */

/**
 * Build the `AISettings` shape the gateway and adapters already understand.
 *
 * `AISettings` stays the runtime contract — only its *storage* moved. That
 * keeps AIGateway, every provider adapter, and the health-check path unchanged,
 * so this relocation does not ripple through code that has nothing to do with
 * where settings are kept.
 *
 * Per-provider key fields are named `<provider>ApiKey` in that interface, which
 * is why the key is written under both the conventional name and the generic
 * one — the adapters read the former, and callers that only know a provider id
 * read the latter.
 */
export async function toAISettings(settings: UserAiSettings): Promise<AISettings> {
  const apiKey = await readProviderKey(settings.provider);
  const assembled: Record<string, unknown> = {
    provider: settings.provider,
    ...settings.preferences,
  };
  if (apiKey) {
    assembled[`${settings.provider}ApiKey`] = apiKey;
    assembled.apiKey = apiKey;
  }
  return assembled as unknown as AISettings;
}

/** Has the user finished enough setup for AI features to work? */
export function isConfigured(settings: UserAiSettings): boolean {
  // "server" routes through this deployment's own key and needs nothing from
  // the user; every other provider needs a key on this device.
  if (settings.provider === "server") return true;
  return providersWithStoredKey().includes(settings.provider);
}
