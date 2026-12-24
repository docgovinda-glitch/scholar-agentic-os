// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MemoryRouter } from "react-router-dom";
import ParaphraserWorkspace from "../ParaphraserWorkspace";
import { analyzeProseSignals, auditPreservedTokens } from "../../../domain/research/paraphraser";

const mockParaphraseText = vi.fn();
const mockParaphraseAlternatives = vi.fn();
const mockUseDeskSession = vi.fn();

vi.mock("../../api/researchToolsApi.ts", () => ({
  paraphraseText: (...args: unknown[]) => mockParaphraseText(...args),
  paraphraseSentenceAlternatives: (...args: unknown[]) => mockParaphraseAlternatives(...args),
}));

vi.mock("../../api/projectsApi.ts", () => ({
  listProjects: vi.fn().mockResolvedValue({ items: [] }),
  getProject: vi.fn(),
}));

vi.mock("../../useDeskSession.ts", () => ({
  useDeskSession: () => mockUseDeskSession(),
}));

describe("ParaphraserWorkspace", () => {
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

  it("loads sample text, highlights clichés locally, paraphrases via API, and shows measured metrics + diff", async () => {
    const rewritten =
      "Higher education is shifting quickly as universities adopt AI tools (Smith & Patel, 2024). Automated tutors track how students progress and adjust exercises for large classes. Across three longitudinal trials, adaptive algorithms lifted exam pass rates by 14.2% (p < 0.01) (Chen et al., 2023).";

    mockParaphraseText.mockImplementation(async (req: { text: string }) => ({
      result: rewritten,
      passesUsed: 2,
      before: analyzeProseSignals(req.text),
      after: analyzeProseSignals(rewritten),
      citationIntegrity: auditPreservedTokens(req.text, rewritten),
      model: "Scholar AI",
    }));

    render(
      <MemoryRouter initialEntries={["/paraphraser"]}>
        <ParaphraserWorkspace />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Try Sample" }));
    const textarea = screen.getByLabelText("Original Draft") as HTMLTextAreaElement;
    expect(textarea.value).toContain("In today's fast-paced digital landscape");

    // Toggle client-side cliché inspector
    fireEvent.click(screen.getByRole("button", { name: /Clichés \(\d+\)/ }));
    expect(screen.getByTestId("paraphraser-tells-view")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit Text" }));

    // Switch to Deep 2-Pass and run paraphraser
    fireEvent.click(screen.getByRole("button", { name: "Deep · 2-Pass" }));
    fireEvent.click(screen.getByRole("button", { name: "Paraphrase Text" }));

    await waitFor(() => {
      expect(mockParaphraseText).toHaveBeenCalledWith(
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
    expect(screen.getByTestId("paraphraser-diff-view")).toBeInTheDocument();

    // Switch to Sentences tab and swap a sentence using alternatives
    mockParaphraseAlternatives.mockResolvedValue({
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

  it("badges residual hotspot sentences and one-click rewrites them while preserving locked facts", async () => {
    const hotspotOutput =
      "Furthermore, artificial intelligence plays a crucial role in modern higher education today (Smith & Patel, 2024). " +
      "Short check. Across three longitudinal trials, adaptive algorithms lifted exam pass rates by 14.2% (p < 0.01) across large undergraduate cohorts (Chen et al., 2023).";

    mockParaphraseText.mockImplementation(async (req: { text: string }) => ({
      result: hotspotOutput,
      passesUsed: 2,
      before: analyzeProseSignals(req.text),
      after: analyzeProseSignals(hotspotOutput),
      citationIntegrity: auditPreservedTokens(req.text, hotspotOutput),
      model: "Scholar AI",
    }));

    mockParaphraseAlternatives.mockResolvedValue({
      alternatives: [
        "Universities now rely heavily on AI classrooms tools (Smith & Patel, 2024).",
      ],
      model: "Scholar AI",
    });

    render(
      <MemoryRouter initialEntries={["/paraphraser"]}>
        <ParaphraserWorkspace />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Try Sample" }));
    fireEvent.click(screen.getByRole("button", { name: "Paraphrase Text" }));

    expect(await screen.findByText("Synthetic Pattern Risk")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Sentences" }));

    const rewriteHotspotsBtn = await screen.findByRole("button", {
      name: /Rewrite Hotspots \(\d+\)/,
    });
    fireEvent.click(rewriteHotspotsBtn);

    await waitFor(() => {
      expect(mockParaphraseAlternatives).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole("tab", { name: "Clean" }));
    expect(
      screen.getByDisplayValue(/Universities now rely heavily on AI classrooms tools/),
    ).toBeInTheDocument();
  });
});
