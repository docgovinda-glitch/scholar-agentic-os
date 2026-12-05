// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { CuratedModel } from "../../../platform/router/modelCuration";

const model = (id: string, displayName: string, tier: CuratedModel["tier"]): CuratedModel => ({
  id,
  displayName,
  tier,
  badges: [],
  contextWindow: 128_000,
  free: true,
  createdAt: 1_790_000_000,
});

const PROVIDERS = [
  {
    provider: "groq",
    models: [model("balanced-1", "Balanced One", "balanced"), model("fast-1", "Fast One", "fast")],
    free: [model("balanced-1", "Balanced One", "balanced"), model("fast-1", "Fast One", "fast")],
    paid: [],
    totalListed: 2,
  },
];

vi.mock("../modelChoices", async (importOriginal) => {
  const original = await importOriginal<typeof import("../modelChoices")>();
  return {
    ...original,
    fetchLiveModels: async () => PROVIDERS,
    activeConnection: async () => undefined,
  };
});

import { AiModelSwitcher } from "../AiModelSwitcher";
import { lastAiAnswer } from "../liveAiStatus";

afterEach(cleanup);

describe("AiModelSwitcher", () => {
  it("says, in words, why the recommended model suits this workspace", async () => {
    render(<AiModelSwitcher workspace="ask-scholar" testId="model-pill" fallbackLabel="No AI connected" />);
    fireEvent.click(screen.getByTestId("model-pill"));

    await waitFor(() => expect(screen.getByText("Balanced One")).toBeInTheDocument());
    // The reason used to live only in the chip's hover title, which a phone cannot show.
    expect(screen.getByText("Best for quick, grounded answers in conversation")).toBeInTheDocument();
    // And the reason belongs to the recommended model only.
    expect(screen.getByText("Balanced One").closest("button")).toHaveTextContent("Best for");
    expect(screen.getByText("Fast One").closest("button")).not.toHaveTextContent("Best for");
  });

  it("uses the workspace's own need: journal sections want the strongest model", async () => {
    render(<AiModelSwitcher workspace="journal" testId="model-pill" fallbackLabel="No AI connected" />);
    fireEvent.click(screen.getByTestId("model-pill"));
    await waitFor(() => expect(screen.getByText("Balanced One")).toBeInTheDocument());
    // journal's tiers are flagship → balanced, so the balanced model is its pick and the words change.
    expect(screen.getByText("Best for long, rigorous manuscript sections")).toBeInTheDocument();
  });
});

describe("AiModelSwitcher state", () => {
  const pill = (props: Partial<Parameters<typeof AiModelSwitcher>[0]> = {}) =>
    render(<AiModelSwitcher workspace="ask-scholar" testId="model-pill" fallbackLabel="No AI connected" {...props} />);

  beforeEach(() => {
    lastAiAnswer.clear();
    cleanup();
  });

  it("paints the engine icon in the pill's own charcoal, not a status colour", async () => {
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
});
