/**
 * The signed-in user, or null. Shared by features that need to scope
 * device-local or per-account work to the current Supabase session.
 */

import { getSupabaseClient, isSupabaseConfigured } from "./supabaseClient";

export async function currentUserId(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  const { data } = await getSupabaseClient().auth.getUser();
  return data.user?.id ?? null;
}
