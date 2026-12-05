// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import ContextPanel from "../../workspace/ContextPanel";
import { AssignmentProvider, useAssignmentWorkspace } from "../AssignmentContext";
import {
  ASSIGNMENT_AGENT_CONFIGS,
  getAssignmentAgentConfig,
  sendAssignmentCopilotMessage,
  dispatchAssignmentQuickAction,
} from "../services/assignmentCopilotService";
import { generateDynamicAssignmentStructure } from "../services/dynamicStructure";
import {
  autoBalanceStructure,
  distributeRemainingWords,
  adjustSubheadingWordCount,
  addMainHeading,
  addSubheading,
  removeSubheading,
} from "../services/outlineEditing";
import { calculateStructureAllocatedWords } from "../types";

const getProject = vi.fn();
const getDocument = vi.fn();
const getRubric = vi.fn();
const getOutputTypeSpec = vi.fn();
const saveIntakeAnswers = vi.fn();
const authedFetch = vi.fn();
const authedJsonFetch = vi.fn();

vi.mock("../../api", () => ({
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

const loadVaultMock = vi.fn().mockResolvedValue([]);
vi.mock("../../../services/userVault", () => ({
  loadVault: (...a: unknown[]) => loadVaultMock(...a),
}));

vi.mock("../../../services/vault/cloudDriveService", () => ({
  getConnectedCloudDrives: vi.fn().mockResolvedValue([]),
}));

const { default: AssignmentWorkspace } = await import("../AssignmentWorkspace");
const { DynamicStructurePlanner } = await import("../components/DynamicStructurePlanner");
const { CuratedSourceCard } = await import("../components/CuratedSourceCard");
const { DraftingSectionIndex } = await import("../components/DraftingSectionIndex");

await Promise.all([
  import("../../workspace/ContextPanel"),
  import("../stages/AssignmentExtractStage"),
  import("../stages/AssignmentUnderstandStage"),
  import("../stages/AssignmentSourcesStage"),
  import("../stages/AssignmentDraftingStage"),
  import("../stages/AssignmentSubmissionStage"),
]);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  loadVaultMock.mockResolvedValue([]);
  localStorage.clear();
});

describe("Scholar Core Assignment Workspace", () => {
  beforeEach(() => {
    getProject.mockResolvedValue({
      projectId: "proj-123",
      outputTypeId: "OT-01",
      title: "Ethics of Artificial Intelligence Assignment",
      hasDocument: false,
      answers: {
        assignment_question: "Critically evaluate the ethical implications of autonomous decision systems.",
        word_count: 2000,
        citation_style: "apa7",
        academic_level: "undergraduate",
        assignment_type: "critical_essay",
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

  it("renders the 4-phase horizontal navigation, active workspace, with the AI tutor panel closed", async () => {
    render(
      <AssignmentWorkspace
        projectId="proj-123"
        initialStage="understand"
        onStageChange={vi.fn()}
      />
    );

    // One flow with five stages; there is no Minimal/Detailed choice any more.
    expect(await screen.findByRole("button", { name: /Phase 1: Extract/i })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Detailed|Minimal/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Phase 2: Understand/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Phase 3: Sources/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Phase 4: Drafting/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Phase 5: Submission/i })).toBeInTheDocument();

    // Verify purged legacy elements
    expect(screen.queryByText(/Academic Assignment Journey/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Structured 8-phase research/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Undergraduate Workspace/i)).not.toBeInTheDocument();

    // Center Stage (lazy loaded)
    expect(await screen.findByText(/Phase 1: Understand the Assignment/i)).toBeInTheDocument();
    expect(screen.getByText(/Target Word Count/i)).toBeInTheDocument();

    // The right-hand Architect / tutor drawer stays closed so it takes no screen space
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Ask Advisor a question\.\.\./i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("assignment-tutor-drawer")).not.toBeInTheDocument();
    expect(screen.queryByText(/Academic Thinking & Writing Tutor/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Word Count Budget Planner/i)).not.toBeInTheDocument();
  });

  it("enforces mandatory target word count and citation style before analysis", async () => {
    getProject.mockResolvedValueOnce({
      projectId: "proj-123",
      outputTypeId: "OT-01",
      title: "Untitled Assignment",
      hasDocument: false,
      answers: {
        assignment_question: "",
        word_count: 0,
        citation_style: "",
      },
      gates: [],
    });

    render(
      <AssignmentWorkspace
        projectId="proj-123"
        initialStage="understand"
        onStageChange={vi.fn()}
      />
    );

    expect(await screen.findByText(/Still needed: the assignment question/i)).toBeInTheDocument();
  });

  it("renders a minimalist, decluttered workspace header", async () => {
    const handleClose = vi.fn();
    render(
      <AssignmentWorkspace
        projectId="proj-123"
        initialStage="understand"
        onStageChange={vi.fn()}
        onClose={handleClose}
      />
    );

    // 1. One back button and one title: the studio header's.
    const header = await screen.findByTestId("apple-studio-header");
    expect(screen.getAllByRole("button", { name: /back to projects/i })).toHaveLength(1);
    fireEvent.click(screen.getByTestId("studio-back-to-desk-btn"));
    expect(handleClose).toHaveBeenCalledTimes(1);

    // Inline-editable title with auto-save
    fireEvent.click(within(header).getByTestId("studio-project-title"));
    const titleInput = await within(header).findByLabelText("Edit project title");
    expect(titleInput).toBeInTheDocument();
    fireEvent.change(titleInput, { target: { value: "Renamed Assignment" } });
    fireEvent.blur(titleInput);
    await waitFor(() => {
      expect(saveIntakeAnswers).toHaveBeenCalledWith(
        "proj-123",
        expect.objectContaining({ title: "Renamed Assignment" })
      );
    });

    // Verify removed clutter on left: no Scholar Core logo or Undergraduate pill in header
    expect(within(header).queryByText("SCHOLAR CORE")).not.toBeInTheDocument();
    expect(within(header).queryByText("Undergraduate")).not.toBeInTheDocument();
    expect(within(header).queryByText("Postgraduate")).not.toBeInTheDocument();

    // 2. Purged Right Section: no Vault button and no separate "AI Access" nav button in the
    //    workspace header. The model pill is the one AI control here: it names the model that is
    //    answering and opens AI Access at that connection, which is the only place a model is chosen.
    expect(within(header).queryByRole("button", { name: /vault/i })).not.toBeInTheDocument();
    const aiButtons = within(header)
      .queryAllByRole("button", { name: /ai access/i })
      .filter((b) => b.getAttribute("data-testid") !== "model-pill");
    expect(aiButtons).toHaveLength(0);

    // 3. No stage-count, tutor or Zen pills in the header — but the right-sidebar
    //    collapse control is present (far right) and opens the tutor drawer.
    expect(within(header).queryByRole("button", { name: /toggle ai tutor/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Socratic Tutor AI")).not.toBeInTheDocument();
    const inspectorToggle = screen.getByTestId("inspector-toggle");
    expect(inspectorToggle).toBeInTheDocument();
    fireEvent.click(inspectorToggle);
    expect(await screen.findByTestId("assignment-tutor-drawer")).toBeInTheDocument();
    expect(screen.queryByText("5 stages")).not.toBeInTheDocument();
    expect(screen.queryByText("Zen")).not.toBeInTheDocument();
    expect(screen.queryByText("Inspector")).not.toBeInTheDocument();
    expect(within(header).queryByText("AI Tutor")).not.toBeInTheDocument();

    // 4. Duplicate counter removed from top header; lives exclusively in stage navigation
    expect(within(header).queryByText(/0 \/ 2,000 words/i)).not.toBeInTheDocument();
    // No word meter until something is drafted.
    const nav = screen.getByRole("navigation", { name: /Assignment Workflow Phases/i });
    expect(within(nav).queryByText(/2,000 words/i)).not.toBeInTheDocument();
  });

  it("completes full brief upload and sequential analysis flow with exact line citations without visual regressions", async () => {
    authedFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        text: "[L001] Assessment Question: Critically evaluate algorithmic governance.\n[L002] Target word count is 2500 words.\n[L012-L015] Penalty Warning: Late submissions incur an automatic 5% per day penalty deduction.\n[L016] Excluded Topics: Do not write about general history before 2000.",
        lineCount: 4,
        detectedWordCount: 2500,
        detectedLevel: "undergraduate",
        detectedCitation: "apa7",
      }),
    });

    authedJsonFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        commandVerbs: [
          {
            verb: "Critically evaluate",
            meaning: "Weigh competing theoretical arguments and empirical evidence to judge their validity.",
            academicExpectation: "You must not merely describe; synthesize counterarguments and substantiate a justified academic conclusion. ([L001])",
          },
        ],
        summary: "The examiner requires a rigorous essay addressing algorithmic governance...",
        keyConcepts: ["Algorithmic Governance", "Accountability", "Empirical Evidence"],
        scopeBoundaries: {
          included: ["[L001] Systematic evaluation of algorithmic governance systems"],
          excluded: ["[L016] Do not write about general history before 2000"],
        },
        expectedResponseType: "Essay",
        evidenceRequirements: "Authoritative scholarly sources",
        markingCriteriaInsights: [
          "🚨 Detected Assessment Penalty: [L012-L015] Late submissions incur an automatic 5% per day penalty deduction.",
        ],
        wordCountImplications: "Target: 2,500 words (Intro: ~250w, Body: ~2000w, Conclusion: ~250w). Standard ±10% penalty threshold applies.",
        citationGuidance: "Format all in-text citations and reference list strictly according to APA7 conventions.",
        academicLevelNotes: "Calibrated for Undergraduate study.",
        approvedByUser: false,
        briefLedger: [
          {
            lineRange: "[L012-L015]",
            category: "penalty",
            description: "Late submission penalty",
            verbatimText: "Late submissions incur an automatic 5% per day penalty deduction.",
          },
        ],
      }),
    });

    render(
      <AssignmentWorkspace
        projectId="proj-123"
        initialStage="understand"
        onStageChange={vi.fn()}
      />
    );

    // 1. Wait for lazy-loaded Phase 1 and locate file input
    expect(await screen.findByText(/Phase 1: Understand the Assignment/i)).toBeInTheDocument();

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeInTheDocument();

    const dummyFile = new File(["dummy brief content"], "assignment_brief.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    Object.defineProperty(fileInput, "files", {
      value: [dummyFile],
      configurable: true,
    });
    fireEvent.change(fileInput, { target: { files: [dummyFile] } });

    // 2. Verify auto-transition to Understand stage with clean, human-centered cards
    await waitFor(() => {
      expect(screen.getByText(/Assignment Brief Summary/i)).toBeInTheDocument();
    });

    // 4. Verify 4 Human-Centered Cards and clean tags (stripped [L012-L015])
    expect(screen.queryByText(/Plain-English Assignment Deconstruction/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Command Verb Decoded/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Visual Storyline Roadmap/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Clean Grading Checklist/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Topic & Core Angle/i)).toBeInTheDocument();
    // No generic research questions are made up when the brief states none
    // (the old fallback pasted the whole brief into a template question).
    expect(screen.queryByText(/What theoretical frameworks and foundational literature define the scope/i)).toBeNull();
    expect(screen.queryByText(/Balanced Synthesis Stance/i)).toBeNull();

    // 5. Confirm no visual regressions or unwanted stage tabs exist
    expect(screen.queryByText(/AssignmentDeconstructStage/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AssignmentThesisBudgetStage/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AssignmentPeelMatrixStage/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AssignmentCitationGroundingStage/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AssignmentAuditExportStage/i)).not.toBeInTheDocument();

    // Confirm canonical phases exist in navigation
    const nav = screen.getByRole("navigation", { name: /Assignment Workflow Phases/i });
    expect(within(nav).getByRole("button", { name: /Phase 1: Extract/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Phase 2: Understand/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Phase 3: Sources/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Phase 4: Drafting/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Phase 5: Submission/i })).toBeInTheDocument();
  });

  it("renaming in the studio header saves the title", async () => {
    render(<AssignmentWorkspace projectId="proj-123" initialStage="understand" onStageChange={vi.fn()} />);
    fireEvent.click(await screen.findByTestId("studio-project-title"));
    const input = screen.getByTestId("studio-project-title-input");
    fireEvent.change(input, { target: { value: "Renamed From Header" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(saveIntakeAnswers).toHaveBeenCalledWith("proj-123", expect.objectContaining({ title: "Renamed From Header" }))
    );
  });

  it("the tutor starts closed on a phone-width screen and opens from the header collapse icon", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
    try {
      render(<AssignmentWorkspace projectId="proj-123" initialStage="understand" onStageChange={vi.fn()} />);
      await screen.findByRole("navigation", { name: /Assignment Workflow Phases/i });
      expect(screen.queryByTestId("assignment-tutor-drawer")).not.toBeInTheDocument();
      const toggle = screen.getByTestId("inspector-toggle");
      fireEvent.click(toggle);
      expect(await screen.findByTestId("assignment-tutor-drawer")).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });

  it("an empty brief shows 0% and cannot proceed, with a hint instead of an error", async () => {
    getProject.mockResolvedValueOnce({
      projectId: "proj-empty",
      outputTypeId: "OT-01",
      title: "Untitled Assignment",
      hasDocument: false,
      answers: { assignment_question: "", word_count: 0, citation_style: "" },
      gates: [],
    });
    render(<AssignmentWorkspace projectId="proj-empty" initialStage="understand" onStageChange={vi.fn()} />);
    const nav = await screen.findByRole("navigation", { name: /Assignment Workflow Phases/i });
    // No made-up progress: an empty brief shows no fact on the Extract step.
    expect(within(nav).getByRole("button", { name: /Phase 1: Extract/i })).not.toHaveTextContent(/%|brief added/);
    expect(await screen.findByRole("button", { name: /Proceed to Sources/i })).toBeDisabled();
    expect(screen.getByText(/Still needed: .*the assignment question/i)).toBeInTheDocument();
    // No Minimal/Detailed choice: the five-stage flow is the only one.
    expect(screen.queryByRole("radio", { name: /Detailed|Minimal/i })).not.toBeInTheDocument();
  });

  it("does not grade an empty paper on the Submission step", async () => {
    render(<AssignmentWorkspace projectId="proj-123" initialStage="submission" onStageChange={vi.fn()} />);
    expect(await screen.findByTestId("submission-nothing-drafted")).toBeInTheDocument();
    expect(screen.queryByText(/Predicted Grade Band/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Third Class|First Class|Upper Second/i)).not.toBeInTheDocument();
    // No audit was saved for it either.
    await new Promise((r) => setTimeout(r, 50));
    expect(saveIntakeAnswers).not.toHaveBeenCalledWith("proj-123", expect.objectContaining({ assignment_submission_report: expect.anything() }));
    const nav = screen.getByRole("navigation", { name: /Assignment Workflow Phases/i });
    expect(within(nav).getByRole("button", { name: /Phase \d: Submission/i })).not.toHaveTextContent(/checks|%/);
  });

  it("Drafting asks for the brief instead of showing a generic outline", async () => {
    getProject.mockResolvedValue({
      projectId: "proj-nobrief",
      outputTypeId: "OT-01",
      title: "Untitled Assignment",
      hasDocument: false,
      answers: { assignment_question: "", word_count: 0, citation_style: "" },
      gates: [],
    });
    render(<AssignmentWorkspace projectId="proj-nobrief" initialStage="drafting" onStageChange={vi.fn()} />);
    expect(await screen.findByTestId("drafting-needs-brief", undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText(/Core Analytical Subject|Theoretical Foundations of/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Go to Extract/i }));
    expect(await screen.findByText(/Still needed: the assignment question/i, undefined, { timeout: 4000 })).toBeInTheDocument();
  });
});

// ── Consolidated from AssignmentDraftingSaves.test.tsx ──────────────────────
{
const sections = [
  { id: "sec-intro", title: "Introduction", targetWordCount: 200, currentWordCount: 0, guidance: "", draftContent: "", status: "pending", sectionType: "intro" },
  { id: "sec-body-1", title: "Argument", targetWordCount: 600, currentWordCount: 0, guidance: "", draftContent: "", status: "pending", sectionType: "body" },
  { id: "sec-conclusion", title: "Conclusion", targetWordCount: 200, currentWordCount: 0, guidance: "", draftContent: "", status: "pending", sectionType: "conclusion" },
];

let api: ReturnType<typeof useAssignmentWorkspace> | null = null;
function Grab() {
  api = useAssignmentWorkspace();
  return null;
}

describe("Drafting saves never overwrite each other", () => {
  beforeEach(() => {
    api = null;
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({ id: "OT-01", label: "Assignment" });
    getProject.mockResolvedValue({
      projectId: "proj-race",
      outputTypeId: "OT-01",
      title: "Race",
      hasDocument: false,
      answers: { assignment_question: "Assess polarisation.", word_count: "1000", assignment_internal_sections: sections },
      gates: [],
    });
  });

  it("keeps both sections when two drafts finish together (as with Draft all, or an AI draft while typing)", async () => {
    // Slow saves, so the second update is made while the first is in flight.
    const sent: Array<Record<string, unknown>> = [];
    saveIntakeAnswers.mockImplementation(async (_id: string, answers: Record<string, unknown>) => {
      sent.push(answers);
      await new Promise((r) => setTimeout(r, 30));
      return { success: true };
    });
    render(
      <AssignmentProvider projectId="proj-race" initialStage="drafting" onStageChangeCallback={vi.fn()}>
        <Grab />
      </AssignmentProvider>
    );
    await waitFor(() => expect(api?.internalSections.length).toBe(3));

    // Both calls start from the same render, as "Draft all" did.
    const update = api!.updateSectionContent;
    await Promise.all([update("sec-intro", "Opening words here."), update("sec-body-1", "The argument in full.")]);

    const last = sent[sent.length - 1].assignment_internal_sections as Array<{ id: string; draftContent: string }>;
    expect(last.find((s) => s.id === "sec-intro")?.draftContent).toBe("Opening words here.");
    expect(last.find((s) => s.id === "sec-body-1")?.draftContent).toBe("The argument in full.");
    // One save at a time: never more than two requests for two changes.
    expect(sent.length).toBeLessThanOrEqual(2);
  });
});
}

// ── Consolidated from AssignmentPhaseNavigationNoReload.test.tsx ────────────
{
const mounts = { count: 0 };
function Probe() {
  const { isLoading } = useAssignmentWorkspace();
  React.useEffect(() => {
    mounts.count += 1;
  }, []);
  return isLoading ? <p>loading</p> : <p>ready</p>;
}

describe("phase navigation", () => {
  it("does not reload the project or unmount the stage when the phase changes", async () => {
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({ id: "OT-01" });
    saveIntakeAnswers.mockResolvedValue({ success: true });
    getProject.mockResolvedValue({ projectId: "p-nav", outputTypeId: "OT-01", hasDocument: false, answers: { assignment_brief: "Evaluate X." }, gates: [] });
    mounts.count = 0;
    const view = (stage: "extract" | "understand" | "sources", cb = vi.fn()) => (
      <AssignmentProvider projectId="p-nav" initialStage={stage} onStageChangeCallback={cb}>
        <Probe />
      </AssignmentProvider>
    );
    const { rerender, findByText } = render(view("extract"));
    await findByText("ready");
    expect(getProject).toHaveBeenCalledTimes(1);

    rerender(view("understand"));
    rerender(view("sources"));
    await findByText("ready");
    await waitFor(() => expect(getProject).toHaveBeenCalledTimes(1));
    expect(mounts.count).toBe(1);
  });
});
}

// ── Consolidated from AssignmentStagesWorkflow.test.tsx ─────────────────────
describe("Assignment Workspace Stages & Workflow", () => {
  beforeEach(() => {
    localStorage.clear();
    authedJsonFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
    authedFetch.mockResolvedValue({ ok: true, json: async () => ({}) });
    loadVaultMock.mockResolvedValue([
      {
        id: "vault-item-1",
        title: "Foundations of Autonomous Ethics",
        content: "Empirical study on autonomous moral decision architectures.",
        citation: "Smith & Doe (2024)",
        canonicalReference: { authors: [{ family: "Smith", given: "John" }], year: 2024 },
      },
    ]);
    getProject.mockResolvedValue({
      projectId: "proj-456",
      outputTypeId: "OT-01",
      title: "Postgraduate Policy Analysis",
      hasDocument: false,
      answers: {
        assignment_question: "Critically analyse international climate governance frameworks and equity implications.",
        word_count: 3000,
        citation_style: "harvard",
        academic_level: "postgraduate",
        assignment_type: "policy_analysis",
        assignment_outline: [
          {
            id: "sec-1",
            title: "Introduction & Context",
            targetWordCount: 300,
            currentWordCount: 310,
            draftContent: "International climate governance requires profound theoretical synthesis.",
            guidance: "Set up the international context.",
            keyPoints: ["Context", "Thesis"],
            status: "drafted",
          },
          {
            id: "sec-2",
            title: "Theoretical Framework",
            targetWordCount: 1200,
            currentWordCount: 1150,
            draftContent: "Regime theory and constructivist dynamics elucidate state compliance.",
            guidance: "Synthesize competing regime theories.",
            keyPoints: ["Regimes", "Equity"],
            status: "drafted",
          },
          {
            id: "sec-3",
            title: "Conclusion & Policy Recommendations",
            targetWordCount: 500,
            currentWordCount: 480,
            draftContent: "Substantive policy recalibration is imperative.",
            guidance: "Offer actionable policy insights.",
            keyPoints: ["Policy", "Next steps"],
            status: "drafted",
          },
        ],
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

  it("safely maps legacy Structure stage to Phase 3 Drafting with word count allocations", async () => {
    render(
      <AssignmentWorkspace
        projectId="proj-456"
        initialStage="structure"
        onStageChange={vi.fn()}
      />
    );

    // The drafting header is now a compact "Drafting" bar (was "Grounded
    // Section-by-Section Drafting" / "Drafting & Synthesis").
    expect(await screen.findByRole("heading", { name: "Drafting" }, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getAllByText(/3,000 words/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Introduction & Context/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Theoretical Framework/i).length).toBeGreaterThanOrEqual(1);
  });

  it("safely maps legacy Grounded Drafting stage to Phase 3 Drafting with word count tracking", async () => {
    render(
      <AssignmentWorkspace
        projectId="proj-456"
        initialStage="draft"
        onStageChange={vi.fn()}
      />
    );

    expect(await screen.findByLabelText("Overall progress", {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Drafting" })).toBeInTheDocument();
    expect(screen.getAllByText(/3,000 words/i).length).toBeGreaterThanOrEqual(1);
  });

  it("safely maps legacy Finalize stage to Phase 4 Submission Quality Audit and export options", async () => {
    render(
      <AssignmentWorkspace
        projectId="proj-456"
        initialStage="final"
        onStageChange={vi.fn()}
      />
    );

    expect(await screen.findByText(/^Check and download$/i, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.getAllByText(/Submission & Review/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Word Document \(\.docx\)/i)).toBeInTheDocument();
    expect(screen.getByText(/PDF Document/i)).toBeInTheDocument();
  });
});

// ── Consolidated from BriefScoping.test.tsx ─────────────────────────────────
describe("Extract reads the brief first and asks only what is missing", () => {
  beforeEach(() => {
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({ id: "OT-01", label: "Assignment" });
    saveIntakeAnswers.mockImplementation(async (_id: string, answers: Record<string, unknown>) => ({ projectId: "proj-scope", outputTypeId: "OT-01", answers, gates: [] }));
    getProject.mockResolvedValue({ projectId: "proj-scope", outputTypeId: "OT-01", title: "Academic Assignment", hasDocument: false, answers: {}, gates: [] });
  });

  const lastSaved = () => {
    const merged: Record<string, unknown> = {};
    for (const [, a] of saveIntakeAnswers.mock.calls) Object.assign(merged, a);
    return merged;
  };

  it("fills in what the brief states, shows it, and shapes the approach to the subject without asking", async () => {
    render(<AssignmentWorkspace projectId="proj-scope" initialStage="extract" />);
    const prompt = await screen.findByPlaceholderText(/Paste your assignment prompt/i);
    fireEvent.change(prompt, {
      target: { value: "MSc Marketing. Write a 2,500-word business report on a company's supply chain strategy, using Harvard referencing." },
    });
    const panel = await screen.findByTestId("brief-scope");
    expect(panel).toHaveTextContent("Subject:Business");
    expect(panel).toHaveTextContent("Length:2,500 words");
    expect(panel).toHaveTextContent("Referencing:Harvard");
    // Nothing critical is missing, so no questions are asked.
    expect(screen.queryByText("Which subject is this for?")).toBeNull();
    expect(screen.getByTestId("brief-approach")).toHaveTextContent("justified conclusions or recommendations");
    await waitFor(() => expect(lastSaved()).toMatchObject({ word_limit: 2500, citation_style: "harvard", academic_level: "postgraduate", assignment_type: "report", assignment_discipline: "business" }));
    // The five settings collapse into one line of assumptions.
    expect(screen.getByTestId("assignment-settings")).toHaveTextContent(/Assuming: Postgraduate.*Report.*Harvard.*2,500 words/);
  });

  it("asks one or two quick questions when the brief leaves them open, with a default", async () => {
    render(<AssignmentWorkspace projectId="proj-scope" initialStage="extract" />);
    const prompt = await screen.findByPlaceholderText(/Paste your assignment prompt/i);
    fireEvent.change(prompt, { target: { value: "Climate adaptation in mountain communities." } });
    expect(await screen.findByText("Which subject is this for?")).toBeInTheDocument();
    expect(screen.getByText("What kind of piece is it?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Not sure: assume Social sciences" }));
    await waitFor(() => expect(lastSaved()).toMatchObject({ assignment_discipline: "social_sciences" }));
    expect(screen.queryByText("Which subject is this for?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Report" }));
    await waitFor(() => expect(lastSaved()).toMatchObject({ assignment_type: "report" }));
    await waitFor(() => expect(screen.queryByText("What kind of piece is it?")).toBeNull());
  });

  it("shows the same reading of the brief in the Understand stage", async () => {
    render(<AssignmentWorkspace projectId="proj-scope" initialStage="understand" />);
    const prompt = await screen.findByPlaceholderText(/Paste your assignment prompt/i);
    fireEvent.change(prompt, { target: { value: "Advise the defendant on liability in tort and the relevant case law (1,500 words)." } });
    const panel = await screen.findByTestId("brief-scope");
    expect(panel).toHaveTextContent("Subject:Law");
    expect(screen.getByTestId("brief-approach")).toHaveTextContent("issues, the rules that govern them");
  });
});

// ── Consolidated from Phase1UnifiedBriefAndOutlineGate.test.tsx ─────────────
describe("Unified Assignment Brief & 2-Step Outline Review Progression", () => {
  beforeEach(() => {
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({ id: "OT-01", label: "Assignment" });
  });

  it("Requirement 1 & 2: Renders unified brief container with all 5 controls, generates tone-calibrated outline with H1/H2/H3 hierarchy", async () => {
    getProject.mockResolvedValue({
      projectId: "proj-brief-unified",
      outputTypeId: "OT-01",
      title: "Academic Assignment",
      hasDocument: false,
      answers: {},
      gates: [],
    });

    render(<AssignmentWorkspace projectId="proj-brief-unified" initialStage="understand" />);

    // Wait for understand stage
    expect(await screen.findByText(/Phase 1: Understand the Assignment Brief/i)).toBeInTheDocument();

    // 1. Unified Container Controls
    const promptInput = screen.getByPlaceholderText(/Paste your assignment prompt, essay title, or question here/i);
    const levelSelect = screen.getByLabelText(/Academic Level/i);
    const typeSelect = screen.getByLabelText(/Assignment Type/i);
    const citationSelect = screen.getByLabelText(/Citation Style/i);
    const toneSelect = screen.getByLabelText(/Writing Tone/i);

    expect(promptInput).toBeInTheDocument();
    expect(levelSelect).toBeInTheDocument();
    expect(typeSelect).toBeInTheDocument();
    expect(citationSelect).toBeInTheDocument();
    expect(toneSelect).toBeInTheDocument();

    // Fill in controls
    fireEvent.change(promptInput, {
      target: { value: "Critically evaluate the ethical implications of autonomous AI in healthcare diagnostics." },
    });
    fireEvent.change(levelSelect, { target: { value: "postgraduate" } });
    fireEvent.change(typeSelect, { target: { value: "research_paper" } });
    fireEvent.change(citationSelect, { target: { value: "ieee" } });
    fireEvent.change(toneSelect, { target: { value: "persuasive" } });

    // Primary action button: Save & Build Outline
    const buildOutlineBtn = screen.getByRole("button", { name: /Save & Build/i });
    expect(buildOutlineBtn).toBeInTheDocument();
    expect(buildOutlineBtn).not.toBeDisabled();

    // Click to generate outline and advance to Step 2
    fireEvent.click(buildOutlineBtn);

    // 2. Step 2 Outline Review: Locked/collapsed brief summary appears
    await waitFor(() => {
      expect(screen.getByText(/From your brief/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Edit Brief/i })).toBeInTheDocument();
    });
    // No AI answers in this test, so no outline is made up; the student asks for the plain one.
    fireEvent.click(await screen.findByRole("button", { name: /Start from a plain outline \(not AI\)/i }));

    // Check tone-tailored Introduction/Thesis statement exists
    expect(screen.getAllByText(/Introduction & Core Working Thesis/i)[0]).toBeInTheDocument();
    expect(screen.getAllByText(/persuasive tone/i)[0]).toBeInTheDocument();

    // Check H1, H2, and H3 arguments/evidence exist
    const h3Inputs = screen.getAllByPlaceholderText(/\+ Add argument or evidence point|\+ Add H3 specific argument/i);
    expect(h3Inputs.length).toBeGreaterThan(0);

    // Check Regenerate Outline secondary button exists
    const regenBtns = screen.getAllByRole("button", { name: /Regenerate Outline/i });
    expect(regenBtns.length).toBeGreaterThan(0);

    // Check Phase Completion Gate button exists
    const approveBtn = screen.getByRole("button", { name: /Approve outline & continue to Sources/i });
    expect(approveBtn).toBeInTheDocument();
    expect(approveBtn).not.toBeDisabled();

    // Click Approve Outline & Proceed
    fireEvent.click(approveBtn);

    // Expect saved answers with isConfirmed: true, tone, level, type, citation
    await waitFor(() => {
      expect(saveIntakeAnswers).toHaveBeenCalledWith(
        "proj-brief-unified",
        expect.objectContaining({
          academic_level: "postgraduate",
          assignment_type: "research_paper",
          citation_style: "ieee",
          writing_tone: "persuasive",
          assignment_structure: expect.objectContaining({
            isConfirmed: true,
            headings: expect.any(Array),
            thesisStatement: expect.any(String),
          }),
        })
      );
    });
  });

  it("Requirement 2b: Allows toggling back to edit the brief via Edit Brief and editing H3 focus points", async () => {
    getProject.mockResolvedValue({
      projectId: "proj-edit-toggle",
      outputTypeId: "OT-01",
      title: "Academic Assignment",
      hasDocument: false,
      answers: {
        assignment_question: "Examine the role of renewable energy adoption in developing nations.",
        academic_level: "undergraduate",
        assignment_type: "case_study",
        citation_style: "harvard",
        writing_tone: "critical",
        word_count: 2500,
        target_word_count: 2500,
      },
      gates: [],
    });

    render(<AssignmentWorkspace projectId="proj-edit-toggle" initialStage="understand" />);

    // Generate outline
    const buildBtn = await screen.findByRole("button", { name: /Save & Build/i });
    fireEvent.click(buildBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Edit Brief/i })).toBeInTheDocument();
    });

    // Toggle back to edit brief
    const editBriefBtn = screen.getByRole("button", { name: /Edit Brief/i });
    fireEvent.click(editBriefBtn);

    // Verify brief inputs are visible again
    expect(screen.getByPlaceholderText(/Paste your assignment prompt, essay title, or question here/i)).toBeInTheDocument();

    // Return to outline review
    const rebuildBtn = screen.getByRole("button", { name: /Save & Build/i });
    fireEvent.click(rebuildBtn);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Approve outline & continue to Sources|^Proceed to Sources$/i })).toBeInTheDocument();
    });
  });
});

// ── Consolidated from DynamicStructureAndCrossPhaseFlow.test.tsx ────────────
describe("Phase I Dynamic Structure & Cross-Phase Workflow", () => {
  describe("1. Pure Structure Engine & Analytical Non-Hardcoded Headings", () => {
    it("generates dynamic analytical structure rather than fixed Intro/Body/Conclusion", () => {
      const prompt = "Critically assess China's regional security strategy in South Asia since 2020.";
      const structure = generateDynamicAssignmentStructure({
        question: prompt,
        assignmentType: "critical_essay",
        academicLevel: "undergraduate",
        targetWordCount: 3000,
      });

      expect(structure.headings.length).toBeGreaterThanOrEqual(3);

      // Verify no hardcoded "Introduction", "Body Paragraphs", "Conclusion" as main headings
      const headingTitles = structure.headings.map((h) => h.title.toLowerCase());
      expect(headingTitles).not.toContain("introduction");
      expect(headingTitles).not.toContain("body paragraphs");
      expect(headingTitles).not.toContain("conclusion");

      // Verify subheadings exist for every heading
      structure.headings.forEach((h) => {
        expect(h.subheadings.length).toBeGreaterThanOrEqual(1);
        expect(h.targetWordCount).toBeGreaterThan(0);
      });

      // Verify total allocated words match target word count exactly
      const totalWords = calculateStructureAllocatedWords(structure);
      expect(totalWords).toBe(3000);
      expect(structure.totalAllocated).toBe(3000);
    });

    it("allows adjusting subheading word counts (+50, -50, direct) and auto-balances", () => {
      const prompt = "Analyze the ethical dimensions of artificial intelligence in healthcare.";
      let structure = generateDynamicAssignmentStructure({
        question: prompt,
        targetWordCount: 2000,
      });

      const firstSub = structure.headings[0].subheadings[0];
      const initialWords = firstSub.targetWordCount;

      // Increase by 50
      structure = adjustSubheadingWordCount(structure, firstSub.id, initialWords + 50);
      expect(structure.headings[0].subheadings[0].targetWordCount).toBe(initialWords + 50);
      expect(structure.totalAllocated).toBe(2050);

      // Distribute remaining back to target
      structure = distributeRemainingWords(structure);
      expect(calculateStructureAllocatedWords(structure)).toBe(2000);

      // Auto balance
      structure = autoBalanceStructure(structure, 2500);
      expect(structure.targetWordCount).toBe(2500);
      expect(calculateStructureAllocatedWords(structure)).toBe(2500);
    });

    it("allows adding, removing, and re-titling headings and subheadings", () => {
      let structure = generateDynamicAssignmentStructure({
        question: "Examine maritime security disputes in the South China Sea.",
        targetWordCount: 2000,
      });

      const initialHeadingsCount = structure.headings.length;

      // Add new heading
      structure = addMainHeading(structure, "Geostrategic and Alliance Reactions");
      expect(structure.headings.length).toBe(initialHeadingsCount + 1);

      const newHeading = structure.headings[structure.headings.length - 1];
      expect(newHeading.title).toBe("Geostrategic and Alliance Reactions");
      expect(newHeading.subheadings.length).toBe(2);

      // Add custom subheading
      structure = addSubheading(structure, newHeading.id, "ASEAN Diplomatic Responses");
      const updatedHeading = structure.headings.find((h) => h.id === newHeading.id);
      expect(updatedHeading?.subheadings.length).toBe(3);

      // Remove subheading
      const subToRemove = updatedHeading!.subheadings[0];
      structure = removeSubheading(structure, subToRemove.id);
      const afterRemovalHeading = structure.headings.find((h) => h.id === newHeading.id);
      expect(afterRemovalHeading?.subheadings.length).toBe(2);
    });
  });

  describe("2. Interactive DynamicStructurePlanner Component", () => {
    it("renders hierarchical structure, allows inline title editing and notes", () => {
      const mockOnChange = vi.fn();
      const initialStructure = generateDynamicAssignmentStructure({
        question: "Evaluate carbon taxation vs cap-and-trade systems.",
        targetWordCount: 2000,
      });

      render(
        <DynamicStructurePlanner
          structure={initialStructure}
          targetWordCount={2000}
          onChange={mockOnChange}
        />
      );

      // Verify headings and subheadings are rendered
      expect(screen.getByText(/Dynamic Assignment Structure & Word Allocation/i)).toBeInTheDocument();
      expect(screen.getByText(initialStructure.headings[0].title)).toBeInTheDocument();

      // Test +50 words button on first subheading
      const plusBtns = screen.getAllByRole("button", { name: "+50" });
      fireEvent.click(plusBtns[0]);
      expect(mockOnChange).toHaveBeenCalled();

      // Test Auto-Balance button
      const autoBalanceBtn = screen.getByRole("button", { name: /Auto-Balance/i });
      fireEvent.click(autoBalanceBtn);
      expect(mockOnChange).toHaveBeenCalled();
    });
  });

  describe("3. CuratedSourceCard: Badges, Why This Source & Section Mapping", () => {
    it("displays origin badges (USER UPLOADED, SYSTEM FOUND, ACADEMIC) and 'Why this source?'", () => {
      const mockToggle = vi.fn();
      const mockDismiss = vi.fn();
      const mockUpdateMapping = vi.fn();
      const mockUpdateNotes = vi.fn();

      const source: any = {
        id: "src-101",
        title: "Maritime Strategy in the Indo-Pacific",
        authors: ["Till, G."],
        year: "2024",
        type: "journal" as const,
        journal: "Naval War College Review",
        sourceOrigin: "system_found" as const,
        isVerifiedAcademic: true,
        relevanceScore: 94,
        roleInAssignment: "Empirical evidence",
        whyThisSource: "Direct evidentiary analysis of naval posturing relevant to Section 2.1.",
        userNotes: "Primary citation for naval deterrence arguments.",
      };

      const subheadings = [
        { id: "sub-1", numberStr: "1.1", title: "Conceptual Foundations" },
        { id: "sub-2", numberStr: "2.1", title: "Regional Naval Dynamics" },
      ];

      render(
        <CuratedSourceCard
          source={source}
          isApproved={false}
          onToggleApproval={mockToggle}
          onDismiss={mockDismiss}
          availableSubheadings={subheadings}
          onUpdateSubheadingMapping={mockUpdateMapping}
          onUpdateUserNotes={mockUpdateNotes}
        />
      );

      // Origin and Academic Badges
      expect(screen.getByText("SYSTEM FOUND")).toBeInTheDocument();
      expect(screen.getByText("ACADEMIC")).toBeInTheDocument();

      // "Why This Source?" box
      expect(screen.getByText(/Why This Source\?/i)).toBeInTheDocument();
      expect(screen.getByText(/Direct evidentiary analysis of naval posturing/i)).toBeInTheDocument();

      // Attached Note
      expect(screen.getByText(/Primary citation for naval deterrence arguments/i)).toBeInTheDocument();
    });
  });

  describe("4. DraftingSectionIndex & Subheading-by-Subheading Alignment", () => {
    it("displays dynamic subsection titles and parent functions instead of hardcoded Intro/Conclusion", () => {
      const mockSelect = vi.fn();
      const sections = [
        {
          id: "sub-1-1",
          title: "1.1 Conceptual Scope and Key Definitions",
          targetWordCount: 300,
          currentWordCount: 295,
          guidance: "Define scope",
          draftContent: "Sample drafted text",
          status: "completed" as const,
          keyPoints: ["Definitions"],
          linkedEvidenceIds: [],
          boundSourceIds: ["src-1", "src-2"],
          academicFunction: "Conceptual Framework",
        },
        {
          id: "sub-2-1",
          title: "2.1 Geopolitical Dynamics in South Asia",
          targetWordCount: 500,
          currentWordCount: 0,
          guidance: "Analyze regional posturing",
          draftContent: "",
          status: "not_started" as const,
          keyPoints: ["Security"],
          linkedEvidenceIds: [],
          boundSourceIds: [],
          academicFunction: "Empirical Analysis",
        },
      ];

      render(
        <DraftingSectionIndex
          sections={sections}
          activeSectionId="sub-1-1"
          onSelectSection={mockSelect}
        />
      );

      // Parent academic function tags removed during refactoring of DraftingSectionIndex

      // Section titles
      expect(screen.getByText("1.1 Conceptual Scope and Key Definitions")).toBeInTheDocument();
      expect(screen.getByText("2.1 Geopolitical Dynamics in South Asia")).toBeInTheDocument();

      // Target vs drafted word counts
      expect(screen.getByText("295 / 300 words")).toBeInTheDocument();
      expect(screen.getByText("0 / 500 words")).toBeInTheDocument();

      // Click to select
      fireEvent.click(screen.getByText("2.1 Geopolitical Dynamics in South Asia"));
      expect(mockSelect).toHaveBeenCalledWith("sub-2-1");
    });
  });

  describe("5. End-to-End Persistence: Phase 1 Structure Fed Directly to Phase 2 and Phase 3", () => {
    it("locks and passes Phase 1 structure into Phase 2 sources and Phase 3 drafting plan", async () => {
      const prompt = "Critically examine the geopolitics of artificial intelligence.";
      const dynamicStructure = generateDynamicAssignmentStructure({
        question: prompt,
        targetWordCount: 2000,
      });

      getProject.mockResolvedValue({
        projectId: "proj-dynamic-flow",
        outputTypeId: "OT-01",
        title: "AI Geopolitics Essay",
        hasDocument: false,
        answers: {
          assignment_question: prompt,
          word_count: 2000,
          target_word_count: 2000,
          citation_style: "apa7",
          academic_level: "undergraduate",
          assignment_type: "critical_essay",
          assignment_structure: dynamicStructure,
          structure: dynamicStructure,
        },
        gates: [],
      });
      getDocument.mockResolvedValue(null);
      getRubric.mockResolvedValue(null);
      getOutputTypeSpec.mockResolvedValue({ id: "OT-01", label: "Assignment" });

      render(
        <AssignmentWorkspace
          projectId="proj-dynamic-flow"
          initialStage="understand"
          onStageChange={vi.fn()}
        />
      );

      // Verify dynamic structure loaded
      expect(await screen.findByText(dynamicStructure.headings[0].title)).toBeInTheDocument();

      // Click Proceed to Sources
      const proceedBtn = screen.getByRole("button", { name: /Approve outline & continue to Sources|Proceed to Sources/i });
      fireEvent.click(proceedBtn);

      await waitFor(() => {
        expect(saveIntakeAnswers).toHaveBeenCalledWith(
          "proj-dynamic-flow",
          expect.objectContaining({
            assignment_structure: expect.objectContaining({
              isConfirmed: true,
              headings: expect.any(Array),
            }),
            assignment_internal_sections: expect.any(Array),
          })
        );
      });
    });
  });
});

// ── Consolidated from AssignmentCopilotUnification.test.tsx ─────────────────
describe("Round 5: Context Panel Copilot Unification", () => {
  beforeEach(() => {
    getProject.mockResolvedValue({
      projectId: "proj-copilot-test",
      outputTypeId: "OT-01",
      title: "Bioethics and Gene Editing Critical Essay",
      hasDocument: false,
      answers: {
        assignment_question: "Critically evaluate the ethical implications of germline editing in human embryos.",
        word_count: 2500,
        citation_style: "apa7",
        academic_level: "undergraduate",
        assignment_type: "critical_essay",
        assignment_analysis: {
          commandVerbs: [
            {
              verb: "Critically evaluate",
              meaning: "Weigh competing theoretical arguments and empirical evidence.",
              academicExpectation: "Synthesize counterarguments and reach a balanced conclusion.",
            },
          ],
          keyConcepts: ["Germline Editing", "Bioethics", "CRISPR-Cas9"],
        },
        assignment_sources: [
          {
            id: "src-1",
            title: "CRISPR Therapeutics in Human Embryos",
            authors: ["Doudna, J.", "Charpentier, E."],
            year: 2023,
            venue: "Nature Biotechnology",
            status: "kept",
            relevanceRationale: "Foundational empirical analysis of editing fidelity.",
          },
        ],
        lecture_slides: [
          {
            id: "deck-1",
            title: "Week 4: Ethical Frameworks",
            extractedConcepts: ["Deontology", "Utilitarianism", "Somatic vs Germline"],
          },
        ],
        assignment_outline: [
          {
            id: "sec-1",
            title: "Introduction & Demarcation",
            targetWordCount: 350,
            currentWordCount: 320,
            draftContent: "Germline genome modification presents unprecedented ethical dilemmas...",
            guidance: "Introduce central thesis and demarcation.",
            linkedEvidenceIds: ["src-1"],
            status: "drafting",
          },
        ],
        assignment_peel_sections: [
          {
            sectionId: "sec-1",
            point: "Somatic therapy differs categorically from germline alterations.",
            evidence: "Doudna & Charpentier (2023) highlight transgenerational heredity.",
            explanation: "70% critical analysis addressing moral hazard and off-target risks.",
            link: "Establishes the core moral boundary for subsequent evaluation.",
          },
        ],
        submission_audit: {
          overallScore: 78,
          overallBand: "1st_class",
          bandLabel: "First Class (1st) — 78%",
          rubricAlignmentScore: 88,
          readyForSubmission: true,
          priorityFixes: ["Deepen rebuttal in section 3"],
          unresolvedCitations: [],
        },
      },
      gates: [],
    });
    getDocument.mockResolvedValue(null);
    getRubric.mockResolvedValue(null);
    getOutputTypeSpec.mockResolvedValue({ id: "OT-01", label: "Assignment" });
  });

  describe("1. Agent Configs & Persona Definitions", () => {
    it("defines distinct personas for all 4 assignment phases", () => {
      expect(ASSIGNMENT_AGENT_CONFIGS.understand.name).toBe("Advisor");
      expect(ASSIGNMENT_AGENT_CONFIGS.understand.role).toContain("Rubric Guidance");
      expect(ASSIGNMENT_AGENT_CONFIGS.understand.quickActions).toContain("Analyze prompt & key command verbs");

      expect(ASSIGNMENT_AGENT_CONFIGS.sources.name).toBe("Librarian");
      expect(ASSIGNMENT_AGENT_CONFIGS.sources.role).toContain("Literature & Sourcing");
      expect(ASSIGNMENT_AGENT_CONFIGS.sources.quickActions).toContain("Recommend empirical sources");

      expect(ASSIGNMENT_AGENT_CONFIGS.drafting.name).toBe("Scribe");
      expect(ASSIGNMENT_AGENT_CONFIGS.drafting.role).toContain("Academic Drafting & Synthesis");
      expect(ASSIGNMENT_AGENT_CONFIGS.drafting.quickActions).toContain("Deepen analytical critique");

      expect(ASSIGNMENT_AGENT_CONFIGS.submission.name).toBe("Examiner");
      expect(ASSIGNMENT_AGENT_CONFIGS.submission.role).toContain("Quality Audit & Final Review");
      expect(ASSIGNMENT_AGENT_CONFIGS.submission.quickActions).toContain("Explain the marking criteria");
      expect(ASSIGNMENT_AGENT_CONFIGS.submission.quickActions.join(" ")).not.toMatch(/predicted|grade/i);
    });

    it("getAssignmentAgentConfig retrieves the appropriate persona or defaults safely", () => {
      expect(getAssignmentAgentConfig("understand").name).toBe("Advisor");
      expect(getAssignmentAgentConfig("sources").name).toBe("Librarian");
      expect(getAssignmentAgentConfig("drafting").name).toBe("Scribe");
      expect(getAssignmentAgentConfig("submission").name).toBe("Examiner");
      expect(getAssignmentAgentConfig("unknown" as any).name).toBe("Advisor");
    });
  });

  describe("2. Client API Service: sendAssignmentCopilotMessage & dispatchAssignmentQuickAction", () => {
    it("dispatches POST /api/projects/:id/assignment/copilot-chat with phase, message, history, and state", async () => {
      authedJsonFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          response: "### Command Verb Analysis\n'Critically evaluate' requires weighing competing counterarguments.",
          persona: { name: "Advisor", role: "Assignment Brief & Rubric Guidance" },
        }),
      });

      const res = await sendAssignmentCopilotMessage(
        "proj-123",
        "understand",
        "Analyze prompt & key command verbs",
        [],
        { currentPhase: "understand" }
      );

      expect(authedJsonFetch).toHaveBeenCalledWith(
        "/api/projects/proj-123/assignment/copilot-chat",
        "POST",
        expect.objectContaining({
          phase: "understand",
          message: "Analyze prompt & key command verbs",
          history: [],
          projectState: { currentPhase: "understand" },
        })
      );

      expect(res.ok).toBe(true);
      expect(res.response).toContain("Critically evaluate");
      expect(res.persona?.name).toBe("Advisor");
    });

    it("handles error response safely and returns ok: false", async () => {
      authedJsonFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: "Internal copilot error" }),
      });

      const res = await sendAssignmentCopilotMessage("proj-123", "drafting", "Strengthen PEEL");
      expect(res.ok).toBe(false);
      expect(res.error).toBe("Internal copilot error");
    });

    it("dispatches quick-action chip clicks immediately", async () => {
      authedJsonFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          response: "Empirical recommendations...",
          persona: { name: "Librarian", role: "Scholarly Literature & Sourcing" },
        }),
      });

      const res = await dispatchAssignmentQuickAction(
        "proj-123",
        "sources",
        "Recommend empirical sources"
      );

      expect(authedJsonFetch).toHaveBeenCalledWith(
        "/api/projects/proj-123/assignment/copilot-chat",
        "POST",
        expect.objectContaining({
          phase: "sources",
          message: "Recommend empirical sources",
        })
      );
      expect(res.ok).toBe(true);
    });
  });

  describe("3. Unified ContextPanel UI Component with Assignment Personas", () => {
    it("renders custom persona and suggested actions", () => {
      const agent = ASSIGNMENT_AGENT_CONFIGS.drafting;
      render(
        <ContextPanel
          isOpen={true}
          currentStage="drafting"
          agent={agent}
          stageName="Phase 3: Drafting"
          projectId="proj-123"
        />
      );

      expect(screen.getByText("Scribe")).toBeInTheDocument();
      expect(screen.getByText(/Academic Drafting & Synthesis/i)).toBeInTheDocument();
      expect(screen.getByText("Suggested Actions")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Deepen analytical critique/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Strengthen PEEL structure/i })).toBeInTheDocument();
      expect(screen.queryByText(/Stage Context/i)).not.toBeInTheDocument();
    });

    it("triggers onSendMessage when a suggested action chip is clicked", async () => {
      const onSendMessage = vi.fn().mockResolvedValue({
        ok: true,
        response: "Here is how to deepen analytical evaluation: allocate 70% of the paragraph to critique.",
      });

      render(
        <ContextPanel
          isOpen={true}
          currentStage="drafting"
          agent={ASSIGNMENT_AGENT_CONFIGS.drafting}
          stageName="Phase 3: Drafting"
          projectId="proj-123"
          onSendMessage={onSendMessage}
        />
      );

      const deepenChip = screen.getByRole("button", { name: /Deepen analytical critique/i });
      fireEvent.click(deepenChip);

      await waitFor(() => {
        expect(onSendMessage).toHaveBeenCalledWith(
          "Deepen analytical critique",
          expect.any(Array)
        );
      });

      // User message rendered in chat
      expect(screen.getByText("Deepen analytical critique")).toBeInTheDocument();
      // Assistant response rendered
      expect(await screen.findByText(/allocate 70% of the paragraph to critique/i)).toBeInTheDocument();
    });

    it("triggers onSendMessage when submitting text in the input box", async () => {
      const onSendMessage = vi.fn().mockResolvedValue({
        ok: true,
        response: "Examiner feedback: Your predicted grade is a First Class.",
      });

      render(
        <ContextPanel
          isOpen={true}
          currentStage="submission"
          agent={ASSIGNMENT_AGENT_CONFIGS.submission}
          stageName="Phase 4: Submission"
          projectId="proj-123"
          onSendMessage={onSendMessage}
        />
      );

      const input = screen.getByPlaceholderText("Ask Examiner a question...");
      fireEvent.change(input, { target: { value: "How is my grade predicted?" } });
      const submitBtn = screen.getByRole("button", { name: "Send" });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onSendMessage).toHaveBeenCalledWith(
          "How is my grade predicted?",
          expect.any(Array)
        );
      });

      expect(await screen.findByText(/Examiner feedback: Your predicted grade is a First Class/i)).toBeInTheDocument();
    });
  });

  describe("4. End-to-End Persona Swapping in AssignmentWorkspace", () => {
    it("keeps the right-hand Architect drawer closed in every phase", async () => {
      for (const stage of ["extract", "understand", "sources", "drafting"] as const) {
        const { unmount } = render(
          <AssignmentWorkspace projectId="proj-copilot-test" initialStage={stage} onStageChange={vi.fn()} />
        );
        await screen.findByRole("button", { name: /Phase 5: Submission/i });
        expect(screen.queryByTestId("assignment-tutor-drawer")).not.toBeInTheDocument();
        if (stage !== "drafting") {
          expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
        } else {
          // Drafting renders DraftingSectionIndex (<aside>), never the tutor/copilot drawer.
          for (const aside of screen.queryAllByRole("complementary")) {
            expect(aside).toHaveTextContent(/Section Outline & Structure/i);
          }
        }
        expect(screen.queryByPlaceholderText(/Ask (?:Architect|Advisor|Librarian|Scribe|Examiner)/i)).not.toBeInTheDocument();
        unmount();
      }
    });

    it("Drafting keeps the writing area clear: no Inspector toggle and no side drawer", async () => {
      render(
        <AssignmentWorkspace
          projectId="proj-copilot-test"
          initialStage="drafting"
          onStageChange={vi.fn()}
        />
      );
      await screen.findByRole("button", { name: /Phase 5: Submission/i });
      expect(screen.queryByRole("button", { name: "Show Inspector Drawer" })).not.toBeInTheDocument();
      expect(screen.queryByTestId("assignment-tutor-drawer")).not.toBeInTheDocument();
    });

  });
});
