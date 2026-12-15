// @vitest-environment jsdom
/**
 * NotebookChatPanel — NotebookLM-style grounded chat over Vault sources.
 * Verifies source selection, the AI isolation hand-off (only checked sources
 * are asked), citation rendering and the "Save as note" flow.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { VaultItem } from "../../../services/vaultContents";
import type { GroundedSynthesisResult } from "../../../services/vault/groundedSynthesisService";

const fakeItems: VaultItem[] = [
  { id: "s1", title: "Attention Is All You Need", content: "Transformer paper.", createdAt: "2024-01-01" },
  { id: "s2", title: "BERT: Pre-training", content: "BERT paper.", createdAt: "2024-01-02" },
];

const mockListVaultItems = vi.fn().mockResolvedValue(fakeItems);
const mockGetVaultItemContents = vi.fn().mockResolvedValue({});
const mockAddVaultItem = vi.fn().mockResolvedValue({ id: "note-1" });
vi.mock("../../../services/vaultContents", () => ({
  listVaultItems: (...args: unknown[]) => mockListVaultItems(...args),
  getVaultItemContents: (...args: unknown[]) => mockGetVaultItemContents(...args),
  addVaultItem: (...args: unknown[]) => mockAddVaultItem(...args),
  isVaultUnlocked: () => true,
}));

const synthesisResult: GroundedSynthesisResult = {
  question: "What are the key findings?",
  answer: "Both sources introduce transformer architectures (Attention Is All You Need; BERT).",
  consensusDegree: "high",
  referencedSources: [
    {
      id: "s1",
      title: "Attention Is All You Need",
      citation: "Vaswani et al. (2017)",
      inTextCitation: "(Vaswani et al., 2017)",
      matchedQuotes: ["transformer"],
    },
    {
      id: "s2",
      title: "BERT: Pre-training",
      citation: "Devlin et al. (2019)",
      inTextCitation: "(Devlin et al., 2019)",
      matchedQuotes: ["BERT"],
    },
  ],
};
const mockAskSelectedSources = vi.fn().mockResolvedValue(synthesisResult);
vi.mock("../../../services/vault/groundedSynthesisService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/vault/groundedSynthesisService")>();
  return {
    ...actual,
    askSelectedSources: (...args: unknown[]) => mockAskSelectedSources(...args),
  };
});

import NotebookChatPanel from "../NotebookChatPanel";

describe("NotebookChatPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListVaultItems.mockResolvedValue(fakeItems);
    mockGetVaultItemContents.mockResolvedValue({});
    mockAskSelectedSources.mockResolvedValue(synthesisResult);
  });
  afterEach(() => cleanup());

  it("lists vault sources and enforces the 5-source selection cap", async () => {
    const many: VaultItem[] = Array.from({ length: 7 }, (_, i) => ({
      id: `s${i}`,
      title: `Source ${i}`,
      content: "",
      createdAt: "2024-01-01",
    }));
    mockListVaultItems.mockResolvedValueOnce(many);

    render(<NotebookChatPanel userId="user-1" />);

    await waitFor(() => expect(screen.getByText("Source 6")).toBeInTheDocument());
    for (let i = 0; i < 5; i++) {
      fireEvent.click(screen.getByLabelText(`Include Source ${i} in chat`));
    }
    expect(screen.getByText("5/5")).toBeInTheDocument();
    expect(screen.getByLabelText("Include Source 5 in chat")).toBeDisabled();
  });

  it("asks only the checked sources and renders a cited, grounded answer", async () => {
    render(<NotebookChatPanel userId="user-1" />);

    await waitFor(() => expect(screen.getByText("Attention Is All You Need")).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText("Include Attention Is All You Need in chat"));

    fireEvent.click(screen.getByRole("button", { name: /Compare Methodologies/i }));

    await waitFor(() => expect(mockAskSelectedSources).toHaveBeenCalledTimes(1));
    const [pool, selectedIds] = mockAskSelectedSources.mock.calls[0];
    expect(selectedIds).toEqual(["s1"]);
    expect(pool.some((i: VaultItem) => i.id === "s2")).toBe(true);

    await waitFor(() => expect(screen.getByText(/transformer architectures/i)).toBeInTheDocument());
    expect(screen.getByText("high source agreement")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /(Vaswani et al., 2017)/ })).toBeInTheDocument();
  });

  it("blocks asking with no source selected and saves an answer as a Vault note", async () => {
    render(<NotebookChatPanel userId="user-1" />);

    await waitFor(() => expect(screen.getByText("Attention Is All You Need")).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText("Ask your sources", {} as never) as never);
    fireEvent.submit(screen.getByRole("button", { name: "Ask" }).closest("form")!);
    expect(mockAskSelectedSources).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText("Include BERT: Pre-training in chat"));
    fireEvent.change(screen.getByLabelText("Ask your sources"), {
      target: { value: "What are the key findings?" },
    });
    fireEvent.submit(screen.getByRole("button", { name: "Ask" }).closest("form")!);

    await waitFor(() => expect(screen.getByRole("button", { name: "Save as note" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save as note" }));

    await waitFor(() => expect(mockAddVaultItem).toHaveBeenCalledTimes(1));
    const [userId, fields] = mockAddVaultItem.mock.calls[0];
    expect(userId).toBe("user-1");
    expect(fields.title).toContain("Chat note:");
    expect(fields.tags).toContain("chat-note");
    expect(screen.getByRole("button", { name: "Saved" })).toBeInTheDocument();
  });
});
