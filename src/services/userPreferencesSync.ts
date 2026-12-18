/**
 * Cross-device UI preferences sync.
 *
 * Dual-tier storage, same pattern as AskScholar threads and AI settings:
 *   1. Instant local persistence in localStorage (per-account scoped key).
 *   2. Server synchronization to public.user_preferences so theme, citation
 *      style, and other UI choices follow the user across devices.
 *
 * Merge strategy: newest-wins per top-level key, comparing updatedAt.
 * The local copy is always written first (instant feedback); the server
 * copy is the cross-device source of truth.
 */

import { getSupabaseClient, isSupabaseConfigured } from "./supabaseClient";

const BASE_STORAGE_KEY = "scholar_user_preferences_v1";

export interface UserPreferences {
  theme?: "light" | "dark";
  askScholarCitationStyle?: "apa" | "mla" | "chicago" | "chicago-notes" | "harvard" | "ieee" | "vancouver";
  askScholarDiscipline?: string;
  [key: string]: unknown;
}

export interface UserPreferencesSnapshot {
  preferences: UserPreferences;
  updatedAt: string;
}

function getScopedKey(userEmail?: string | null): string {
  const clean = (userEmail || "").trim().toLowerCase();
  return clean ? `${BASE_STORAGE_KEY}:${clean}` : BASE_STORAGE_KEY;
}

export function loadLocalUserPreferences(userEmail?: string | null): UserPreferences {
  try {
    const raw = localStorage.getItem(getScopedKey(userEmail));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalUserPreferences(prefs: UserPreferences, userEmail?: string | null): void {
  try {
    localStorage.setItem(getScopedKey(userEmail), JSON.stringify(prefs));
  } catch {
    // storage unavailable
  }
}

/** Merge local and remote preferences: for each key, the one with the newer updatedAt wins. */
export function mergeUserPreferences(
  local: UserPreferences,
  localUpdatedAt: string,
  remote: UserPreferences,
  remoteUpdatedAt: string
): UserPreferences {
  if (!remote || Object.keys(remote).length === 0) return local;
  if (!local || Object.keys(local).length === 0) return remote;
  const remoteNewer = (remoteUpdatedAt || "") >= (localUpdatedAt || "");
  return remoteNewer ? { ...local, ...remote } : { ...remote, ...local };
}

async function getUserId(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const { data } = await getSupabaseClient().auth.getUser();
    return data?.user?.id ?? null;
  } catch {
    return null;
  }
}

async function getUserEmail(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    const { data } = await getSupabaseClient().auth.getUser();
    return data?.user?.email ?? null;
  } catch {
    return null;
  }
}

/** Pull preferences from public.user_preferences. Returns null when not signed in or on error. */
export async function fetchUserPreferencesFromServer(): Promise<UserPreferencesSnapshot | null> {
  const userId = await getUserId();
  if (!userId || !isSupabaseConfigured()) return null;
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from("user_preferences")
      .select("preferences, updated_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      preferences: (data.preferences as UserPreferences) ?? {},
      updatedAt: (data.updated_at as string) ?? "",
    };
  } catch {
    return null;
  }
}

/** Push preferences to public.user_preferences (upsert). Returns true on success. */
export async function syncUserPreferencesToServer(prefs: UserPreferences): Promise<boolean> {
  const userId = await getUserId();
  if (!userId || !isSupabaseConfigured()) return false;
  try {
    const supabase = getSupabaseClient();
    const { error } = await supabase.from("user_preferences").upsert(
      {
        user_id: userId,
        preferences: prefs,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
    return !error;
  } catch {
    return false;
  }
}

/**
 * Full sync: pull from server, merge with local (newest-wins), write back
 * the merged result to both local storage and the server. Call this on
 * sign-in / app load to hydrate cross-device preferences.
 */
export async function syncUserPreferences(): Promise<UserPreferences> {
  const email = await getUserEmail();
  const local = loadLocalUserPreferences(email);
  const remote = await fetchUserPreferencesFromServer();

  if (!remote) {
    saveLocalUserPreferences(local, email);
    return local;
  }

  const localUpdatedAt = getLocalUpdatedAt(email);
  const merged = mergeUserPreferences(local, localUpdatedAt, remote.preferences, remote.updatedAt);
  saveLocalUserPreferences(merged, email);
  setLocalUpdatedAt(email, new Date().toISOString());

  if (JSON.stringify(merged) !== JSON.stringify(remote.preferences)) {
    await syncUserPreferencesToServer(merged);
  }

  return merged;
}

const UPDATED_AT_SUFFIX = ":updatedAt";

function getLocalUpdatedAt(userEmail?: string | null): string {
  try {
    return localStorage.getItem(getScopedKey(userEmail) + UPDATED_AT_SUFFIX) || "";
  } catch {
    return "";
  }
}

function setLocalUpdatedAt(userEmail: string | null, iso: string): void {
  try {
    localStorage.setItem(getScopedKey(userEmail) + UPDATED_AT_SUFFIX, iso);
  } catch {
    // ignore
  }
}

/**
 * Update a single preference key locally and push the full set to the server.
 * Returns the updated preferences. Fire-and-forget server sync: local is
 * always written first for instant UI feedback.
 */
export async function updateUserPreference<K extends keyof UserPreferences>(
  key: K,
  value: UserPreferences[K]
): Promise<UserPreferences> {
  const email = await getUserEmail();
  const current = loadLocalUserPreferences(email);
  const next = { ...current, [key]: value };
  saveLocalUserPreferences(next, email);
  setLocalUpdatedAt(email, new Date().toISOString());
  void syncUserPreferencesToServer(next);
  return next;
}
