// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
