// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const usageBody = {
  ok: true,
  today: { requests: 3, inputTokens: 300, outputTokens: 120, estCostUsd: 0.01, byTier: { free: { requests: 2, inputTokens: 200, outputTokens: 80, estCostUsd: 0 }, paid: { requests: 1, inputTokens: 100, outputTokens: 40, estCostUsd: 0.01 } } },
  week: { requests: 9, inputTokens: 900, outputTokens: 360, estCostUsd: 0.03 },
  month: { requests: 40, inputTokens: 4000, outputTokens: 1600, estCostUsd: 0.2 },
  connections: [{ keyAlias: "groq", provider: "groq", tier: "free", requests: 2, inputTokens: 200, outputTokens: 80, estCostUsd: 0, lastUsedAt: "2026-12-04T10:00:00Z" }],
  routeLog: [
    { ts: "2026-12-04T10:00:00Z", provider: "openai", model: "gpt", outcome: "success", fallbackFrom: "auto · Groq key", inputTokens: 100, outputTokens: 40 },
    { ts: "2026-12-04T09:59:00Z", provider: "groq", model: "auto", outcome: "quota", httpStatus: 402 },
  ],
};
const connectionsBody = {
  ok: true,
  connections: [{ id: "groq", label: "auto · Groq key", tier: "free", state: "open", retryInMs: 600_000, reason: "rate_limit" }],
};

let usageStatus = 200;
vi.mock("../../api/client", () => ({
  authedFetch: async (url: string) => {
    if (url === "/api/ai/usage") return new Response(usageStatus === 503 ? JSON.stringify({ ok: false, error: "The usage ledger is not available on this server." }) : JSON.stringify(usageBody), { status: usageStatus, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify(connectionsBody), { status: 200, headers: { "content-type": "application/json" } });
  },
  json: async (res: Response) => res.json(),
}));

import { UsageSection } from "../AiUsageSection";

afterEach(() => {
  cleanup();
  usageStatus = 200;
});

describe("UsageSection (AI Access → Usage tab)", () => {
  it("shows today's tiles, per-connection usage with its pause, the route log and live connection status", async () => {
    render(<UsageSection />);
    const tiles = await screen.findByTestId("ai-usage-tiles");
    expect(tiles).toHaveTextContent("420"); // 300 in + 120 out
    expect(tiles).toHaveTextContent("$0.20");
    expect(tiles).toHaveTextContent("80 / 40"); // free / paid output tokens

    expect(await screen.findByText("groq")).toBeInTheDocument();
    expect(screen.getAllByText(/paused \(rate_limit\)/).length).toBeGreaterThanOrEqual(1);

    const log = await screen.findByTestId("ai-usage-route-log");
    expect(log).toHaveTextContent("openai/gpt");
    expect(log).toHaveTextContent("quota (HTTP 402)");
  });

  it("when the ledger is not applied yet (503), says so plainly and still shows live connection status", async () => {
    usageStatus = 503;
    render(<UsageSection />);
    const note = await screen.findByTestId("ai-usage-unavailable");
    expect(note).toHaveTextContent(/usage ledger is not available on this server yet/i);
    expect(screen.queryByTestId("ai-usage-tiles")).toBeNull();
    const conns = await screen.findByTestId("ai-usage-connections");
    expect(conns).toHaveTextContent("auto · Groq key");
    expect(conns).toHaveTextContent(/paused \(rate_limit\)/);
  });
});
