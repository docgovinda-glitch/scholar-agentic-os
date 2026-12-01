import { describe, it, expect, afterEach, vi } from "vitest";
import { z } from "zod";
import { errorHandler } from "../errorHandler.ts";
import { SupabaseRestError } from "../../supabaseRest.ts";

function makeRes(headersSent = false) {
  return {
    headersSent,
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
}

describe("errorHandler environment gating", () => {
  const originalEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    vi.restoreAllMocks();
  });

  it("hides raw internal and database error details in production", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.NODE_ENV = "production";

    const pgErr = Object.assign(
      new Error('duplicate key value violates unique constraint "projects_pkey"'),
      { code: "23505", severity: "ERROR", table: "projects" }
    );
    const res1 = makeRes();
    errorHandler(pgErr, {} as never, res1 as never, vi.fn());
    expect(res1.statusCode).toBe(500);
    expect(res1.body).toEqual({ error: "Internal Server Error" });

    // SupabaseRestError with upstream 400 must not leak PostgREST column/table diagnostics
    const restErr = new SupabaseRestError(
      400,
      'profiles 400: {"code":"42703","message":"column profiles.secret_col does not exist"}'
    );
    const res2 = makeRes();
    errorHandler(restErr, {} as never, res2 as never, vi.fn());
    expect(res2.statusCode).toBe(500);
    expect(res2.body).toEqual({ error: "Internal Server Error" });
  });

  it("exposes error messages in non-production environments to aid local debugging", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.NODE_ENV = "development";

    const err = new Error("Connection refused to postgres:5432");
    const res = makeRes();
    errorHandler(err, {} as never, res as never, vi.fn());

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: "Connection refused to postgres:5432" });
  });

  it("preserves explicit expose=true 4xx client errors in production while hiding unexposed 4xx internals", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.NODE_ENV = "production";

    const exposed = Object.assign(new Error("Unsupported content encoding"), {
      status: 415,
      expose: true,
    });
    const resExposed = makeRes();
    errorHandler(exposed, {} as never, resExposed as never, vi.fn());
    expect(resExposed.statusCode).toBe(415);
    expect(resExposed.body).toEqual({ error: "Unsupported content encoding" });

    const unexposed = Object.assign(new Error("Internal upstream 404 path /secret/table"), {
      status: 404,
    });
    const resUnexposed = makeRes();
    errorHandler(unexposed, {} as never, resUnexposed as never, vi.fn());
    expect(resUnexposed.statusCode).toBe(404);
    expect(resUnexposed.body).toEqual({ error: "Request failed" });
  });

  it("omits ZodError schema issue internals in production while including them in development", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const schema = z.object({ count: z.number() });
    const parsed = schema.safeParse({ count: "not-a-number" });
    if (parsed.success) throw new Error("Expected Zod failure");

    process.env.NODE_ENV = "production";
    const prodRes = makeRes();
    errorHandler(parsed.error, {} as never, prodRes as never, vi.fn());
    expect(prodRes.statusCode).toBe(400);
    expect(prodRes.body).toEqual({ error: "Validation failed" });

    process.env.NODE_ENV = "development";
    const devRes = makeRes();
    errorHandler(parsed.error, {} as never, devRes as never, vi.fn());
    expect(devRes.statusCode).toBe(400);
    expect((devRes.body as { details?: unknown[] }).details?.length).toBeGreaterThan(0);
  });

  it("delegates to Express default handler when headers are already sent", () => {
    const next = vi.fn();
    const res = makeRes(true);
    const err = new Error("mid-stream failure");
    errorHandler(err, {} as never, res as never, next);
    expect(next).toHaveBeenCalledWith(err);
    expect(res.statusCode).toBe(0);
  });
});
