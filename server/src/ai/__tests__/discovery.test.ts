import { describe, it, expect, beforeEach, vi } from "vitest";
import { clearLiveModelState, setLiveModelsFetch, liveModelsFor, registerConnection, registeredConnections, healthFor, quarantineModel } from "../liveModels";
import { sweepOnce, startDiscoverySweeper, stopDiscoverySweeper } from "../discovery";
import type { KeyringEntry } from "../keyring";

beforeEach(() => {
  vi.restoreAllMocks();
  clearLiveModelState();
  stopDiscoverySweeper();
});

const entry = (over: Partial<KeyringEntry> = {}): Pick<KeyringEntry, "provider" | "via" | "apiKey" | "baseUrl"> => ({
  provider: "custom",
  via: "groq",
  apiKey: "gsk-test-1234567890",
  ...over,
});

const okList = (ids: string[]) => (async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id, created: 1_790_000_000 })) }), { status: 200 })) as unknown as typeof fetch;

describe("passive registration", () => {
  it("a listing registers its connection for the sweeper", async () => {
    setLiveModelsFetch(okList(["a-model"]));
    await liveModelsFor(entry());
    expect(registeredConnections()).toEqual([entry()]);
  });

  it("registerConnection prunes oldest-first at the cap", () => {
    for (let i = 0; i < 505; i++) registerConnection({ provider: "custom", via: `p${i}`, apiKey: `key-${i}` });
    expect(registeredConnections()).toHaveLength(500);
    expect(registeredConnections()[0].via).toBe("p5");
    expect(registeredConnections()[499].via).toBe("p504");
  });
});

describe("stale-list resilience", () => {
  it("a provider that stops answering keeps its last good list, marked stale; a forced listing tells the truth", async () => {
    let down = false;
    setLiveModelsFetch((async () => {
      if (down) throw new Error("connection refused");
      return new Response(JSON.stringify({ data: [{ id: "good-model", created: 1_790_000_000 }] }), { status: 200 });
    }) as unknown as typeof fetch);
    const e = entry();
    const first = await liveModelsFor(e, true);
    expect(first.ok).toBe(true);
    expect((first as { staleAt?: number }).staleAt).toBeUndefined();

    // Past the listing TTL (6 h), so the next non-forced listing must go to the wire.
    vi.useFakeTimers();
    vi.advanceTimersByTime(7 * 60 * 60_000);
    down = true;
    const stale = await liveModelsFor(e);
    vi.useRealTimers();
    expect(stale.ok).toBe(true);
    expect((stale as { models: unknown }).models).toEqual([expect.objectContaining({ id: "good-model" })]);
    expect((stale as { staleAt?: number }).staleAt).toBeGreaterThan(0);

    // A forced listing (verification) reports the failure instead of stale data.
    const forced = await liveModelsFor(e, true);
    expect(forced.ok).toBe(false);
    expect(forced).toMatchObject({ error: "Could not reach the provider to list its models." });
  });
});

describe("healthFor", () => {
  it("reports listed models, limited models with their remaining pause, and retired (quarantined) models", async () => {
    setLiveModelsFetch(okList(["a", "b", "c"]));
    const e = entry();
    await liveModelsFor(e, true);
    const c = { group: "groq", provider: "custom", model: "b", credential: { apiKey: e.apiKey } };
    quarantineModel(c);
    // A quarantine invalidates the cached list (a fresh one is fetched next), but the
    // retired model is remembered and reported.
    const health = healthFor(e);
    expect(health.listed).toBe(false);
    expect(health.retired.map((r) => r.model)).toEqual(["b"]);
    expect(health.retired[0].retryInMs).toBeGreaterThan(0);
    expect(health.limited).toEqual([]);
    // After a fresh listing that no longer contains the retired model, it is verified again.
    setLiveModelsFetch(okList(["a", "c"]));
    await liveModelsFor(e, true);
    const health2 = healthFor(e);
    expect(health2.listed).toBe(true);
    expect(health2.totalListed).toBe(2);
    expect(health2.lastOkAt).toBeGreaterThan(0);
  });

  it("a connection never listed is simply not listed yet", () => {
    const health = healthFor(entry({ apiKey: "never-seen-key" }));
    expect(health).toMatchObject({ listed: false, totalListed: 0, limited: [], retired: [] });
  });
});

describe("sweepOnce", () => {
  it("re-lists every registered connection once, and skips nothing silently", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "m", created: 1_790_000_000 }] }), { status: 200 }));
    setLiveModelsFetch(fetchMock as unknown as typeof fetch);
    await liveModelsFor(entry());
    await liveModelsFor(entry({ via: "cerebras", apiKey: "csb-test-123456" }));
    expect(registeredConnections()).toHaveLength(2);

    const refreshed = await sweepOnce(0);
    expect(refreshed).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    // A second sweep with nothing new still re-lists (the cadence decides, not change detection).
    expect(await sweepOnce(0)).toBe(2);
  });

  it("a connection whose provider fails is refreshed, not dropped from the registry", async () => {
    const fetchMock = vi.fn(async () => { throw new Error("down"); });
    setLiveModelsFetch(fetchMock as unknown as typeof fetch);
    await liveModelsFor(entry());
    expect(await sweepOnce(0)).toBe(1);
    expect(registeredConnections()).toHaveLength(1);
  });
});

describe("startDiscoverySweeper", () => {
  it("is disabled in the test environment and when the cadence is 0", () => {
    expect(startDiscoverySweeper()).toBeUndefined();
    delete process.env.VITEST;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    expect(startDiscoverySweeper(0)).toBeUndefined();
    process.env.NODE_ENV = prevNodeEnv;
  });

  it("in a production-like env it starts a timer that sweeps, and stopDiscoverySweeper cancels it", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "m", created: 1_790_000_000 }] }), { status: 200 }));
    setLiveModelsFetch(fetchMock as unknown as typeof fetch);
    await liveModelsFor(entry());
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const timer = startDiscoverySweeper(1_000);
    expect(timer).toBeDefined();
    process.env.NODE_ENV = prevNodeEnv;
    await vi.advanceTimersByTimeAsync(1_100);
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    stopDiscoverySweeper();
    const after = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchMock.mock.calls.length).toBe(after);
    vi.useRealTimers();
  });
});
