// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { InlineCitationBadge, renderFormattedGuideText } from "../guideHelper";

describe("InlineCitationBadge & Academic Citation Micro-Card (Phase 2)", () => {
  afterEach(() => {
    cleanup();
  });

  const SAMPLE_CITATION = {
    title: "Attention Is All You Need",
    authors: ["Vaswani, A.", "Shazeer, N."],
    year: 2017,
    venue: "NeurIPS",
    url: "https://doi.org/10.48550/arXiv.1706.03762",
    snippet: "Transformer architecture replaces recurrence with multi-head attention.",
    sourceType: "scholarly" as const,
  };

  it("renders inline citation and micro-card with metadata, tags, and DOI link", () => {
    render(
      <InlineCitationBadge
        num={1}
        label="[1]"
        citation={SAMPLE_CITATION}
      />
    );

    expect(screen.getByText("[1]")).toBeInTheDocument();
    const microCard = screen.getByTestId("citation-micro-card");
    expect(microCard).toBeInTheDocument();
    expect(screen.getByText("Attention Is All You Need")).toBeInTheDocument();
    expect(screen.getByText("NeurIPS")).toBeInTheDocument();
    expect(screen.getByText("2017")).toBeInTheDocument();
    expect(screen.getByText("Peer Reviewed")).toBeInTheDocument();
    expect(screen.getByText("Open Access")).toBeInTheDocument();
    expect(screen.getByText("Vaswani, A., Shazeer, N.")).toBeInTheDocument();
    expect(screen.getByText(/Transformer architecture replaces recurrence/i)).toBeInTheDocument();
    expect(screen.getByText("Read DOI")).toBeInTheDocument();
  });

  it("triggers onFocusInGraph and offers no Evidence Matrix action", () => {
    const handleFocusInGraph = vi.fn();

    render(
      <InlineCitationBadge
        num={1}
        label="[1]"
        citation={SAMPLE_CITATION}
        onFocusInGraph={handleFocusInGraph}
      />
    );

    expect(screen.queryByText("+ Matrix")).toBeNull();
    const graphBtn = screen.getByText("Graph ↗");
    fireEvent.click(graphBtn);
    expect(handleFocusInGraph).toHaveBeenCalledWith(SAMPLE_CITATION);
  });

  it("renderFormattedGuideText propagates onFocusInGraph to inline citations", () => {
    const handleFocusInGraph = vi.fn();

    render(
      <div>
        {renderFormattedGuideText(
          "Transformers [1] revolutionized machine learning.",
          [SAMPLE_CITATION],
          "apa",
          handleFocusInGraph
        )}
      </div>
    );

    expect(screen.getByText(/Transformers/i)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Graph ↗"));
    expect(handleFocusInGraph).toHaveBeenCalledWith(SAMPLE_CITATION);
  });

  it("shows the passage that supports the cited sentence, and says so when none does", () => {
    const cite = {
      ...SAMPLE_CITATION,
      snippet: "We study alliance formation. States balance against threats rather than against raw power. Data cover 1945 to 2000.",
    };
    const { unmount } = render(<InlineCitationBadge num={1} label="[1]" citation={cite} claim="States balance against perceived threats rather than power" />);
    expect(screen.getByTestId("citation-supporting-passage")).toHaveTextContent(/balance against threats rather than against raw power/);
    expect(screen.queryByText(/Data cover 1945/)).toBeNull();
    unmount();
    render(<InlineCitationBadge num={1} label="[1]" citation={cite} claim="Monetary policy lowers inflation expectations" />);
    expect(screen.getByTestId("citation-no-passage")).toBeInTheDocument();
    expect(screen.queryByTestId("citation-supporting-passage")).toBeNull();
  });

  it("classifies preprints (e.g., Polygence / Qeios) as Preprint (Not Peer-Reviewed), never Peer Reviewed", () => {
    const preprintCite = {
      title: "Combination of mRNA Vaccines and Immune Checkpoint Inhibitors for Cancer Treatment",
      authors: ["Zhu, Claire S."],
      year: 2023,
      venue: "Doi",
      url: "https://doi.org/10.58445/rars.403",
      snippet: "Preprint / Version 1 Combination of mRNA Vaccines",
      sourceType: "scholarly" as const,
    };
    render(<InlineCitationBadge num={1} label="[1]" citation={preprintCite} />);
    expect(screen.getByText("Preprint (Not Peer-Reviewed)")).toBeInTheDocument();
    expect(screen.queryByText("Peer Reviewed")).toBeNull();
  });

  it("numbers out-of-order citations sequentially [1], [2] in numbered styles like IEEE", () => {
    const cites = [
      { title: "Paper One", authors: ["Alpha, A."], year: 2022, url: "https://doi.org/10.1000/1" },
      { title: "Paper Two", authors: ["Beta, B."], year: 2023, url: "https://doi.org/10.1000/2" },
      { title: "Paper Three", authors: ["Gamma, C."], year: 2024, url: "https://doi.org/10.1000/3" },
    ];
    render(
      <div>
        {renderFormattedGuideText("First claim [3] and second claim [1].", cites, "ieee")}
      </div>
    );
    expect(screen.getByText("[1]")).toBeInTheDocument();
    expect(screen.getByText("[2]")).toBeInTheDocument();
    expect(screen.queryByText("[3]")).toBeNull();
  });

  it("normalizes raw parenthetical citations containing nested-paren DOIs into interactive style citations", () => {
    const cites = [
      {
        title: "SELECT outcomes across BMI groups",
        authors: ["Tondt, J."],
        year: 2026,
        venue: "The Lancet",
        url: "https://doi.org/10.1016/s0140-6736(26)00256-4",
      },
    ];
    render(
      <div>
        {renderFormattedGuideText(
          "Sustained weight loss occurred across groups (Tondt, 2026, The Lancet, DOI: 10.1016/s0140-6736(26)00256-4).",
          cites,
          "ieee"
        )}
      </div>
    );
    expect(screen.getByText("[1]")).toBeInTheDocument();
    expect(screen.queryByText(/DOI: 10\.1016/)).toBeNull();
  });
});
