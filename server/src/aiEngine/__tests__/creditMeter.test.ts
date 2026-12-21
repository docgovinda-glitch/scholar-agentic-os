// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";

const {
  getOrCreateWallet,
  canUsePlatformTokens,
  recordPlatformUsage,
  adminSetUserWallet,
  claimReferralBonus,
  startOfMonthUtc,
} = await import("../creditMeter");

interface DbState {
  settings: Record<string, unknown>;
  wallets: Map<string, Record<string, unknown>>;
  ledger: Array<Record<string, unknown>>;
}

let db: DbState;

function setupSupabaseMock() {
  global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.includes("/rest/v1/platform_pool_settings")) {
      if (method === "GET") return new Response(JSON.stringify([db.settings]), { status: 200 });
      if (method === "PATCH") {
        db.settings = { ...db.settings, ...body };
        return new Response(JSON.stringify([db.settings]), { status: 200 });
      }
      if (method === "POST") {
        db.settings = body;
        return new Response(JSON.stringify([db.settings]), { status: 201 });
      }
    }

    if (url.includes("/rest/v1/user_credit_wallets")) {
      const uidMatch = url.match(/user_id=eq\.([^&]+)/);
      const uid = uidMatch ? decodeURIComponent(uidMatch[1]) : undefined;
      if (method === "GET") {
        if (uid) {
          const row = db.wallets.get(uid);
          return new Response(JSON.stringify(row ? [row] : []), { status: 200 });
        }
        if (url.includes("status=eq.queued")) {
          const queued = [...db.wallets.values()].filter((w) => w.status === "queued");
          return new Response(JSON.stringify(queued), { status: 200 });
        }
        return new Response(JSON.stringify([...db.wallets.values()]), { status: 200 });
      }
      if (method === "POST") {
        db.wallets.set(body.user_id, body);
        return new Response(JSON.stringify([body]), { status: 201 });
      }
      if (method === "PATCH" && uid) {
        const cur = db.wallets.get(uid) ?? {};
        db.wallets.set(uid, { ...cur, ...body });
        return new Response(JSON.stringify([db.wallets.get(uid)]), { status: 200 });
      }
    }

    if (url.includes("/rest/v1/credit_ledger")) {
      if (method === "GET") {
        const uidMatch = url.match(/user_id=eq\.([^&]+)/);
        const reasonMatch = url.match(/reason=eq\.([^&]+)/);
        const uid = uidMatch ? decodeURIComponent(uidMatch[1]) : undefined;
        const reason = reasonMatch ? decodeURIComponent(reasonMatch[1]) : undefined;
        const rows = db.ledger.filter(
          (r) => (!uid || r.user_id === uid) && (!reason || r.reason === reason)
        );
        return new Response(JSON.stringify(rows), { status: 200 });
      }
      if (method === "POST") {
        db.ledger.push({ id: `led-${db.ledger.length + 1}`, ...body });
        return new Response(JSON.stringify([body]), { status: 201 });
      }
    }

    if (url.includes("/rest/v1/admin_audit_log") && method === "POST") {
      return new Response(JSON.stringify([body]), { status: 201 });
    }

    return new Response("[]", { status: 200 });
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  db = {
    settings: {
      id: "default",
      free_monthly_cap_usd: 5,
      premium_seed_cap_usd: 5,
      free_grant_tokens: 50_000,
      premium_weekly_tokens: 1_000_000,
      credits_per_token: 2,
      free_spent_usd: 0,
      premium_spent_usd: 0,
      period_start: startOfMonthUtc().toISOString(),
      updated_at: new Date().toISOString(),
    },
    wallets: new Map(),
    ledger: [],
  };
  setupSupabaseMock();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("creditMeter", () => {
  it("grants 50,000 real tokens (100,000 Credits) to a new free user while under the $5 cap", async () => {
    const w = await getOrCreateWallet("u-free-1");
    expect(w.tier).toBe("free");
    expect(w.status).toBe("active");
    expect(w.tokenBalance).toBe(50_000);
    expect(w.creditsBalance).toBe(100_000);
  });

  it("places new free users into a FIFO queue when the $5 monthly free pool is full", async () => {
    db.settings.free_spent_usd = 5.0;
    const w1 = await getOrCreateWallet("u-queued-1");
    const w2 = await getOrCreateWallet("u-queued-2");

    expect(w1.status).toBe("queued");
    expect(w1.queuePosition).toBe(1);
    expect(w1.creditsBalance).toBe(0);

    expect(w2.status).toBe("queued");
    expect(w2.queuePosition).toBe(2);

    const gate = await canUsePlatformTokens("u-queued-1");
    expect(gate.allowed).toBe(false);
    expect(gate.reason).toMatch(/queue/i);
  });

  it("activates queued free users when the month rolls over", async () => {
    db.settings.free_spent_usd = 5.0;
    await getOrCreateWallet("u-queued-1");
    // Simulate previous month
    db.settings.period_start = "2020-01-01T00:00:00.000Z";

    const w = await getOrCreateWallet("u-queued-1");
    expect(w.status).toBe("active");
    expect(w.tokenBalance).toBe(50_000);
    expect(w.creditsBalance).toBe(100_000);
  });

  it("deducts real tokens and records 2x credits in the ledger on usage", async () => {
    await getOrCreateWallet("u-free-1");
    await recordPlatformUsage({
      userId: "u-free-1",
      providerId: "mistral",
      model: "mistral-small-latest",
      inputTokens: 1_000,
      outputTokens: 500,
    });

    const w = await getOrCreateWallet("u-free-1");
    expect(w.tokenBalance).toBe(48_500);
    expect(w.creditsBalance).toBe(97_000);
    expect(Number(db.settings.free_spent_usd)).toBeGreaterThan(0);
    expect(db.ledger[db.ledger.length - 1].credits_delta).toBe(-3_000);
  });

  it("grants 1,000,000 tokens (2,000,000 Credits) when admin switches a user to Premium", async () => {
    const w = await adminSetUserWallet("u-prem-1", { tier: "premium" }, "admin-1");
    expect(w.tier).toBe("premium");
    expect(w.status).toBe("active");
    expect(w.tokenBalance).toBe(1_000_000);
    expect(w.creditsBalance).toBe(2_000_000);
    expect(w.periodResetAt).toBeTruthy();
  });

  it("auto-revokes Premium after 7 days (1 week)", async () => {
    await adminSetUserWallet("u-prem-exp", { tier: "premium" }, "admin-1");
    const row = db.wallets.get("u-prem-exp")!;
    // Simulate 8 days ago
    row.period_reset_at = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const w = await getOrCreateWallet("u-prem-exp");
    expect(w.tier).toBe("free");
    expect(w.status).toBe("exhausted");
    expect(w.tokenBalance).toBe(0);
    expect(w.creditsBalance).toBe(0);
    expect(w.periodResetAt).toBeNull();
  });

  it("revokes Premium immediately when admin clicks Revoke Premium", async () => {
    await adminSetUserWallet("u-prem-rev", { tier: "premium" }, "admin-1");
    const w = await adminSetUserWallet("u-prem-rev", { revokePremium: true }, "admin-1");
    expect(w.tier).toBe("free");
    expect(w.status).toBe("exhausted");
    expect(w.tokenBalance).toBe(0);
    expect(w.periodResetAt).toBeNull();
  });

  it("awards +50,000 Credits (+25,000 tokens) to both referrer and referred user once", async () => {
    await getOrCreateWallet("u-referrer");
    await getOrCreateWallet("u-referred");

    const first = await claimReferralBonus("u-referred", "u-referrer");
    expect(first.claimed).toBe(true);
    expect(first.bonusCredits).toBe(50_000);

    const wReferrer = await getOrCreateWallet("u-referrer");
    const wReferred = await getOrCreateWallet("u-referred");
    expect(wReferrer.tokenBalance).toBe(75_000);
    expect(wReferrer.creditsBalance).toBe(150_000);
    expect(wReferred.tokenBalance).toBe(75_000);
    expect(wReferred.creditsBalance).toBe(150_000);

    // Second claim from the same referred user must be rejected
    const second = await claimReferralBonus("u-referred", "u-referrer");
    expect(second.claimed).toBe(false);
    expect(second.reason).toMatch(/already claimed/i);
  });

  it("rejects self-referral", async () => {
    await getOrCreateWallet("u-self");
    const res = await claimReferralBonus("u-self", "u-self");
    expect(res.claimed).toBe(false);
    expect(res.bonusCredits).toBe(0);
  });
});
