// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ChooseOutputType } from "../OutputTypePicker";

const phoneScreen = (matches: boolean) => {
  // jsdom has no matchMedia: stand one in for the phone-width query.
  window.matchMedia = vi.fn(
    (query: string) => ({ matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList
  );
};

const renderPicker = (onPick = vi.fn(), onCancel = vi.fn()) =>
  render(<ChooseOutputType types={[]} creating={false} onPick={onPick} onCancel={onCancel} />);

afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("ChooseOutputType on a phone", () => {
  it("renders compact selectable rows that all fit one screen, with a proper close header", () => {
    phoneScreen(true);
    renderPicker();

    expect(screen.getByRole("button", { name: "Back to projects" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New project" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Coursework & Essays/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Journal Article/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Slides & Keynotes/ })).toBeInTheDocument();
  });

  it("cannot commit before a format is chosen, then commits in one tap after selecting a row", () => {
    phoneScreen(true);
    const onPick = vi.fn();
    renderPicker(onPick);

    const cta = screen.getByRole("button", { name: "Choose a format" });
    expect(cta).toBeDisabled();

    fireEvent.click(screen.getByRole("radio", { name: /Journal Article/ }));
    expect(screen.getByRole("radio", { name: /Journal Article/ })).toHaveAttribute("aria-checked", "true");

    const commit = screen.getByRole("button", { name: /Create Journal Article/ });
    expect(commit).toBeEnabled();
    fireEvent.click(commit);
    expect(onPick).toHaveBeenCalledWith("OT-10");
  });

  it("shows full details in a bottom sheet on demand instead of printing them on every row", () => {
    phoneScreen(true);
    renderPicker();

    fireEvent.click(screen.getByRole("button", { name: "About Coursework & Essays" }));
    const sheet = screen.getByRole("dialog", { name: "About Coursework & Essays" });
    expect(within(sheet).getByText(/well-structured essay/i)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Select Coursework & Essays" })).toBeInTheDocument();

    fireEvent.click(within(sheet).getByRole("button", { name: "Select Coursework & Essays" }));
    expect(screen.queryByRole("dialog", { name: "About Coursework & Essays" })).toBeNull();
    expect(screen.getByRole("radio", { name: /Coursework & Essays/ })).toHaveAttribute("aria-checked", "true");
  });

  it("keeps the desktop card grid on larger screens", () => {
    phoneScreen(false);
    renderPicker();

    expect(screen.queryByTestId("phone-format-picker")).toBeNull();
    expect(screen.getByRole("heading", { name: "Select Output Format" })).toBeInTheDocument();
  });
});
