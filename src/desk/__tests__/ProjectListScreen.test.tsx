// @vitest-environment jsdom
//
// Choosing a document type — replaced a 24-button scrolling grid with a
// dropdown grouped by family, so the list reads as ~6 short groups instead
// of one long scroll (docs 14 §2 names 6 fixed family values). Selecting is
// now select-then-confirm rather than one click per option, since a bare
// <select> has no equivalent to "click this card to create it".

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const createProject = vi.fn();
const listOutputTypes = vi.fn();
const listProjects = vi.fn();
const deleteProject = vi.fn();
const saveIntakeAnswers = vi.fn();
const browserCompleter = vi.fn();
vi.mock("../ai/completer", () => ({ browserCompleter: (...a: unknown[]) => browserCompleter(...a) }));
const executeAgenticQuery = vi.fn().mockResolvedValue({ ok: true, text: "Mock response" });
const getAiOperationalStatus = vi.fn().mockResolvedValue({ connected: true, statusText: "AI Ready" });
const parseFileForAgent = vi.fn().mockResolvedValue({ fileData: { name: "test.pdf", text: "parsed", type: "application/pdf" } });
vi.mock("../api", async () => {
  const { isImageFile } = await vi.importActual<typeof import("../api/agenticApi")>("../api/agenticApi");
  return {
    isImageFile,
    createProject: (...a: unknown[]) => createProject(...a),
    listOutputTypes: (...a: unknown[]) => listOutputTypes(...a),
    listProjects: (...a: unknown[]) => listProjects(...a),
    deleteProject: (...a: unknown[]) => deleteProject(...a),
    saveIntakeAnswers: (...a: unknown[]) => saveIntakeAnswers(...a),
    fetchDeepResearchPlan: vi.fn().mockResolvedValue({ fromModel: false, subQuestions: [] }),
    executeAgenticQuery: (...a: unknown[]) => executeAgenticQuery(...a),
    fetchAskSearchPlan: () => Promise.resolve(null),
    getAiOperationalStatus: (...a: unknown[]) => getAiOperationalStatus(...a),
    parseFileForAgent: (...a: unknown[]) => parseFileForAgent(...a),
  };
});
vi.mock("../../services/supabaseClient", () => ({
  getSupabaseClient: () => ({
    auth: {
      signOut: vi.fn(),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
        }),
      }),
    }),
  }),
  isSupabaseConfigured: () => true,
}));

import { FeedbackProvider } from "../../components/ui/FeedbackSystem";

const { default: ProjectListScreen, renderFormattedGuideText } = await import("../ProjectListScreen");

function renderScreen(ui: React.ReactElement) {
  return render(
    <FeedbackProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </FeedbackProvider>
  );
}

const TYPES = [
  { id: "OT-02", label: "Essay", aliases: [], family: "short_form", academicLevels: [], typicalDisciplines: [], available: false },
  { id: "OT-06", label: "Journal Article", aliases: [], family: "publication", academicLevels: [], typicalDisciplines: [], available: true },
  { id: "OT-07", label: "Doctoral Dissertation", aliases: [], family: "long_form", academicLevels: [], typicalDisciplines: [], available: false },
  { id: "OT-10", label: "Review Article", aliases: [], family: "publication", academicLevels: [], typicalDisciplines: [], available: false },
];

const SAMPLE_PROJECT = {
  projectId: "proj-crispr-01",
  outputTypeId: "OT-10",
  answers: { title: "Comparative Analysis of In Vivo Cleavage" },
  intakeCompleteness: 0.85,
  hasDocument: true,
  gates: [{ gate: "G0", status: "signed_off" }],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function openChooser() {
  listProjects.mockResolvedValue({ items: [] });
  listOutputTypes.mockResolvedValue({ items: TYPES });
  renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);
  fireEvent.click(await screen.findByText("New Project"));
  await screen.findByLabelText("Target Publication Type");
}

describe("the document-type format selector", () => {
  it("renders the curated academic format options", async () => {
    await openChooser();

    expect(screen.getByRole("heading", { name: "Coursework & Essays" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Journal Article" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sources Finder" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Thesis / Dissertation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Slides & Keynotes" })).not.toBeInTheDocument();
  });

  it("creates the project directly when a format card is clicked", async () => {
    await openChooser();
    createProject.mockResolvedValue({ projectId: "proj-1" });

    fireEvent.click(screen.getByRole("button", { name: "Start Journal Article" }));
    expect(createProject).toHaveBeenCalledWith("OT-10");
  });

  it("shows every format tile enabled and supports 1-tap Start directly on any card", async () => {
    await openChooser();
    createProject.mockResolvedValue({ projectId: "proj-direct-1" });

    expect(screen.getByRole("heading", { name: "Coursework & Essays" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Journal Article" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sources Finder" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Thesis / Dissertation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Slides & Keynotes" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Start Coursework & Essays" }));
    expect(createProject).toHaveBeenCalledWith("OT-01");
  });
});

// Section 11: the one-time Workshop welcome shown right after onboarding.
describe("the Workshop welcome banner", () => {
  it("shows and consumes the one-time flag when the caller signals onboarding just finished", async () => {
    listProjects.mockResolvedValue({ items: [] });
    const onWelcomeSeen = vi.fn();
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} showWelcome onWelcomeSeen={onWelcomeSeen} />);

    expect(await screen.findByText("Welcome to your Scholar Workspace")).toBeInTheDocument();
    expect(onWelcomeSeen).toHaveBeenCalled();
  });

  it("stays visible until dismissed, even though the flag was already consumed", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} showWelcome onWelcomeSeen={vi.fn()} />);

    const banner = await screen.findByText("Welcome to your Scholar Workspace");
    expect(banner).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Welcome to your Scholar Workspace")).not.toBeInTheDocument();
  });

  it("never shows for a returning user with nothing to welcome them to", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} />);

    await screen.findByRole("heading", { name: "Coursework & Essays" });
    expect(screen.queryByText("Welcome to your Scholar Workspace")).not.toBeInTheDocument();
  });
});

describe("the search bar & delete confirmation modal", () => {
  const SAMPLE_PROJECT = {
    projectId: "proj-101",
    outputTypeId: "OT-01",
    answers: { title: "Neural Networks in High-Throughput Genomics" },
    intakeCompleteness: 0.5,
    hasDocument: false,
    gates: [{ id: "G0", status: "signed_off" }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  it("renders the sidebar search input and transparent AI prompt bar without duplicate search on dashboard", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Sidebar search input
    expect(await screen.findByPlaceholderText("Search projects...")).toBeInTheDocument();

    // Consolidated transparent AI prompt bar on main dashboard
    const promptInput = screen.getByPlaceholderText(/Ask a question, paste your brief, or drop files/i);
    expect(promptInput).toBeInTheDocument();
    expect(promptInput).toHaveClass("bg-transparent");
  });

  it("opens custom delete modal with 'Cancel' button and red 'Delete' text option without logo", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const moreBtn = await screen.findByRole("button", { name: "More options" });
    fireEvent.click(moreBtn);

    const deleteBtn = screen.getByRole("button", { name: /^Delete$/i });
    fireEvent.click(deleteBtn);

    // Modal pops up
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "Delete Project" })).toBeInTheDocument();
    expect(within(dialog).getByText(/Are you sure you want to delete/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Neural Networks in High-Throughput Genomics/i)).toBeInTheDocument();

    // Secondary negative option: Cancel
    const cancelBtn = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancelBtn).toBeInTheDocument();

    // Primary action: text "Delete" option in Pinterest red font (#E60023), without any logo/icon
    const confirmDeleteBtn = within(dialog).getByRole("button", { name: "Delete" });
    expect(confirmDeleteBtn).toBeInTheDocument();
    expect(confirmDeleteBtn).toHaveClass("text-danger");
    expect(confirmDeleteBtn).toHaveTextContent("Delete");
    expect(confirmDeleteBtn.querySelector("svg")).not.toBeInTheDocument();
  });

  it("cancels deletion when 'Cancel' is pressed", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const moreBtn = await screen.findByRole("button", { name: "More options" });
    fireEvent.click(moreBtn);

    const deleteBtn = screen.getByRole("button", { name: /^Delete$/i });
    fireEvent.click(deleteBtn);

    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    fireEvent.click(cancelBtn);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(deleteProject).not.toHaveBeenCalled();
  });

  it("executes deletion when 'Delete' is pressed", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    deleteProject.mockResolvedValue(undefined);
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const moreBtn = await screen.findByRole("button", { name: "More options" });
    fireEvent.click(moreBtn);

    const deleteBtn = screen.getByRole("button", { name: /^Delete$/i });
    fireEvent.click(deleteBtn);

    const confirmDeleteBtn = screen.getByRole("button", { name: "Delete" });
    fireEvent.click(confirmDeleteBtn);

    expect(deleteProject).toHaveBeenCalledWith("proj-101");
  });
});

describe("dual-pane AI agent interface & navigation sidebar", () => {
  it("renders the fixed left sidebar with branding, full-width New Project, and vertical navigation", async () => {
    listProjects.mockResolvedValue({ items: [] });
    const onOpenAiAccess = vi.fn();
    const onOpenAccountSettings = vi.fn();

    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    const { container } = renderScreen(
      <ProjectListScreen
        onOpen={vi.fn()}
        userEmail="scholar@research.edu"
        onOpenAiAccess={onOpenAiAccess}
        onOpenAccountSettings={onOpenAccountSettings}
      />
    );

    // Sidebar exists as an <aside>
    const aside = container.querySelector("aside");
    expect(aside).toBeInTheDocument();
    expect(aside).toHaveClass("flex-shrink-0");

    // Top Section: branding, ChatGPT-style New Project row, and search input
    expect(within(aside!).getByText("Ask Scholar")).toBeInTheDocument();
    const sidebarNewBtn = within(aside!).getByRole("button", { name: /^New Project$/i });
    expect(sidebarNewBtn).toBeInTheDocument();
    expect(sidebarNewBtn).toHaveClass("w-full");
    const sidebarSearch = await within(aside!).findByPlaceholderText("Search projects...");
    expect(sidebarSearch).toBeInTheDocument();

    // Middle Section: wireframe nav links
    const sourcesFinderBtn = within(aside!).getByRole("button", { name: /Sources Finder/i });
    expect(sourcesFinderBtn).toBeInTheDocument();

    expect(within(aside!).queryByRole("button", { name: /Editorial Agents/i })).not.toBeInTheDocument();

    const aiAccessBtn = within(aside!).getByRole("button", { name: /AI Access/i });
    expect(aiAccessBtn).toBeInTheDocument();
    fireEvent.click(aiAccessBtn);
    expect(onOpenAiAccess).toHaveBeenCalled();

    const chatsTab = within(aside!).getByRole("tab", { name: "Ask" });
    expect(chatsTab).toBeInTheDocument();

    // Projects section contains real user projects
    expect(await within(aside!).findByRole("heading", { name: "Projects" })).toBeInTheDocument();
    expect(await within(aside!).findByText("Comparative Analysis of In Vivo Cleavage")).toBeInTheDocument();

    // Bottom Section: Settings accessible as standalone item in sidebar above user profile block
    const settingsBtn = within(aside!).getByRole("button", { name: /^Settings$/i });
    expect(settingsBtn).toBeInTheDocument();
    fireEvent.click(settingsBtn);
    expect(onOpenAccountSettings).toHaveBeenCalled();

    // UserAccountMenu profile card in sidebar
    expect(within(aside!).getByText("scholar")).toBeInTheDocument();
    expect(within(aside!).queryByText("scholar@research.edu")).not.toBeInTheDocument();
  });

  it("supports desktop sidebar collapse and expansion toggle", async () => {
    listProjects.mockResolvedValue({ items: [] });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} />);
    const aside = container.querySelector("aside");
    expect(aside).toBeInTheDocument();
    // In guest mode with no projects, projects section must not be displayed
    expect(within(aside!).queryByRole("heading", { name: "Projects" })).not.toBeInTheDocument();
    expect(aside).toHaveClass("w-[260px]");

    // Click collapse icon inside sidebar
    const collapseBtn = screen.getByRole("button", { name: "Collapse sidebar" });
    fireEvent.click(collapseBtn);

    // Sidebar has collapsed to w-0
    expect(aside).toHaveClass("w-0");

    // Expand button is now visible in main header
    const expandBtn = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expandBtn).toBeInTheDocument();

    // Click to re-expand sidebar
    fireEvent.click(expandBtn);
    expect(aside).toHaveClass("w-[260px]");
  });

  it("opens mobile drawer and closes on backdrop overlay tap", async () => {
    listProjects.mockResolvedValue({ items: [] });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} />);

    // Mobile trigger button
    const mobileMenuTrigger = screen.getByRole("button", { name: "Open navigation" });
    fireEvent.click(mobileMenuTrigger);

    // Mobile backdrop overlay appears
    const backdrop = container.querySelector(".fixed.inset-0.z-40.bg-black\\/40");
    expect(backdrop).toBeInTheDocument();

    // Tapping backdrop closes mobile drawer
    fireEvent.click(backdrop!);
    expect(container.querySelector(".fixed.inset-0.z-40.bg-black\\/40")).not.toBeInTheDocument();
  });

  it("applies flex-shrink-0 to aside, scholar-scrollbar to main, and keeps one collapse control and reopens from the main header", async () => {
    listProjects.mockResolvedValue({ items: [] });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} />);

    const aside = container.querySelector("aside");
    const main = container.querySelector("main");

    // flex-shrink-0 on aside prevents sidebar from being crushed
    expect(aside).toHaveClass("flex-shrink-0");
    // custom agentic scrollbar and scroll container on main
    expect(main).toHaveClass("scholar-scrollbar");
    expect(main).toHaveClass("overflow-hidden");

    // While the sidebar is open its own « button is the only toggle: the header adds no second one.
    expect(screen.queryByRole("button", { name: "Toggle sidebar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expand sidebar" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(aside).toHaveClass("w-0");

    const expandBtn = screen.getByRole("button", { name: "Expand sidebar" });
    fireEvent.click(expandBtn);
    expect(aside).toHaveClass("w-[260px]");
  });
});

describe("sidebar projects & platform navigation", () => {
  it("removes redundant sidebar projects button and supports Gemini-style Recents with 3-dots popover menu", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    const onOpen = vi.fn();
    const { container } = renderScreen(<ProjectListScreen onOpen={onOpen} userEmail="scholar@research.edu" />);

    const aside = container.querySelector("aside");
    expect(aside).toBeInTheDocument();

    // Redundant Projects folder button is removed from sidebar
    expect(within(aside!).queryByRole("button", { name: "Projects" })).not.toBeInTheDocument();
    expect(within(aside!).queryByText("Platform Guide")).not.toBeInTheDocument();

    // Projects section header and project in Projects list
    expect(await within(aside!).findByRole("heading", { name: "Projects" })).toBeInTheDocument();
    expect(await within(aside!).findByText("Comparative Analysis of In Vivo Cleavage")).toBeInTheDocument();

    // 3-dots More button opens options menu
    const moreBtn = within(aside!).getAllByRole("button", { name: "More options" })[0];
    expect(moreBtn).toBeInTheDocument();
    fireEvent.click(moreBtn);

    // Verify popover menu items
    expect(within(aside!).getByRole("button", { name: /Share/i })).toBeInTheDocument();
    expect(within(aside!).getByRole("button", { name: /Pin/i })).toBeInTheDocument();
    expect(within(aside!).getByRole("button", { name: /Rename/i })).toBeInTheDocument();
    expect(within(aside!).getByRole("button", { name: /Add to Project/i })).toBeInTheDocument();
    expect(within(aside!).getByRole("button", { name: /Delete/i })).toBeInTheDocument();

    // Project item in sidebar allows direct workspace navigation
    const recentItem = await within(aside!).findByText("Comparative Analysis of In Vivo Cleavage");
    expect(recentItem).toBeInTheDocument();

    fireEvent.click(recentItem);
    expect(onOpen).toHaveBeenCalledWith("proj-crispr-01");
  });

  it("enforces ultra-subtle PROJECTS typography and muted color hierarchy", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const aside = container.querySelector("aside");
    expect(aside).toBeInTheDocument();

    // 1. Ultra-subtle header styling
    const header = await within(aside!).findByRole("heading", { name: "Projects" });
    expect(header.className).toContain("text-xs");
    expect(header.className).toContain("font-semibold");
    expect(header.className).toContain("tracking-wider");
    expect(header.className).toContain("text-neutral-500");
    expect(header.className).toContain("uppercase");
    expect(header.className).toContain("mt-5");
    expect(header.className).toContain("mb-2");

    // 2. Project items compact typography and muted text
    const titleEl = await within(aside!).findByText("Comparative Analysis of In Vivo Cleavage");
    const itemContainer = titleEl.closest(".group")!;
    expect(itemContainer.className).toContain("text-[13px]");
    expect(itemContainer.className).toContain("text-neutral-500");

    // 3. Subtle hover state
    expect(itemContainer.className).toContain("hover:text-neutral-900");
    expect(itemContainer.className).toContain("dark:hover:text-white");
    expect(itemContainer.className).toContain("transition-colors");
    expect(itemContainer.className).toContain("duration-200");

    // 4. Leading icon matches text-neutral-500 turning to text-neutral-300 on hover
    const icon = itemContainer.querySelector("svg");
    expect(icon).toBeInTheDocument();
    expect(icon?.getAttribute("class")).toContain("text-neutral-500");
    expect(icon?.getAttribute("class")).toContain("group-hover:text-neutral-300");
  });

  it("places single Search Projects box directly below the Projects heading and removes it from above Sources Finder", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const aside = container.querySelector("aside");
    expect(aside).toBeInTheDocument();

    // Exactly one Search Projects input exists in the entire sidebar
    const searchInput = await within(aside!).findByPlaceholderText("Search projects...");
    const searchInputs = within(aside!).getAllByPlaceholderText("Search projects...");
    expect(searchInputs).toHaveLength(1);

    const projectsHeading = await within(aside!).findByRole("heading", { name: "Projects" });

    // The search box is positioned after the Projects heading in DOM order
    expect(projectsHeading.compareDocumentPosition(searchInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Verify Sources Finder button exists and is positioned BEFORE the Projects heading
    const sourcesFinderBtn = within(aside!).getByRole("button", { name: /Sources Finder/i });
    expect(sourcesFinderBtn.compareDocumentPosition(projectsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // New Project is before Sources Finder and search input is after Projects heading
    const newProjectBtn = within(aside!).getByRole("button", { name: /^New Project$/i });
    expect(newProjectBtn.compareDocumentPosition(sourcesFinderBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(projectsHeading.compareDocumentPosition(searchInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("renders distinct unique placeholders for multiple untitled projects in Recents and filters them via live search", async () => {
    const multiProjects = [
      {
        projectId: "p-assign-1",
        outputTypeId: "OT-01",
        answers: {},
        intakeCompleteness: 0,
        hasDocument: false,
        gates: [],
      },
      {
        projectId: "p-assign-2",
        outputTypeId: "OT-01",
        answers: {},
        intakeCompleteness: 0,
        hasDocument: false,
        gates: [],
      },
      {
        projectId: "p-pres",
        outputTypeId: "OT-22",
        answers: {},
        intakeCompleteness: 0,
        hasDocument: false,
        gates: [],
      },
    ];

    listProjects.mockResolvedValue({ items: multiProjects });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const aside = container.querySelector("aside");
    expect(aside).toBeInTheDocument();

    // Verify all distinct headings appear in Recents
    expect(await within(aside!).findByText("Untitled Assignment 1")).toBeInTheDocument();
    expect(await within(aside!).findByText("Untitled Assignment 2")).toBeInTheDocument();
    expect(await within(aside!).findByText("Untitled Presentation")).toBeInTheDocument();

    // Test Search input filtering in sidebar
    const searchInput = within(aside!).getByPlaceholderText("Search projects...");
    fireEvent.change(searchInput, { target: { value: "Presentation" } });

    // "Untitled Presentation" should match, while assignments should be filtered out
    expect(within(aside!).getByText("Untitled Presentation")).toBeInTheDocument();
    expect(within(aside!).queryByText("Untitled Assignment 1")).not.toBeInTheDocument();
    expect(within(aside!).queryByText("Untitled Assignment 2")).not.toBeInTheDocument();
  });

  it("deduplicates repeated project listings in sidebar so each unique topic appears exactly once", async () => {
    const repeatedProjects = [
      { projectId: "p-china-1", outputTypeId: "OT-01", answers: { title: "Role of China in Advanced Manufacturing" } },
      { projectId: "p-rasuwa-1", outputTypeId: "OT-01", answers: { title: "Rasuwa Flood" } },
      { projectId: "p-rasuwa-2", outputTypeId: "OT-01", answers: { title: "Rasuwa Flood" } },
      { projectId: "p-rasuwa-3", outputTypeId: "OT-01", answers: { title: "Rasuwa Flood" } },
      { projectId: "p-jasmine", outputTypeId: "OT-01", answers: { title: "Jasmine Ojha" } },
      { projectId: "p-kastha-1", outputTypeId: "OT-01", answers: { title: "History of Kasthamandap" } },
      { projectId: "p-kastha-2", outputTypeId: "OT-01", answers: { title: "History of Kasthamandap" } },
      { projectId: "p-climate", outputTypeId: "OT-01", answers: { title: "What Are Causes of Climate Change" } },
      { projectId: "p-china-2", outputTypeId: "OT-01", answers: { title: "Role of China in Advanced Manufacturing" } },
      { projectId: "p-china-3", outputTypeId: "OT-01", answers: { title: "Role of China in Advanced Manufacturing" } },
      { projectId: "p-china-4", outputTypeId: "OT-01", answers: { title: "Role of China in Advanced Manufacturing" } },
      { projectId: "p-china-5", outputTypeId: "OT-01", answers: { title: "Role of China in Advanced Manufacturing" } },
      { projectId: "p-un", outputTypeId: "OT-01", answers: { title: "Is United Nations Successful" } },
    ];

    listProjects.mockResolvedValue({ items: repeatedProjects });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const aside = container.querySelector("aside");
    expect(aside).toBeInTheDocument();

    // Verify each title appears exactly once in the sidebar
    expect(await within(aside!).findByText("Role of China in Advanced Manufacturing")).toBeInTheDocument();
    expect(within(aside!).getAllByText("Role of China in Advanced Manufacturing")).toHaveLength(1);

    expect(within(aside!).getByText("Rasuwa Flood")).toBeInTheDocument();
    expect(within(aside!).getAllByText("Rasuwa Flood")).toHaveLength(1);

    expect(within(aside!).getByText("History of Kasthamandap")).toBeInTheDocument();
    expect(within(aside!).getAllByText("History of Kasthamandap")).toHaveLength(1);

    expect(within(aside!).getByText("Jasmine Ojha")).toBeInTheDocument();
    expect(within(aside!).getAllByText("Jasmine Ojha")).toHaveLength(1);

    expect(within(aside!).getByText("What Are Causes of Climate Change")).toBeInTheDocument();
    expect(within(aside!).getAllByText("What Are Causes of Climate Change")).toHaveLength(1);

    expect(within(aside!).getByText("Is United Nations Successful")).toBeInTheDocument();
    expect(within(aside!).getAllByText("Is United Nations Successful")).toHaveLength(1);
  });
});

describe("landing workspace hero & academic workspace cards", () => {
  it("renders the 4 academic workspace cards and consolidated prompt bar while purging projects list", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Minimal dashboard: transitions directly into the 4 Academic Workspace Cards
    expect(screen.queryByText("What would you like to write today?")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Start a literature review, brainstorm an outline, or drop a syllabus")).not.toBeInTheDocument();

    // 3 Academic Workspace Cards
    expect(await screen.findByRole("heading", { name: "Coursework & Essays" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Journal Article" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sources Finder" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Slides & Keynotes" })).not.toBeInTheDocument();

    // Consolidated transparent AI prompt bar immediately below cards
    const promptBar = screen.getByPlaceholderText(/Ask a question, paste your brief, or drop files/i);
    expect(promptBar).toBeInTheDocument();

    // Projects section, secondary search, and progress cards are purged from main canvas
    expect(screen.queryByRole("heading", { name: "Projects" })).not.toBeInTheDocument();
    expect(screen.queryByText("0 of 0")).not.toBeInTheDocument();
    expect(screen.queryByText("No projects yet")).not.toBeInTheDocument();
    expect(screen.queryByText("Browse Templates")).not.toBeInTheDocument();
    expect(screen.queryByText(/Import from Zotero/i)).not.toBeInTheDocument();
  });

  it("boots academic workspace directly from card click on dashboard when authenticated", async () => {
    listProjects.mockResolvedValue({ items: [] });
    createProject.mockResolvedValue({ projectId: "proj-journal-new" });
    const onOpen = vi.fn();

    renderScreen(<ProjectListScreen onOpen={onOpen} userEmail="scholar@research.edu" />);

    // Click Journal Article card directly on dashboard
    const journalHeading = await screen.findByRole("heading", { name: "Journal Article" });
    const journalCard = journalHeading.closest("button");
    expect(journalCard).toBeInTheDocument();

    fireEvent.click(journalCard!);
    expect(createProject).toHaveBeenCalledWith("OT-10");
  });

  it("opens in-page authentication modal when guest clicks a workspace card", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} />);

    // Click Journal Article card as guest
    const journalHeading = await screen.findByRole("heading", { name: "Journal Article" });
    const journalCard = journalHeading.closest("button");
    fireEvent.click(journalCard!);

    // In-page auth modal appears without full-page redirect
    expect(await screen.findByText(/Sign in to boot your Journal Article workspace/i)).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(within(dialog).getByText("Create an account")).toBeInTheDocument();
  });

  it("applies elevated bg-white dark:bg-ink-750 background, subtle border-neutral-200/90 dark:border-white/10 borders, and high contrast text to workspace template cards", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const assignmentHeading = await screen.findByRole("heading", { name: "Coursework & Essays" });
    const assignmentCard = assignmentHeading.closest("button")!;
    expect(assignmentCard.className).toContain("bg-white");
    expect(assignmentCard.className).toContain("dark:bg-ink-750");
    expect(assignmentCard.className).toContain("border-neutral-200/90");
    expect(assignmentCard.className).toContain("dark:border-white/10");
    expect(assignmentHeading.className).toContain("dark:text-white");
    expect(assignmentCard.innerHTML).toContain("text-neutral-600");
    expect(assignmentCard.innerHTML).toContain("dark:text-blue-400");
    expect(assignmentCard.innerHTML).toContain("dark:bg-blue-500/10");

    const journalHeading = screen.getByRole("heading", { name: "Journal Article" });
    const journalCard = journalHeading.closest("button")!;
    expect(journalCard.className).toContain("bg-white");
    expect(journalCard.className).toContain("dark:bg-ink-750");
    expect(journalCard.className).toContain("border-neutral-200/90");
    expect(journalCard.className).toContain("dark:border-white/10");
    expect(journalHeading.className).toContain("dark:text-white");
    expect(journalCard.innerHTML).toContain("text-neutral-600");
    expect(journalCard.innerHTML).toContain("dark:text-slate-300");
    expect(journalCard.innerHTML).toContain("dark:bg-white/10");

    const sourcesFinderHeading = screen.getByRole("heading", { name: "Sources Finder" });
    const sourcesFinderCard = sourcesFinderHeading.closest("button")!;
    expect(sourcesFinderCard.className).toContain("bg-white");
    expect(sourcesFinderCard.className).toContain("dark:bg-ink-750");
    expect(sourcesFinderCard.className).toContain("border-neutral-200/90");
    expect(sourcesFinderCard.className).toContain("dark:border-white/10");
    expect(sourcesFinderHeading.className).toContain("dark:text-white");
    expect(sourcesFinderCard.innerHTML).toContain("text-neutral-600");
    expect(sourcesFinderCard.innerHTML).toContain("dark:text-teal-300/90");
    expect(sourcesFinderCard.innerHTML).toContain("dark:bg-teal-500/10");
  });

  it("enforces shared max-w-3xl container, bottom-anchored prompt container, flat border-white/10 styling, w-full input, and dark canvas", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // 1. Dark mode canvas enforcement
    const mainCanvas = screen.getByRole("main");
    expect(mainCanvas.className).toContain("bg-paper-cool");
    expect(mainCanvas.className).toContain("dark:bg-ink-850");
    expect(mainCanvas.className).not.toContain("bg-[var(--bg-canvas)]");

    // 2. Shared Container Alignment & Bottom Docking
    const promptInput = screen.getByPlaceholderText(/Ask a question, paste your brief, or drop files/i);
    const promptForm = promptInput.closest("form")!;
    const sharedParent = promptForm.parentElement!;

    expect(sharedParent.className).toContain("w-full");
    expect(sharedParent.className).toContain("max-w-5xl");
    expect(sharedParent.className).toContain("mx-auto");
    expect(sharedParent.className).toContain("flex-col");
    expect(sharedParent.className).toContain("items-center");

    // 3. Welcome workspace heading (single one-liner above the four cards) and removed disclaimer footer
    expect(screen.getByRole("heading", { name: "Where will your research begin?" })).toBeInTheDocument();
    expect(screen.queryByText("Select an academic deliverable or paste your assignment guidelines below.")).not.toBeInTheDocument();
    expect(screen.queryByText("Ask Scholar Socratic Engine · Verify citations against official institutional rubrics.")).not.toBeInTheDocument();

    // 4. Shadow & Border Fix on prompt bar
    expect(promptForm.className).toContain("border-neutral-200/90");
    expect(promptForm.className).toContain("dark:border-white/10");
    expect(promptForm.className).toContain("bg-white");
    expect(promptForm.className).toContain("dark:bg-ink-750");
    expect(promptForm.className).toContain("shadow-sm");
    expect(promptForm.className).not.toContain("shadow-lg");
    expect(promptForm.className).not.toContain("shadow-xl");
    expect(promptForm.className).not.toContain("drop-shadow");

    // 5. Input width w-full
    expect(promptInput.className).toContain("w-full");
  });
});

describe("minimal website assistant", () => {
  it("renders slide-in AI assistant sidebar with clean conversation UI and input", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const toggleBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(toggleBtn);

    // Assistant container exists with clean header and no workspace cards inside Chat
    const assistantHeading = await screen.findByRole("heading", { name: "Ask Scholar" });
    expect(assistantHeading).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Where will your research begin?" })).not.toBeInTheDocument();

    // Clean pill-shaped input and Send button
    const input = screen.getByPlaceholderText(/Ask a research question/i);
    expect(input).toBeInTheDocument();
    const sendBtn = screen.getByRole("button", { name: "Send question" });
    expect(sendBtn).toBeInTheDocument();
    expect(sendBtn).toBeDisabled();
  });

  it("routes essay requests to retrieval-grounded synthesis with 1-click workspace handoff", async () => {
    const onOpen = vi.fn();
    listProjects.mockResolvedValue({ items: [] });
    createProject.mockResolvedValue({ projectId: "proj-essay-01" });
    executeAgenticQuery.mockResolvedValueOnce({
      ok: true,
      text: "Executive Scholarly Synthesis & Verified Literature Brief on Biology",
      wordCount: 1540,
      verifiedSourcesCount: 2,
      citations: [
        { title: "Molecular Biology of the Cell", authors: ["Alberts, B."], year: 2022, doi: "10.1000/182" },
      ],
      recommendedWorkspaceHandoff: {
        targetFormatId: "OT-01",
        formatLabel: "4-Phase Coursework Engine",
        topic: "Biology",
        suggestedTitle: "An Academic Analysis of Biology",
        wordCountTarget: 1500,
        citationStyle: "apa",
        retrievedSources: [
          { title: "Molecular Biology of the Cell", authors: ["Alberts, B."], year: 2022, doi: "10.1000/182" },
        ],
      },
    });

    renderScreen(<ProjectListScreen onOpen={onOpen} userEmail="scholar@research.edu" />);

    const toggleBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(toggleBtn);

    const input = screen.getByPlaceholderText(/Ask a research question/i);
    fireEvent.change(input, { target: { value: "write an essay on biology" } });

    const sendBtn = screen.getByRole("button", { name: "Send question" });
    fireEvent.click(sendBtn);

    expect(await screen.findByText(/Executive Scholarly Synthesis & Verified Literature Brief on Biology/i, {}, { timeout: 2000 })).toBeInTheDocument();
    expect(screen.getAllByText(/1540 words/i)[0]).toBeInTheDocument();

    const handoffBtn = screen.getByRole("button", { name: /Continue in 4-Phase Coursework Engine/i });
    expect(handoffBtn).toBeInTheDocument();
    fireEvent.click(handoffBtn);

    await waitFor(() => {
      expect(createProject).toHaveBeenCalledWith("OT-01");
      expect(onOpen).toHaveBeenCalledWith("proj-essay-01");
    });
  });

  it("when the server can't answer, a browser-side answer is shown with one quiet note, never silently", async () => {
    listProjects.mockResolvedValue({ items: [] });
    executeAgenticQuery.mockRejectedValueOnce(new Error("provider 500"));
    browserCompleter.mockResolvedValueOnce({ text: "A browser-side answer about essay structure." });

    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);
    fireEvent.click(screen.getByRole("tab", { name: "Ask" }));
    fireEvent.change(screen.getByPlaceholderText(/Ask a research question/i), { target: { value: "write an essay on biology" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));

    expect(await screen.findByText(/A browser-side answer about essay structure/i, {}, { timeout: 3000 })).toBeInTheDocument();
    // One short note under the answer, not a warning toast that repeats what the person already knows.
    const note = await screen.findByTestId("answered-in-browser", {}, { timeout: 3000 });
    expect(note).toHaveTextContent("In your browser");
    expect(screen.queryByText(/came directly from your browser/i)).not.toBeInTheDocument();
  });

  it("renders slide-in AI assistant sidebar on toggle", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const toggleBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(toggleBtn);

    const input = screen.getByPlaceholderText(/Ask a research question/i);
    expect(input).toBeInTheDocument();
  });

  it("answers general inquiries through the server, never a browser-only path", async () => {
    listProjects.mockResolvedValue({ items: [] });
    executeAgenticQuery.mockResolvedValueOnce({ ok: true, text: "Quantum coherence in biological systems facilitates near-unity energy transfer efficiency.", mode: "chat" });

    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const toggleBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(toggleBtn);

    const input = screen.getByPlaceholderText(/Ask a research question/i);
    fireEvent.change(input, { target: { value: "Explain quantum coherence in biological systems" } });

    const sendBtn = screen.getByRole("button", { name: "Send question" });
    fireEvent.click(sendBtn);

    expect(await screen.findByText(/Quantum coherence in biological systems facilitates/i, {}, { timeout: 2000 })).toBeInTheDocument();
    // Every answer goes through the server (one prompt, memory, citation checks); the browser does not call the model itself.
    expect(executeAgenticQuery).toHaveBeenCalled();
    expect(browserCompleter).not.toHaveBeenCalled();
  });

  it("does not call LLM for general inquiries in guest mode, prompting to sign in instead", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail={null} />);

    const toggleBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(toggleBtn);

    const input = screen.getByPlaceholderText(/Ask a research question/i);
    fireEvent.change(input, { target: { value: "What is cat?" } });

    const sendBtn = screen.getByRole("button", { name: "Send question" });
    fireEvent.click(sendBtn);

    expect(await screen.findByText(/Open-ended scholarly inquiries require signing in to Ask Scholar/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sign In \/ Register to Use AI/i })).toBeInTheDocument();
    expect(browserCompleter).not.toHaveBeenCalled();
  });

  it("shows one Ask Scholar entry: the sidebar's while it is open, the top-bar button only when the sidebar is collapsed", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Sidebar open: its own Ask Scholar item is the one entry; no duplicate in the top bar.
    expect(screen.getByRole("tab", { name: "Ask" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ask Scholar panel/i })).not.toBeInTheDocument();

    // Collapse the sidebar: the top-bar button stands in for it.
    fireEvent.click(screen.getByRole("button", { name: /collapse sidebar/i }));
    const toggleBtn = await screen.findByRole("button", { name: /Ask Scholar panel/i });
    expect(toggleBtn).toHaveAttribute("title", "Ask Scholar");
    fireEvent.click(toggleBtn);
    expect(await screen.findByRole("heading", { name: "Ask Scholar" })).toBeInTheDocument();
  });

  it("toggles the Ask Scholar assistant sidebar both open and closed on click from left sidebar navigation", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // 1. Find Chats tab in left sidebar
    const chatsTab = screen.getByRole("tab", { name: "Ask" });
    expect(chatsTab).toBeInTheDocument();

    // 2. Click Chats tab to open Ask Scholar
    fireEvent.click(chatsTab);
    expect(await screen.findByRole("heading", { name: "Ask Scholar" })).toBeInTheDocument();

    // 3. Click Projects tab to close Ask Scholar
    fireEvent.click(screen.getByRole("tab", { name: "Projects" }));
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Ask Scholar" })).not.toBeInTheDocument();
    });

    // 4. Click Chats tab again to reopen
    fireEvent.click(chatsTab);
    expect(await screen.findByRole("heading", { name: "Ask Scholar" })).toBeInTheDocument();
  });
});

describe("day/night mode toggle & seamless transition", () => {
  it("renders theme toggle button with micro-rotation and toggles theme state with transient transition class", async () => {
    vi.useFakeTimers();
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const themeToggleBtn = screen.getByRole("button", { name: /toggle theme/i });
    expect(themeToggleBtn).toBeInTheDocument();

    // Check micro-rotation wrapper
    const rotationWrapper = themeToggleBtn.querySelector(".transition-transform");
    expect(rotationWrapper).toBeInTheDocument();
    expect(rotationWrapper?.className).toContain("duration-200");

    // Click to toggle
    fireEvent.click(themeToggleBtn);

    // Verify theme-transition class attached to documentElement
    expect(document.documentElement.classList.contains("theme-transition")).toBe(true);

    // Advance timers by 200ms
    vi.advanceTimersByTime(200);

    // Verify theme-transition class removed after 200ms
    expect(document.documentElement.classList.contains("theme-transition")).toBe(false);

    vi.useRealTimers();
  });
});

describe("ghost project deletion & strict unique project naming", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("prevents zombie project resurrection after deletion even if listProjects returns stale data", async () => {
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    deleteProject.mockResolvedValue({ success: true, id: "proj-101" });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Wait for project to appear in recents
    await screen.findByText(SAMPLE_PROJECT.answers.title);

    // Click more options -> Delete -> Confirm Delete
    const moreBtn = await screen.findByRole("button", { name: "More options" });
    fireEvent.click(moreBtn);

    const deleteBtn = screen.getByRole("button", { name: /^Delete$/i });
    fireEvent.click(deleteBtn);

    const confirmDeleteBtn = screen.getByRole("button", { name: "Delete" });
    fireEvent.click(confirmDeleteBtn);

    await waitFor(() => expect(deleteProject).toHaveBeenCalled());
    const deletedId = deleteProject.mock.calls[0][0];
    expect(sessionStorage.getItem("scholar_deleted_project_ids")).toContain(deletedId);

    // Even if listProjects returns the deleted project (stale cache / race condition)
    listProjects.mockResolvedValue({ items: [SAMPLE_PROJECT] });
    cleanup();
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // The project must NOT reappear in recents
    expect(screen.queryByText("Autonomous AI Agents in Medicine")).not.toBeInTheDocument();
  });

  it("enforces strict case-insensitive unique naming on project rename", async () => {
    const projectA = { ...SAMPLE_PROJECT, projectId: "p-1", answers: { title: "Neural Dynamics" } };
    const projectB = { ...SAMPLE_PROJECT, projectId: "p-2", answers: { title: "Quantum Simulation" } };
    listProjects.mockResolvedValue({ items: [projectA, projectB] });

    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    await screen.findByText("Neural Dynamics");

    const moreButtons = await screen.findAllByRole("button", { name: "More options" });
    fireEvent.click(moreButtons[0]); // More options for Project A

    const renameBtn = screen.getByRole("button", { name: /^Rename$/i });
    fireEvent.click(renameBtn);

    // Rename opens the in-app dialog (never window.prompt); type a duplicate name.
    const nameInput = await screen.findByLabelText("Project name");
    fireEvent.change(nameInput, { target: { value: "  quantum simulation  " } });
    fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));

    // Accessible toast should have triggered warning of duplicate
    expect(await screen.findByText(/already exists/i)).toBeInTheDocument();
    // saveIntakeAnswers should NOT have been called with duplicate title
    expect(saveIntakeAnswers).not.toHaveBeenCalledWith("p-1", { title: "quantum simulation" });

  });

  it("reuses existing zero-content Untitled Project draft instead of creating a duplicate", async () => {
    const emptyDraft = {
      projectId: "proj-empty-draft",
      outputTypeId: "OT-01",
      answers: { title: "Untitled Project" },
      hasDocument: false,
      intakeCompleteness: 0,
      authors: [],
      gates: [],
    };
    listProjects.mockResolvedValue({ items: [emptyDraft] });
    const onOpen = vi.fn();

    renderScreen(<ProjectListScreen onOpen={onOpen} userEmail="scholar@research.edu" />);

    // Wait for existing project to load in Recents
    await screen.findByText("Untitled Project");

    // Click Coursework & Essays tile directly on dashboard
    const essayHeading = screen.getByRole("heading", { name: "Coursework & Essays" });
    const essayCard = essayHeading.closest("button");
    expect(essayCard).toBeInTheDocument();

    fireEvent.click(essayCard!);

    // Should NOT call createProject; should reuse and focus the existing draft
    expect(createProject).not.toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith("proj-empty-draft");
  });

  it("auto-increments Untitled Project title when existing untitled project has content", async () => {
    const activeDraft = {
      projectId: "proj-active",
      outputTypeId: "OT-01",
      answers: { title: "Untitled Project" },
      hasDocument: true,
      intakeCompleteness: 0.8,
      authors: [],
      gates: [],
    };
    listProjects.mockResolvedValue({ items: [activeDraft] });
    createProject.mockResolvedValue({ projectId: "proj-new-unique" });
    const onOpen = vi.fn();

    renderScreen(<ProjectListScreen onOpen={onOpen} userEmail="scholar@research.edu" />);

    // Wait for existing project to load in Recents
    await screen.findByText("Untitled Project");

    // Click Coursework & Essays tile directly on dashboard
    const essayHeading = screen.getByRole("heading", { name: "Coursework & Essays" });
    const essayCard = essayHeading.closest("button");
    expect(essayCard).toBeInTheDocument();

    fireEvent.click(essayCard!);

    // Should call createProject because existing draft has content
    await waitFor(() => expect(createProject).toHaveBeenCalledWith("OT-01"));
    // Should auto-assign incremented title "Untitled Project 1"
    await waitFor(() =>
      expect(saveIntakeAnswers).toHaveBeenCalledWith("proj-new-unique", { title: "Untitled Project 1" })
    );
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("proj-new-unique"));
  });
});

describe("distinct academic format USPs & specs", () => {
  it("renders step-by-step workflow guidance and academic deliverables for all 4 academic formats on the dashboard", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // 1. Coursework & Essays
    expect(screen.getByRole("heading", { name: "Coursework & Essays" })).toBeInTheDocument();
    expect(
      screen.getByText(/Turn your assignment brief into a well-structured essay that meets your grading rubric/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Matches your brief")).toBeInTheDocument();
    expect(screen.getByText("Grading rubric check")).toBeInTheDocument();
    expect(screen.getByText("Any word limit")).toBeInTheDocument();

    // 2. Journal Article
    expect(screen.getByRole("heading", { name: "Journal Article" })).toBeInTheDocument();
    expect(
      screen.getByText(/Write a publication-ready research paper with structured sections, literature review, and peer-review checks\./i)
    ).toBeInTheDocument();
    expect(screen.getByText("Standard paper format")).toBeInTheDocument();
    expect(screen.getByText("Peer-review ready")).toBeInTheDocument();
    expect(screen.getByText("4,000 – 10,000 words")).toBeInTheDocument();

    // 3. Knowledge Vault
    expect(screen.getByRole("heading", { name: "Sources Finder" })).toBeInTheDocument();
    expect(
      screen.getByText(/Enter a title or research topic and get a structured reading list of authentic sources/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Verified sources only")).toBeInTheDocument();
    expect(screen.getByText("APA, MLA, Chicago")).toBeInTheDocument();
    expect(screen.getByText("One-paragraph summaries")).toBeInTheDocument();
  });

  it("lists each deliverable spec on its own line, with no stranded separator dots", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const essayHeading = screen.getByRole("heading", { name: "Coursework & Essays" });
    const card = essayHeading.closest("button")!;
    const specs = Array.from(card.querySelectorAll("ul li")).map((li) => li.textContent);
    expect(specs).toEqual(["Matches your brief", "Grading rubric check", "Any word limit"]);
    expect(card.textContent).not.toContain("·");
  });

  it("does not render pen, pencil, or edit icons on dashboard cards", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const essayHeading = screen.getByRole("heading", { name: "Coursework & Essays" });
    const card = essayHeading.closest("button")!;
    expect(card.querySelector(".lucide-pencil")).toBeNull();
    expect(card.querySelector(".lucide-edit")).toBeNull();
  });

  it("does not render italicized info badge or blueprint tooltips on template cards", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const headings = [
      "Coursework & Essays",
      "Journal Article",
      "Sources Finder",
    ];

    for (const title of headings) {
      const heading = screen.getByRole("heading", { name: title });
      const card = heading.closest("button")!;
      expect(card.querySelector("span.font-serif")).toBeNull();
      expect(card.querySelector("[title*='blueprint']")).toBeNull();
      expect(card.querySelector("[title*='methodology']")).toBeNull();
      expect(card.querySelector("[aria-label*='blueprint']")).toBeNull();
    }
  });

  it("supports auto-expanding prompt bar with file upload, drag-and-drop, paste, chips, backspace removal, and keyboard submit", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const promptTextarea = screen.getByPlaceholderText(/Ask a question, paste your brief, or drop files/i) as HTMLTextAreaElement;
    expect(promptTextarea).toBeInTheDocument();
    const promptForm = promptTextarea.closest("form")!;

    // No duplicate "Ask & Actions" box
    expect(screen.queryByText("Ask & Actions")).not.toBeInTheDocument();

    // '+' attaches documents only; the answer mode lives in the Quick Scholar | Deep Research toggle
    const uploadBtn = screen.getByRole("button", { name: /Attach a file/i });
    expect(uploadBtn).toBeInTheDocument();
    const fileInput = screen.getByLabelText("File upload") as HTMLInputElement;
    expect(fileInput).toBeInTheDocument();
    expect(fileInput.accept).toBe(".pdf,.doc,.docx,.txt,.md");

    // Tooltip relative positioning
    const plusTooltip = uploadBtn.parentElement?.querySelector("span");
    expect(plusTooltip?.className).toContain("bottom-full");

    // No second mode menu behind '+'
    fireEvent.click(uploadBtn);
    expect(screen.queryByRole("menu", { name: /Prompt options menu/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Deep research/i })).not.toBeInTheDocument();

    // Mode switch: the one toggle
    const modeGroup = screen.getAllByRole("group", { name: /Answer mode/i })[0];
    fireEvent.click(within(modeGroup).getByRole("button", { name: "Research" }));
    expect(within(modeGroup).getByRole("button", { name: "Research" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(modeGroup).getByRole("button", { name: "Ask" }));
    expect(within(modeGroup).getByRole("button", { name: "Ask" })).toHaveAttribute("aria-pressed", "true");

    // Simulate file attachment
    const testFile = new File(["syllabus content"], "syllabus_brief.pdf", { type: "application/pdf" });
    fireEvent.change(fileInput, { target: { files: [testFile] } });

    // Expect attachment chip to appear
    const chip = await screen.findByText("syllabus_brief.pdf");
    expect(chip).toBeInTheDocument();

    // Drag and drop interaction
    fireEvent.dragOver(promptForm);
    expect(promptForm.className).toContain("border-[color:var(--research)]");
    fireEvent.dragLeave(promptForm);
    expect(promptForm.className).not.toContain("border-[color:var(--research)]");

    // An image is refused in words, because the answer would depend on a model that can see it.
    const droppedFile = new File(["chart data"], "data_chart.png", { type: "image/png" });
    fireEvent.drop(promptForm, {
      dataTransfer: { files: [droppedFile] },
    });
    expect(await screen.findByText(/Images can't be attached/i)).toBeInTheDocument();
    expect(screen.queryByText("data_chart.png")).not.toBeInTheDocument();

    // Clipboard paste interaction
    const pastedFile = new File(["rubric doc"], "marking_rubric.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    fireEvent.paste(promptTextarea, {
      clipboardData: {
        items: [
          {
            kind: "file",
            getAsFile: () => pastedFile,
          },
        ],
      },
    });
    expect(await screen.findByText("marking_rubric.docx")).toBeInTheDocument();

    // Backspace removes last attachment when input is empty
    expect(promptTextarea.value).toBe("");
    fireEvent.keyDown(promptTextarea, { key: "Backspace" });
    expect(screen.queryByText("marking_rubric.docx")).not.toBeInTheDocument();

    // Remove chip via X button
    const removeBtn = screen.getByRole("button", { name: /Remove syllabus_brief.pdf/i });
    expect(removeBtn).toBeInTheDocument();
    fireEvent.click(removeBtn);
    expect(screen.queryByText("syllabus_brief.pdf")).not.toBeInTheDocument();

    // Type into textarea and submit with Enter
    fireEvent.change(promptTextarea, { target: { value: "Investigate CRISPR off-target effects" } });
    fireEvent.keyDown(promptTextarea, { key: "Enter", shiftKey: false });
    // Textarea clears on send
    expect(promptTextarea.value).toBe("");
  });
});

describe("prompt isolation & rich markdown rendering", () => {
  it("isolates main dashboard prompt input and sidebar chat input so typing does not appear in two places", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Open the sidebar
    const toggleBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(toggleBtn);

    const mainTextarea = screen.getByPlaceholderText(/Ask a question, paste your brief, or drop files/i) as HTMLTextAreaElement;
    const sidebarInput = screen.getByPlaceholderText(/Ask a research question/i) as HTMLInputElement;

    // Both are initially empty
    expect(mainTextarea.value).toBe("");
    expect(sidebarInput.value).toBe("");

    // Typing in main dashboard textarea does not mirror into sidebar
    fireEvent.change(mainTextarea, { target: { value: "Topic in Main Box" } });
    expect(mainTextarea.value).toBe("Topic in Main Box");
    expect(sidebarInput.value).toBe("");

    // Typing in sidebar input does not mirror into main textarea
    fireEvent.change(sidebarInput, { target: { value: "Question in Sidebar" } });
    expect(mainTextarea.value).toBe("Topic in Main Box");
    expect(sidebarInput.value).toBe("Question in Sidebar");
  });

  it("does not display a secondary 'Ask & Actions' or suggestions popup when typing in the prompt box", async () => {
    listProjects.mockResolvedValue({ items: [] });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    const mainTextarea = screen.getByPlaceholderText(/Ask a question, paste your brief, or drop files/i) as HTMLTextAreaElement;
    fireEvent.change(mainTextarea, { target: { value: "Hello" } });

    // Should not render the intrusive popover, duplicate submit, or matching projects card
    expect(screen.queryByText(/Ask & Actions/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Submit ↗/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Matching Projects/i)).not.toBeInTheDocument();
  });

  it("renders rich formatted markdown without raw hashtags or raw asterisks", () => {
    const rawMarkdown = [
      "The concept of a **Hindu Nation** (or *Hindu Rashtra*) is an academic subject.",
      "",
      "### 1. Ideological Foundations: Hindutva",
      "",
      "• **V.D. Savarkar**: In his seminal 1923 work, *Hindutva: Who is a Hindu?*, Savarkar defined concepts.",
      "",
      "> Direct quotation from historical source",
      "",
      "```json",
      "{\"status\": \"ok\"}",
      "```",
    ].join("\n");

    const { container } = render(<div>{renderFormattedGuideText(rawMarkdown)}</div>);

    // Headings rendered without ### hashtags
    expect(screen.queryByText(/### 1\. Ideological Foundations/)).not.toBeInTheDocument();
    expect(screen.getByText("1. Ideological Foundations: Hindutva")).toBeInTheDocument();
    const headingElem = screen.getByText("1. Ideological Foundations: Hindutva").closest("h5");
    expect(headingElem).toBeInTheDocument();

    // Bold & italic rendered without raw asterisks
    expect(screen.queryByText(/\*Hindu Rashtra\*/)).not.toBeInTheDocument();
    expect(screen.getByText("Hindu Nation")).toBeInTheDocument();
    expect(screen.getByText("Hindu Rashtra")).toBeInTheDocument();
    expect(screen.getByText("Hindutva: Who is a Hindu?")).toBeInTheDocument();

    // Blockquote
    expect(container.querySelector("blockquote")).toBeInTheDocument();
    expect(screen.getByText("Direct quotation from historical source")).toBeInTheDocument();

    // Code block
    expect(container.querySelector("pre code")).toBeInTheDocument();
    expect(screen.getByText(/\{\"status\": \"ok\"\}/)).toBeInTheDocument();
  });
});

describe("project list load failure (B7)", () => {
  it("says the list could not load and retries, instead of showing no projects", async () => {
    listProjects.mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce({ items: [SAMPLE_PROJECT] });
    listOutputTypes.mockResolvedValue({ items: TYPES });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    expect(await screen.findByText(/Couldn't load your projects/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.queryByText(/Couldn't load your projects/)).not.toBeInTheDocument());
    expect(listProjects).toHaveBeenCalledTimes(2);
  });

  it("says the session ended on a 401, with a button that cannot be confused with the sign-in form's", async () => {
    const unauthenticated = Object.assign(new Error("Unauthenticated"), { name: "UnauthenticatedError" });
    listProjects.mockRejectedValue(unauthenticated);
    listOutputTypes.mockResolvedValue({ items: TYPES });
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    expect(await screen.findByText(/Your session has ended/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in again" })).toBeInTheDocument();
    // The E2E sign-in step clicks getByRole("button", { name: /^Sign in$/ }); it must stay unique.
    expect(screen.queryByRole("button", { name: /^Sign in$/ })).toBeNull();
  });
});

describe("retired formats in a ?newFormat= link", () => {
  it("does not create an OT-15 project; it lands on /projects with a notice", async () => {
    listProjects.mockResolvedValue({ items: [] });
    listOutputTypes.mockResolvedValue({ items: TYPES });
    render(
      <FeedbackProvider>
        <MemoryRouter initialEntries={["/projects?newFormat=OT-15"]}>
          <ProjectListScreen userEmail="a@b.c" onOpen={() => {}} />
        </MemoryRouter>
      </FeedbackProvider>
    );
    expect(await screen.findByTestId("format-retired-notice")).toHaveTextContent(/no longer available/i);
    expect(createProject).not.toHaveBeenCalled();
  });
});

// ── Consolidated from ProjectListScreenEnhancements.test.tsx ──────────────
describe("UI/UX Enhancements: Command Palette, Boot Project, Related Inquiries, Resizable Panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listProjects.mockResolvedValue({
      items: [
        {
          projectId: "proj-101",
          outputTypeId: "OT-10",
          answers: { title: "CRISPR Epigenetics Study" },
          authors: [],
          intakeCompleteness: 80,
          hasDocument: true,
          hasJournalRequirements: false,
          gates: [],
        },
      ],
    });
  });

  it("toggles the Command Palette on Cmd+K keyboard shortcut and through UI triggers", async () => {
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Initially closed
    expect(screen.queryByRole("dialog", { name: "Command Palette" })).not.toBeInTheDocument();

    // Trigger via keyboard shortcut Cmd+K
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command Palette" });
    expect(dialog).toBeInTheDocument();

    // Type query to search existing project
    const input = within(dialog).getByPlaceholderText(/Type a command or search projects/i);
    fireEvent.change(input, { target: { value: "CRISPR" } });

    expect(within(dialog).getByText("CRISPR Epigenetics Study")).toBeInTheDocument();

    // Press Escape to dismiss
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Command Palette" })).not.toBeInTheDocument();
    });

    // Trigger via ⌘K button in search bar
    const cmdKBtn = screen.getByRole("button", { name: "⌘K" });
    fireEvent.click(cmdKBtn);
    expect(await screen.findByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();
  });

  it("renders resizable drag handle for the Ask Scholar assistant sidebar", async () => {
    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Open Ask Scholar
    const askScholarBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(askScholarBtn);
    await screen.findByRole("heading", { name: "Ask Scholar" });

    // Verify resize handle exists
    const resizeHandle = screen.getByTitle(/Drag to resize panel/i);
    expect(resizeHandle).toBeInTheDocument();
    expect(resizeHandle.className).toContain("cursor-col-resize");
  });

  it("renders the answer's own follow-up questions ('Related Inquiries') and asks one on click", async () => {
    executeAgenticQuery.mockResolvedValueOnce({
      ok: true,
      text: "Neural-symbolic architectures combine neural networks with formal symbolic reasoning.",
      mode: "chat",
      followUps: ["What is Sources Finder?"],
    });

    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // Open assistant
    const askScholarBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(askScholarBtn);
    await screen.findByRole("heading", { name: "Ask Scholar" });

    // Ask a question in assistant drawer
    const input = screen.getByPlaceholderText("Ask a research question…");
    fireEvent.change(input, { target: { value: "Explain neural-symbolic systems for my essay" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));

    // Wait for assistant response and Related Inquiries
    expect(await screen.findByText(/^Follow-ups$/i)).toBeInTheDocument();

    // Click a related inquiry chip (e.g. What is Knowledge Vault?)
    const inquiryChips = screen.getAllByRole("button", { name: /What is Sources Finder\?/i });
    fireEvent.click(inquiryChips[inquiryChips.length - 1]);

    // The chip sends that question to the assistant like any typed question (no canned reply)
    await waitFor(() => {
      const viaLlm = browserCompleter.mock.calls.some((c) => (c[0] as { userPrompt?: string }).userPrompt === "What is Sources Finder?");
      const viaQuery = executeAgenticQuery.mock.calls.some((c) => (c[0] as { prompt?: string })?.prompt === "What is Sources Finder?");
      expect(viaLlm || viaQuery).toBe(true);
    });
  });

  it("boots an academic project workspace directly from research synthesis", async () => {
    const onOpen = vi.fn();
    createProject.mockResolvedValueOnce({ projectId: "proj-booted-404" });
    saveIntakeAnswers.mockResolvedValueOnce({ success: true });
    executeAgenticQuery.mockResolvedValueOnce({ ok: true, text: "Comprehensive synthesis on CRISPR off-target cleavage mechanics.", mode: "chat" });

    renderScreen(<ProjectListScreen onOpen={onOpen} userEmail="scholar@research.edu" />);

    // Open assistant
    const askScholarBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(askScholarBtn);
    await screen.findByRole("heading", { name: "Ask Scholar" });

    // Send research query
    const input = screen.getByPlaceholderText("Ask a research question…");
    fireEvent.change(input, { target: { value: "Synthesize CRISPR off-target cleavage mechanisms" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));

    // Find and click the 'Continue' post-response action button and choose 'Journal Article' (OT-10)
    const continueBtn = await screen.findByTestId("action-continue");
    expect(continueBtn).toBeInTheDocument();
    fireEvent.click(continueBtn);
    const journalBtn = await screen.findByTestId("continue-workspace-OT-10");
    fireEvent.click(journalBtn);

    // Verify project initialization and intake saving
    await waitFor(() => {
      expect(createProject).toHaveBeenCalledWith("OT-10");
      expect(saveIntakeAnswers).toHaveBeenCalledWith(
        "proj-booted-404",
        expect.objectContaining({
          researchQuestion: "Synthesize CRISPR off-target cleavage mechanisms",
        })
      );
      expect(onOpen).toHaveBeenCalledWith("proj-booted-404");
    });
  });

  it("renders Ask Scholar as full-screen chat box without showing the three workspace cards", async () => {
    executeAgenticQuery.mockResolvedValueOnce({ ok: true, text: "Comprehensive research synthesis on molecular dynamics.", mode: "chat" });

    renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);

    // 1. Open Ask Scholar from navigation
    const askScholarBtn = screen.getByRole("tab", { name: "Ask" });
    fireEvent.click(askScholarBtn);
    await screen.findByRole("heading", { name: "Ask Scholar" });

    // 2. While in chat, the 3 workspace cards and heading are hidden — just the prompt box is shown
    expect(screen.queryByText("Where will your research begin?")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Coursework & Essays" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Journal Article" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Slides & Keynotes" })).not.toBeInTheDocument();

    // 3. User starts chatting by sending a research question
    const input = screen.getByPlaceholderText("Ask a research question…");
    fireEvent.change(input, { target: { value: "Perform molecular dynamics synthesis" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));

    // Verify chat response renders in full screen and cards stay hidden
    expect(await screen.findByText(/Comprehensive research synthesis on molecular dynamics/i)).toBeInTheDocument();
    expect(screen.queryByText("Where will your research begin?")).not.toBeInTheDocument();

    // 4. Clicking 'New Chat' clears the conversation and keeps chat clean (no workspace cards)
    const newChatBtn = screen.getByRole("button", { name: "New Ask" });
    fireEvent.click(newChatBtn);

    await waitFor(() =>
      expect(screen.queryByText(/Comprehensive research synthesis on molecular dynamics/i)).not.toBeInTheDocument()
    );
    expect(screen.queryByText("Where will your research begin?")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Ask a research question…")).toBeInTheDocument();
  });

  it("keeps left sidebar minimal without duplicate Slides & Keynotes or Ask Scholar row when Chats tab is shown", () => {
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);
    const navAside = container.querySelector("aside[aria-label='Workspace navigation']") || container.querySelector("aside")!;

    // Neither Presentation Studio nor Slides & Keynotes is duplicated in the left sidebar (Slides & Keynotes is on the landing page cards)
    expect(screen.queryByRole("button", { name: /^Presentation Studio$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Slides & Keynotes$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sources Finder" })).toBeInTheDocument();

    // Chats tab replaces the redundant Ask Scholar nav row in the sidebar
    const chatsTab = within(navAside).getByRole("tab", { name: "Ask" });
    expect(chatsTab).toBeInTheDocument();
    expect(within(navAside).queryByRole("button", { name: /^Ask Scholar$/i })).not.toBeInTheDocument();
  });

  it("closes the mobile navigation drawer when Escape key is pressed", () => {
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);
    const openNavBtn = screen.getByRole("button", { name: "Open navigation" });
    fireEvent.click(openNavBtn);

    expect(container.querySelector(".fixed.inset-0.z-40.bg-black\\/40")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".fixed.inset-0.z-40.bg-black\\/40")).not.toBeInTheDocument();
  });

  it("provides ChatGPT-style Chats | Projects tabs in the sidebar with chat history integrated into Chats and removes header History", async () => {
    executeAgenticQuery.mockResolvedValueOnce({ ok: true, text: "Synthesized answer.", mode: "chat" });
    const { container } = renderScreen(<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />);
    const aside = container.querySelector("aside")!;

    const chatsTab = within(aside).getByRole("tab", { name: "Ask" });
    const projectsTab = within(aside).getByRole("tab", { name: "Projects" });
    expect(projectsTab).toHaveAttribute("aria-selected", "true");

    fireEvent.click(chatsTab);
    expect(chatsTab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Ask Scholar" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Recent Chats/i })).not.toBeInTheDocument();

    const input = screen.getByPlaceholderText("Ask a research question…");
    fireEvent.change(input, { target: { value: "Cardiac GLP-1 outcomes" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));
    expect(await screen.findByText(/Synthesized answer/i)).toBeInTheDocument();

    expect(await within(aside).findByText("Cardiac GLP-1 outcomes")).toBeInTheDocument();
    expect(within(aside).getByRole("button", { name: "New Ask" })).toBeInTheDocument();

    fireEvent.click(projectsTab);
    expect(projectsTab).toHaveAttribute("aria-selected", "true");
    expect(within(aside).getByRole("button", { name: "New Project" })).toBeInTheDocument();
  });

  it("routes the three standalone workspace cards on /projects directly to their workspaces instead of creating a draft project", async () => {
    const LocationDisplay = () => {
      const loc = useLocation();
      return <div data-testid="route-location">{loc.pathname}</div>;
    };

    const cases: Array<{ heading: string; expectedPath: string }> = [
      { heading: "Sources Finder", expectedPath: "/sources-finder" },
      { heading: "Literature & Gap Mapper", expectedPath: "/literature-gap-mapper" },
      { heading: "Citation Audit & Auto-Cite", expectedPath: "/citation-audit" },
    ];

    for (const { heading, expectedPath } of cases) {
      cleanup();
      vi.clearAllMocks();
      listProjects.mockResolvedValue({ items: [] });
      listOutputTypes.mockResolvedValue({ items: [] });
      getAiOperationalStatus.mockResolvedValue({ connected: true, statusText: "AI Ready" });

      render(
        <FeedbackProvider>
          <MemoryRouter initialEntries={["/projects"]}>
            <Routes>
              <Route path="/projects" element={<ProjectListScreen onOpen={vi.fn()} userEmail="scholar@research.edu" />} />
              <Route path="*" element={<LocationDisplay />} />
            </Routes>
          </MemoryRouter>
        </FeedbackProvider>
      );

      const cardHeading = await screen.findByRole("heading", { name: heading });
      fireEvent.click(cardHeading.closest("button")!);

      expect(await screen.findByTestId("route-location")).toHaveTextContent(expectedPath);
      expect(createProject).not.toHaveBeenCalled();
    }
  });
});

// ── Consolidated from askHistoryReload.test.tsx ───────────────────────────
describe("Ask Scholar history after a reload", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    listProjects.mockResolvedValue({ items: [] });
    listOutputTypes.mockResolvedValue({ items: [] });
    getAiOperationalStatus.mockResolvedValue({ connected: false, providers: [] });
  });

  it("appears once the signed-in email arrives, even though the first render had none", async () => {
    localStorage.setItem(
      "scholar_ask_threads_v1:late@example.test",
      JSON.stringify([{ id: "t1", title: "Saved question", updatedAt: "10:00", messages: [{ id: "u", sender: "user", text: "Saved question", timestamp: "10:00" }] }])
    );
    const screenFor = (email: string | null) => (
      <MemoryRouter>
        <ProjectListScreen onOpen={vi.fn()} userEmail={email} />
      </MemoryRouter>
    );
    const view = render(screenFor(null));
    expect(screen.queryByTestId("mobile-resume-chat")).not.toBeInTheDocument();
    view.rerender(screenFor("late@example.test"));
    fireEvent.click(screen.getByRole("tab", { name: "Ask" }));
    expect(await screen.findByText("Saved question")).toBeInTheDocument();
  });
});
