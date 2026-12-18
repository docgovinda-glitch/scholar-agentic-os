import { describe, expect, it } from "vitest";
import { route } from "../router";
import { CircuitBreaker, MemoryBreakerStore } from "../circuitBreaker";
import { ProviderHttpError } from "../errors";
import type { AdapterChunk, Candidate, ProviderAdapter, RouteRequest, RouterEvent } from "../types";

const req: RouteRequest = { requestId: "r", task: "drafting", messages: [{ role: "user", content: "hi" }], desiredOutputTokens: 2000, minOutputTokens: 200 };

const candidate = (n: number): Candidate => ({
  id: `byok:p${n}:m`, group: `p${n}`, lane: "byok", provider: "custom", model: "m",
  label: `connection ${n}`, contextWindow: 128_000, maxOutputTokens: 8_000, runsIn: "server", credential: { apiKey: "k" },
});

/** Every attempt takes 25 s of the request's patience and then fails. */
function slowFailure(clock: { t: number }): ProviderAdapter {
  return {
    async *stream(): AsyncIterable<AdapterChunk> {
      clock.t += 25_000;
      throw new ProviderHttpError(500, "provider blew up");
    },
  };
}

async function run(chain: Candidate[]) {
  const clock = { t: 0 };
  const events: RouterEvent[] = [];
  for await (const e of route(req, chain, new AbortController().signal, {
    site: "server",
    adapters: { custom: slowFailure(clock) },
    breaker: new CircuitBreaker(new MemoryBreakerStore()),
    sleep: async () => {},
    now: () => clock.t,
    retry: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0, maxWaitMs: 0 },
  })) events.push(e);
  return events;
}

describe("patience grows with the chain", () => {
  it("tries every configured connection even when each one times out", async () => {
    const chain = Array.from({ length: 10 }, (_, i) => candidate(i + 1));
    const events = await run(chain);
    const attempted = events.filter((e): e is Extract<RouterEvent, { type: "attempt_start" }> => e.type === "attempt_start");
    // 10 attempts × 25 s is 250 s: more than the old flat 150 s, which left the last four
    // connections of a large keyring permanently untried.
    expect(attempted.map((e) => e.candidateId)).toEqual(chain.map((c) => c.id));
    expect(events.at(-1)).toMatchObject({ type: "error", code: "exhausted" });
  });

  it("still stops a short chain at the usual patience", async () => {
    const events = await run([candidate(1), candidate(2)]);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "exhausted" });
    expect((events.at(-1) as { message: string }).message).toContain("provider blew up");
  });
});
