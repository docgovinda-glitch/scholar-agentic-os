import { describe, expect, it } from "vitest";
import { route } from "../router";
import { CircuitBreaker, MemoryBreakerStore } from "../circuitBreaker";
import { ProviderHttpError } from "../errors";
import type { AdapterChunk, Candidate, ProviderAdapter, RouteRequest, RouterEvent } from "../types";

const req: RouteRequest = { requestId: "r", task: "drafting", messages: [{ role: "user", content: "hi" }], desiredOutputTokens: 2000, minOutputTokens: 200 };

const local: Candidate = {
  id: "local:ollama:l", group: "ollama", lane: "local", provider: "ollama", model: "l",
  label: "local", contextWindow: 128_000, maxOutputTokens: 8_000, runsIn: "browser",
};
const cloud: Candidate = {
  id: "byok:a:m", group: "a", lane: "byok", provider: "custom", model: "m",
  label: "cloud", contextWindow: 128_000, maxOutputTokens: 8_000, runsIn: "server", credential: { apiKey: "k" },
};
const cloudSecond: Candidate = { ...cloud, id: "byok:b:m2", group: "b", label: "cloud second", credential: { apiKey: "k2" } };

const answers: ProviderAdapter = {
  async *stream(): AsyncIterable<AdapterChunk> {
    yield { type: "text", text: "answer" };
    yield { type: "done", finishReason: "stop" };
  },
};

async function events(chain: Candidate[], site: "server" | "browser", adapters: Record<string, ProviderAdapter>) {
  const out: RouterEvent[] = [];
  for await (const e of route(req, chain, new AbortController().signal, {
    site,
    adapters,
    breaker: new CircuitBreaker(new MemoryBreakerStore()),
    sleep: async () => {},
  })) out.push(e);
  return out;
}

describe("the models a step can run come first", () => {
  it("tries a server-reachable model behind a device-local one instead of handing off straight away", async () => {
    const out = await events([local, cloud], "server", { custom: answers });
    expect(out).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "candidate_skipped", candidateId: "local:ollama:l", reason: "runs_elsewhere" }),
    ]));
    expect(out.at(-1)).toMatchObject({ type: "done", candidateId: "byok:a:m" });
    expect(out.some((e) => e.type === "handoff")).toBe(false);
  });

  it("still hands off when every remaining model runs on the user's device", async () => {
    const out = await events([local], "server", {});
    expect(out.at(-1)).toMatchObject({ type: "handoff", to: "local:ollama:l" });
  });

  it("hands off to the device model once the server-reachable ones have failed", async () => {
    const fails: ProviderAdapter = { async *stream(): AsyncIterable<AdapterChunk> { throw new ProviderHttpError(402, "Insufficient credits"); } };
    const out = await events([local, cloud, cloudSecond], "server", { custom: fails });
    const last = out.at(-1) as Extract<RouterEvent, { type: "handoff" }>;
    expect(last.type).toBe("handoff");
    expect(last.to).toBe("local:ollama:l");
    expect(last.reason).toContain("cloud second failed");
  });
});
