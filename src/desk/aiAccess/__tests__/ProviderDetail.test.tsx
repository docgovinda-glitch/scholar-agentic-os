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
  fetchLiveModels: vi.fn(async () => [
    {
      provider: "groq",
      models: [
        { id: "big-model", displayName: "Big Model", tier: "flagship", contextWindow: 200_000, badges: [] },
        { id: "small-model", displayName: "Small Model", tier: "fast", contextWindow: 8_000, badges: [] },
      ],
    },
  ]),
}));
vi.mock("./BackupKeys", () => ({ default: () => <div data-testid="backup-keys" /> }));

import ProviderDetail from "../ProviderDetail";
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
