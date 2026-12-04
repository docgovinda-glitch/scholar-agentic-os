import { describe, it, expect, beforeEach } from "vitest";
import { setLiveModelsFetch, clearLiveModelState } from "../liveModels";
import express from "express";
import request from "supertest";
import { aiRouteDecorator, cloudFailureReason, configureRouterBridge, keyringFromRequest, RouterExhaustedError, serverCannotUseLocal } from "../routerBridge";
import { brainRun, routerEventLog } from "../../services/scholarBrain";
import { sendAiFailure } from "../aiRouteErrors";
import { openSse } from "../../utils/sse";
import { requestCompleter } from "../browserHandoff";
import { CircuitBreaker, MemoryBreakerStore } from "../../../../src/platform/router/circuitBreaker";
import { ProviderHttpError } from "../../../../src/platform/router/errors";
import type { AdapterChunk, Candidate, ProviderAdapter } from "../../../../src/platform/router/types";

process.env.LLM_CHALLENGE_SECRET = "test-challenge-secret";
// No test reaches a real provider: model lists fail, so named models are trusted as given.
beforeEach(() => { clearLiveModelState(); setLiveModelsFetch((async () => { throw new Error("offline"); }) as unknown as typeof fetch); });
const SECRET = "sk-test-SECRET-1234567890";
const calls: string[] = [];
const fake: ProviderAdapter = {
  async *stream(c: Candidate): AsyncIterable<AdapterChunk> {
    calls.push(`${c.provider}:${c.model}`);
    if (c.model.startsWith("bad")) throw new ProviderHttpError(503, "Overloaded right now");
    yield { type: "text", text: `ok from ${c.model}` };
    yield { type: "usage", inputTokens: 3, outputTokens: 2 };
  },
};
const ring = (e: unknown[]) => Buffer.from(JSON.stringify(e)).toString("base64url");

function app() {
  const a = express();
  a.use(express.json());
  a.use(aiRouteDecorator);
  a.post("/step", async (req, res) => {
    try {
      const text = await brainRun(req, { task: "drafting", systemPrompt: "system", userPrompt: "user prompt", oneCall: true });
      res.json({ text });
    } catch (e) {
      sendAiFailure(res, e, "Step");
    }
  });
  a.post("/stream", async (req, res) => {
    const sse = openSse(res);
    await brainRun(req, { task: "drafting", systemPrompt: "system", userPrompt: "user prompt", handOff: false, onEvent: routerEventLog((event, data) => sse.send(data, event)) })
      .catch((e) => sse.send({ message: e.message }, "error"));
    sse.close();
  });
  return a;
}

beforeEach(() => {
  calls.length = 0;
  configureRouterBridge({ adapters: { openai: fake, anthropic: fake, google: fake }, breaker: new CircuitBreaker(new MemoryBreakerStore()) });
});

describe("existing AI steps through the router", () => {
  it("fails over across the user's keys and reports it in aiRoute, without echoing keys", async () => {
    const res = await request(app()).post("/step").set("x-ai-keyring", ring([{ provider: "openai", model: "bad-1", apiKey: SECRET }, { provider: "anthropic", model: "good-1", apiKey: SECRET }])).send({});
    expect(res.status).toBe(200);
    expect(res.body.text).toBe("ok from good-1");
    expect(res.body.aiRoute.answeredBy).toEqual({ label: "good-1 · your key", lane: "byok" });
    expect(res.body.aiRoute.notices.map((n: { kind: string }) => n.kind)).toContain("fallback");
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });


  it("the tier-order header reorders the chain: paid first when the person says so", async () => {
    const ring2 = ring([
      { provider: "google", via: "gemini", model: "free-1", apiKey: SECRET },
      { provider: "openai", model: "paid-1", apiKey: SECRET },
    ]);
    // Default (free first): the gemini connection answers.
    const freeFirst = await request(app()).post("/step").set("x-ai-keyring", ring2).send({});
    expect(freeFirst.body.text).toBe("ok from free-1");
    expect(freeFirst.body.aiRoute.notices).toEqual([]);
    // The person's order (paid first): the openai connection leads, without a fallback.
    const paidFirst = await request(app()).post("/step")
      .set("x-ai-keyring", ring2)
      .set("x-ai-tier-order", "paid,free,local")
      .send({});
    expect(paidFirst.body.text).toBe("ok from paid-1");
    expect(paidFirst.body.aiRoute.notices).toEqual([]);
    // A malformed header changes nothing: the default order still holds.
    const bad = await request(app()).post("/step")
      .set("x-ai-keyring", ring2)
      .set("x-ai-tier-order", "paid,paid")
      .send({});
    expect(bad.body.text).toBe("ok from free-1");
  });

  it("switches to a backup key of the same provider when the main key is out of quota, and reports it", async () => {
    const keyAware: ProviderAdapter = {
      async *stream(c: Candidate): AsyncIterable<AdapterChunk> {
        calls.push(`${c.id}`);
        if (c.credential?.apiKey === "main-key") throw new ProviderHttpError(429, "You exceeded your current quota, please check your billing details");
        yield { type: "text", text: "answered with the backup key" };
      },
    };
    configureRouterBridge({ adapters: { openai: keyAware } });
    const res = await request(app()).post("/step")
      .set("x-ai-keyring", ring([
        { provider: "openai", model: "m1", apiKey: "main-key" },
        { provider: "openai", model: "m1", apiKey: "backup-key", slot: 2, label: "m1 · backup key 2" },
      ])).send({});
    expect(res.status).toBe(200);
    expect(res.body.text).toBe("answered with the backup key");
    expect(calls).toEqual(["byok:openai:m1", "byok:openai:m1#2"]);
    expect(res.body.aiRoute.answeredBy.label).toBe("m1 · backup key 2");
    expect(res.body.aiRoute.notices.map((n: { text: string }) => n.text).join(" ")).toMatch(/quota/);
  });

  it("no AI connected says so, with nothing to hand to the browser", async () => {
    const res = await request(app()).post("/step").send({});
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ai_provider_required");
  });

  it("a provider failure is never silently handed to the browser: all keys failing is an error", async () => {
    const res = await request(app()).post("/step").set("x-ai-keyring", ring([{ provider: "openai", model: "bad-only", apiKey: SECRET }])).send({});
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/All connected AI models failed.*Overloaded/);
  });

  it("on a deployed server, a local model next in line is handed to the browser", async () => {
    const saved = process.env.ALLOW_SERVER_LOCAL_AI;
    process.env.ALLOW_SERVER_LOCAL_AI = "false"; // as in production
    try {
      const res = await request(app()).post("/step").set("x-ai-keyring", ring([{ provider: "openai", model: "bad-1", apiKey: SECRET }, { provider: "ollama", model: "llama" }])).send({});
      expect(res.status).toBe(426);
    } finally {
      if (saved === undefined) delete process.env.ALLOW_SERVER_LOCAL_AI; else process.env.ALLOW_SERVER_LOCAL_AI = saved;
    }
  });

  it("where the server can reach local models (development, self-hosted), it calls them itself", async () => {
    const saved = process.env.ALLOW_SERVER_LOCAL_AI;
    process.env.ALLOW_SERVER_LOCAL_AI = "true";
    configureRouterBridge({ adapters: { openai: fake, lmstudio: fake } });
    try {
      const res = await request(app()).post("/step").set("x-ai-keyring", ring([{ provider: "lmstudio", model: "stub" }])).send({});
      expect(res.status).toBe(200);
      expect(res.body.text).toBe("ok from stub");
      expect(res.body.aiRoute.answeredBy.lane).toBe("local");
    } finally {
      if (saved === undefined) delete process.env.ALLOW_SERVER_LOCAL_AI; else process.env.ALLOW_SERVER_LOCAL_AI = saved;
    }
  });

  it("streaming steps forward the switch as log and route events", async () => {
    const res = await request(app()).post("/stream").set("x-ai-keyring", ring([{ provider: "openai", model: "bad-1", apiKey: SECRET }, { provider: "anthropic", model: "good-1", apiKey: SECRET }]))
      .send({}).buffer(true).parse((r, cb) => { let d = ""; r.on("data", (c: Buffer) => (d += c)); r.on("end", () => cb(null, d)); });
    const text = res.body as string;
    expect(text).toMatch(/event: log\ndata: .*Switched from bad-1 · your key to good-1 · your key/);
    expect(text).toContain('event: route');
    expect(text).toContain('event: chunk\ndata: {"token":"ok from good-1"}');
  });


  it("a custom local-runner address is used, not the default (P1-13)", async () => {
    const saved = process.env.ALLOW_SERVER_LOCAL_AI;
    process.env.ALLOW_SERVER_LOCAL_AI = "true";
    const seen: Array<string | undefined> = [];
    const recorder: ProviderAdapter = {
      async *stream(c: Candidate): AsyncIterable<AdapterChunk> {
        seen.push(c.credential?.baseUrl);
        yield { type: "text", text: "ok" };
        yield { type: "usage", inputTokens: 1, outputTokens: 1 };
      },
    };
    configureRouterBridge({ adapters: { ollama: recorder } });
    try {
      const res = await request(app()).post("/step").set("x-ai-keyring", ring([{ provider: "ollama", model: "llama", baseUrl: "http://10.0.0.7:11500" }])).send({});
      expect(res.status).toBe(200);
      expect(seen).toEqual(["http://10.0.0.7:11500"]);
    } finally {
      if (saved === undefined) delete process.env.ALLOW_SERVER_LOCAL_AI; else process.env.ALLOW_SERVER_LOCAL_AI = saved;
    }
  });

  it("the server Completer streams tokens to a caller that asks", async () => {
    const tokens: string[] = [];
    const req = { headers: { "x-ai-keyring": ring([{ provider: "openai", model: "bad-1", apiKey: SECRET }, { provider: "anthropic", model: "good-1", apiKey: SECRET }]) }, body: {}, user: { id: "u1" } } as never;
    const out = await requestCompleter(req)({ taskClass: "drafting", userPrompt: "p", onToken: (t) => tokens.push(t) });
    expect(out.text).toBe("ok from good-1");
    expect(tokens.join("")).toContain("ok from good-1");
  });
});

describe("a local model after failed cloud connections", () => {
  it("reports the cloud failure instead of only saying the server cannot reach the computer", () => {
    const err = serverCannotUseLocal("gpt failed: Key was rejected");
    expect(err).toBeInstanceOf(RouterExhaustedError);
    expect(err.message).toContain("Key was rejected");
  });
  it("keeps the local-only message when there was no cloud connection to try", () => {
    expect(serverCannotUseLocal("").name).toBe("LocalModelUnreachableError");
    expect(cloudFailureReason({}, "Runs on your device")).toBe("");
  });
});
