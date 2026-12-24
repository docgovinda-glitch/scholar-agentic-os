import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { app } from "../../../server.ts";
import { scholarBrain } from "../../src/services/scholarBrain.ts";
import { __resetRateLimitStore } from "../../src/middleware/rateLimit.ts";
import { configureRouterBridge } from "../../src/ai/routerBridge.ts";
import { serverAdapters } from "../../src/ai/aiEndpointGuard.ts";
import { CircuitBreaker, MemoryBreakerStore } from "@ai-router/circuitBreaker.ts";
import type { AdapterChunk, ProviderAdapter } from "@ai-router/types.ts";
import { AI_HEADERS } from "../../test/aiTestKit.ts";

const TEST_JWT_SECRET = "paraphraser-route-test-secret-32-chars-min!!";
const USER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function mintJwt(): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: USER_ID,
      email: "scholar@example.com",
      role: "authenticated",
      aud: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", TEST_JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${sig}`;
}

describe("Paraphraser HTTP routes (/api/research-tools/paraphrase*)", () => {
  const originalJwtSecret = process.env.SUPABASE_JWT_SECRET;
  const originalSupabaseUrl = process.env.VITE_SUPABASE_URL;
  const originalServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let token: string;

  beforeAll(() => {
    process.env.SUPABASE_JWT_SECRET = TEST_JWT_SECRET;
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    token = mintJwt();
  });

  afterAll(() => {
    process.env.SUPABASE_JWT_SECRET = originalJwtSecret;
    process.env.VITE_SUPABASE_URL = originalSupabaseUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceKey;
    configureRouterBridge({
      adapters: serverAdapters(),
      breaker: new CircuitBreaker(new MemoryBreakerStore()),
    });
    vi.restoreAllMocks();
  });

  it("fails fast with ai_provider_required instead of hanging when no AI provider is connected", async () => {
    __resetRateLimitStore();
    const res = await request(app)
      .post("/api/research-tools/paraphrase")
      .set("Authorization", `Bearer ${token}`)
      .send({
        text: "Furthermore, artificial intelligence plays a crucial role in modern classrooms (Smith, 2024). Moreover, it delves into adaptive testing.",
        tone: "academic",
        strength: "deep",
        dialect: "en-GB",
        preserveCitations: true,
      });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("ai_provider_required");
  });

  it("runs multi-pass paraphrasing through scholarBrain and returns measured before/after metrics", async () => {
    __resetRateLimitStore();
    const runSpy = vi
      .spyOn(scholarBrain, "paraphraseText")
      .mockResolvedValueOnce({
        result:
          "Universities are changing how they teach with AI (Smith, 2024). Adaptive quizzes now adjust to each student's mistakes.",
        passesUsed: 2,
        before: {
          wordCount: 20,
          sentenceCount: 2,
          avgSentenceLength: 10,
          sentenceLengthStd: 1,
          burstinessScore: 0.1,
          flaggedPhrases: [
            { phrase: "Furthermore,", start: 0, end: 12, category: "transition" },
            { phrase: "plays a crucial role", start: 38, end: 58, category: "cliche" },
          ],
          clicheCount: 2,
          repetitiveOpeners: 1,
          passiveRatio: 0,
          lexicalDiversity: 0.9,
          emDashCount: 0,
          invisibleCharCount: 0,
          citations: ["(Smith, 2024)"],
          numbers: [],
        },
        after: {
          wordCount: 19,
          sentenceCount: 2,
          avgSentenceLength: 9.5,
          sentenceLengthStd: 2.5,
          burstinessScore: 0.26,
          flaggedPhrases: [],
          clicheCount: 0,
          repetitiveOpeners: 0,
          passiveRatio: 0,
          lexicalDiversity: 0.95,
          emDashCount: 0,
          invisibleCharCount: 0,
          citations: ["(Smith, 2024)"],
          numbers: [],
        },
        citationIntegrity: {
          totalCitations: 1,
          preservedCitations: 1,
          missingCitations: [],
          totalNumbers: 0,
          preservedNumbers: 0,
          missingNumbers: [],
        },
        model: "test-model",
      });

    const res = await request(app)
      .post("/api/research-tools/paraphrase")
      .set("Authorization", `Bearer ${token}`)
      .send({
        text: "Furthermore, artificial intelligence plays a crucial role in modern classrooms (Smith, 2024). Moreover, it delves into adaptive testing.",
        tone: "academic",
        strength: "deep",
        dialect: "en-GB",
        preserveCitations: true,
      });

    expect(res.status).toBe(200);
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(res.body.passesUsed).toBe(2);
    expect(res.body.after.clicheCount).toBe(0);
    expect(res.body.citationIntegrity.preservedCitations).toBe(1);
    runSpy.mockRestore();
  });

  it("validates short input with 400", async () => {
    __resetRateLimitStore();
    const res = await request(app)
      .post("/api/research-tools/paraphrase")
      .set("Authorization", `Bearer ${token}`)
      .send({ text: "Too short." });

    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe("string");
  });

  it("executes 3-pass surgical hotspot splicing in deep mode and rejects fact-dropping regressions", async () => {
    __resetRateLimitStore();
    const replies = [
      // Pass 1: drops clichés partially, still leaves "Furthermore," + participial tail on sentence 1
      "Furthermore, automated tutors track how cohorts progress across n = 240 students, thereby enabling rapid intervention (Smith, 2024). Short check. Across three trials, retention rose by 14.2% (p < 0.01) when weekly recall prompts replaced passive review.",
      // Pass 2: keeps facts, still has Sentence 0 hotspot ("Furthermore, ...")
      "Furthermore, automated tutors track cohort progress across n = 240 students, highlighting where learners stall (Smith, 2024). Short check. Across three trials, retention rose by 14.2% (p < 0.01) whenever weekly recall prompts replaced passive review.",
      // Pass 3 surgical JSON: replaces sentence 0 with clean human phrasing preserving n = 240 and (Smith, 2024)
      JSON.stringify({
        replacements: [
          {
            index: 0,
            rewrite: "Automated tutors flag stalling cohorts across n = 240 students (Smith, 2024).",
          },
        ],
      }),
    ];
    let callIdx = 0;
    const scriptedAdapter: ProviderAdapter = {
      async *stream(): AsyncGenerator<AdapterChunk> {
        const text = replies[callIdx++] ?? replies[replies.length - 1];
        yield { type: "text", text };
        yield { type: "finish", reason: "stop" };
      },
    };
    configureRouterBridge({
      adapters: { openai: scriptedAdapter },
      breaker: new CircuitBreaker(new MemoryBreakerStore()),
    });

    const res = await request(app)
      .post("/api/research-tools/paraphrase")
      .set("Authorization", `Bearer ${token}`)
      .set(AI_HEADERS)
      .send({
        text: "Furthermore, artificial intelligence plays a crucial role across n = 240 students (Smith, 2024), thereby enabling adaptive help. Moreover, retention rose by 14.2% (p < 0.01).",
        tone: "academic",
        strength: "deep",
        dialect: "en-GB",
        preserveCitations: true,
      });

    expect(res.status).toBe(200);
    expect(res.body.passesUsed).toBe(3);
    expect(res.body.result).toContain("Automated tutors flag stalling cohorts across n = 240 students (Smith, 2024).");
    expect(res.body.result).not.toMatch(/Furthermore,/);
    expect(res.body.citationIntegrity.missingCitations).toEqual([]);
    expect(res.body.citationIntegrity.missingNumbers).toEqual([]);
    expect(res.body.after.syntheticRiskScore).toBeLessThan(res.body.before.syntheticRiskScore);

    // Second check: Pareto gate rejects a Pass 2 output that drops (Smith, 2024)
    const regressionReplies = [
      "Universities track cohort progress across n = 240 students (Smith, 2024). Furthermore, retention rose by 14.2% (p < 0.01).",
      "Universities track cohort progress across student groups without citations or stats.",
    ];
    let regIdx = 0;
    const regAdapter: ProviderAdapter = {
      async *stream(): AsyncGenerator<AdapterChunk> {
        const text = regressionReplies[regIdx++] ?? regressionReplies[0];
        yield { type: "text", text };
        yield { type: "finish", reason: "stop" };
      },
    };
    configureRouterBridge({
      adapters: { openai: regAdapter },
      breaker: new CircuitBreaker(new MemoryBreakerStore()),
    });

    const regRes = await request(app)
      .post("/api/research-tools/paraphrase")
      .set("Authorization", `Bearer ${token}`)
      .set(AI_HEADERS)
      .send({
        text: "Furthermore, artificial intelligence plays a crucial role across n = 240 students (Smith, 2024). Moreover, retention rose by 14.2% (p < 0.01).",
        tone: "academic",
        strength: "balanced",
        dialect: "en-GB",
        preserveCitations: true,
      });

    expect(regRes.status).toBe(200);
    expect(regRes.body.passesUsed).toBe(1);
    expect(regRes.body.result).toContain("(Smith, 2024)");
    expect(regRes.body.citationIntegrity.missingCitations).toEqual([]);
  });
});
