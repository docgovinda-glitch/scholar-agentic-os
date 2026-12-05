// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ScholarFilterBar } from "../ScholarFilterBar";
import { DEFAULT_SCHOLAR_FILTERS } from "../../../domain/ask/scholarFilters";

describe("ScholarFilterBar", () => {
  it("shows a Ask | Research toggle in the prompt bar", () => {
    const onMode = vi.fn();
    render(<ScholarFilterBar mode="auto" onModeChange={onMode} filters={DEFAULT_SCHOLAR_FILTERS} onFiltersChange={() => undefined} />);
    expect(screen.getByRole("button", { name: "Ask" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Research" }));
    expect(onMode).toHaveBeenCalledWith("deep_research");
  });
  it("sets year range and source scope filters", () => {
    const onFilters = vi.fn();
    render(<ScholarFilterBar mode="auto" onModeChange={() => undefined} filters={DEFAULT_SCHOLAR_FILTERS} onFiltersChange={onFilters} />);
    fireEvent.click(screen.getByTestId("scholar-year-filter"));
    fireEvent.click(screen.getByRole("button", { name: "2020–2026" }));
    expect(onFilters).toHaveBeenLastCalledWith({ yearPreset: "2020-2026", scopes: [] });
    fireEvent.click(screen.getByTestId("scholar-source-filter"));
    fireEvent.click(screen.getByRole("button", { name: "Peer-reviewed only" }));
    expect(onFilters).toHaveBeenLastCalledWith({ yearPreset: "any", scopes: ["peer_reviewed"] });
  });
});

describe("ScholarFilterBar — filter menus", () => {
  const bar = (filters = DEFAULT_SCHOLAR_FILTERS) =>
    render(<ScholarFilterBar mode="auto" onModeChange={() => undefined} filters={filters} onFiltersChange={() => undefined} />);

  it("keeps the options closed until asked, and closes them with Escape", () => {
    bar();
    const year = screen.getByTestId("scholar-year-filter");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(year);
    expect(year).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog", { name: "Publication years" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(year).toHaveFocus();
  });

  it("shows the chosen years and how many source filters are on", () => {
    bar({ yearPreset: "2020-2026", scopes: ["peer_reviewed", "vault_only"] });
    expect(screen.getByTestId("scholar-year-filter")).toHaveTextContent("2020–2026");
    expect(screen.getByTestId("scholar-source-filter")).toHaveTextContent("Sources · 2");
  });

  it("offers year boxes for a custom range and flags an inverted one", () => {
    bar({ yearPreset: "custom", yearFrom: 2024, yearTo: 2020, scopes: [] });
    fireEvent.click(screen.getByTestId("scholar-year-filter"));
    fireEvent.blur(screen.getByLabelText("From year"));
    expect(screen.getByRole("alert")).toHaveTextContent("is after");
  });

  it("indicates active Vault grounding in Sources without a separate Ground in my Vault toggle", () => {
    render(
      <ScholarFilterBar
        mode="auto"
        onModeChange={() => undefined}
        filters={DEFAULT_SCHOLAR_FILTERS}
        onFiltersChange={() => undefined}
        vaultGrounding={{ enabled: true, itemCount: 5, signedIn: true, onToggle: () => undefined }}
      />
    );
    const trigger = screen.getByTestId("scholar-source-filter");
    expect(trigger).toHaveTextContent("Sources · Vault");
    fireEvent.click(trigger);
    expect(screen.queryByTestId("sources-vault-grounding-toggle")).not.toBeInTheDocument();
    expect(screen.getByText("My Vault only")).toBeInTheDocument();
  });
});

describe("ScholarFilterBar — the filter row under a phone's input", () => {
  const row = (filters: typeof DEFAULT_SCHOLAR_FILTERS) =>
    render(<ScholarFilterBar part="filters" mode="auto" onModeChange={() => undefined} filters={filters} onFiltersChange={() => undefined} />);

  it("says each choice in words, with no icon to decode", () => {
    row({ yearPreset: "2020-2026", scopes: ["peer_reviewed"] });
    const year = screen.getByTestId("scholar-year-filter");
    const sources = screen.getByTestId("scholar-source-filter");
    // The value is visible at phone width, not hidden behind a picture.
    expect(year).toHaveTextContent("2020–2026");
    expect(sources).toHaveTextContent("Sources · 1");
    // A chevron says "this opens something"; nothing else is drawn.
    for (const trigger of [year, sources]) {
      expect(trigger.querySelectorAll("svg")).toHaveLength(1);
      expect(trigger.querySelector("svg")?.getAttribute("class")).toContain("lucide-chevron-down");
    }
  });

  it("offers Clear as a word, in the same row", () => {
    const onFilters = vi.fn();
    render(
      <ScholarFilterBar
        part="filters"
        mode="auto"
        onModeChange={() => undefined}
        filters={{ yearPreset: "2020-2026", scopes: [] }}
        onFiltersChange={onFilters}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onFilters).toHaveBeenCalledWith(DEFAULT_SCHOLAR_FILTERS);
  });
});
