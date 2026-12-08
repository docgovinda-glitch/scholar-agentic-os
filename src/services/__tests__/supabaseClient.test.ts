import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

describe("supabaseClient", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("reports not configured when VITE_SUPABASE_URL/ANON_KEY are unset (current default env)", async () => {
    const { isSupabaseConfigured } = await import("../supabaseClient");
    expect(isSupabaseConfigured()).toBe(false);
  });

  it("throws a user-safe message and logs the actionable setup guidance to the console", async () => {
    const { getSupabaseClient } = await import("../supabaseClient");

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => getSupabaseClient()).toThrow(/account service is not available/);
    expect(() => getSupabaseClient()).not.toThrow(/VITE_SUPABASE_URL/);
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("VITE_SUPABASE_URL"));
    consoleSpy.mockRestore();
  });
});