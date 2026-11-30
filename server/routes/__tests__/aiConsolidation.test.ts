import { describe, it, expect, afterEach } from "vitest";
import { applyScholarGuardrails } from "../../../src/shared/scholarGuardrails.ts";
import { clearLiveModelState, isQuarantined, quarantineModel } from "../../src/ai/liveModels.ts";
import { buildChain } from "../../src/ai/routerBridge.ts";
import { setAccountAiSource } from "../../src/ai/accountAi.ts";
import { requestKeyring } from "../../src/ai/routerBridge.ts";

afterEach(() => { clearLiveModelState(); setAccountAiSource(undefined); });

describe("one AI pipeline", () => {
  it("a model retired on a backup key stays skipped for that key", () => {
    quarantineModel({ group: "openrouter#2", provider: "custom", model: "acme/one", credential: { apiKey: "k2" } });
    expect(isQuarantined("openrouter", "k2", "acme/one")).toBe(true);
    expect(isQuarantined("openrouter", "k1", "acme/one")).toBe(false);
  });

  it("a new device with no key header still gets a chain from the account's saved keys", async () => {
    setAccountAiSource({ load: async () => ({ settings: { provider: "ollama", preferences: { ollamaModel: "acme-local", ollamaEnabled: "true" } }, keys: [] }) });
    const req = { headers: {}, user: { id: "u1" } };
    const { chain } = await buildChain(req, "drafting", await requestKeyring(req as never));
    expect(chain.map((c) => c.model)).toEqual(["acme-local"]);
  });
});

describe("guardrails and machine-readable answers", () => {
  const rewrite = (t: string) => applyScholarGuardrails(t).text;

  it("leaves JSON exactly as the model wrote it, bare or fenced", () => {
    for (const json of ['{"color":"center","behavior":"pivotal"}', '```json\n[{"organization":"delve"}]\n```']) expect(rewrite(json)).toBe(json);
  });

  it("still rewrites prose, including prose that starts with a citation bracket", () => {
    expect(rewrite("[1] The color is pivotal.")).toBe("[1] The colour is central.");
    expect(rewrite("[CITE:a] behavior")).toBe("[CITE:a] behaviour");
  });
});
