import Redis from "ioredis";

/**
 * Minimal Redis command interface consumed by distributed rate limiting and
 * access-token revocation so tests can inject a lightweight fake without a
 * live Redis daemon.
 */
export interface RedisClientLike {
  eval(script: string, numkeys: number, ...args: Array<string | number>): Promise<unknown>;
  set(key: string, value: string, expiryMode: "PX", timeMs: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  quit(): Promise<unknown>;
}

let sharedClient: RedisClientLike | null = null;
let sharedClientUrl: string | null = null;
let testClientOverride: RedisClientLike | null | undefined = undefined;
let lastErrorLoggedAt = 0;

export function isRedisConfigured(): boolean {
  if (testClientOverride !== undefined) return testClientOverride !== null;
  return Boolean(process.env.REDIS_URL && process.env.REDIS_URL.trim().length > 0);
}

/**
 * Returns the shared Redis client when `REDIS_URL` is configured, or `null`
 * when running without Redis (local dev / single-instance fallback).
 */
export function getRedisClient(): RedisClientLike | null {
  if (testClientOverride !== undefined) {
    return testClientOverride;
  }

  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    return null;
  }

  if (sharedClient && sharedClientUrl === url) {
    return sharedClient;
  }

  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 3000,
    lazyConnect: false,
  });

  client.on("error", (err: Error) => {
    const now = Date.now();
    // Throttle connection error logs to avoid log storms during a Redis outage.
    if (now - lastErrorLoggedAt >= 15_000) {
      lastErrorLoggedAt = now;
      console.error("[redis] Connection error:", err.message);
    }
  });

  sharedClient = client as unknown as RedisClientLike;
  sharedClientUrl = url;
  return sharedClient;
}

export async function closeRedisClient(): Promise<void> {
  const current = sharedClient;
  sharedClient = null;
  sharedClientUrl = null;
  if (!current) return;
  try {
    await current.quit();
  } catch {
    // Best-effort close during shutdown.
  }
}

export function __setRedisClientForTests(client: RedisClientLike | null | undefined): void {
  testClientOverride = client;
}
