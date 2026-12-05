// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const authedFetch = vi.fn();
vi.mock("../../api/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../api/client")>();
  return { ...original, authedFetch: (...args: unknown[]) => authedFetch(...args) };
});

import { AiHealthPanel } from "../AiHealthPanel";

const connections = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
  authedFetch.mockReset();
  authedFetch.mockImplementation(async (url: string) =>
    url.includes("/connections")
      ? connections({
        connections: [
          { id: "groq", label: "Llama on Groq", state: "closed", retryInMs: 0 },
          { id: "openai", label: "gpt-4o · your key", state: "open", retryInMs: 90_000, reason: "quota" },
          { id: "mistral", label: "Mistral · your key", state: "closed", retryInMs: 0 },
        ],
      })
      : connections({
        providers: [
          { provider: "groq", health: { listed: true, totalListed: 4, limited: [], retired: [] } },
          { provider: "openai", health: { listed: true, totalListed: 6, limited: [], retired: [] } },
          { provider: "mistral", error: "Could not reach the provider to list its models.", health: { listed: false, totalListed: 0, limited: [], retired: [] } },
        ],
        entries: [{ provider: "groq" }, { provider: "openai" }, { provider: "mistral" }],
      })
  );
});

afterEach(cleanup);

describe("AiHealthPanel", () => {
  it("says why a configured connection is not answering, on request", async () => {
    render(<AiHealthPanel />);
    expect(screen.getByTestId("ai-health-panel")).not.toHaveAttribute("open");

    fireEvent.click(screen.getByText(/Why isn't my AI working\?/));

    await waitFor(() => expect(screen.getByTestId("ai-health-connections")).toBeInTheDocument());
    expect(screen.getByText("Llama on Groq")).toBeInTheDocument();
    expect(screen.getByText(/Ready/)).toBeInTheDocument();
    // A paused connection is named with its reason and a countdown, not left as "silent".
    expect(screen.getByText(/Paused \(out of credit\); tried again in/)).toBeInTheDocument();
    expect(screen.getByText(/Model list unreadable/)).toBeInTheDocument();
  });

  it("warns when more connections are configured than one request can carry", async () => {
    authedFetch.mockImplementation(async (url: string) =>
      url.includes("/connections")
        ? connections({ connections: [{ id: "groq", label: "Only one", state: "closed", retryInMs: 0 }] })
        : connections({
          providers: [{ provider: "groq", health: { listed: true, totalListed: 4, limited: [], retired: [] } }],
          entries: Array.from({ length: 30 }, (_, i) => ({ provider: "groq", via: `prov${i}` })),
        })
    );
    render(<AiHealthPanel />);
    fireEvent.click(screen.getByText(/Why isn't my AI working\?/));
    await waitFor(() => expect(screen.getByTestId("ai-health-connections")).toBeInTheDocument());
    expect(screen.getByText(/Only the first 24 connections travel with a request/)).toBeInTheDocument();
  });
});
