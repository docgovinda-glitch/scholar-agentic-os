/**
 * @vitest-environment jsdom
 *
 * Tests signed-out guest previews for Sources Finder and Citation Audit & Auto-Cite:
 * guests see the preview banners, submit to the zero-LLM preview endpoints, and
 * see sign-up upsells instead of account-locked workspace actions.
 */
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../useDeskSession.ts", () => ({
  useDeskSession: () => ({ status: "signed-out", userId: null, email: null }),
}));

import SourcesFinderWorkspace from "../../sourcesFinder/SourcesFinderWorkspace.tsx";
import CitationAuditWorkspace from "../../citationAudit/CitationAuditWorkspace.tsx";

const realFetch = global.fetch;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  global.fetch = realFetch;
  vi.restoreAllMocks();
});

describe("Signed-out tool previews", () => {
  it("SourcesFinderWorkspace runs in free preview mode and calls /api/research-tools/preview/find-sources", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        preview: true,
        totalMatched: 14,
        queries: [{ query: "spaced repetition", origin: { kind: "title", index: 0, label: "Title" } }],
        providers: [{ provider: "openalex", count: 14 }],
        sources: Array.from({ length: 5 }, (_, i) => ({
          id: `src-${i + 1}`,
          title: `Verified Study ${i + 1}`,
          authors: ["Kumar, A."],
          year: "2021",
          venue: "Medical Education",
          doi: `10.1000/study-${i + 1}`,
          abstract: "Abstract",
          isPeerReviewed: true,
          isOpenAccess: true,
          isRetracted: false,
          isPreprint: false,
          citationCount: 25,
          providerSource: "openalex",
          relevance: 80,
          authorityScore: 80,
          summary: `Concise summary ${i + 1}`,
        })),
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <MemoryRouter initialEntries={["/sources-finder"]}>
        <SourcesFinderWorkspace />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("sources-finder-preview-banner")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Drop a proposal/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Research title or topic/i), {
      target: { value: "Spaced repetition in medical education" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Find sources/i }));

    await waitFor(() => {
      expect(screen.getByTestId("sources-finder-preview-upsell")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/research-tools/preview/find-sources",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByText(/Showing/i)).toHaveTextContent("top 5 of 14 matched scholarly sources");
    expect(screen.getByRole("button", { name: /Sign up free for BibTeX, RIS & full list/i })).toBeInTheDocument();
  });

  it("CitationAuditWorkspace runs in free preview mode and calls /api/research-tools/preview/audit-citations", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        preview: true,
        auditedCitations: 2,
        totalCitationsFound: 2,
        truncated: false,
        healthScore: 50,
        claims: [],
        aiNotice: { code: "ai_provider_required", message: "Free preview verifies up to 5 citations." },
        citations: [
          {
            span: { start: 0, end: 13, raw: "(Kumar, 2021)", authors: ["Kumar"], year: "2021" },
            status: "verified",
          },
          {
            span: { start: 50, end: 61, raw: "(Doe, 2099)", authors: ["Doe"], year: "2099" },
            status: "flagged",
            issue: "not_found",
            note: "No exact author/year match found.",
          },
        ],
      }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    render(
      <MemoryRouter initialEntries={["/citation-audit"]}>
        <CitationAuditWorkspace />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("citation-audit-preview-banner")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Try sample draft/i }));
    fireEvent.click(screen.getByRole("button", { name: /Run citation audit/i }));

    await waitFor(() => {
      expect(screen.getByText(/Audit health: 50%/i)).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/research-tools/preview/audit-citations",
      expect.objectContaining({ method: "POST" }),
    );
    expect(screen.getByRole("button", { name: /Sign up free to auto-fix & export/i })).toBeInTheDocument();
  });
});
