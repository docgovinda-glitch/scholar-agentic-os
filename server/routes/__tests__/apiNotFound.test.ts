import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { app } from "../../../server.ts";
import { __resetRateLimitStore } from "../../src/middleware/rateLimit.ts";

// Unmatched /api/* paths must answer as the API (JSON 404) instead of falling
// through to the SPA catch-all, which serves the app shell with a 200 and makes
// a missed route look like a success to any program calling the API.
beforeEach(() => {
  __resetRateLimitStore();
});

describe("unmatched /api routes", () => {
  it("GET returns a JSON 404, not the SPA shell", async () => {
    const res = await request(app).get("/api/definitely-not-a-route");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "API_ROUTE_NOT_FOUND" });
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });

  it("POST returns the same JSON 404", async () => {
    const res = await request(app).post("/api/definitely-not-a-route").send({});
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found", code: "API_ROUTE_NOT_FOUND" });
  });

  it("does not shadow real API routes", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("healthy");
  });
});
