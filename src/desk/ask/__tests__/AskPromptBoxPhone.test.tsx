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
  it("keeps everything on one row: attach, Ask|Research, the citation style and two filter icons, then Send", () => {
    phoneScreen(true);
    box();
    const row = screen.getByTestId("composer-toolbar");

    // Every control is in the one row, with no button that has to be opened first.
    for (const control of [
      screen.getByRole("button", { name: "Ask" }),
      screen.getByRole("button", { name: "Research" }),
      screen.getByRole("button", { name: "APA 7th" }),
      screen.getByTestId("scholar-year-filter"),
      screen.getByTestId("scholar-source-filter"),
      screen.getByRole("button", { name: "Send message" }),
    ]) {
      expect(row).toContainElement(control);
    }
    expect(screen.queryByRole("button", { name: /Referencing style and filters/i })).toBeNull();
    // And no second row eating the space above the keyboard.
    expect(document.getElementById("ask-composer-filters")).toBeNull();
  });

  it("keeps the running filters named for a screen reader, since the icon row shows no words", () => {
    phoneScreen(true);
    box();
    expect(screen.getByRole("button", { name: "Publication years: Any year" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Source filters: Sources" })).toBeInTheDocument();
  });

  it("keeps the desktop row in words, in one line", () => {
    phoneScreen(false);
    box();
    expect(screen.getByRole("button", { name: "APA 7th" })).toBeInTheDocument();
    expect(screen.getByTestId("scholar-year-filter")).toHaveTextContent("Any year");
    expect(screen.getByTestId("scholar-source-filter")).toHaveTextContent("Sources");
  });
});
