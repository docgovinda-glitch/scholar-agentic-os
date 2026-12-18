import { describe, expect, it } from "vitest";
import type { AiTier, Candidate } from "../types";
import { DEFAULT_TIER_ORDER, catalogTier, keyTierFor, orderTiers, parseTierOrder, tierOf, tierOrderFromPrefs, tierOrderHeader } from "../tierCascade";

const c = (over: Partial<Candidate> & Pick<Candidate, "id" | "provider" | "model">): Candidate => ({
  lane: "byok",
  label: over.id,
  contextWindow: 128_000,
  maxOutputTokens: 8_192,
  runsIn: "server",
  ...over,
});

describe("parseTierOrder", () => {
  it("accepts a full permutation of the three tiers", () => {
    expect(parseTierOrder("paid,free,local")).toEqual(["paid", "free", "local"]);
    expect(parseTierOrder(" local, paid , FREE ")).toEqual(["local", "paid", "free"]);
  });

  it("rejects partial orders, unknown tiers and duplicates", () => {
    expect(parseTierOrder("paid,free")).toBeUndefined();
    expect(parseTierOrder("free,free,paid")).toBeUndefined();
    expect(parseTierOrder("free,paid,premium")).toBeUndefined();
    expect(parseTierOrder("")).toBeUndefined();
    expect(parseTierOrder(undefined)).toBeUndefined();
    expect(parseTierOrder(null)).toBeUndefined();
  });

  it("reads the preference and writes the header", () => {
    expect(tierOrderFromPrefs({ tierOrder: "paid,free,local" })).toEqual(["paid", "free", "local"]);
    expect(tierOrderFromPrefs({ tierOrder: "bogus" })).toBeUndefined();
    expect(tierOrderFromPrefs(undefined)).toBeUndefined();
    expect(tierOrderHeader(["local", "paid", "free"])).toBe("local,paid,free");
  });
});

describe("tier classification", () => {
  it("catalog hint: freemium providers are free, funded ones paid, by catalog id or wire id", () => {
    expect(catalogTier("gemini")).toBe("free");
    expect(catalogTier("groq")).toBe("free");
    expect(catalogTier("openrouter")).toBe("free");
    expect(catalogTier("openai")).toBe("paid");
    // Wire protocol ids map back to the catalog ("anthropic" -> "claude").
    expect(catalogTier("anthropic")).toBe("paid");
    expect(catalogTier("google")).toBe("free");
    expect(catalogTier("totally-unknown")).toBe("free");
  });

  it("the person's declaration wins, per key including backup slots", () => {
    expect(keyTierFor("openai", { openaiTier: "free" })).toBe("free");
    expect(keyTierFor("openai#2", { "openai#2Tier": "paid" })).toBe("paid");
    // Undeclared: catalog hint, backup slot stripped before the lookup.
    expect(keyTierFor("openai#2", {})).toBe("paid");
    expect(keyTierFor("gemini", undefined)).toBe("free");
  });

  it("candidates: local lane is the local tier; cloud candidates carry their declared tier, else the catalog's", () => {
    expect(tierOf({ lane: "local", provider: "ollama" })).toBe("local");
    expect(tierOf({ lane: "byok", provider: "custom", group: "openai", tier: "paid" })).toBe("paid");
    expect(tierOf({ lane: "byok", provider: "custom", group: "groq#2" })).toBe("free");
    expect(tierOf({ lane: "byok", provider: "custom", group: "cerebras#2" })).toBe("paid");
    expect(tierOf({ lane: "byok", provider: "openai" })).toBe("paid");
  });
});

describe("orderTiers", () => {
  it("default order puts free cloud keys before paid, paid before local", () => {
    const chain = orderTiers(
      [
        c({ id: "b:paid", provider: "openai", tier: "paid" }),
        c({ id: "a:local", lane: "local", provider: "ollama", runsIn: "browser" }),
        c({ id: "c:free", provider: "custom", group: "groq" }),
      ],
      "drafting",
    );
    expect(chain.map((x) => x.id)).toEqual(["c:free", "b:paid", "a:local"]);
  });

  it("the person's tier order wins: local before paid", () => {
    const chain = orderTiers(
      [
        c({ id: "b:paid", provider: "openai", tier: "paid" }),
        c({ id: "a:local", lane: "local", provider: "ollama", runsIn: "server" }),
      ],
      "drafting",
      { tierOrder: ["local", "paid", "free"] },
    );
    expect(chain.map((x) => x.id)).toEqual(["a:local", "b:paid"]);
  });

  it("strict mode keeps the person's order inside a tier; nothing is dropped; empty chains stay empty", () => {
    const cs = [
      c({ id: "b:paid", provider: "openai", tier: "paid" }),
      c({ id: "a:free", provider: "custom", group: "groq" }),
      c({ id: "c:free2", provider: "custom", group: "cerebras", tier: "free" }),
    ];
    const chain = orderTiers(cs, "drafting", { strict: true });
    expect(chain.map((x) => x.id)).toEqual(["a:free", "c:free2", "b:paid"]);
    expect(orderTiers([], "drafting")).toEqual([]);
  });

  it("cloud candidates without an explicit tier fall back to the catalog hint", () => {
    const chain = orderTiers(
      [
        c({ id: "openai-1", provider: "openai" }),
        c({ id: "groq-1", provider: "custom", group: "groq" }),
      ],
      "drafting",
    );
    expect(chain.map((x) => x.id)).toEqual(["groq-1", "openai-1"]);
  });

  it("always defaults to the documented order", () => {
    expect([...DEFAULT_TIER_ORDER]).toEqual(["free", "paid", "local"]);
    const tiers: AiTier[] = ["free", "paid", "local"];
    expect(tiers).toHaveLength(3);
  });
});

describe("orderTiers spend gate (never spend without asking)", () => {
  const cs = [
    c({ id: "a:free", provider: "custom", group: "groq" }),
    c({ id: "b:paid", provider: "openai", tier: "paid" }),
    c({ id: "d:local", lane: "local", provider: "ollama", runsIn: "browser" }),
  ];

  it("allowPaid (default) keeps the paid tier as a failover target", () => {
    expect(orderTiers(cs, "drafting").map((x) => x.id)).toEqual(["a:free", "b:paid", "d:local"]);
    expect(orderTiers(cs, "drafting", { allowPaid: true }).map((x) => x.id)).toEqual(["a:free", "b:paid", "d:local"]);
  });

  it("allowPaid: false turns the paid tier into a hard stop — paid candidates are dropped, free and local remain", () => {
    expect(orderTiers(cs, "drafting", { allowPaid: false }).map((x) => x.id)).toEqual(["a:free", "d:local"]);
  });

  it("with the gate on and no free/local candidates, the chain is empty (hard stop, no silent paid fallback)", () => {
    expect(orderTiers([c({ id: "b:paid", provider: "openai", tier: "paid" })], "drafting", { allowPaid: false })).toEqual([]);
  });
});
