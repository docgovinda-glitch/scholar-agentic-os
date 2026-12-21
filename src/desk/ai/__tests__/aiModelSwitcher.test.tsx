// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { KeyringEntry } from "../keyring";

let connection: KeyringEntry | undefined;

vi.mock("../modelChoices", () => ({
  activeConnection: async () => connection,
}));

import { AiModelSwitcher } from "../AiModelSwitcher";
import { lastAiAnswer } from "../liveAiStatus";
import { liveCredits } from "../liveCredits";

beforeEach(() => {
  connection = undefined;
  lastAiAnswer.clear();
  liveCredits.clear();
});

afterEach(cleanup);

describe("AiModelSwitcher — the answering model, and the way to change it", () => {
  it("names the model that is answering and hands its connection to AI Access", async () => {
    connection = { provider: "groq", via: "groq", model: "Big Model", apiKey: "k" } as KeyringEntry;
    const onChangeModel = vi.fn();
    render(<AiModelSwitcher testId="model-pill" onChangeModel={onChangeModel} />);

    // The picker itself lives in AI Access: the pill reports, it does not choose.
    await waitFor(() => expect(screen.getByTestId("model-pill")).toHaveTextContent("Big Model"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByText("Recommended")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("model-pill"));
    expect(onChangeModel).toHaveBeenCalledWith("groq");
  });

  it("says Auto plus who answered, when the connection chooses per task", async () => {
    connection = { provider: "groq", via: "groq", model: "auto", apiKey: "k" } as KeyringEntry;
    lastAiAnswer.record("Groq Llama 70B", "byok", false);
    render(<AiModelSwitcher testId="model-pill" />);
    await waitFor(() => expect(screen.getByTestId("model-pill")).toHaveTextContent("Auto · Groq Llama 70B"));
  });

  it("always shows the full real-time model name even when compact is passed (mobile & desktop)", async () => {
    connection = { provider: "gemini", via: "gemini", model: "Gemini 2.5 Flash", apiKey: "k" } as KeyringEntry;
    render(<AiModelSwitcher compact testId="model-pill" />);
    await waitFor(() => expect(screen.getByTestId("model-pill")).toHaveTextContent("Gemini 2.5 Flash"));
  });

  it("names AI Access in the accessible name and the hover title", () => {
    connection = { provider: "groq", via: "groq", model: "Big Model", apiKey: "k" } as KeyringEntry;
    render(<AiModelSwitcher testId="model-pill" />);
    const pill = screen.getByTestId("model-pill");
    expect(pill.getAttribute("aria-label")).toContain("Change it in AI Access");
    expect(pill.getAttribute("title")).toContain("Change in AI Access");
  });
});

describe("AiModelSwitcher state", () => {
  const pill = (props: { connectedOverride?: boolean } = {}) =>
    render(<AiModelSwitcher testId="model-pill" fallbackLabel="No AI connected" {...props} />);

  it("paints the engine icon in the pill's own charcoal, not a status colour", () => {
    const { container } = pill({ connectedOverride: true });
    const icon = container.querySelector("svg.lucide-cpu");
    expect(icon).toBeTruthy();
    // Connected and nothing to report: no tint on the icon, and no pip either.
    expect(icon?.getAttribute("class") ?? "").not.toMatch(/text-/);
    expect(screen.queryByTestId("ai-model-state-dot")).not.toBeInTheDocument();
  });

  it("marks a workspace with no AI connected with one amber pip beside the icon", () => {
    pill();
    const dot = screen.getByTestId("ai-model-state-dot");
    expect(dot.className).toContain("bg-[color:var(--state-warning)]");
    expect(screen.getByTestId("model-pill").getAttribute("title")).toContain("Connect an AI in AI Access");
  });

  it("marks an answer that came from a backup with an ink pip, and says so", () => {
    lastAiAnswer.record("Groq Llama", "byok", true);
    pill({ connectedOverride: true });
    const dot = screen.getByTestId("ai-model-state-dot");
    expect(dot.className).toContain("bg-[color:var(--text-primary)]");
    expect(screen.getByTestId("model-pill").getAttribute("title")).toContain("Backup answered Groq Llama");
  });

  it("shows Scholar AI with live credits left and hides underlying server provider/model names", () => {
    liveCredits.set({
      tier: "free",
      status: "active",
      creditsBalance: 97_420,
      creditsAllowance: 100_000,
      weeklyCreditsLimit: 2_000_000,
      queuePosition: null,
      periodResetAt: null,
      nextPoolResetAt: "2027-01-01T00:00:00.000Z",
      poolAvailable: true,
    });
    lastAiAnswer.record("Google Gemini (Scholar Credits)", "platform", false);
    render(<AiModelSwitcher testId="model-pill" />);
    const el = screen.getByTestId("model-pill");
    expect(el).toHaveTextContent("Scholar AI · 97,420 credits left");
    expect(el).not.toHaveTextContent(/Gemini|Groq/i);
    expect(el.getAttribute("title")).toContain("97,420 / 100,000 credits left");
  });

  it("shows Scholar AI exhausted state cleanly when 0 credits remain", () => {
    liveCredits.set({
      tier: "free",
      status: "exhausted",
      creditsBalance: 0,
      creditsAllowance: 100_000,
      weeklyCreditsLimit: 2_000_000,
      queuePosition: null,
      periodResetAt: null,
      nextPoolResetAt: "2027-01-01T00:00:00.000Z",
      poolAvailable: true,
    });
    render(<AiModelSwitcher testId="model-pill" />);
    expect(screen.getByTestId("model-pill")).toHaveTextContent("Scholar AI · 0 credits left");
    expect(screen.getByTestId("ai-model-state-dot").className).toContain("bg-[color:var(--state-warning)]");
  });
});
