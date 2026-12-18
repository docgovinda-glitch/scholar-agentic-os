import { describe, it, expect } from "vitest";
import { splitFreeTier } from "../freeTier";
import { parseLooseModelList } from "../modelListers";
import { recommendModels } from "../modelRecommendation";
import { classify, ProviderHttpError } from "../errors";

const live = new AbortController().signal;
const ids = (provider: string, list: string[]) => splitFreeTier(provider, list.map((id) => ({ id }))).models.map((m) => m.id);

describe("free-tier model filter", () => {
  it("keeps only Gemini's free families, under either provider id", () => {
    for (const p of ["gemini", "google"]) expect(ids(p, ["acme-9-pro", "acme-9-flash", "acme-9-flash-lite", "gemma-9"])).toEqual(["acme-9-flash", "acme-9-flash-lite", "gemma-9"]);
  });

  it("keeps only OpenRouter models priced at nothing, from the list's own prices", () => {
    const models = parseLooseModelList({ data: [
      { id: "a/paid", pricing: { prompt: "0.000003", completion: "0.000015" } },
      { id: "b/free", pricing: { prompt: "0", completion: "0" } },
      { id: "c/router", pricing: { prompt: "-1", completion: "-1" } },
      { id: "d/half", pricing: { prompt: "0", completion: "0.1" } },
      { id: "e/unpriced:free" },
    ] });
    const split = splitFreeTier("openrouter", models);
    expect(split.models.map((m) => m.id)).toEqual(["b/free", "e/unpriced:free"]);
    expect(split.paid).toEqual(["a/paid", "c/router", "d/half"]);
  });

  it("returns a provider without a rule whole", () => {
    expect(ids("openai", ["a", "b"])).toEqual(["a", "b"]);
    expect(ids("groq", ["a", "b"])).toEqual(["a", "b"]);
  });

  it("curates a short free-only aggregator list per vendor, so one vendor's version number does not hide another's", () => {
    const rec = recommendModels("openrouter", ["acme/one-9:free", "zeta/two-2:free"].map((id) => ({ id, free: true })));
    expect(rec.options.map((o) => o.id).sort()).toEqual(["acme/one-9:free", "zeta/two-2:free"]);
  });
});

describe("free-tier refusals", () => {
  it("a model with no allowance on this tier (limit: 0) is an unavailable model, not a spent key", () => {
    const msg = "You exceeded your current quota. Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: acme-pro";
    expect(classify(new ProviderHttpError(429, msg, {}, "RESOURCE_EXHAUSTED"), live).kind).toBe("model_unavailable");
  });

  it("Google's generic exhausted message is a rate limit", () => {
    expect(classify(new ProviderHttpError(429, "Resource has been exhausted (e.g. check quota).", {}, "RESOURCE_EXHAUSTED"), live).kind).toBe("rate_limit");
  });
});
