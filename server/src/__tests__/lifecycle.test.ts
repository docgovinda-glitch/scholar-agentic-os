import { describe, it, expect, afterEach, vi } from "vitest";
import http from "node:http";
import { createGracefulDrainHandler, registerProcessLifecycleGuards } from "../lifecycle.ts";

describe("Server lifecycle guards — graceful drain-and-exit", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("drains in-flight connections, closes external resources, and exits with code 1 on uncaughtException", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    let closedIdle = false;
    let closedResources = false;
    const exitCodes: number[] = [];

    const fakeServer = {
      closeIdleConnections() {
        closedIdle = true;
      },
      close(cb?: () => void) {
        cb?.();
      },
    };

    const drain = createGracefulDrainHandler(fakeServer, {
      exit: (code) => exitCodes.push(code),
      closeExternalResources: async () => {
        closedResources = true;
      },
    });

    drain("uncaughtException", 1, new Error("corrupted state"));
    // Flush microtasks for async resource cleanup
    await new Promise((r) => setTimeout(r, 10));

    expect(closedIdle).toBe(true);
    expect(closedResources).toBe(true);
    expect(exitCodes).toEqual([1]);
  });

  it("exits cleanly with code 0 on SIGTERM and ignores duplicate re-entrant shutdown triggers", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    let closeCalls = 0;
    const exitCodes: number[] = [];

    let finishClose: (() => void) | undefined;
    const fakeServer = {
      close(cb?: () => void) {
        closeCalls++;
        finishClose = cb;
      },
    };

    const drain = createGracefulDrainHandler(fakeServer, {
      exit: (code) => exitCodes.push(code),
      closeExternalResources: async () => {},
    });

    drain("SIGTERM", 0);
    // Re-entrant signal during drain must be a no-op
    drain("SIGINT", 0);
    expect(closeCalls).toBe(1);

    finishClose?.();
    await new Promise((r) => setTimeout(r, 10));
    expect(exitCodes).toEqual([0]);
  });

  it("forces exit(1) and closes all connections when graceful drain exceeds timeout", () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});

    let closedAll = false;
    const exitCodes: number[] = [];

    const hungServer = {
      closeAllConnections() {
        closedAll = true;
      },
      close() {
        // Never invokes callback (simulates stuck connection)
      },
    };

    const drain = createGracefulDrainHandler(hungServer, {
      drainTimeoutMs: 5_000,
      exit: (code) => exitCodes.push(code),
      closeExternalResources: async () => {},
    });

    drain("uncaughtException", 1, new Error("boom"));
    expect(exitCodes).toEqual([]);

    vi.advanceTimersByTime(5_000);
    expect(closedAll).toBe(true);
    expect(exitCodes).toEqual([1]);
  });

  it("wires and cleanly disposes process event listeners via registerProcessLifecycleGuards", () => {
    const server = http.createServer();
    const beforeCount = process.listenerCount("uncaughtException");
    const guards = registerProcessLifecycleGuards(server, {
      exit: () => {},
      closeExternalResources: async () => {},
    });
    expect(process.listenerCount("uncaughtException")).toBe(beforeCount + 1);
    guards.dispose();
    expect(process.listenerCount("uncaughtException")).toBe(beforeCount);
  });
});
