// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MemoryRouter } from "react-router-dom";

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

vi.mock("../../api/client", () => ({
  authedFetch: async (url: string) => {
    const body = url === "/api/ai/usage" ? usageBody : { ok: true, connections: [{ id: "groq", label: "auto · Groq key", tier: "free", state: "open", retryInMs: 600_000, reason: "rate_limit" }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  },
  json: async (res: Response) => res.json(),
}));

import { AiUsagePage } from "../AiUsagePage";

afterEach(() => cleanup());

describe("AiUsagePage (/ai-usage)", () => {
  it("shows today's tiles, per-connection usage with its pause, and the route log", async () => {
    render(
      <MemoryRouter>
        <AiUsagePage />
      </MemoryRouter>
    );
    const tiles = await screen.findByTestId("ai-usage-tiles");
    expect(tiles).toHaveTextContent("420"); // 300 in + 120 out
    expect(tiles).toHaveTextContent("Requests today");
    expect(tiles).toHaveTextContent("$0.20");
    expect(tiles).toHaveTextContent("80 / 40"); // free / paid output tokens

    expect(await screen.findByText("groq")).toBeInTheDocument();
    expect(screen.getByText(/paused \(rate_limit\)/)).toBeInTheDocument();

    const log = await screen.findByTestId("ai-usage-route-log");
    expect(log).toHaveTextContent("openai/gpt");
    expect(log).toHaveTextContent("success");
    expect(log).toHaveTextContent("quota (HTTP 402)");
    await waitFor(() => expect(screen.getByRole("heading", { name: "AI Usage" })).toBeInTheDocument());
  });

  it("shows an error line when the usage endpoint fails", async () => {
    const mod = await import("../../api/client");
    vi.spyOn(mod, "authedFetch").mockRejectedValueOnce(new Error("boom"));
    render(
      <MemoryRouter>
        <AiUsagePage />
      </MemoryRouter>
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
