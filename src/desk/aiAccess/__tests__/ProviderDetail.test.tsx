// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("../../services/userAiSettings", () => ({
  readProviderKey: vi.fn(async () => "k"),
}));
vi.mock("../aiAccessApi", () => ({
  verifyProviderKey: vi.fn(async () => ({ ok: true, modelsDetected: 5, model: "m" })),
}));
vi.mock("../../ai/modelChoices", () => ({
  WORKSPACE_LABEL: { "ask-scholar": "Ask Scholar", coursework: "Coursework", journal: "Journal", presentation: "Presentation" },
  recommendFor: (_workspace: string, models: Array<{ id: string; tier: string }>) => {
    const ranked = [...models].sort((a, b) => (a.tier === "flagship" ? -1 : 1) - (b.tier === "flagship" ? -1 : 1));
    return { recommended: ranked[0], why: "long, rigorous manuscript sections", ranked };
  },
  fetchLiveModels: vi.fn(async () => [
    {
      provider: "groq",
      models: [
        { id: "big-model", displayName: "Big Model", tier: "flagship", contextWindow: 200_000, badges: [] },
        { id: "small-model", displayName: "Small Model", tier: "fast", contextWindow: 8_000, badges: [] },
      ],
      // The curated shortlist is 2 of the 42 models the key can use.
      totalListed: 42,
    },
  ]),
  fetchAllModelsFor: vi.fn(async () => [
    { id: "big-model", displayName: "Big Model", tier: "flagship", contextWindow: 200_000, badges: [] },
    { id: "small-model", displayName: "Small Model", tier: "fast", contextWindow: 8_000, badges: [] },
    { id: "uncurated-model", displayName: "Uncurated Model", tier: "balanced", contextWindow: 32_000, badges: [] },
  ]),
}));
vi.mock("./BackupKeys", () => ({ default: () => <div data-testid="backup-keys" /> }));

import ProviderDetail from "../ProviderDetail";
import { OpenedWorkspaceProvider } from "../openedWorkspace";
import { getCloudProvider } from "../../../config/providerCatalog";
import type { ProviderView } from "../useAiAccess";

const spec = getCloudProvider("groq")!;
const baseView: ProviderView = {
  id: "groq",
  name: "Groq",
  description: "",
  icon: "",
  color: "",
  kind: "cloud",
  spec,
  connected: true,
  tier: "byok",
  hasKeyOnDevice: true,
  selectedModel: null,
  modelsDetected: 5,
} as ProviderView;

beforeEach(() => cleanup());
afterEach(() => cleanup());

describe("ProviderDetail — connected view model picker", () => {
  it("offers Auto (recommended) first and pins a chosen model via onSetModel", async () => {
    const onSetModel = vi.fn(async () => {});
    render(<ProviderDetail view={baseView} spec={spec} onConnect={vi.fn()} onDisconnect={vi.fn()} onSetModel={onSetModel} onMakeDefault={vi.fn()} />);
    const select = (await screen.findByLabelText(/Model for Groq/i)) as HTMLSelectElement;
    expect(select.value).toBe(""); // Auto selected by default
    expect(select.options[0].textContent).toMatch(/Auto.*Recommended/i);
    await waitFor(() => expect(screen.getByRole("option", { name: /Big Model/ })).toBeInTheDocument());
    fireEvent.change(select, { target: { value: "big-model" } });
    await waitFor(() => expect(onSetModel).toHaveBeenCalledWith("big-model"));
    fireEvent.change(select, { target: { value: "" } });
    await waitFor(() => expect(onSetModel).toHaveBeenCalledWith(""));
  });

  it("shows the pinned model as the selected value", async () => {
    render(
      <ProviderDetail view={{ ...baseView, selectedModel: "small-model" } as ProviderView} spec={spec} onConnect={vi.fn()} onDisconnect={vi.fn()} onSetModel={vi.fn()} onMakeDefault={vi.fn()} />
    );
    const select = (await screen.findByLabelText(/Model for Groq/i)) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("small-model"));
  });
});

describe("ProviderDetail — tier choice at key entry", () => {
  it("asks free/paid when pasting a key and passes the choice to onConnect", async () => {
    const onConnect = vi.fn(async () => ({ ok: true, modelsDetected: 5, model: "m" }));
    const view = { ...baseView, connected: false, hasKeyOnDevice: false, selectedModel: null } as ProviderView;
    render(<ProviderDetail view={view} spec={spec} onConnect={onConnect} onDisconnect={vi.fn()} onSetModel={vi.fn()} onMakeDefault={vi.fn()} />);
    const tierSelect = (await screen.findByLabelText(/Which tier does this key spend from/i)) as HTMLSelectElement;
    expect(tierSelect.value).toBe("free"); // groq catalog default is freemium → free
    fireEvent.change(tierSelect, { target: { value: "paid" } });
    fireEvent.change(screen.getByPlaceholderText("Paste your key"), { target: { value: "sk-test" } });
    fireEvent.click(screen.getByRole("button", { name: /Test and connect/i }));
    await waitFor(() => expect(onConnect).toHaveBeenCalled());
    expect(onConnect.mock.calls[0][0]).toMatchObject({ apiKey: "sk-test", cascadeTier: "paid" });
  });
});

describe("ProviderDetail — a workspace's own recommendation", () => {
  it("marks the model that suits the workspace that sent the person here", async () => {
    render(
      <OpenedWorkspaceProvider workspace="journal">
        <ProviderDetail view={baseView} spec={spec} onConnect={vi.fn()} onDisconnect={vi.fn()} onSetModel={vi.fn()} onMakeDefault={vi.fn()} />
      </OpenedWorkspaceProvider>
    );
    const note = await screen.findByTestId("workspace-recommendation");
    // Journal wants the strongest model, and says why in its own words.
    expect(note).toHaveTextContent("Best for Journal: Big Model (long, rigorous manuscript sections).");
    const select = (await screen.findByLabelText(/Model for Groq/i)) as HTMLSelectElement;
    await waitFor(() => expect(screen.getByRole("option", { name: /Big Model/ })).toBeInTheDocument());
    expect(select.options[1].textContent).toMatch(/best for Journal/);
  });

  it("advises nothing when AI Access was not opened from a workspace", async () => {
    render(<ProviderDetail view={baseView} spec={spec} onConnect={vi.fn()} onDisconnect={vi.fn()} onSetModel={vi.fn()} onMakeDefault={vi.fn()} />);
    await screen.findByLabelText(/Model for Groq/i);
    expect(screen.queryByTestId("workspace-recommendation")).not.toBeInTheDocument();
  });
});

describe("ProviderDetail — beyond the curated shortlist", () => {
  it("offers the connection's full list, so a model outside the picks is still reachable", async () => {
    render(<ProviderDetail view={baseView} spec={spec} onConnect={vi.fn()} onDisconnect={vi.fn()} onSetModel={vi.fn()} onMakeDefault={vi.fn()} />);
    const showAll = await screen.findByRole("button", { name: "Show all 42 models" });
    fireEvent.click(showAll);
    expect(await screen.findByRole("option", { name: /Uncurated Model/ })).toBeInTheDocument();
  });
});
