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

describe("ScholarFilterBar — compact in the phone options tray", () => {
  it("keeps both filters on one row as square icon-only buttons", () => {
    render(
      <ScholarFilterBar
        part="filters"
        compact
        mode="auto"
        onModeChange={() => undefined}
        filters={{ yearPreset: "2020-2026", scopes: ["peer_reviewed"] }}
        onFiltersChange={() => undefined}
      />
    );
    // The name and the current choice stay available to a screen reader...
    const year = screen.getByRole("button", { name: "Publication years: 2020–2026" });
    const sources = screen.getByRole("button", { name: /Source filters: / });
    // ...while the visible button is a 36px square with the icon only (no text, no chevron).
    for (const trigger of [year, sources]) {
      expect(trigger.className).toContain("h-9");
      expect(trigger.className).toContain("w-9");
      expect(trigger.querySelectorAll("svg")).toHaveLength(1);
    }
    expect(year).toHaveTextContent("Publication years: 2020–2026");
    expect(year.textContent).not.toContain("Any year");
  });

  it("offers Clear as an icon with a name, not a word that widens the row", () => {
    const onFilters = vi.fn();
    render(
      <ScholarFilterBar
        part="filters"
        compact
        mode="auto"
        onModeChange={() => undefined}
        filters={{ yearPreset: "2020-2026", scopes: [] }}
        onFiltersChange={onFilters}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onFilters).toHaveBeenCalledWith(DEFAULT_SCHOLAR_FILTERS);
  });
});
