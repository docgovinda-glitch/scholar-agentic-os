// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { fixtureSources as buildFixtureSources } from "./fixtures/sourceFixtures";
import type { DiscoveredSource, UploadedSourceDocument } from "../types";
const seedSources = (question: string) => buildFixtureSources(question, "apa7");

const getProject = vi.fn();
const getDocument = vi.fn();
const getRubric = vi.fn();
const getOutputTypeSpec = vi.fn();
const saveIntakeAnswers = vi.fn();
const authedFetch = vi.fn();
const authedJsonFetch = vi.fn();

class UnauthenticatedError extends Error {
  constructor(message = "Unauthenticated") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}

// Live literature search is a network call; these UI tests stand in for it
// with fixture sources, so the grid/filter/approve behaviour is still tested.
// (The app itself no longer substitutes catalog entries when search fails.)
const FIXTURE_QUESTION_FOR_MOCK =
  "Critically evaluate algorithmic governance, procedural due process, and predictive accountability in administrative public decision-making.";
vi.mock("../services/realScholarlyDiscoveryService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/realScholarlyDiscoveryService")>();
  const fixtures = await import("./fixtures/sourceFixtures");
  return {
    ...actual,
    discoverRealScholarlySourcesFromServer: vi.fn(async (_projectId: string, req: { queries?: string[]; topic?: string }) =>
      fixtures.fixtureSources((req.queries ?? [req.topic ?? ""]).join(" "), "apa7")
    ),
    discoverSourcesForAssignment: vi.fn(async () => fixtures.fixtureSources(FIXTURE_QUESTION_FOR_MOCK, "apa7")),
    fetchMoreRealSources: vi.fn(async (_projectId: string, existing: Parameters<typeof fixtures.fixtureMoreSources>[0], n = 10) =>
      fixtures.fixtureMoreSources(existing, FIXTURE_QUESTION_FOR_MOCK, n)
    ),
  };
});

vi.mock("../../api", () => ({
  UnauthenticatedError,
  getProject: (...a: unknown[]) => getProject(...a),
  getDocument: (...a: unknown[]) => getDocument(...a),
  getRubric: (...a: unknown[]) => getRubric(...a),
  getOutputTypeSpec: (...a: unknown[]) => getOutputTypeSpec(...a),
  saveIntakeAnswers: (...a: unknown[]) => saveIntakeAnswers(...a),
  authedFetch: (...a: unknown[]) => authedFetch(...a),
  authedJsonFetch: (...a: unknown[]) => authedJsonFetch(...a),
  isEphemeralProject: (id: string) => typeof id === "string" && (id.startsWith("draft-") || id.startsWith("ephemeral-")),
  commitProjectToDatabase: vi.fn().mockImplementation(async (id: string) => ({ projectId: id, answers: {} })),
}));

vi.mock("../../../services/userVault", () => ({
  loadVault: vi.fn().mockResolvedValue([]),
}));

vi.mock("../../../services/vault/cloudDriveService", () => ({
  getConnectedCloudDrives: vi.fn().mockResolvedValue([]),
}));

const { default: AssignmentWorkspace } = await import("../AssignmentWorkspace");

// AssignmentWorkspace React.lazy()-loads ContextPanel and its stages. Under
// vitest the first import() of each makes Vite transform it on demand, which
// under CPU load runs past the 1 s default findBy* timeout before the
// Suspense fallback is replaced. Load them here, before any test's clock
// starts, so findBy* only waits on render. Keep in sync with the lazy()
// imports in AssignmentWorkspace.tsx.
await Promise.all([
  import("../../workspace/ContextPanel"),
  import("../stages/AssignmentUnderstandStage"),
  import("../stages/AssignmentSourcesStage"),
  import("../stages/AssignmentDraftingStage"),
  import("../stages/AssignmentSubmissionStage"),
]);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});


// The workspace loads the catalog works for this question; tests read titles
// and ids from it rather than naming entries, so they hold as the verified
// catalog changes.
const FIXTURE_QUESTION =
  "Critically evaluate algorithmic governance, procedural due process, and predictive accountability in administrative public decision-making.";
const fixtureSources = buildFixtureSources(FIXTURE_QUESTION, "apa7");
const firstSource = fixtureSources[0];
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const titleRe = (text: string) => new RegExp(escapeRe(text), "i");

describe("Phase 2 — Curated Literature & Course Sources Discovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getProject.mockResolvedValue({
      projectId: "proj-lit-1",
      outputTypeId: "OT-01",
      title: "Algorithmic Governance and AI Accountability",
      hasDocument: false,
      answers: {
        assignment_question: "Critically evaluate algorithmic governance, procedural due process, and predictive accountability in administrative public decision-making.",
        // Fixture: sources a previous live search saved to this project.
        assignment_sources: JSON.stringify(fixtureSources),
        word_count: 2500,
        citation_style: "apa7",
        academic_level: "postgraduate",
        assignment_type: "critical_essay",
        approved_source_ids: [],
      },
      gates: [],
    });
    saveIntakeAnswers.mockResolvedValue({});
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({
      id: "OT-01",
      label: "Assignment",
    });
  });

  describe("1. Initial Literature Discovery (catalog works only)", () => {
    it("renders the true sources count in the workspace UI", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-lit-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      // Stage header should load
      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      // Check header source counter shows how many were found
      const sourceCountMatches = screen.getAllByText(/\(\d+\s+identified\)/i);
      expect(sourceCountMatches.length).toBeGreaterThan(0);
      const text = sourceCountMatches[0].textContent;
      const countMatch = text?.match(/\((\d+)\s+identified\)/);
      const count = countMatch ? parseInt(countMatch[1], 10) : 0;
      expect(count).toBeGreaterThan(0);
    });
  });

  describe("2. Find More Literature (Progressive Discovery without duplicates)", () => {
    it("displays 'Find More Literature' button and expands literature pool on click", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-lit-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      const findMoreBtn = screen.getByTestId("find-more-literature-btn");
      expect(findMoreBtn).toBeInTheDocument();
      expect(findMoreBtn).toHaveTextContent(/Search Academic Databases for More Literature/i);

      // Click to discover more
      fireEvent.click(findMoreBtn);

      // Should save updated expanded sources list
      await waitFor(() => {
        expect(saveIntakeAnswers).toHaveBeenCalledWith(
          "proj-lit-1",
          expect.objectContaining({
            assignment_sources: expect.any(Array),
          })
        );
      });
    });
  });

  describe("3. Literature Card Grid", () => {
    // View-mode switcher (Card/List/Table/Compact) removed per UX refactor.
    // All sources are shown in a single responsive card grid.
    it("renders all sources in the card grid and the grid is always visible", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-lit-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      // Grid is always rendered when sources exist (no view-mode switcher)
      const grid = screen.getByTestId("curated-sources-grid");
      expect(grid).toBeInTheDocument();

      // Source type pill and role badge visible on cards (types: journal|book|conference|institutional|report)
      const typePills = within(grid).getAllByText(/journal|book|conference|institutional|report/i);
      expect(typePills.length).toBeGreaterThan(0);
    });
  });

  describe("4. Literature Card Content & Actions", () => {
    // 'Verified Academic' badges, citation count, and 'Read scholarly abstract' toggle
    // were removed per UX refactor. Cards now show type pill, role badge, relevance snippet,
    // and a single approve/dismiss pill action.
    it("renders source type pills, role badges, relevance snippet, and approve actions", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-lit-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      const grid = screen.getByTestId("curated-sources-grid");

      // Source type pills rendered on each card (types: journal|book|conference|institutional|report)
      const typePills = within(grid).getAllByText(/journal|book|conference|institutional|report/i);
      expect(typePills.length).toBeGreaterThan(0);

      // Approve action buttons rendered
      const approveBtns = within(grid).getAllByText(/^Approve$/i);
      expect(approveBtns.length).toBeGreaterThan(0);

      // A catalog work's title is visible on its card
      expect(within(grid).getByText(titleRe(firstSource.title))).toBeInTheDocument();
    });

    it("toggles approve / added state on a source card", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-lit-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      const approveBtn = screen.getByRole("button", {
        name: new RegExp(`Approve source: ${escapeRe(firstSource.title)}`, "i"),
      });
      fireEvent.click(approveBtn);

      // Button label should update to ✓ Approved
      await waitFor(() => {
        expect(saveIntakeAnswers).toHaveBeenCalledWith(
          "proj-lit-1",
          expect.objectContaining({
            approved_source_ids: expect.arrayContaining([firstSource.id]),
          })
        );
      });
    });
  });

  describe("4b. Removing a source the draft cites", () => {
    it("warns which section still cites a source that is un-approved", async () => {
      const family = String(firstSource.authors[0]).split(",")[0].trim().split(/\s+/).pop()!;
      const base = await getProject();
      getProject.mockResolvedValue({
        ...base,
        answers: {
          ...base.answers,
          approved_source_ids: [firstSource.id],
          assignment_internal_sections: JSON.stringify([
            { id: "sec-1", title: "Due process", draftContent: `Review matters (${family}, ${String(firstSource.year).slice(0, 4)}).` },
          ]),
        },
      });
      render(<AssignmentWorkspace projectId="proj-lit-1" initialStage="sources" onStageChange={vi.fn()} />);
      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();
      // The approved card's "Remove" un-approves the source: the draft's citation now dangles.
      fireEvent.click(screen.getAllByRole("button", { name: `Remove ${firstSource.title}` })[0]);
      expect(await screen.findByTestId("sources-notice")).toHaveTextContent(/Un-approved .*still cites it in "Due process": approve it again/);
    });
  });

  describe("5. Search, Filtering, and Bookmarking", () => {
    it("filters sources via the search input in real time", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-lit-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      // Search by the first work's lead author: it stays, a work without
      // that name in its title or authors is filtered out.
      const surname = firstSource.authors[0].split(",")[0];
      const other = fixtureSources.find(
        (s) => !s.authors.join(" ").includes(surname) && !s.title.includes(surname)
      )!;
      const searchInput = screen.getByLabelText(/Filter sources already in your lists/i);
      fireEvent.change(searchInput, { target: { value: surname } });

      expect(screen.getByText(titleRe(firstSource.title))).toBeInTheDocument();
      expect(screen.queryByText(titleRe(other.title))).not.toBeInTheDocument();
    });

    it("allows bookmarking sources and viewing them under the Bookmarked tab", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-lit-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      // Bookmark first source
      const bookmarkBtns = screen.getAllByLabelText(/Bookmark this source/i);
      expect(bookmarkBtns.length).toBeGreaterThan(0);
      fireEvent.click(bookmarkBtns[0]);

      // Click Bookmarked tab
      const bookmarkedTab = screen.getByRole("button", { name: /Bookmarked/i });
      fireEvent.click(bookmarkedTab);

      // Verify bookmarked item is shown
      expect(screen.getByText(titleRe(firstSource.title))).toBeInTheDocument();
    });
  });

});

// ── Consolidated from AssignmentPhase1And2Flow.test.tsx ─────────────────────
{
const ETHICS_QUESTION = "Critically evaluate the ethics of autonomous decision-making systems.";
const fixtureSources = seedSources(ETHICS_QUESTION);
const [firstSource, secondSource, thirdSource] = fixtureSources;
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const titleRe = (text: string) => new RegExp(escapeRe(text), "i");

describe("Assignment Phase 1 Wiring & Phase 2 Sources Workspace", () => {
  beforeEach(() => {
    getProject.mockResolvedValue({
      projectId: "proj-sources-1",
      outputTypeId: "OT-01",
      title: "Algorithmic Ethics Essay",
      hasDocument: false,
      answers: {
        assignment_question: "Critically evaluate the ethics of autonomous decision-making systems.",

        // Fixture: sources a previous live search saved to this project.

        assignment_sources: JSON.stringify(seedSources("Critically evaluate the ethics of autonomous decision-making systems.")),
        word_count: 2000,
        target_word_count: 2000,
        citation_style: "apa7",
        academic_level: "undergraduate",
        assignment_type: "critical_essay",
        marking_rubric: "1. Critical Analysis: 40%\n2. Evidence & Citations: 30%\n3. Structure & Cohesion: 30%",
        approved_source_ids: [],
      },
      gates: [],
    });
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({
      id: "OT-01",
      label: "Assignment",
    });
  });

  describe("Phase 1: Understand Wiring & Exit Gate Enforcement", () => {
    it("enforces exit gate: enables Proceed to Sources button when mandatory fields exist", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-sources-1"
          initialStage="understand"
          onStageChange={vi.fn()}
        />
      );

      const proceedBtn = await screen.findByRole("button", { name: /Proceed to Sources/i });
      expect(proceedBtn).toBeInTheDocument();
      expect(proceedBtn).not.toBeDisabled();

      fireEvent.click(proceedBtn);

      await waitFor(() => {
        expect(saveIntakeAnswers).toHaveBeenCalledWith(
          "proj-sources-1",
          expect.objectContaining({
            rawPrompt: expect.stringContaining("autonomous decision-making systems"),
            word_limit: 2000,
            wordBudget: expect.objectContaining({
              intro: 200,
              conclusion: 200,
              body: 1600,
            }),
            citation_style: "apa7",
            rubricCriteria: expect.arrayContaining([
              expect.objectContaining({
                criterion: expect.stringContaining("Critical Analysis"),
                weightPercentage: 40,
              }),
            ]),
          })
        );
      });
    });

    it("disables Proceed to Sources when prompt or word count is missing", async () => {
      getProject.mockResolvedValueOnce({
        projectId: "proj-sources-empty",
        outputTypeId: "OT-01",
        title: "Untitled Assignment",
        hasDocument: false,
        answers: {
          assignment_question: "",

          // Fixture: sources a previous live search saved to this project.

          assignment_sources: JSON.stringify(seedSources("")),
          word_count: 0,
          citation_style: "",
        },
        gates: [],
      });

      render(
        <AssignmentWorkspace
          projectId="proj-sources-empty"
          initialStage="understand"
          onStageChange={vi.fn()}
        />
      );

      const proceedBtn = await screen.findByRole("button", { name: /Proceed to Sources/i });
      expect(proceedBtn).toBeDisabled();
      expect(screen.getByText(/Still needed: the assignment question/i)).toBeInTheDocument();
    });
  });

  describe("Phase 2: Sources Stage & Evidence Exit Gate", () => {
    it("renders curated literature cards with venue, authors, and rationale", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-sources-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      // Phase 2 Header & Section Headings
      expect(await screen.findByText(/Sources & Course Materials/i)).toBeInTheDocument();
      expect(screen.getByText(/Course Materials \& Syllabus Upload/i)).toBeInTheDocument();
      expect(screen.getByText(/Curated Scholarly Literature/i)).toBeInTheDocument();

      // Curated Literature Cards (Titles, Authors, Venue)
      expect(screen.getByText(titleRe(firstSource.title))).toBeInTheDocument();
      expect(screen.getAllByText(new RegExp(firstSource.authors[0].split(",")[0], "i")).length).toBeGreaterThan(0);
      expect(screen.getAllByText(titleRe((firstSource.journal || firstSource.publisher)!)).length).toBeGreaterThan(0);
      expect(screen.getByText(titleRe(secondSource.title))).toBeInTheDocument();

      // Exit Gate Counter (visible when sources are present) & unblocked Proceed to Drafting & Skip to Drafting buttons
      expect(screen.queryByTestId("evidence-counter")).not.toBeInTheDocument();

      const proceedDraftingBtn = screen.getByTestId("proceed-to-drafting-btn");
      expect(proceedDraftingBtn).not.toBeDisabled();

      // Clean bottom bar: no Skip / AI Analysis shortcuts, just Back and Proceed
      expect(screen.queryByTestId("skip-to-drafting-btn")).not.toBeInTheDocument();
      expect(screen.queryByText("Move to AI Analysis")).not.toBeInTheDocument();
      expect(screen.getByText("Back to Understand")).toBeInTheDocument();
    });

    it("allows one-click approve and remove actions on curated cards", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-sources-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      await screen.findByText(/Sources & Course Materials/i);

      // Approve card 1
      const approveBtn1 = screen.getByRole("button", { name: new RegExp(`Approve source: ${escapeRe(firstSource.title)}`, "i") });
      fireEvent.click(approveBtn1);

      await waitFor(() => {
        expect(saveIntakeAnswers).toHaveBeenCalledWith(
          "proj-sources-1",
          expect.objectContaining({
            approved_source_ids: expect.arrayContaining([firstSource.id]),
          })
        );
      });

      // Toggle off card 1 (Remove from approved)
      const removeBtn1 = screen.getByRole("button", { name: new RegExp(`Remove ${escapeRe(firstSource.title)} from approved`, "i") });
      fireEvent.click(removeBtn1);

      await waitFor(() => {
        expect(saveIntakeAnswers).toHaveBeenCalledWith(
          "proj-sources-1",
          expect.objectContaining({
            approved_source_ids: expect.not.arrayContaining([firstSource.id]),
          })
        );
      });
    });

    it("accepts lecture file uploads, auto-approves them, and tracks progress towards recommended sources", async () => {
      getProject.mockResolvedValueOnce({
        projectId: "proj-sources-1",
        outputTypeId: "OT-01",
        title: "Algorithmic Ethics Essay",
        hasDocument: false,
        answers: {
          assignment_question: "Critically evaluate the ethics of autonomous decision-making systems.",

          // Fixture: sources a previous live search saved to this project.

          assignment_sources: JSON.stringify(seedSources("Critically evaluate the ethics of autonomous decision-making systems.")),
          word_count: 2000,
          citation_style: "apa7",
          academic_level: "undergraduate",
          assignment_type: "critical_essay",
          approved_source_ids: [firstSource.id, secondSource.id, thirdSource.id],
        },
        gates: [],
      });

      render(
        <AssignmentWorkspace
          projectId="proj-sources-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      await screen.findByText(/Sources & Course Materials/i);

      // Check current count: 3 / 4 recommended
      expect(screen.queryByTestId("evidence-counter")).not.toBeInTheDocument();
      const proceedDraftingBtn = screen.getByTestId("proceed-to-drafting-btn");
      expect(proceedDraftingBtn).not.toBeDisabled();

      // Upload 1 lecture slides PDF to meet 4 recommended threshold
      const fileInput = screen.getByTestId("lecture-file-input");
      const file = new File(["lecture notes content"], "Week_04_Algorithmic_Ethics_Slides.pdf", {
        type: "application/pdf",
      });

      // The server parses the file (a PDF is never decoded as text in the browser).
      authedFetch.mockImplementation(async (url: string) =>
        typeof url === "string" && url.includes("/parse-file")
          ? { ok: true, json: async () => ({ title: "Week 04 Algorithmic Ethics Slides", sourceType: "pdf", text: "Lecture notes on algorithmic ethics and accountability in automated decisions." }) }
          : { ok: true, json: async () => ({}) }
      );
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(saveIntakeAnswers).toHaveBeenCalledWith(
          "proj-sources-1",
          expect.objectContaining({
            assignment_user_uploaded_sources: expect.arrayContaining([
              expect.objectContaining({ name: "Week_04_Algorithmic_Ethics_Slides.pdf" }),
            ]),
            approved_source_ids: expect.arrayContaining([
              firstSource.id,
              secondSource.id,
              thirdSource.id,
              expect.stringMatching(/^doc-/),
            ]),
          })
        );
      });
    });

    it("renders empty state container with 0 source cards when project is untitled with no uploads", async () => {
      getProject.mockResolvedValueOnce({
        projectId: "proj-sources-blank",
        outputTypeId: "OT-01",
        title: "Untitled Assignment",
        hasDocument: false,
        answers: {
          assignment_question: "",

          // Fixture: sources a previous live search saved to this project.

          assignment_sources: JSON.stringify(seedSources("")),
          word_count: 0,
          citation_style: "",
          approved_source_ids: [],
          assignment_user_uploaded_sources: [],
        },
        gates: [],
      });

      render(
        <AssignmentWorkspace
          projectId="proj-sources-blank"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      // Verify empty state container renders with new simplified copy
      expect(await screen.findByTestId("sources-empty-state")).toBeInTheDocument();
      expect(screen.getByText(/Ground Your Assignment in Sources/i)).toBeInTheDocument();
      // Upload Course Materials / Define Assignment Topic buttons removed per UX refactor —
      // the dropzone itself is the CTA, and sources are optional.

      // Verify 0 literature cards are displayed
      expect(screen.queryByTestId("curated-sources-grid")).not.toBeInTheDocument();

      // Proceed stays available; there is no separate Skip button
      expect(screen.queryByTestId("skip-to-drafting-btn")).not.toBeInTheDocument();
      expect(screen.getAllByTestId("proceed-to-drafting-btn").length).toBeGreaterThan(0);
    });
  });
});
}

// ── Consolidated from Phase2LiteratureDiscoveryAndUserUploads.test.tsx ──────
{
describe("Phase 2 — Strengthened Literature Discovery, Phase 1 Integration & Unified User Sources", () => {
  const unQuestion = "Examine the role of the United Nations in maintaining international peace and security. What are its major limitations?";

  beforeEach(() => {
    vi.clearAllMocks();
    getProject.mockResolvedValue({
      projectId: "proj-un-test",
      outputTypeId: "OT-01",
      title: "UN Peace and Security Essay",
      hasDocument: false,
      answers: {
        assignment_question: unQuestion,

        // Fixture: sources a previous live search saved to this project.

        assignment_sources: JSON.stringify(seedSources(unQuestion)),
        word_count: 2000,
        target_word_count: 2000,
        citation_style: "apa7",
        academic_level: "undergraduate",
        assignment_type: "essay",
        approved_source_ids: [],
      },
      gates: [],
    });
    saveIntakeAnswers.mockResolvedValue({});
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({
      id: "OT-01",
      label: "Assignment",
    });
  });

  describe("2. Phase 1 Context Visible in Phase 2 (Topic Breadcrumb)", () => {
    // AssignmentBriefScopePanel was removed per UX refactor directive (task 6).
    // Phase 1 parameters (Academic Level, Assignment Type etc.) are defined in Phase 1 only.
    // Phase 2 shows an unobtrusive single-line topic breadcrumb and the h1 heading.
    it("renders the Sources stage heading without a raw topic line", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-un-test"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      // New Phase 2 h1 heading
      expect(await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 })).toBeInTheDocument();

      // The raw topic line is no longer echoed under the heading
      expect(screen.queryByText(unQuestion)).not.toBeInTheDocument();

      // Proceed to Drafting is always available (unblocked)
      expect(screen.getByTestId("proceed-to-drafting-btn")).not.toBeDisabled();
    });
  });


  describe("3. Unified Literature & Source Collection (Scholarly + User Uploads)", () => {
    it("displays user-uploaded documents in the literature collection alongside scholarly works", async () => {
      const mockUploadedSlide: UploadedSourceDocument = {
        id: "doc-lecture-slide-1",
        name: "Week_05_UN_Security_Council_Veto.pptx",
        sourceType: "pptx",
        uploadedAt: new Date().toISOString(),
        author: "Prof. H. Morgenthau",
        publicationDate: "2024",
        relevanceSummary: "Lecture slides analyzing Article 27(3) P5 veto deadlock during Cold War and Syrian civil war crises.",
        extractedEvidences: [
          {
            id: "ev-slide-1",
            excerpt: "The permanent members have cast over 260 vetoes since 1946, paralyzing Chapter VII enforcement during humanitarian crises.",
            context: "Slide 8: Structural Inertia of the Security Council",
            sourceLocation: "Slide 8",
            claim: "P5 veto paralysis restricts collective security response during acute conflicts.",
          },
        ],
      };

      getProject.mockResolvedValue({
        projectId: "proj-un-user-uploads-1",
        outputTypeId: "OT-01",
        title: "UN Peace and Security Essay",
        hasDocument: false,
        answers: {
          assignment_question: unQuestion,

          // Fixture: sources a previous live search saved to this project.

          assignment_sources: JSON.stringify(seedSources(unQuestion)),
          word_count: 2000,
          target_word_count: 2000,
          citation_style: "apa7",
          academic_level: "undergraduate",
          assignment_type: "essay",
          assignment_current_phase: "sources",
          assignment_current_stage: "sources",
          approved_source_ids: ["doc-lecture-slide-1"],
          assignment_user_uploaded_sources: [mockUploadedSlide],
        },
        gates: [],
      });

      render(
        <AssignmentWorkspace
          projectId="proj-un-user-uploads-1"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 });
      const curatedGrid = await screen.findByTestId("curated-sources-grid");
      expect(within(curatedGrid).getByText("Week_05_UN_Security_Council_Veto.pptx")).toBeInTheDocument();
      expect(screen.getByText(/Uploaded: PPTX/i)).toBeInTheDocument();
      // Card now renders "Extracted Content & Used References (N)" not "N Extracted Excerpt(s)"
      expect(screen.getByRole("button", { name: /Extracted Content & Used References/i })).toBeInTheDocument();

      // Verify Tab Filtering: "My Uploads" tab
      const myUploadsTab = screen.getByRole("button", { name: /My Uploads/i });
      expect(myUploadsTab).toBeInTheDocument();
      fireEvent.click(myUploadsTab);

      // When on "My Uploads", uploaded source is visible in grid
      const filteredGrid = screen.getByTestId("curated-sources-grid");
      expect(within(filteredGrid).getByText("Week_05_UN_Security_Council_Veto.pptx")).toBeInTheDocument();

      // Extracted Content & Used References is open by default, showing location pins and quotes
      expect(screen.getByRole("button", { name: /Extracted Content & Used References/i })).toBeInTheDocument();
      expect(within(filteredGrid).getByText(/📍 Slide 8/i)).toBeInTheDocument();
      expect(within(filteredGrid).getByText(/The permanent members have cast over 260 vetoes since 1946/i)).toBeInTheDocument();
      expect(within(filteredGrid).getByText(/P5 veto paralysis restricts collective security response/i)).toBeInTheDocument();
    });

    it("displays spreadsheet data summary and pin badges for uploaded dataset files", async () => {
      const mockSpreadsheet: UploadedSourceDocument = {
        id: "doc-sheet-1",
        name: "UN_Peacekeeping_Budgets_And_Fatalities_1990_2024.xlsx",
        sourceType: "spreadsheet",
        uploadedAt: new Date().toISOString(),
        author: "UN Department of Peace Operations",
        publicationDate: "2024",
        structuredDataSummary: "Dataset: 34 rows, 6 columns tracking annual peacekeeping budgets, active missions, and blue helmet casualties.",
        extractedEvidences: [
          {
            id: "ev-sheet-1",
            excerpt: "Average peacekeeping budget peaked at $8.27 billion in 2014-2015 before declining under budgetary austerity.",
            context: "Sheet 'Financial Overview', Rows 2-35",
            sourceLocation: "Sheet 'Financial Overview', Rows 2-35",
            claim: "Financial retrenchment has constrained UN operational capacity in contemporary missions.",
          },
        ],
      };

      getProject.mockResolvedValue({
        projectId: "proj-un-spreadsheet-2",
        outputTypeId: "OT-01",
        title: "UN Peace and Security Essay",
        hasDocument: false,
        answers: {
          assignment_question: unQuestion,

          // Fixture: sources a previous live search saved to this project.

          assignment_sources: JSON.stringify(seedSources(unQuestion)),
          word_count: 2000,
          target_word_count: 2000,
          citation_style: "apa7",
          academic_level: "undergraduate",
          assignment_type: "essay",
          assignment_current_phase: "sources",
          assignment_current_stage: "sources",
          approved_source_ids: ["doc-sheet-1"],
          assignment_user_uploaded_sources: [mockSpreadsheet],
        },
        gates: [],
      });

      render(
        <AssignmentWorkspace
          projectId="proj-un-spreadsheet-2"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      await screen.findByText(/Sources & Course Materials/i, undefined, { timeout: 5000 });
      const curatedGrid = await screen.findByTestId("curated-sources-grid");
      expect(within(curatedGrid).getByText("UN_Peacekeeping_Budgets_And_Fatalities_1990_2024.xlsx")).toBeInTheDocument();
      expect(within(curatedGrid).getByText(/Uploaded: SPREADSHEET/i)).toBeInTheDocument();
      expect(within(curatedGrid).getByText(/Dataset: 34 rows, 6 columns tracking annual peacekeeping budgets/i)).toBeInTheDocument();
      expect(within(curatedGrid).getByText(/📍 Sheet 'Financial Overview', Rows 2-35/i)).toBeInTheDocument();

      // Verify the Evidence Knowledge Panel displays the 3 distinct layers for the uploaded file:
      const knowledgePanel = screen.getByTestId("uploaded-materials-list");
      expect(knowledgePanel).toBeInTheDocument();

      // 1. Uploaded material layer
      expect(within(knowledgePanel).getByText(/1. Uploaded Material/i)).toBeInTheDocument();
      expect(within(knowledgePanel).getAllByText("UN_Peacekeeping_Budgets_And_Fatalities_1990_2024.xlsx").length).toBeGreaterThan(0);
      expect(within(knowledgePanel).getAllByText(/Processed/i).length).toBeGreaterThan(0);

      // 2. Engine extracted layer
      expect(within(knowledgePanel).getByText(/2\. What was read/i)).toBeInTheDocument();
      expect(within(knowledgePanel).getByText(/Key passages:/i)).toBeInTheDocument();

      // 3. Used in assignment layer
      expect(within(knowledgePanel).getByText(/3. Used in Assignment/i)).toBeInTheDocument();
      expect(within(knowledgePanel).getByText(/relevant passages/i)).toBeInTheDocument();
      expect(within(knowledgePanel).getAllByText(/findings/i).length).toBeGreaterThan(0);
      expect(within(knowledgePanel).getAllByText(/citations/i).length).toBeGreaterThan(0);
    });
  });

  describe("4. Scholarly Research Engine Background Processing & Clean UI", () => {
    it("runs research processing automatically in the background without rendering the visible pipeline box", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-un-test"
          initialStage="sources"
          onStageChange={vi.fn()}
        />
      );

      // Verify the visible box from screenshot 1 is NOT rendered in the frontend UI
      expect(screen.queryByText(/Active Scholarly Research Engine/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Semantic Extraction/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Repository Querying/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Rigor & DOI Check/i)).not.toBeInTheDocument();

      // Verify underlying research processing works in the background automatically:
      // Topic-calibrated literature is populated and available in the workspace
      expect(await screen.findByText(/Curated Scholarly Literature/i)).toBeInTheDocument();
      const curatedGrid = await screen.findByTestId("curated-sources-grid");
      expect(curatedGrid).toBeInTheDocument();
    });
  });
});
}
