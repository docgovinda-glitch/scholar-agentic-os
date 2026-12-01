// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MemoryRouter } from "react-router-dom";

const executeAgenticQuery = vi.fn();
const getAiOperationalStatus = vi.fn();
const executeLiveSearch = vi.fn();

vi.mock("../api", () => ({
  createProject: vi.fn(),
  listOutputTypes: vi.fn().mockResolvedValue({ items: [] }),
  listProjects: vi.fn().mockResolvedValue({ items: [] }),
  deleteProject: vi.fn(),
  saveIntakeAnswers: vi.fn(),
  fetchDeepResearchPlan: vi.fn().mockResolvedValue({ fromModel: false, subQuestions: [] }),
  executeAgenticQuery: (...a: unknown[]) => executeAgenticQuery(...a),
  fetchAskSearchPlan: () => Promise.resolve(null),
  getAiOperationalStatus: (...a: unknown[]) => getAiOperationalStatus(...a),
  parseFileForAgent: vi.fn(),
}));

vi.mock("../../services/liveSearchService", async (orig) => ({
  ...(await orig<typeof import("../../services/liveSearchService")>()),
  executeLiveSearch: (...a: unknown[]) => executeLiveSearch(...a),
}));

vi.mock("../../services/supabaseClient", () => ({
  getSupabaseClient: () => ({
    auth: {
      signOut: vi.fn(),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
  }),
  isSupabaseConfigured: () => true,
}));

const { default: ProjectListScreen } = await import("../ProjectListScreen");

const MOCK_SOURCES = [
  {
    title: "Deep Reinforcement Learning in Algorithmic Trading",
    url: "https://doi.org/10.1016/j.drl.2024.01",
    snippet: "Empirical findings show robust alpha generation in high-frequency regimes.",
    authors: ["Vaswani, A.", "Sutton, R."],
    source: "openalex" as const,
    publicationDate: "2024",
    stance: "supporting" as const,
  },
  {
    title: "Market Microstructure Noise & Overfitting Limits",
    url: "https://doi.org/10.1016/j.noise.2023.05",
    snippet: "Transaction costs and latency slippage counteract alleged gains.",
    authors: ["Lopez de Prado, M."],
    source: "crossref" as const,
    publicationDate: "2023",
    stance: "contradicting" as const,
  },
];

function open() {
  render(
    <MemoryRouter>
      <ProjectListScreen onOpen={vi.fn()} userEmail="scholar@mit.edu" onOpenAiAccess={vi.fn()} />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("tab", { name: "Chats" }));
}

async function ask(text: string) {
  const box = screen.getByLabelText("Ask Scholar question input") as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest("form")!);
}

describe("Ask Scholar Advanced Features: Scite Stance, Citation Graph, and Peer Review 2", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAiOperationalStatus.mockResolvedValue({ connected: true, statusText: "Ready", provider: "openai" });
    executeLiveSearch.mockResolvedValue(MOCK_SOURCES);
    executeAgenticQuery.mockResolvedValue({
      ok: true,
      text: "Algorithmic reinforcement learning shows promising returns [1], though empirical microstructure noise poses severe overfitting risks [2].",
      mode: "chat",
      wordCount: 18,
      verifiedSourcesCount: 2,
      citations: [
        {
          id: "1",
          sourceId: "1",
          marker: "[1]",
          title: MOCK_SOURCES[0].title,
          url: MOCK_SOURCES[0].url,
          authors: MOCK_SOURCES[0].authors,
          year: "2024",
          snippet: MOCK_SOURCES[0].snippet,
          stance: "supporting",
          sourceType: "scholarly",
        },
        {
          id: "2",
          sourceId: "2",
          marker: "[2]",
          title: MOCK_SOURCES[1].title,
          url: MOCK_SOURCES[1].url,
          authors: MOCK_SOURCES[1].authors,
          year: "2023",
          snippet: MOCK_SOURCES[1].snippet,
          stance: "contradicting",
          sourceType: "scholarly",
        },
      ],
      peerReviewAudit: {
        overallVerdict: "Methodological framework validated",
        critiques: [
          {
            type: "causal_inference",
            title: "Simulated Backtesting vs. Live Slippage",
            explanation: "Order execution assumptions fail to model endogenous market impact in illiquid hours.",
            severity: "medium",
          },
        ],
        methodologicalStrengths: [
          "Dual verification against cross-market empirical books",
          "Explicit attribution with Scite-grade stance labeling",
        ],
        counterTheories: [
          "Adaptive Market Hypothesis predicting diminishing returns to static RL policies",
        ],
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows the answer with one Sources panel instead of view tabs", async () => {
    open();
    await ask("How does RL perform in financial markets?");

    const panel = await screen.findByTestId("answer-sources-panel");
    expect(within(panel).getByText("Sources")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: /Open citation graph/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Review$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Evidence Matrix/i })).toBeNull();
  });

  it("opens the citation graph full-screen from the Sources panel", async () => {
    open();
    await ask("How does RL perform in financial markets?");

    const panel = await screen.findByTestId("answer-sources-panel");
    fireEvent.click(within(panel).getByRole("button", { name: /Open citation graph/i }));
    expect(await screen.findByTestId("citation-graph-overlay")).toBeInTheDocument();
  });

  it("puts the model-verified Peer Reviewer 2 stress-test inside the Sources panel, with no invented score", async () => {
    open();
    await ask("How does RL perform in financial markets?");

    const panel = await screen.findByTestId("answer-sources-panel");
    await waitFor(() => {
      expect(within(panel).getByText(/Peer Reviewer 2 stress-test \(model-verified\)/i)).toBeInTheDocument();
      expect(within(panel).getByText(/Simulated Backtesting vs. Live Slippage/i)).toBeInTheDocument();
      expect(within(panel).getByText(/^MEDIUM$/i)).toBeInTheDocument();
      expect(screen.queryByText(/\/100/)).toBeNull();
    });
  });
});

// ── Consolidated from AskScholarAnswers.test.tsx ──────────────────────────
{
const SOURCES = [
  { title: "Social media and polarization: a review", url: "https://doi.org/10.1/abc", snippet: "Mixed effects on polarization.", authors: ["Kubin, E."], source: "openalex", publicationDate: "2024-03-01" },
  { title: "Echo chambers online?", url: "https://doi.org/10.2/def", snippet: "Echo chambers are smaller than assumed.", authors: ["Arguedas, A."], source: "crossref" },
];

function open() {
  render(
    <MemoryRouter>
      <ProjectListScreen onOpen={vi.fn()} userEmail="researcher@university.edu" onOpenAiAccess={vi.fn()} />
    </MemoryRouter>
  );
  const chatsTab = screen.getByRole("tab", { name: "Chats" });
  fireEvent.click(chatsTab);
}

async function ask(text: string) {
  const box = screen.getAllByRole("textbox").find((el) => (el as HTMLTextAreaElement).placeholder?.length) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest("form")!);
}

describe("Ask Scholar answers you can follow, and failures you can act on", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    executeLiveSearch.mockResolvedValue(SOURCES);
  });
  afterEach(() => cleanup());

  it("links each [n] in the answer to the numbered source it came from", async () => {
    getAiOperationalStatus.mockResolvedValue({ connected: true, statusText: "Ready", provider: "openai" });
    executeAgenticQuery.mockResolvedValue({ ok: true, text: "Effects are mixed [1]; echo chambers are smaller than assumed [2].", mode: "chat" });
    open();
    await ask("Does social media increase political polarisation among young voters?");
    // Each marker opens its source, labelled in the chosen style (APA: author, year).
    const first = await screen.findByTitle(/^Source .*: Social media and polarization: a review$/);
    expect(first.closest("a")).toHaveAttribute("href", "https://doi.org/10.1/abc");
    expect(first.textContent).toMatch(/Kubin/);
    expect(screen.getByTitle(/^Source .*: Echo chambers online\?$/).closest("a")).toHaveAttribute("href", "https://doi.org/10.2/def");
  });

  it("with no AI connected, keeps the sources found and offers to connect one, without a word count or follow-ups", async () => {
    getAiOperationalStatus.mockResolvedValue({ connected: false, statusText: "AI Disconnected" });
    executeAgenticQuery.mockRejectedValue(new Error("No AI providers are configured or available on this device satisfying task requirements."));
    open();
    await ask("Does social media increase political polarisation among young voters?");
    expect(await screen.findByText(/I found 2 sources for this question \(below\), but no AI is connected on this device/)).toBeInTheDocument();
    expect(screen.queryByText(/AI Execution Error/)).toBeNull();
    expect(screen.getByRole("button", { name: "Connect an AI" })).toBeInTheDocument();
    expect(screen.getAllByText("Social media and polarization: a review").length).toBeGreaterThan(0);
    expect(screen.queryByText(/\d+ words/)).toBeNull();
    expect(screen.queryByText(/^Follow-ups$/i)).toBeNull();
  });

  it("offers Try again when the AI fails for another reason, and asks again", async () => {
    getAiOperationalStatus.mockResolvedValue({ connected: true, statusText: "Ready", provider: "openai" });
    executeAgenticQuery.mockRejectedValueOnce(new Error("Request failed (502)")).mockResolvedValueOnce({ ok: true, text: "Effects are mixed [1].", mode: "chat" });
    open();
    await ask("Does social media increase political polarisation among young voters?");
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Effects are mixed/)).toBeInTheDocument();
    expect(executeAgenticQuery).toHaveBeenCalledTimes(2);
  });
});
}

// ── Consolidated from AskScholarGrounding.test.tsx ────────────────────────
{
const SOURCES = [
  { title: "Social media and polarization: a review", url: "https://doi.org/10.1/abc", snippet: "Mixed effects on polarization.", authors: ["Kubin, E."], source: "openalex", publicationDate: "2024-03-01" },
  { title: "Echo chambers online?", url: "https://doi.org/10.2/def", snippet: "Echo chambers are smaller than assumed.", authors: ["Arguedas, A."], source: "crossref", publicationDate: "2022-05-01" },
];

function open() {
  render(
    <MemoryRouter>
      <ProjectListScreen onOpen={vi.fn()} userEmail="researcher@university.edu" onOpenAiAccess={vi.fn()} />
    </MemoryRouter>
  );
  const chatsTab = screen.getByRole("tab", { name: "Chats" });
  fireEvent.click(chatsTab);
}

async function ask(text: string) {
  const box = screen.getAllByRole("textbox").find((el) => (el as HTMLTextAreaElement).placeholder?.length) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest("form")!);
}

describe("Ask Scholar grounds every answer in a fresh search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAiOperationalStatus.mockResolvedValue({ connected: true, statusText: "Ready", provider: "openai" });
    executeAgenticQuery.mockResolvedValue({ ok: true, text: "Effects are mixed [1]; echo chambers are smaller than assumed [2].", mode: "chat" });
  });
  afterEach(() => cleanup());

  it("has no grounding switch, stays silent when healthy, and searches before answering with numbered sources", async () => {
    executeLiveSearch.mockResolvedValue(SOURCES);
    open();
    expect(screen.queryByText(/Live Grounding/i)).toBeNull();
    expect(screen.queryByTestId("ask-scholar-live-grounding-toggle")).toBeNull();
    expect(screen.queryByText(/No AI is connected|offline/i)).toBeNull();

    await ask("Does social media increase political polarisation among young voters?");
    await waitFor(() => expect(executeAgenticQuery).toHaveBeenCalled());
    expect(executeLiveSearch).toHaveBeenCalledWith(
      "Does social media increase political polarisation among young voters?",
      expect.objectContaining({ discipline: expect.any(String) })
    );
    // The search results go to the server once, as sources (the server numbers and cites them).
    const sent = executeAgenticQuery.mock.calls[0][0];
    expect(sent.systemPrompt).toBeUndefined();
    expect(sent.preRetrievedSources[0].title).toBe("Social media and polarization: a review");

    // The found sources sit directly in the answer's one Sources panel (no second "Sources (2)" header inside it).
    expect(await screen.findByLabelText("Source 1")).toHaveTextContent("[1]");
    expect(screen.getByLabelText("Source 2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Echo chambers online\?/ })).toHaveAttribute("href", "https://doi.org/10.2/def");
  });

  it("searches a follow-up together with the question before it, and says when nothing was found", async () => {
    executeLiveSearch.mockResolvedValueOnce(SOURCES).mockResolvedValueOnce([]);
    open();
    await ask("Does social media increase political polarisation among young voters?");
    await waitFor(() => expect(executeAgenticQuery).toHaveBeenCalledTimes(1));
    await screen.findByLabelText("Source 2");

    await ask("What about in Nepal?");
    await waitFor(() => expect(executeAgenticQuery).toHaveBeenCalledTimes(2));
    expect(executeLiveSearch).toHaveBeenLastCalledWith(
      "Does social media increase political polarisation among young voters? What about in Nepal?",
      expect.objectContaining({ discipline: expect.any(String) })
    );
    expect(await screen.findByTestId("no-live-sources")).toHaveTextContent("No recent sources were found");
  });

  it("the AI pill shows an AI as active only when one is really connected", async () => {
    getAiOperationalStatus.mockResolvedValue({ connected: false, statusText: "AI Disconnected", providers: [], capabilities: {} });
    const { unmount } = render(
      <MemoryRouter>
        <ProjectListScreen onOpen={vi.fn()} userEmail="researcher@university.edu" onOpenAiAccess={vi.fn()} />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByTestId("active-ai-pill")).toHaveTextContent("Connect an AI"));
    unmount();
    getAiOperationalStatus.mockResolvedValue({ connected: true, statusText: "Ready", providers: [{ id: "groq", name: "Groq", model: "m", tier: "free" }], capabilities: {} });
    render(
      <MemoryRouter>
        <ProjectListScreen onOpen={vi.fn()} userEmail="researcher@university.edu" onOpenAiAccess={vi.fn()} />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByTestId("active-ai-pill")).toHaveTextContent("Groq"));
  });
});
}

// ── Consolidated from AskScholarTwoIntegration.test.tsx ───────────────────
{
const SOURCES = [
  {
    title: "Attention Is All You Need",
    url: "https://doi.org/10.48550/arXiv.1706.03762",
    snippet: "Transformer architecture replaces recurrence with multi-head attention.",
    authors: ["Vaswani, A."],
    source: "openalex",
    publicationDate: "2017-06-12",
    stance: "supporting",
  },
  {
    title: "Direct Preference Optimization",
    url: "https://doi.org/10.48550/arXiv.2305.18290",
    snippet: "DPO eliminates the need for complex RL training loops.",
    authors: ["Rafailov, R."],
    source: "crossref",
    publicationDate: "2023-05-29",
    stance: "supporting",
  },
];

function openAskScholar() {
  render(
    <MemoryRouter>
      <ProjectListScreen onOpen={vi.fn()} userEmail="researcher@university.edu" onOpenAiAccess={vi.fn()} />
    </MemoryRouter>
  );
  const chatsTab = screen.getByRole("tab", { name: "Chats" });
  fireEvent.click(chatsTab);
}

async function askQuestion(text: string) {
  const box = screen.getAllByRole("textbox").find((el) => (el as HTMLTextAreaElement).placeholder?.length) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: text } });
  fireEvent.submit(box.closest("form")!);
}

describe("Ask Scholar 2.0 Multi-Layer Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    executeLiveSearch.mockResolvedValue(SOURCES);
    getAiOperationalStatus.mockResolvedValue({ connected: true, statusText: "Ready", provider: "openai" });
    executeAgenticQuery.mockResolvedValue({
      ok: true,
      text: "Transformers [1] establish foundational representation learning while Direct Preference Optimization [2] achieves stable policy alignment without separate reward model estimation.",
      mode: "search",
      citations: [
        {
          id: "cite-1",
          title: "Attention Is All You Need",
          authors: ["Vaswani, A."],
          year: 2017,
          venue: "NeurIPS",
          url: "https://doi.org/10.48550/arXiv.1706.03762",
          snippet: "Transformer architecture replaces recurrence with multi-head attention.",
          stance: "supporting",
          sourceType: "scholarly",
        },
        {
          id: "cite-2",
          title: "Direct Preference Optimization",
          authors: ["Rafailov, R."],
          year: 2023,
          venue: "NeurIPS",
          url: "https://doi.org/10.48550/arXiv.2305.18290",
          snippet: "DPO eliminates the need for complex RL training loops.",
          stance: "supporting",
          sourceType: "scholarly",
        },
      ],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("opens the citation graph from the answer's Sources panel and offers no Evidence Matrix, synthesis or LaTeX export", async () => {
    openAskScholar();
    await askQuestion("How do transformers compare to DPO in modern alignment pipelines?");

    expect(await screen.findByText(/foundational representation learning/i)).toBeInTheDocument();

    const sourcesPanel = await screen.findByTestId("answer-sources-panel");
    expect(screen.queryByTestId("response-primary-tabs")).toBeNull();
    expect(screen.queryByRole("button", { name: /Evidence Matrix/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^LaTeX$/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Evidence Synthesis$/i })).toBeNull();

    fireEvent.click(within(sourcesPanel).getByRole("button", { name: /Open citation graph/i }));

    expect(await screen.findByTestId("citation-graph-overlay")).toBeInTheDocument();
    expect(screen.getByText("Literature Discovery Workspace")).toBeInTheDocument();
    expect(screen.getByText("Snowball Selected Node")).toBeInTheDocument();
    expect(screen.queryByText(/Synthesize Evidence/i)).toBeNull();
  });
});
}
