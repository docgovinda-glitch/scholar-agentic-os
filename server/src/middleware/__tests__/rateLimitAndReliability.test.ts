import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  rateLimit,
  getBaseIp,
  isCloudflareIp,
  __resetRateLimitStore,
  __getRateLimitStoreSize,
  MAX_RATE_LIMIT_ENTRIES,
} from "../rateLimit.ts";
import { __setRedisClientForTests, type RedisClientLike } from "../../redisClient.ts";
import { memoryDecks, setMemoryDeck, MAX_MEMORY_DECKS } from "../../../routes/presentations.ts";
import { app } from "../../../../server.ts";

function createFakeRedis(): RedisClientLike {
  const kv = new Map<string, { val: string; expiresAt: number }>();
  return {
    async eval(_script: string, _numkeys: number, ...args: Array<string | number>) {
      const key = String(args[0]);
      const windowMs = Number(args[1]);
      const now = Date.now();
      const existing = kv.get(key);
      if (!existing || existing.expiresAt <= now) {
        kv.set(key, { val: "1", expiresAt: now + windowMs });
        return [1, windowMs];
      }
      const nextCount = Number(existing.val) + 1;
      existing.val = String(nextCount);
      return [nextCount, Math.max(1, existing.expiresAt - now)];
    },
    async set(key: string, value: string, _mode: "PX", timeMs: number) {
      kv.set(key, { val: value, expiresAt: Date.now() + timeMs });
      return "OK";
    },
    async get(key: string) {
      const entry = kv.get(key);
      if (!entry || entry.expiresAt <= Date.now()) {
        kv.delete(key);
        return null;
      }
      return entry.val;
    },
    async del(...keys: string[]) {
      let count = 0;
      for (const k of keys) if (kv.delete(k)) count++;
      return count;
    },
    async quit() {
      return "OK";
    },
  };
}

describe("Rate limiting & reliability guards (F-09, F-17)", () => {
  beforeEach(() => {
    __setRedisClientForTests(undefined);
    __resetRateLimitStore();
    memoryDecks.clear();
  });

  afterEach(() => {
    __setRedisClientForTests(undefined);
    vi.restoreAllMocks();
  });

  it("configures Express with trust proxy = 1", () => {
    expect(app.get("trust proxy")).toBe(1);
  });

  it("keeps a separate counter per limiter (other API traffic does not use up the login limit)", () => {
    const general = rateLimit({ windowMs: 60_000, max: 100, limitBy: "ip" });
    const login = rateLimit({ windowMs: 60_000, max: 5, limitBy: "ip" });
    const req = { ip: "198.51.100.7", headers: {}, get: () => undefined };
    let status = 200;
    const res = { status(c: number) { status = c; return this; }, json() { return this; } };
    let passed = 0;
    // Ten ordinary requests through the general limiter…
    for (let i = 0; i < 10; i++) general(req, res, () => passed++);
    expect(passed).toBe(10);
    // …must not count against the login limiter: the first 5 logins pass.
    let logins = 0;
    for (let i = 0; i < 5; i++) login(req, res, () => logins++);
    expect(logins).toBe(5);
    // And the login limit itself still applies.
    login(req, res, () => logins++);
    expect(logins).toBe(5);
    expect(status).toBe(429);
  });

  it("does NOT allow rotating User-Agent to bypass IP rate limits", () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 3, limitBy: "ip" });
    let statusSent = 200;
    let nextCount = 0;

    const makeRes = () => ({
      status(code: number) {
        statusSent = code;
        return this;
      },
      json() {
        return this;
      },
    });

    for (let i = 1; i <= 4; i++) {
      statusSent = 200;
      limiter(
        {
          ip: "203.0.113.42",
          headers: { "user-agent": `BotRotate/${i}.0` },
          get: (h: string) => (h.toLowerCase() === "user-agent" ? `BotRotate/${i}.0` : undefined),
        },
        makeRes(),
        () => {
          nextCount++;
        }
      );
    }

    expect(nextCount).toBe(3);
    expect(statusSent).toBe(429);
  });

  it("does NOT allow a spoofed X-Forwarded-For or spoofed CF-Connecting-IP to create a new bucket", () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 1, limitBy: "ip" });
    let statusSent = 200;
    const makeRes = () => ({
      status(code: number) {
        statusSent = code;
        return this;
      },
      json() {
        return this;
      },
    });

    // Request 1: Attacker at 198.51.100.7 sends spoofed prefix 203.0.113.1
    // Render appends 198.51.100.7 as the right-most hop.
    limiter(
      {
        headers: {
          "x-forwarded-for": "203.0.113.1, 198.51.100.7",
          "cf-connecting-ip": "192.0.2.99",
        },
      },
      makeRes(),
      () => {}
    );
    expect(statusSent).toBe(200);

    // Request 2: Same attacker rotates spoofed X-Forwarded-For prefix AND CF-Connecting-IP.
    // Because 198.51.100.7 is not a Cloudflare edge IP, both spoofed values are ignored.
    limiter(
      {
        headers: {
          "x-forwarded-for": "203.0.113.2, 203.0.113.3, 198.51.100.7",
          "cf-connecting-ip": "192.0.2.100",
        },
      },
      makeRes(),
      () => {}
    );
    expect(statusSent).toBe(429);
  });

  it("extracts real client IP when the connecting hop to Render is a verified Cloudflare edge IP", () => {
    expect(isCloudflareIp("172.64.0.15")).toBe(true);
    expect(isCloudflareIp("198.51.100.7")).toBe(false);

    // Hop chain: [spoofed client header, real client IP added by Cloudflare, Cloudflare edge IP added by Render]
    const reqWithCf = {
      headers: {
        "x-forwarded-for": "1.2.3.4, 198.51.100.7, 172.64.0.15",
        "cf-connecting-ip": "198.51.100.7",
      },
    };
    expect(getBaseIp(reqWithCf)).toBe("198.51.100.7");

    // Even without cf-connecting-ip, when right-most hop is Cloudflare, it takes hops[length - 2] (not spoofed hops[0])
    const reqWithCfNoHeader = {
      headers: {
        "x-forwarded-for": "1.2.3.4, 198.51.100.7, 172.64.0.15",
      },
    };
    expect(getBaseIp(reqWithCfNoHeader)).toBe("198.51.100.7");
  });

  it("caps in-memory rate-limit store at MAX_RATE_LIMIT_ENTRIES", () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 5, limitBy: "ip" });
    const dummyRes = {
      status() {
        return this;
      },
      json() {
        return this;
      },
    };

    for (let i = 0; i < MAX_RATE_LIMIT_ENTRIES + 50; i++) {
      limiter({ ip: `192.0.2.${i}` }, dummyRes, () => {});
    }

    expect(__getRateLimitStoreSize()).toBe(MAX_RATE_LIMIT_ENTRIES);
  });

  it("caps memoryDecks at MAX_MEMORY_DECKS with FIFO eviction", () => {
    for (let i = 0; i < MAX_MEMORY_DECKS + 15; i++) {
      setMemoryDeck(`deck-${i}`, {
        id: `deck-${i}`,
        title: `Deck ${i}`,
        slides: [],
      });
    }

    expect(memoryDecks.size).toBe(MAX_MEMORY_DECKS);
    expect(memoryDecks.has("deck-0")).toBe(false);
    expect(memoryDecks.has(`deck-${MAX_MEMORY_DECKS + 14}`)).toBe(true);
  });

  it("persists rate-limit counters in Redis across multi-instance / restarted limiters sharing a prefix", async () => {
    const fakeRedis = createFakeRedis();
    __setRedisClientForTests(fakeRedis);

    // Simulate two independent server instances (or before/after process restart)
    const instanceA = rateLimit({ prefix: "auth-login", windowMs: 60_000, max: 3, limitBy: "ip" });
    const instanceB = rateLimit({ prefix: "auth-login", windowMs: 60_000, max: 3, limitBy: "ip" });

    const req = { ip: "198.51.100.55", headers: {} };
    let lastStatus = 200;
    let lastBody: Record<string, unknown> | undefined;
    const makeRes = () => ({
      status(code: number) {
        lastStatus = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        lastBody = payload;
        return this;
      },
    });

    let passed = 0;
    await instanceA(req, makeRes(), () => passed++);
    await instanceA(req, makeRes(), () => passed++);
    // Reset local in-memory store completely to simulate process restart / pod switch
    __resetRateLimitStore();
    await instanceB(req, makeRes(), () => passed++);
    expect(passed).toBe(3);

    // 4th attempt on instanceB hits the shared Redis ceiling
    await instanceB(req, makeRes(), () => passed++);
    expect(passed).toBe(3);
    expect(lastStatus).toBe(429);
    expect(lastBody?.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(typeof lastBody?.retryAfter).toBe("number");
  });

  it("falls back to local in-memory enforcement (never fails open) if Redis throws transiently", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const brokenRedis: RedisClientLike = {
      eval: async () => {
        throw new Error("ECONNRESET");
      },
      set: async () => "OK",
      get: async () => null,
      del: async () => 0,
      quit: async () => "OK",
    };
    __setRedisClientForTests(brokenRedis);

    const limiter = rateLimit({ prefix: "broken-redis-test", windowMs: 60_000, max: 2, limitBy: "ip" });
    const req = { ip: "198.51.100.88", headers: {} };
    let statusSent = 200;
    const res = {
      status(code: number) {
        statusSent = code;
        return this;
      },
      json() {
        return this;
      },
    };

    let allowed = 0;
    await limiter(req, res, () => allowed++);
    await limiter(req, res, () => allowed++);
    await limiter(req, res, () => allowed++);

    expect(allowed).toBe(2);
    expect(statusSent).toBe(429);
  });
});

