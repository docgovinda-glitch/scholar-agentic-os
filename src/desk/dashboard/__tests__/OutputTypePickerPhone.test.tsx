// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ChooseOutputType } from "../OutputTypePicker";

const phoneScreen = (matches: boolean) => {
  // jsdom has no matchMedia: stand one in for the phone-width query.
  window.matchMedia = vi.fn(
    (query: string) => ({ matches, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }) as unknown as MediaQueryList
  );
};

const renderPicker = (onPick = vi.fn(), onCancel = vi.fn(), onOpenWorkspace = vi.fn()) =>
  render(<ChooseOutputType types={[]} creating={false} onPick={onPick} onCancel={onCancel} onOpenWorkspace={onOpenWorkspace} />);

afterEach(() => {
  cleanup();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

describe("ChooseOutputType on a phone", () => {
  it("renders the unified carousel cards on phone screens with a Back to projects button", () => {
    phoneScreen(true);
    renderPicker();

    expect(screen.getByRole("button", { name: "Back to projects" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Coursework & Essays" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start Journal Article" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Sources Finder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Literature & Gap Mapper" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Citation Audit & Auto-Cite" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Paraphraser" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start Slides & Keynotes" })).toBeNull();
  });

  it("creates a project in one tap when a format card is clicked on phone", () => {
    phoneScreen(true);
    const onPick = vi.fn();
    renderPicker(onPick);

    fireEvent.click(screen.getByRole("button", { name: "Start Journal Article" }));
    expect(onPick).toHaveBeenCalledWith("OT-10");
  });

  it("opens a workspace instead of creating a project when a workspace card is clicked", () => {
    phoneScreen(true);
    const onPick = vi.fn();
    const onOpenWorkspace = vi.fn();
    renderPicker(onPick, vi.fn(), onOpenWorkspace);

    fireEvent.click(screen.getByRole("button", { name: "Open Sources Finder" }));
    expect(onOpenWorkspace).toHaveBeenCalledWith("/sources-finder");
    fireEvent.click(screen.getByRole("button", { name: "Open Literature & Gap Mapper" }));
    expect(onOpenWorkspace).toHaveBeenCalledWith("/literature-gap-mapper");
    fireEvent.click(screen.getByRole("button", { name: "Open Citation Audit & Auto-Cite" }));
    expect(onOpenWorkspace).toHaveBeenCalledWith("/citation-audit");
    fireEvent.click(screen.getByRole("button", { name: "Open Paraphraser" }));
    expect(onOpenWorkspace).toHaveBeenCalledWith("/paraphraser");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("keeps the desktop card carousel on larger screens", () => {
    phoneScreen(false);
    renderPicker();

    expect(screen.queryByTestId("phone-format-picker")).toBeNull();
    expect(screen.getByRole("heading", { name: "Select Output Format" })).toBeInTheDocument();
  });
});
