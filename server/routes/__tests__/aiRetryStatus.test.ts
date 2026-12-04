/**
 * GET /api/ai/connections and POST /api/ai/retry — the recovery panel's "Retry now":
 * status reads the per-connection circuits without probing them; retry lifts the
 * pause on every connection of the request's keyring (the verify route's pattern:
 * a passed probe is breaker.success).
 */
import { describe, it, expect, vi } from "vitest";
import request from "supertest";

const TEST_USER_ID = "11111111-1111-4111-8111-111111111111";
vi.mock("../../src/middleware/auth.ts", () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { id: TEST_USER_ID, email: "test@example.com" };
    next();
  },
}));

import { app } from "../../../server.ts";
import { serverBreaker, serverBreakerKeys } from "../../src/ai/breaker.ts";
import { keyringToCandidates, type KeyringEntry } from "../../src/ai/keyring.ts";

const entry: KeyringEntry = { provider: "groq", via: "groq", model: "auto", apiKey: "test-key-123" };
const keyringHeader = Buffer.from(JSON.stringify([entry])).toString("base64url");
const [cand] = keyringToCandidates([entry]);
const keys = serverBreakerKeys(cand);

describe("GET /api/ai/connections", () => {
  it("reports the keyring's connections as ready when nothing is paused", async () => {
    await serverBreaker.success(keys.connection);
    const res = await request(app).get("/api/ai/connections").set("x-ai-keyring", keyringHeader);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const conn = res.body.connections.find((c: any) => c.id === "groq");
    expect(conn).toMatchObject({ state: "closed", retryInMs: 0 });
  });

  it("reports a paused connection with its reason and remaining cooldown", async () => {
    await serverBreaker.failure(keys.connection, { kind: "quota" });
    const res = await request(app).get("/api/ai/connections").set("x-ai-keyring", keyringHeader);
    expect(res.status).toBe(200);
    const conn = res.body.connections.find((c: any) => c.id === "groq");
    expect(conn.state).toBe("open");
    expect(conn.reason).toBe("quota");
    expect(conn.retryInMs).toBeGreaterThan(0);
    await serverBreaker.success(keys.connection);
  });

  it("is empty (not an error) when no keyring is sent", async () => {
    const res = await request(app).get("/api/ai/connections");
    expect(res.status).toBe(200);
    expect(res.body.connections).toEqual([]);
  });
});

describe("POST /api/ai/retry", () => {
  it("lifts the pause on the request's connections and returns the fresh status", async () => {
    await serverBreaker.failure(keys.connection, { kind: "auth" });
    await serverBreaker.failure(keys.model, { kind: "auth" });
    const before = await serverBreaker.peek(keys.connection);
    expect(before.allowed).toBe(false);

    const res = await request(app).post("/api/ai/retry").set("x-ai-keyring", keyringHeader);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.reset).toBeGreaterThanOrEqual(1);

    const after = await serverBreaker.peek(keys.connection);
    expect(after.allowed).toBe(true);
    const modelAfter = await serverBreaker.peek(keys.model);
    expect(modelAfter.allowed).toBe(true);
    const conn = res.body.connections.find((c: any) => c.id === "groq");
    expect(conn.state).toBe("closed");
  });

  it("with no keyring it resets nothing and still answers ok", async () => {
    const res = await request(app).post("/api/ai/retry");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, reset: 0 });
  });
});
