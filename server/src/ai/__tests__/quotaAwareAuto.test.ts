import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearLiveModelState, expandEntry, setLiveModelsFetch } from "../liveModels";
import { quotaEstimator, quotaKey } from "../quotaStore";
import type { KeyringEntry } from "../keyring";

const list = (ids: string[]) =>
  vi.fn(async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id, created: 1_790_000_000 })) }), { status: 200 }));
const entry = (extra: Partial<KeyringEntry> = {}): KeyringEntry => ({ provider: "groq", model: "auto", apiKey: "k", ...extra });

beforeEach(() => {
  clearLiveModelState();
  quotaEstimator.clear();
});

describe("quota-aware Auto-Mode (expandEntry)", () => {
  it("a model whose quota is known-exhausted no longer leads the auto pool; the model with room does", async () => {
    setLiveModelsFetch(list(["acme-chat-5", "acme-flash-5", "acme-pro-5"]) as unknown as typeof fetch);
    // The task's usual first pick is rate-limited right now.
    quotaEstimator.observeRateLimit(quotaKey({ group: "groq", provider: "groq", model: "acme-chat-5" }), 30_000, false);
    const r = await expandEntry(entry(), "drafting");
    expect(r.entries[0].model).not.toBe("acme-chat-5");
    expect(r.entries.map((e) => e.model)).toContain("acme-chat-5"); // demoted, never dropped
  });

  it("with nothing known about quota, the ordering is exactly today's (no invented data)", async () => {
    setLiveModelsFetch(list(["acme-chat-5", "acme-flash-5", "acme-pro-5"]) as unknown as typeof fetch);
    const withQuota = await expandEntry(entry(), "drafting");
    quotaEstimator.clear();
    const without = await expandEntry(entry({ apiKey: "k2" }), "drafting");
    expect(withQuota.entries.map((e) => e.model)).toEqual(without.entries.map((e) => e.model));
    expect(without.entries[0].model).toBe("acme-chat-5");
  });
});
