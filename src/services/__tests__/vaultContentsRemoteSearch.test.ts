// @vitest-environment jsdom
//
// The synced-mode (Supabase) Vault helpers: on-demand content hydration and
// the server-side search, with the Supabase client mocked so the request
// shapes — and the never-fetch-content_text contract of the search RPC — are
// asserted, the same way restProjectStore's tests assert PostgREST shapes.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { VaultItem } from "../vaultContents";

interface ChainResult {
  data: unknown;
  error: { message: string } | null;
}

let fromChain: ((table: string) => any) | null = null;
let rpcImpl: ((fn: string, args: Record<string, unknown>) => ChainResult) | null = null;

vi.mock("../supabaseClient", () => ({
  isSupabaseConfigured: () => true,
  getSupabaseClient: () => ({
    from: (table: string) => fromChain?.(table),
    rpc: (fn: string, args: Record<string, unknown>) => rpcImpl?.(fn, args),
  }),
}));

vi.mock("../userVault", () => ({
  hasVaultPassphraseOnThisDevice: async () => false,
  currentUserId: () => "11111111-1111-4111-8111-111111111111",
  verifyVaultPassphrase: async () => true,
}));

const { getVaultItemContents, searchVaultItemsSmart, searchVaultItems, setSessionUnlocked, lockVault } = await import("../vaultContents");

const USER = "11111111-1111-4111-8111-111111111111";

/** A chainable thenable builder that resolves to `result`. */
function chainable(result: ChainResult, onCalled?: (fn: string, arg: unknown) => void) {
  const o: any = {
    select: (cols: string) => {
      onCalled?.("select", cols);
      return o;
    },
    eq: () => o,
    in: () => o,
    order: () => o,
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return o;
}

const item = (over: Partial<VaultItem> = {}): VaultItem =>
  ({
    id: "id-1",
    title: "Attention Is All You Need",
    content: "transformers self-attention",
    citation: "Vaswani et al. 2017",
    createdAt: "2026-12-08T00:00:00Z",
    ...over,
  }) as VaultItem;

beforeEach(() => {
  setSessionUnlocked(true);
});

afterEach(() => {
  lockVault();
  fromChain = null;
  rpcImpl = null;
  vi.clearAllMocks();
});

describe("getVaultItemContents", () => {
  it("fetches only id and content_text for the asked ids, scoped to the user", async () => {
    const selects: string[] = [];
    fromChain = (table) => {
      if (table !== "user_vault_items") return chainable({ data: [], error: null });
      return chainable({ data: [{ id: "id-1", content_text: "full body" }, { id: "id-2", content_text: "" }], error: null }, (fn, arg) => {
        if (fn === "select") selects.push(arg as string);
      });
    };
    const out = await getVaultItemContents(USER, ["id-1", "id-2"]);
    expect(selects).toEqual(["id, content_text"]);
    expect(out).toEqual({ "id-1": "full body", "id-2": "" });
  });

  it("asks nothing for an empty id list and stays quiet on failure", async () => {
    fromChain = () => {
      throw new Error("should not be called");
    };
    expect(await getVaultItemContents(USER, [])).toEqual({});
  });
});

describe("searchVaultItemsSmart", () => {
  it("returns the items untouched for an empty query", async () => {
    const items = [item()];
    expect(await searchVaultItemsSmart(USER, items, "   ")).toBe(items);
  });

  it("searches through the search_vault_items RPC and keeps locally-held content", async () => {
    const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    rpcImpl = (fn, args) => {
      calls.push({ fn, args });
      return {
        data: [
          {
            id: "id-1",
            title: "Attention Is All You Need",
            source_type: "reference",
            citation: "Vaswani et al. 2017",
            metadata: {},
            created_at: "2026-12-08T00:00:00Z",
          },
        ],
        error: null,
      };
    };
    const out = await searchVaultItemsSmart(USER, [item()], "attention");
    expect(calls).toEqual([{ fn: "search_vault_items", args: { p_query: "attention" } }]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("id-1");
    // The RPC never returns content_text; the body the caller already had survives.
    expect(out[0].content).toBe("transformers self-attention");
    expect(out[0].sourceType).toBe("reference");
  });

  it("falls back to the local search when the RPC fails", async () => {
    rpcImpl = () => ({ data: null, error: { message: "Could not find the function" } });
    const out = await searchVaultItemsSmart(USER, [item(), item({ id: "id-2", title: "GPT-4 Technical Report", content: "scaling laws" })], "transformers");
    expect(out.map((i) => i.id)).toEqual(["id-1"]);
    // The local filter is exactly what the fallback used.
    expect(out).toEqual(searchVaultItems([item(), item({ id: "id-2", title: "GPT-4 Technical Report", content: "scaling laws" })], "transformers"));
  });
});
