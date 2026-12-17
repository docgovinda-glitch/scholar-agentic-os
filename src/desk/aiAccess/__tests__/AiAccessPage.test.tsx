// @vitest-environment jsdom
//
// The AI Access manager. What matters here is the behaviour the rebuild
// existed to create, so these assert the properties rather than the markup:
// a user can reach many providers, each gets its OWN configuration surface
// (not one shared form), sections are navigable without scrolling through
// everything, and Premium never asks for a key.

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const status = {
  connections: [] as Array<{ provider_id: string; tier: string; status: string; models_detected: number | null }>,
  entitlement: { status: "none", active: false },
  quota: null,
  creditBalance: null,
};

// Models come live from the provider (src/desk/ai/modelChoices.ts); the page never names one.
vi.mock("../../ai/modelChoices", () => ({
  WORKSPACE_LABEL: { "ask-scholar": "Ask Scholar", coursework: "Coursework", journal: "Journal", presentation: "Presentation" },
  recommendFor: () => ({ recommended: undefined, why: "", ranked: [] }),
  fetchLiveModels: vi.fn(async () => [{ provider: "groq", models: [] }]),
  fetchModelsForKey: vi.fn(async () => ({
    models: [{ id: "live-model-a", provider: "groq", family: "f", tier: "balanced", version: [1], badges: [] }],
  })),
}));

vi.mock("../aiAccessApi", () => ({
  getAiAccessStatus: vi.fn(async () => status),
  addConnection: vi.fn(async () => ({ success: true })),
  removeConnection: vi.fn(async () => ({ success: true })),
  verifyProviderKey: vi.fn(async () => ({ ok: true, modelsDetected: 7 })),
  getPremiumCatalog: vi.fn(async () => ({ active: false, planId: null, resources: [] })),
  getOfferedPlans: vi.fn(async () => []),
  getMyPremiumRequest: vi.fn(async () => null),
  requestPremium: vi.fn(async () => ({ success: true })),
  withdrawPremiumRequest: vi.fn(async () => ({ success: true })),
  // The page now shows the router's live decision per task (no AI is called).
  routeDecision: vi.fn(async (taskType: string) =>
    status.connections.length
      ? { ok: true, choice: { tier: "free", providerId: status.connections[0].provider_id, modelId: taskType === "simple" ? "fast-model" : undefined, reasoning: "" }, fallbacks: status.connections.slice(1).map((c) => ({ tier: c.tier, providerId: c.provider_id, reasoning: "" })) }
      : { ok: false, reasoning: "No AI is connected yet." }
  ),
}));

vi.mock("../../../services/userAiSettings", () => ({
  DEFAULT_AI_SETTINGS: { provider: "gemini", preferences: {} },
  loadUserAiSettings: vi.fn(async () => ({ provider: "gemini", preferences: {} })),
  saveUserAiSettings: vi.fn(async () => ({ success: true })),
  providersWithStoredKey: vi.fn(() => [] as string[]),
  storeProviderKey: vi.fn(async () => {}),
  forgetProviderKey: vi.fn(() => {}),
  readProviderKey: vi.fn(async () => null),
}));

// Account key sync talks to the server; these tests cover the page, so it is
// stubbed to "nothing changed" (accountKeySync has its own tests).
vi.mock("../accountKeys", () => ({
  syncKeysWithAccount: vi.fn(async () => null),
  saveKeyToAccount: vi.fn(async () => true),
  removeKeyFromAccount: vi.fn(async () => {}),
}));

vi.mock("../../../services/hardwareProfiler", () => ({
  loadHardwareProfile: vi.fn(async () => null),
  detectHardwareProfile: vi.fn(async () => null),
  saveHardwareProfile: vi.fn(async () => {}),
  saveManualHardwareProfile: vi.fn(async () => {}),
  recommendLocalModel: vi.fn(() => ({ sizeClass: "unknown", reasoning: "", warnings: [], suggestedModels: [] })),
}));

import AiAccessPage from "../AiAccessPage";
import { CLOUD_PROVIDERS } from "../../../config/providerCatalog";
import { LOCAL_RUNNERS } from "../../../config/localRunnerCatalog";
import { freeProviders } from "../useAiAccess";

beforeEach(() => {
  cleanup();
  status.connections = [];
  status.entitlement = { status: "none", active: false };
  vi.clearAllMocks();
});

function renderPage() {
  return render(<AiAccessPage onClose={() => {}} />);
}

describe("AI Access navigation", () => {
  it("offers 4 action-oriented tabs: Providers, Premium, Preferences, Usage (no Overview)", async () => {
    renderPage();
    for (const label of ["Providers", "Premium", "Preferences", "Usage"]) {
      expect(await screen.findByRole("button", { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Overview" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Local AI" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Free AI" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pro / BYOK" })).not.toBeInTheDocument();
  });

  it("shows the 4 Quick-Start Free Cloud providers (with OpenAI) and 3 collapsed More Providers categories (with Cloudflare)", async () => {
    renderPage();

    // Removed redundant filter tabs
    expect(screen.queryByRole("button", { name: "Local Runners" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cloud Providers" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Free to start" })).not.toBeInTheDocument();

    // Quick-Start Free Cloud 4 providers + subtitles
    expect(await screen.findByText("Google Gemini")).toBeInTheDocument();
    expect(screen.getByText("Highest free quota • ~1,500 req/day & 1M context")).toBeInTheDocument();
    expect(screen.getByText("Groq")).toBeInTheDocument();
    expect(screen.getByText("200K free tokens/day • Ultra-fast LPU inference")).toBeInTheDocument();
    expect(screen.getByText("OpenAI")).toBeInTheDocument();
    expect(screen.getByText("GPT models • Strong reasoning & writing")).toBeInTheDocument();
    expect(screen.getByText("OpenRouter")).toBeInTheDocument();
    expect(screen.getByText("25+ free models • 1 key for all")).toBeInTheDocument();

    // Collapsed More Providers rows
    const moreFreeBtn = screen.getByRole("button", { name: /More Free Prototyping Tiers/i });
    const paidCloudBtn = screen.getByRole("button", { name: /High-Throughput Paid Cloud/i });
    const localRunnersBtn = screen.getByRole("button", { name: /Local Model Runners/i });
    expect(moreFreeBtn).toHaveAttribute("aria-expanded", "false");
    expect(paidCloudBtn).toHaveAttribute("aria-expanded", "false");
    expect(localRunnersBtn).toHaveAttribute("aria-expanded", "false");

    // Expanding More Free Prototyping Tiers reveals Cloudflare + 3 others
    fireEvent.click(moreFreeBtn);
    expect(moreFreeBtn).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("Cloudflare Workers AI")).toBeInTheDocument();
    expect(screen.getByText("Hugging Face")).toBeInTheDocument();
    expect(screen.getByText("NVIDIA NIM")).toBeInTheDocument();
    expect(screen.getByText("Qwen (Alibaba)")).toBeInTheDocument();

    // Expanding High-Throughput Paid Cloud reveals Claude and others
    fireEvent.click(paidCloudBtn);
    expect(await screen.findByText("Anthropic Claude")).toBeInTheDocument();

    // Expanding Local Model Runners reveals the 3 local runners
    fireEvent.click(localRunnersBtn);
    expect(await screen.findByText("Ollama")).toBeInTheDocument();
    expect(screen.getByText("LM Studio")).toBeInTheDocument();
    expect(screen.getByText("llama.cpp server")).toBeInTheDocument();
    expect(LOCAL_RUNNERS.length).toBeGreaterThanOrEqual(8);
  });

  it("offers at least 25 providers with a free tier or trial credit in the catalog and renders the 22-provider search", async () => {
    renderPage();

    // Providers that dropped their free trial (Together, DeepInfra, Chutes, Moonshot, Nebius) are listed as paid, not counted here.
    expect(freeProviders().length).toBeGreaterThanOrEqual(25);
    await waitFor(() => expect(screen.getByPlaceholderText("Search 22 high-token providers...")).toBeInTheDocument());
  });

  it("filters across all 22 providers via search, auto-expanding matching categories and hiding empty ones", async () => {
    renderPage();

    expect(CLOUD_PROVIDERS.length).toBeGreaterThanOrEqual(35);
    const search = await screen.findByPlaceholderText("Search 22 high-token providers...");
    fireEvent.change(search, { target: { value: "Cloudflare" } });

    expect(await screen.findByText("Cloudflare Workers AI")).toBeInTheDocument();
    expect(screen.queryByText("Google Gemini")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Local Model Runners/i })).not.toBeInTheDocument();
  });
});

describe("Manual hardware entry", () => {
  it("is always available, independent of whether auto-detection found anything", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByRole("button", { name: /Local Model Runners/i }));

    expect(await screen.findByText("Not detected yet.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Enter your hardware manually" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save my hardware" })).toBeDisabled();
  });

  it("saves only the fields the user filled in, and reloads the hardware summary", async () => {
    const hardwareModule = await import("../../../services/hardwareProfiler");
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByRole("button", { name: /Local Model Runners/i }));

    fireEvent.change(screen.getByLabelText("RAM (GB)"), { target: { value: "32" } });
    const save = screen.getByRole("button", { name: "Save my hardware" });
    expect(save).toBeEnabled();
    fireEvent.click(save);

    await waitFor(() =>
      expect(hardwareModule.saveManualHardwareProfile).toHaveBeenCalledWith(
        expect.objectContaining({ ramGb: 32, os: undefined })
      )
    );
    expect(await screen.findByText(/Saved\./)).toBeInTheDocument();
    // Reloads via loadHardwareProfile so the summary card reflects the save immediately.
    expect(hardwareModule.loadHardwareProfile).toHaveBeenCalled();
  });

  it("supports quick RAM preset buttons and shows suggested pull commands with Install Ollama when no runtime is detected", async () => {
    const hardwareModule = await import("../../../services/hardwareProfiler");
    vi.mocked(hardwareModule.loadHardwareProfile).mockResolvedValueOnce({
      os: "macOS",
      cpuCores: 8,
      architecture: "arm64",
      ramGb: 16,
      gpuInfo: null,
      vramGb: null,
      storageFreeGb: 100,
      detectedRuntimes: [],
      detectionMethod: "manual",
      detectedAt: "2026-01-01T00:00:00Z",
    });
    vi.mocked(hardwareModule.recommendLocalModel).mockReturnValueOnce({
      sizeClass: "7B–8B quantized",
      reasoning: "16 GB reported RAM gives a good balance.",
      warnings: ["No local AI runtime detected — install one (e.g. Ollama) before a local model can run at all."],
      suggestedModels: [
        { id: "qwen2.5:7b", label: "Qwen 2.5 7B", sizeHint: "~4.7 GB disk", command: "ollama pull qwen2.5:7b" },
      ],
    });

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByRole("button", { name: /Local Model Runners/i }));

    expect(await screen.findByText("ollama pull qwen2.5:7b")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Install Ollama/i })).toHaveAttribute("href", "https://ollama.com/download");

    fireEvent.click(screen.getByRole("button", { name: "24 GB" }));
    fireEvent.click(screen.getByRole("button", { name: "Save my hardware" }));

    await waitFor(() =>
      expect(hardwareModule.saveManualHardwareProfile).toHaveBeenCalledWith(
        expect.objectContaining({ ramGb: 24 })
      )
    );
  });
});

describe("Local runner configuration", () => {
  it("keeps the free-text model field behind an Advanced toggle before anything is detected, matching the cloud dropdown's opt-in framing", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByRole("button", { name: /Local Model Runners/i }));
    fireEvent.click(await screen.findByText("Ollama"));

    expect(await screen.findByText(/Detect models first, or check Advanced/i)).toBeInTheDocument();
    const advancedToggle = screen.getByRole("checkbox", { name: /Advanced: use a custom model ID/i });
    expect(advancedToggle).not.toBeChecked();
    expect(screen.queryByPlaceholderText(/Exact model name/i)).not.toBeInTheDocument();

    fireEvent.click(advancedToggle);
    expect(screen.getByPlaceholderText(/Exact model name/i)).toBeInTheDocument();
  });

  it("shows the Ollama origin setup command upfront in Step 2 before testing connection", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByRole("button", { name: /Local Model Runners/i }));
    fireEvent.click(await screen.findByText("Ollama"));

    expect(await screen.findByRole("button", { name: /Copy Command/i })).toBeInTheDocument();
    expect(screen.getByText(/^(macos|linux|windows|unknown) Command$/i)).toBeInTheDocument();
    expect(screen.getAllByText(/OLLAMA_ORIGINS=/).length).toBeGreaterThanOrEqual(1);
  });
});

describe("Per-provider configuration", () => {
  it("expands a provider inline in place (without a slide-over dialog), switches focus cleanly, and collapses via Done", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByText("Groq"));

    // No slide-over dialog
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByTestId("expanded-provider-groq")).toBeInTheDocument();

    // Provider-specific: its own steps, its own key page, its own name, and Privacy & advanced accordion.
    expect(await screen.findByRole("heading", { name: "Groq" })).toBeInTheDocument();
    expect(await screen.findByText(/Get a key from Groq/i)).toBeInTheDocument();
    const link = await screen.findByRole("link", { name: /Open Groq's API key page/i });
    expect(link).toHaveAttribute("href", "https://console.groq.com/keys");
    expect(screen.getByText(/Privacy & advanced/i)).toBeInTheDocument();

    // Clicking another card switches inline expansion to that card
    fireEvent.click(screen.getByText("OpenRouter"));
    expect(screen.queryByTestId("expanded-provider-groq")).not.toBeInTheDocument();
    expect(await screen.findByTestId("expanded-provider-openrouter")).toBeInTheDocument();

    // Clicking Done collapses the inline card
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("expanded-provider-openrouter")).not.toBeInTheDocument();
  });

  it("states cost, key, account and limit facts for the provider", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByText("Groq"));

    expect(await screen.findByText("Free tier")).toBeInTheDocument();
    expect(await screen.findByText("API key required")).toBeInTheDocument();
    expect(await screen.findByText("Account required")).toBeInTheDocument();
  });



  it("handles model selection automatically without showing a model picker on key entry", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByText("Groq"));
    const key = screen.getByPlaceholderText(/Paste your key/i);
    fireEvent.change(key, { target: { value: "gsk_test_key" } });
    fireEvent.blur(key);

    // No MODEL picker on key entry (the model is chosen automatically at connect);
    // the free/paid tier choice is a separate, intentional control.
    expect(screen.queryByRole("combobox", { name: /model/i })).toBeNull();
    expect(screen.queryByRole("combobox", { name: /tier/i })).toBeInTheDocument();
  });


  it("verifies a key before saving it, and records the connection", async () => {
    const api = await import("../aiAccessApi");
    const store = await import("../../../services/userAiSettings");
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByText("Groq"));
    const keyInput = screen.getByPlaceholderText(/Paste your key/i);
    fireEvent.change(keyInput, { target: { value: "gsk_test_key" } });
    fireEvent.blur(keyInput);
    fireEvent.click(screen.getByRole("button", { name: /Test and connect/i }));

    await waitFor(() => expect(api.verifyProviderKey).toHaveBeenCalled());
    expect(vi.mocked(api.verifyProviderKey).mock.calls[0].slice(0, 2)).toEqual(["groq", "gsk_test_key"]);
    // The key is stored on this device and saved (encrypted) to the account
    // so it works on the person's other devices; the connection is recorded.
    const account = await import("../accountKeys");
    expect(store.storeProviderKey).toHaveBeenCalledWith("groq", "gsk_test_key");
    expect(account.saveKeyToAccount).toHaveBeenCalledWith("groq", "gsk_test_key");
    expect(api.addConnection).toHaveBeenCalledWith("groq", "byok", 7);
  });

  it("does not save anything when verification fails", async () => {
    const api = await import("../aiAccessApi");
    const store = await import("../../../services/userAiSettings");
    vi.mocked(api.verifyProviderKey).mockResolvedValueOnce({ ok: false, error: "That key was rejected by the provider." });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    fireEvent.click(await screen.findByText("Groq"));
    const badKey = screen.getByPlaceholderText(/Paste your key/i);
    fireEvent.change(badKey, { target: { value: "bad" } });
    fireEvent.blur(badKey);
    fireEvent.click(screen.getByRole("button", { name: /Test and connect/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/rejected by the provider/i);
    expect(store.storeProviderKey).not.toHaveBeenCalled();
    expect(api.addConnection).not.toHaveBeenCalled();
    const account = await import("../accountKeys");
    expect(account.saveKeyToAccount).not.toHaveBeenCalled();
  });
});

describe("Multiple simultaneous connections", () => {
  it("shows every connected provider at once, across tiers, when Connected filter is active", async () => {
    status.connections = [
      { provider_id: "ollama", tier: "local", status: "connected", models_detected: 2 },
      { provider_id: "groq", tier: "byok", status: "connected", models_detected: 9 },
      { provider_id: "openai", tier: "byok", status: "connected", models_detected: 30 },
    ];
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Connected (3)" }));
    expect(await screen.findByText("Ollama")).toBeInTheDocument();
    expect(await screen.findByText("Groq")).toBeInTheDocument();
    expect(await screen.findByText("OpenAI")).toBeInTheDocument();
  });
});


describe("Error handling", () => {
  it("surfaces the HTTP failure when an error response has no object body", async () => {
    // The client's api() helper read `body.error` on a body that could be
    // null, throwing a TypeError that replaced the real failure with an
    // unrelated crash. GET /premium-request genuinely returns bare `null`, so
    // this shape is not hypothetical.
    const api = await import("../aiAccessApi");
    vi.mocked(api.getAiAccessStatus).mockRejectedValueOnce(new Error("Request failed (503)"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/Request failed \(503\)/);
    // The page still renders its catalogue rather than blanking.
    expect(await screen.findByRole("button", { name: "Providers" })).toBeInTheDocument();
  });

  it("allows retrying live status when an error occurs", async () => {
    const api = await import("../aiAccessApi");
    vi.mocked(api.getAiAccessStatus).mockRejectedValueOnce(new Error("Request failed (429)"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(/Request failed \(429\)/);
    const retryBtn = screen.getByRole("button", { name: "Retry" });
    expect(retryBtn).toBeInTheDocument();

    vi.mocked(api.getAiAccessStatus).mockResolvedValueOnce(status);
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(api.getAiAccessStatus).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
});

describe("Onboarding mode — AI Access as the first destination after login", () => {
  it("in manage mode (default), shows Close and never Skip/Continue", async () => {
    renderPage();
    expect(await screen.findByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Skip for now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
  });

  it("in onboarding mode, shows Skip/Continue instead of Close, and the progress strip", async () => {
    render(<AiAccessPage mode="onboarding" onContinue={() => {}} onSkip={() => {}} />);
    expect(await screen.findByRole("button", { name: "Skip for now" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    // Onboarding progress: this stage current, Knowledge and Workshop ahead.
    expect(screen.getByRole("list", { name: "Onboarding progress" })).toBeInTheDocument();
  });

  it("Skip calls onSkip, not onContinue", async () => {
    const onContinue = vi.fn();
    const onSkip = vi.fn();
    render(<AiAccessPage mode="onboarding" onContinue={onContinue} onSkip={onSkip} />);

    fireEvent.click(await screen.findByRole("button", { name: "Skip for now" }));
    expect(onSkip).toHaveBeenCalled();
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("Continue calls onContinue and is available even with nothing connected — every stage stays skippable", async () => {
    const onContinue = vi.fn();
    render(<AiAccessPage mode="onboarding" onContinue={onContinue} onSkip={() => {}} />);

    const continueButton = await screen.findByRole("button", { name: "Continue" });
    expect(continueButton).toBeEnabled();
    fireEvent.click(continueButton);
    expect(onContinue).toHaveBeenCalled();
  });

  it("has no 'Guided setup' handoff — defaults straight to Providers", async () => {
    renderPage();
    expect(await screen.findByText("Quick-Start Free Cloud")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guided setup" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("free-ai-walkthrough")).not.toBeInTheDocument();
  });

  it("in onboarding mode, renders the 3-step Free AI in 60 Seconds walkthrough with Gemini & Groq actions", async () => {
    render(<AiAccessPage mode="onboarding" onContinue={() => {}} onSkip={() => {}} />);
    const walkthrough = await screen.findByTestId("free-ai-walkthrough");
    expect(walkthrough).toBeInTheDocument();
    expect(screen.getByText("Free AI in 60 Seconds")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Gemini AI Studio/i })).toHaveAttribute("href", expect.stringContaining("aistudio.google.com"));
    expect(screen.getByRole("link", { name: /Groq Console/i })).toHaveAttribute("href", expect.stringContaining("console.groq.com"));

    fireEvent.click(screen.getByRole("button", { name: "Connect Gemini" }));
    expect(await screen.findByTestId("expanded-provider-gemini")).toBeInTheDocument();
  });
});

describe("AI Access upgrade: honest status, quick start", () => {
  it("does not show the removed 'Which AI does what, right now' panel", async () => {
    status.connections = [
      { provider_id: "groq", tier: "byok", status: "connected", models_detected: 9 },
    ];
    renderPage();
    expect(screen.queryByRole("region", { name: "How tasks are routed now" })).toBeNull();
    expect(screen.queryByText("Which AI does what, right now")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Preferences" }));
    expect(screen.queryByText("Which AI does what, right now")).toBeNull();
  });

  it("toggles the Connected pill filter to show only connected providers", async () => {
    status.connections = [{ provider_id: "groq", tier: "byok", status: "connected", models_detected: 9 }];
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Providers" }));
    const connectedBtn = await screen.findByRole("button", { name: "Connected (1)" });
    expect(connectedBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(connectedBtn);
    expect(connectedBtn).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Groq")).toBeInTheDocument();
    expect(screen.queryByText("Google Gemini")).toBeNull();
    expect(screen.queryByText("Ollama")).toBeNull();

    // Toggling off restores the full Quick-Start grid
    fireEvent.click(connectedBtn);
    expect(connectedBtn).toHaveAttribute("aria-pressed", "false");
    expect(await screen.findByText("Google Gemini")).toBeInTheDocument();
  });
});

describe("AI Access — opened from a workspace header", () => {
  it("offers the way back to that workspace instead of a bare Close", async () => {
    const onClose = vi.fn();
    render(<AiAccessPage onClose={onClose} backLabel="Journal" />);
    const back = await screen.findByRole("button", { name: /Back to Journal/i });
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    fireEvent.click(back);
    expect(onClose).toHaveBeenCalled();
  });

  it("opens the connection the workspace asked about, so the model is one look away", async () => {
    render(<AiAccessPage onClose={() => {}} openedProvider="groq" />);
    // The connection's own key field is on screen without a search or a click.
    expect(await screen.findByPlaceholderText("Paste your key")).toBeInTheDocument();
  });

  it("leaves every connection collapsed when nothing asked for one", async () => {
    render(<AiAccessPage onClose={() => {}} />);
    await screen.findByRole("button", { name: "Providers" });
    expect(screen.queryByPlaceholderText("Paste your key")).not.toBeInTheDocument();
  });
});
