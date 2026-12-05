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
    </AskPromptBox>
  );

afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("AskPromptBox on a phone", () => {
  it("puts the citation style, the years and the sources in the bar: no filter icon, no tray to open", () => {
    phoneScreen(true);
    box();
    expect(screen.getByRole("button", { name: "Ask" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Research" })).toBeInTheDocument();
    // Everything is on screen at once, in words.
    expect(screen.getByRole("button", { name: "APA 7th" })).toBeInTheDocument();
    expect(screen.getByTestId("scholar-year-filter")).toHaveTextContent("Any year");
    expect(screen.getByTestId("scholar-source-filter")).toHaveTextContent("Sources");
    // The control that used to hide them is gone.
    expect(screen.queryByRole("button", { name: /Referencing style and filters/i })).toBeNull();
    // And they sit on their own row under the input, with the mode toggle beside Send.
    const row = document.getElementById("ask-composer-filters");
    expect(row).toContainElement(screen.getByTestId("scholar-year-filter"));
    expect(row).toContainElement(screen.getByRole("button", { name: "APA 7th" }));
    expect(row).not.toContainElement(screen.getByRole("button", { name: "Ask" }));
  });

  it("keeps the desktop bar in one row, controls visible", () => {
    phoneScreen(false);
    box();
    expect(screen.getByRole("button", { name: "APA 7th" })).toBeInTheDocument();
    expect(screen.getByTestId("scholar-year-filter")).toHaveTextContent("Any year");
    expect(screen.getByTestId("scholar-source-filter")).toHaveTextContent("Sources");
    // No second row on a wide screen: the controls share the one toolbar row.
    expect(document.getElementById("ask-composer-filters")).toBeNull();
  });
});
