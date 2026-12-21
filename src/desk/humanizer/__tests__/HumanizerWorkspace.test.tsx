// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MemoryRouter } from "react-router-dom";
import HumanizerWorkspace from "../HumanizerWorkspace";
import { analyzeProseSignals, auditPreservedTokens } from "../../../domain/research/humanizer";

const mockHumanizeText = vi.fn();
const mockHumanizeAlternatives = vi.fn();
const mockUseDeskSession = vi.fn();

vi.mock("../../api/researchToolsApi.ts", () => ({
  humanizeText: (...args: unknown[]) => mockHumanizeText(...args),
  humanizeSentenceAlternatives: (...args: unknown[]) => mockHumanizeAlternatives(...args),
}));

vi.mock("../../api/projectsApi.ts", () => ({
  listProjects: vi.fn().mockResolvedValue({ items: [] }),
  getProject: vi.fn(),
}));

vi.mock("../../useDeskSession.ts", () => ({
  useDeskSession: () => mockUseDeskSession(),
}));

describe("HumanizerWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseDeskSession.mockReturnValue({
      status: "signed-in",
      userId: "user-1",
      email: "researcher@university.edu",
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("loads sample text, highlights AI tells locally, humanizes via API, and shows measured metrics + diff", async () => {
    const rewritten =
      "Higher education is shifting quickly as universities adopt AI tools (Smith & Patel, 2024). Automated tutors track how students progress and adjust exercises for large classes. Across three longitudinal trials, adaptive algorithms lifted exam pass rates by 14.2% (p < 0.01) (Chen et al., 2023).";

    mockHumanizeText.mockImplementation(async (req: { text: string }) => ({
      result: rewritten,
      passesUsed: 2,
      before: analyzeProseSignals(req.text),
      after: analyzeProseSignals(rewritten),
      citationIntegrity: auditPreservedTokens(req.text, rewritten),
      model: "Scholar AI",
    }));

    render(
      <MemoryRouter initialEntries={["/humanizer"]}>
        <HumanizerWorkspace />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Try Sample" }));
    const textarea = screen.getByLabelText("Original Draft") as HTMLTextAreaElement;
    expect(textarea.value).toContain("In today's fast-paced digital landscape");

    // Toggle client-side AI tells inspector
    fireEvent.click(screen.getByRole("button", { name: /AI Tells \(\d+\)/ }));
    expect(screen.getByTestId("humanizer-tells-view")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Text" }));

    // Switch to Deep 2-Pass and run humanizer
    fireEvent.click(screen.getByRole("button", { name: "Deep · 2-Pass" }));
    fireEvent.click(screen.getByRole("button", { name: "Humanize Text" }));

    await waitFor(() => {
      expect(mockHumanizeText).toHaveBeenCalledWith(
        expect.objectContaining({
          tone: "academic",
          strength: "deep",
          dialect: "en-GB",
          preserveCitations: true,
        }),
        expect.any(AbortSignal),
      );
    });

    expect(await screen.findByDisplayValue(rewritten)).toBeInTheDocument();
    expect(screen.getByText("2-Pass Refined")).toBeInTheDocument();
    expect(screen.getByText("Clean Unicode · 0 hidden characters")).toBeInTheDocument();

    // Switch to Diff tab
    fireEvent.click(screen.getByRole("tab", { name: "Diff" }));
    expect(screen.getByTestId("humanizer-diff-view")).toBeInTheDocument();

    // Switch to Sentences tab and swap a sentence using alternatives
    mockHumanizeAlternatives.mockResolvedValue({
      alternatives: [
        "Universities are reshaping instruction around AI tools (Smith & Patel, 2024).",
        "AI adoption is steadily changing how colleges teach (Smith & Patel, 2024).",
      ],
      model: "Scholar AI",
    });

    fireEvent.click(screen.getByRole("tab", { name: "Sentences" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: /Higher education is shifting quickly as universities adopt AI tools/,
      }),
    );

    const altBtn = await screen.findByRole("button", {
      name: "Universities are reshaping instruction around AI tools (Smith & Patel, 2024).",
    });
    fireEvent.click(altBtn);

    fireEvent.click(screen.getByRole("tab", { name: "Clean" }));
    expect(
      screen.getByDisplayValue(/Universities are reshaping instruction around AI tools/),
    ).toBeInTheDocument();
  });
});
