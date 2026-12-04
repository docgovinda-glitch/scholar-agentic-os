/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { AskPromptBox } from "../AskPromptBox";
import { AskScholarSettingsPopover } from "../../components/AskScholarSettingsPopover";
import { DEFAULT_SCHOLAR_FILTERS } from "../../../domain/ask/scholarFilters";

const phoneScreen = (matches: boolean) => {
  // jsdom has no matchMedia: stand one in for the phone-width query.
  window.matchMedia = vi.fn(
    (query: string) => ({ matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList
  );
};

const box = () =>
  render(
    <AskPromptBox
      value=""
      onValueChange={() => undefined}
      onSend={() => undefined}
      attachments={[]}
      onRemoveAttachment={() => undefined}
      onAttachFiles={() => undefined}
      isUploading={false}
      mode="auto"
      onModeChange={() => undefined}
      isThinking={false}
      placeholder="Ask a research question…"
      ariaLabel="Ask a question"
      sendLabel="Send message"
      filters={DEFAULT_SCHOLAR_FILTERS}
      onFiltersChange={() => undefined}
    >
      <button type="button">APA 7th</button>
      <AskScholarSettingsPopover
        filters={DEFAULT_SCHOLAR_FILTERS}
        onFiltersChange={() => undefined}
      />
    </AskPromptBox>
  );

afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("AskPromptBox on a phone", () => {
  it("keeps one toolbar row: the mode toggle stays, the citation/filter controls open in an options tray", () => {
    phoneScreen(true);
    box();
    expect(screen.getByRole("button", { name: "Ask" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Research" })).toBeInTheDocument();
    expect(screen.queryByTestId("scholar-year-filter")).toBeNull();
    expect(screen.queryByRole("button", { name: "APA 7th" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Filters and options" }));
    expect(screen.getByRole("button", { name: "Filters and options" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "APA 7th" })).toBeInTheDocument();
    expect(screen.getByTestId("ask-scholar-settings-btn")).toBeInTheDocument();

    // The options tray itself carries the year/source filters alongside the model and citation
    // controls; the settings popover duplicates them, so expect at least one of each.
    expect(screen.getAllByTestId("scholar-year-filter").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId("scholar-source-filter").length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByTestId("ask-scholar-settings-btn"));
    expect(screen.getAllByTestId("scholar-year-filter").length).toBeGreaterThanOrEqual(1);
  });

  it("shows mode toggle, citation, and filter controls in one row on a wider screen, with year & sources inside the filter menu", () => {
    phoneScreen(false);
    box();
    expect(screen.queryByRole("button", { name: "Filters and options" })).toBeNull();
    expect(screen.queryByTestId("scholar-year-filter")).toBeNull();
    expect(screen.getByRole("button", { name: "APA 7th" })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("ask-scholar-settings-btn"));
    expect(screen.getByTestId("scholar-year-filter")).toBeInTheDocument();
    expect(screen.getByTestId("scholar-source-filter")).toBeInTheDocument();
  });
});
