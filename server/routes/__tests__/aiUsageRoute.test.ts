/**
 * GET /api/ai/usage — the only read path to the server-owned ai_usage ledger:
 * answers with the signed-in user's summary and never without auth.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";

const TEST_USER_ID = "11111111-1111-4111-8111-111111111111";
vi.mock("../../src/middleware/auth.ts", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (req.headers["x-test-no-auth"]) return res.status(401).json({ error: "unauthorized" });
    req.user = { id: TEST_USER_ID, email: "test@example.com" };
    next();
  },
}));

import { app } from "../../../server.ts";
import { setUsageLedgerSink, type UsageLedgerSink } from "../../src/ai/usageLedger.ts";

const summary = {
  today: { requests: 3, inputTokens: 300, outputTokens: 120, estCostUsd: 0.01, byTier: { free: { requests: 2, inputTokens: 200, outputTokens: 80, estCostUsd: 0 }, paid: { requests: 1, inputTokens: 100, outputTokens: 40, estCostUsd: 0.01 } } },
  week: { requests: 9, inputTokens: 900, outputTokens: 360, estCostUsd: 0.03 },
  month: { requests: 40, inputTokens: 4000, outputTokens: 1600, estCostUsd: 0.2 },
  connections: [{ keyAlias: "groq", provider: "groq", tier: "free", requests: 2, inputTokens: 200, outputTokens: 80, estCostUsd: 0, lastUsedAt: "2026-12-04T10:00:00Z" }],
  routeLog: [{ ts: "2026-12-04T10:00:00Z", provider: "groq", model: "auto", outcome: "success", inputTokens: 100, outputTokens: 40 }],
};

beforeEach(() => {
  const sink: UsageLedgerSink = { write: async () => {}, summarize: async () => summary, purge: async () => {} };
  setUsageLedgerSink(sink);
});

describe("GET /api/ai/usage", () => {
  it("returns the signed-in user's usage summary", async () => {
    const res = await request(app).get("/api/ai/usage");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.today.requests).toBe(3);
    expect(res.body.today.byTier.paid.outputTokens).toBe(40);
    expect(res.body.routeLog).toHaveLength(1);
    expect(res.body.connections[0].keyAlias).toBe("groq");
  });

  it("rejects unauthenticated requests", async () => {
    const res = await request(app).get("/api/ai/usage").set("x-test-no-auth", "1");
    expect(res.status).toBe(401);
  });

  it("answers 503 when the ledger is unavailable (no sink)", async () => {
    setUsageLedgerSink(null);
    const res = await request(app).get("/api/ai/usage");
    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
  });
});
