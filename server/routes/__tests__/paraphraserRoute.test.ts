import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { app } from "../../../server.ts";
import { scholarBrain } from "../../src/services/scholarBrain.ts";
import { __resetRateLimitStore } from "../../src/middleware/rateLimit.ts";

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
});
