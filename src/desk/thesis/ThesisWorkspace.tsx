import { useState, useEffect, useRef, useCallback } from "react";
import VivaVoceSimulator from "./components/VivaVoceSimulator";
import {
  getProject,
  saveIntakeAnswers,
  simulateVivaDefense,
  auditThesisChapters,
  draftThesisChapter,
  type ThesisChapterDraftStream,
  type VivaSimulationResponse,
  type ThesisChapterAuditResponse,
} from "../api";
import ChapterEditor from "./components/ChapterEditor";
import ResearchQuestionsEditor from "./components/ResearchQuestionsEditor";
import LiteratureMatrixEditor from "./components/LiteratureMatrixEditor";
import {
  UNTITLED_THESIS,
  isUntitledThesis,
  addChapter,
  emptyLiteratureMatrix,
  missingForViva,
  moveChapter,
  removeChapter,
  standardChapters,
  thesisToMarkdown,
  thesisCheckText,
  totalWords,
  updateChapter,
  type LiteratureMatrix,
  type ThesisChapter,
  type ThesisProjectData,
} from "./thesisModel";
import { thesisDocxBlob, thesisFileName } from "./thesisExport";
import VerificationChecks from "../journal/VerificationChecks";
import ThesisReferences from "./components/ThesisReferences";
import { parseThesisReferences, parseThesisStyle } from "./thesisReferences";
import { downloadBlob } from "../assignment/services/assignmentExportService";
import WorkspaceAutosaveBadge from "../../components/ui/WorkspaceAutosaveBadge";
import AppleStudioHeader, { type AppleStudioPhaseId } from "../../components/ui/AppleStudioShell";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { Sparkles, Plus, CheckCircle2, Download, PenLine, Landmark, Library, Microscope, Lightbulb, GraduationCap, type LucideIcon } from "lucide-react";

export type ThesisStage =
  | "proposal_framing"
  | "literature_matrix"
  | "methodology_design"
  | "empirical_results"
  | "discussion_contributions"
  | "viva_defense";

export type { ThesisChapter, ThesisProjectData } from "./thesisModel";

const THESIS_STAGES: {
  id: ThesisStage;
  phase: AppleStudioPhaseId;
  label: string;
  icon: LucideIcon;
  desc: string;
}[] = [
  {
    id: "proposal_framing",
    phase: "blueprint",
    label: "1. Proposal & Framing",
    icon: Landmark,
    desc: "Ch. 1: Problem statement, RQs & theoretical lens",
  },
  {
    id: "literature_matrix",
    phase: "evidence",
    label: "2. Literature Matrix",
    icon: Library,
    desc: "Ch. 2: Conceptual map, debates & scholarly gap",
  },
  {
    id: "methodology_design",
    phase: "studio",
    label: "3. Methodology & Ethics",
    icon: Microscope,
    desc: "Ch. 3: Epistemology, research design & IRB",
  },
  {
    id: "empirical_results",
    phase: "studio",
    label: "4. Write Chapters",
    icon: PenLine,
    desc: "Write or AI-draft every chapter",
  },
  {
    id: "discussion_contributions",
    phase: "delivery",
    label: "5. Discussion & Audit",
    icon: Lightbulb,
    desc: "Ch. 5: Synthesis, limitations & cross-chapter gate",
  },
  {
    id: "viva_defense",
    phase: "review",
    label: "6. Viva Voce Simulator",
    icon: GraduationCap,
    desc: "Oral defense Q&A & examiner stress-testing",
  },
];

const PHASE_TO_DEFAULT_STAGE: Record<AppleStudioPhaseId, ThesisStage> = {
  blueprint: "proposal_framing",
  evidence: "literature_matrix",
  studio: "methodology_design",
  review: "viva_defense",
  delivery: "discussion_contributions",
};

function mapStageToPhase(stage: ThesisStage): AppleStudioPhaseId {
  const found = THESIS_STAGES.find((s) => s.id === stage);
  return found ? found.phase : "blueprint";
}

interface ThesisWorkspaceProps {
  projectId: string;
  onClose?: () => void;
  onOpenAccountSettings?: () => void;
  onOpenVault?: () => void;
  onOpenAiAccess?: (providerId?: string) => void;
  /** The model pill: opens AI Access at the answering connection, for this workspace. */
  onChangeModel?: (providerId?: string) => void;
}

export default function ThesisWorkspace({
  projectId,
  onClose,
  onOpenVault,
  onOpenAiAccess,
  onChangeModel,
}: ThesisWorkspaceProps) {
  const [currentStage, setCurrentStage] = useState<ThesisStage>("proposal_framing");
  const [zenMode, setZenMode] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  // Zero-Ghost Clean Empty Initial State (no pre-populated demo strings or fake starter chapters)
  const [thesisData, setThesisData] = useState<ThesisProjectData>({
    id: projectId,
    projectId,
    title: UNTITLED_THESIS,
    degreeLevel: "PhD Dissertation",
    fieldOfStudy: "",
    targetWordCount: 60000,
    currentWordCount: 0,
    researchQuestions: [],
    theoreticalFramework: "",
    methodologicalDesign: "",
    supervisorNotes: "",
    literatureMatrix: emptyLiteratureMatrix(),
    chapters: [],
  });

  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "offline">("saved");
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [projectVersion, setProjectVersion] = useState<number>(1);
  useUnsavedChangesGuard(saveStatus === "saving");

  // Interactive backend states
  const [vivaLoading, setVivaLoading] = useState(false);
  const [vivaResults, setVivaResults] = useState<VivaSimulationResponse | null>(null);
  const [vivaError, setVivaError] = useState<string | null>(null);

  const [auditLoading, setAuditLoading] = useState(false);
  const [chapterAuditResults, setChapterAuditResults] =
    useState<ThesisChapterAuditResponse | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const isFirstMount = useRef(true);
  // Fields the student edited before the saved project finished loading: loading never overwrites them.
  const touchedRef = useRef<Set<keyof ThesisProjectData>>(new Set());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hydrate from backend project intake answers on mount
  useEffect(() => {
    let cancelled = false;
    async function hydrate() {
      try {
        const rawProject = await getProject(projectId);
        if (cancelled || !rawProject) return;
        const projectObj = (rawProject as unknown as { project?: Record<string, unknown> })?.project
          ? ((rawProject as unknown as { project: Record<string, unknown> }).project)
          : (rawProject as unknown as Record<string, unknown>);

        const a = ((projectObj.answers || projectObj.intakeAnswers || {}) as Record<string, unknown>);
        const rawTitle =
          (a["thesisTitle"] as string) ||
          (a["title"] as string) ||
          (projectObj.title as string) ||
          "";
        const hydratedTitle = isUntitledThesis(rawTitle) ? UNTITLED_THESIS : rawTitle;

        setThesisData((prev) => keepTouched(prev, touchedRef.current, {
          ...prev,
          title: hydratedTitle,
          degreeLevel:
            (a["degreeLevel"] as ThesisProjectData["degreeLevel"]) || prev.degreeLevel,
          fieldOfStudy: (a["fieldOfStudy"] as string) ?? prev.fieldOfStudy,
          targetWordCount:
            typeof a["targetWordCount"] === "number"
              ? (a["targetWordCount"] as number)
              : typeof a["targetWordCount"] === "string"
              ? parseInt(a["targetWordCount"] as string, 10) || prev.targetWordCount
              : prev.targetWordCount,
          currentWordCount:
            typeof a["currentWordCount"] === "number"
              ? (a["currentWordCount"] as number)
              : prev.currentWordCount,
          researchQuestions: Array.isArray(a["researchQuestions"])
            ? (a["researchQuestions"] as string[])
            : prev.researchQuestions,
          theoreticalFramework:
            (a["theoreticalFramework"] as string) ?? prev.theoreticalFramework,
          methodologicalDesign:
            (a["methodologicalDesign"] as string) ?? prev.methodologicalDesign,
          supervisorNotes: (a["supervisorNotes"] as string) ?? prev.supervisorNotes,
          literatureMatrix: { ...emptyLiteratureMatrix(), ...((a["literatureMatrix"] as Partial<LiteratureMatrix> | undefined) ?? {}) },
          chapters: Array.isArray(a["chapters"])
            ? (a["chapters"] as ThesisChapter[])
            : prev.chapters,
          references: parseThesisReferences(a["thesisReferences"]),
          citationStyle: parseThesisStyle(a["citationStyle"]),
        }));
        if (typeof projectObj.version === "number") {
          setProjectVersion(projectObj.version);
        }
      } catch {
        // Offline fallback
      }
    }
    hydrate();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const persistChanges = useCallback(
    (nextData: ThesisProjectData) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      setSaveStatus("saving");
      saveTimerRef.current = setTimeout(async () => {
        try {
          const updated = await saveIntakeAnswers(projectId, {
            thesisTitle: nextData.title,
            degreeLevel: nextData.degreeLevel,
            fieldOfStudy: nextData.fieldOfStudy,
            targetWordCount: nextData.targetWordCount,
            currentWordCount: totalWords(nextData.chapters),
            researchQuestions: nextData.researchQuestions,
            theoreticalFramework: nextData.theoreticalFramework,
            methodologicalDesign: nextData.methodologicalDesign,
            supervisorNotes: nextData.supervisorNotes,
            literatureMatrix: nextData.literatureMatrix,
            chapters: nextData.chapters,
            thesisReferences: nextData.references ?? {},
            citationStyle: nextData.citationStyle ?? "apa",
          });
          if (updated && updated.version) {
            setProjectVersion(updated.version);
          }
          setSaveStatus("saved");
          setLastSavedTime(
            new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
          );
        } catch {
          setSaveStatus("offline");
        }
      }, 600);
    },
    [projectId]
  );

  function updateThesisField<K extends keyof ThesisProjectData>(
    key: K,
    val: ThesisProjectData[K]
  ) {
    touchedRef.current.add(key);
    setThesisData((prev) => {
      const next = { ...prev, [key]: val };
      if (!isFirstMount.current) {
        persistChanges(next);
      }
      return next;
    });
    isFirstMount.current = false;
  }

  /** Sets up a conventional five-chapter structure. Titles, questions and framework stay the student's own. */
  function handleGenerateBlueprintFromTopic() {
    if (thesisData.chapters.length > 0) return;
    touchedRef.current.add("chapters");
    const next: ThesisProjectData = { ...thesisData, chapters: standardChapters(thesisData.targetWordCount) };
    isFirstMount.current = false;
    setThesisData(next);
    persistChanges(next);
  }

  function updateChapters(next: ThesisChapter[]) {
    updateThesisField("chapters", next);
  }

  async function handleDraftChapter(index: number, guidance: string, live: ThesisChapterDraftStream = {}) {
    const ch = thesisData.chapters[index];
    const result = await draftThesisChapter(
      projectId,
      {
        chapterNumber: ch.chapterNumber,
        chapterTitle: ch.title,
        targetWords: ch.targetWordCount > 0 ? Math.min(ch.targetWordCount, 4000) : 1500,
        prompt: guidance.trim() || undefined,
      },
      live
    );
    return { content: result.content, bibliography: result.bibliography };
  }

  async function handleExportDocx() {
    downloadBlob(await thesisDocxBlob(thesisData), thesisFileName(thesisData.title, "docx"));
  }

  function handleExportMarkdown() {
    downloadBlob(new Blob([thesisToMarkdown(thesisData)], { type: "text/markdown;charset=utf-8" }), thesisFileName(thesisData.title, "md"));
  }

  /** main.tex (report class), references.bib and a README, as a .zip. */
  async function handleExportLatex() {
    const [{ default: JSZip }, { buildThesisLatex }] = await Promise.all([import("jszip"), import("./thesisLatex")]);
    const out = buildThesisLatex(thesisData);
    const zip = new JSZip();
    zip.file("main.tex", out.tex);
    if (out.bib) zip.file("references.bib", out.bib);
    zip.file("README.txt", out.readme);
    downloadBlob(await zip.generateAsync({ type: "blob" }), thesisFileName(thesisData.title, "zip"));
  }

  async function handleSimulateViva() {
    setVivaLoading(true);
    setVivaError(null);
    try {
      const data = await simulateVivaDefense(projectId, {
        title: thesisData.title,
        degreeLevel: thesisData.degreeLevel,
        researchQuestions: thesisData.researchQuestions,
        theoreticalFramework: thesisData.theoreticalFramework,
        methodology: thesisData.methodologicalDesign,
      });
      setVivaResults(data);
    } catch (err) {
      // Never show stand-in questions: the user sees that nothing was generated.
      setVivaResults(null);
      setVivaError(err instanceof Error ? err.message : "The viva simulation could not be run.");
    } finally {
      setVivaLoading(false);
    }
  }

  async function handleRunChapterAudit() {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const data = await auditThesisChapters(projectId, { chapters: thesisData.chapters });
      setChapterAuditResults(data);
    } catch (err) {
      setChapterAuditResults(null);
      setAuditError(err instanceof Error ? err.message : "The chapter audit could not be run.");
    } finally {
      setAuditLoading(false);
    }
  }


  const writtenWords = totalWords(thesisData.chapters);
  const progressPercent = Math.min(100, Math.round((writtenWords / (thesisData.targetWordCount || 1)) * 100));
  const vivaMissing = missingForViva(thesisData);
  const draftBlocker =
    isUntitledThesis(thesisData.title) ? "Add your thesis title in Proposal & Framing first." : undefined;

  const isBlankThesis =
    thesisData.chapters.length === 0 &&
    !thesisData.theoreticalFramework.trim() &&
    !thesisData.methodologicalDesign.trim();

  const activePhase = mapStageToPhase(currentStage);

  return (
    <div className="min-h-screen bg-background text-primary font-sans flex flex-col selection:bg-accent/15">
      {/* Unified Apple-Grade Top Workspace Bar */}
      <AppleStudioHeader
        projectTitle={thesisData.title}
        onProjectTitleChange={(nextTitle) => updateThesisField("title", nextTitle)}
        activePhase={activePhase}
        onPhaseSelect={(phase) => setCurrentStage(PHASE_TO_DEFAULT_STAGE[phase])}
        onBack={() => {
          if (onClose) onClose();
          else if (typeof window !== "undefined") window.location.href = "/projects";
        }}
        metricLabel={`${writtenWords.toLocaleString()} / ${thesisData.targetWordCount.toLocaleString()} words (${progressPercent}%)`}
        aiModelLabel="Dissertation Advisor AI"
        onOpenAiAccess={onOpenAiAccess}
        onChangeModel={onChangeModel}
        aiWorkspace="journal"
        autosaveStatus={saveStatus}
        projectVersion={projectVersion}
        lastSavedTime={lastSavedTime}
        zenMode={zenMode}
        onToggleZenMode={() => setZenMode((z) => !z)}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((o) => !o)}
      />

      {/* Main Workspace Layout */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Collapsible Left Stage Rail */}
        {!zenMode && (
          <aside
            aria-label="Thesis stages"
            className="w-full md:w-64 border-r border-border/70 bg-surface-hover/40 p-3 flex md:flex-col gap-1.5 overflow-x-auto md:overflow-y-auto shrink-0 transition-all duration-200 ease-out"
          >
            <div className="hidden md:block px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-tertiary">
              Thesis stages
            </div>
            {THESIS_STAGES.map((s) => {
              const isActive = currentStage === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setCurrentStage(s.id)}
                  className={`shrink-0 md:w-full text-left p-2.5 rounded-xl text-xs font-medium transition-all duration-200 ease-out flex items-center gap-2.5 cursor-pointer ${
                    isActive
                      ? "bg-primary text-surface shadow-xs"
                      : "text-secondary hover:bg-surface hover:text-primary"
                  }`}
                >
                  <s.icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <div className="md:overflow-hidden">
                    <div className="font-bold whitespace-nowrap md:truncate">{s.label}</div>
                    <div className={`hidden md:block text-xs truncate ${isActive ? "opacity-80" : "text-tertiary"}`}>
                      {s.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </aside>
        )}

        {/* Center Studio Sheet Canvas */}
        <main className="flex-1 p-4 md:p-8 overflow-y-auto">
          <h1 className="sr-only">{isUntitledThesis(thesisData.title) ? UNTITLED_THESIS : thesisData.title}</h1>
          <div className="apple-sheet p-6 sm:p-10 space-y-6">
            {/* Serene Apple-Style Empty-State Onboarding Card when project has no chapters/blueprint yet */}
            {isBlankThesis && (
              <div
                data-testid="thesis-empty-onboarding"
                className="apple-card p-6 border border-accent/30 bg-surface-hover/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Start your thesis</span>
                  </div>
                  <h2 className="text-sm font-bold text-primary">
                    {isUntitledThesis(thesisData.title) ? "Ready to structure your thesis" : `Ready to structure "${thesisData.title}"`}
                  </h2>
                  <p className="text-xs text-secondary max-w-xl leading-relaxed">
                    Add your title, research questions and framework below, then set up your chapters: a standard five-chapter structure sized to your word budget, or your own.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="generate-structured-blueprint-btn"
                  onClick={handleGenerateBlueprintFromTopic}
                  className="px-4 py-2.5 rounded-xl bg-primary text-surface text-xs font-semibold hover:opacity-90 transition-all shadow-xs shrink-0 flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Set up a 5-chapter structure</span>
                </button>
              </div>
            )}

            {currentStage === "proposal_framing" && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-primary">
                    Chapter 1 & Theoretical Framing
                  </h2>
                  <p className="text-xs text-secondary mt-1">
                    Establish the core research questions, epistemological foundation, and supervisory agreements.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="apple-card p-4">
                    <label htmlFor="thesis-title" className="text-xs font-bold text-primary block mb-1.5">
                      Dissertation Title
                    </label>
                    <input
                      id="thesis-title"
                      type="text"
                      value={isUntitledThesis(thesisData.title) ? "" : thesisData.title}
                      placeholder="Your working title"
                      onChange={(e) => updateThesisField("title", e.target.value || UNTITLED_THESIS)}
                      className="w-full px-3 py-2 text-xs border border-border rounded-xl bg-background text-primary"
                    />
                  </div>

                  <div className="apple-card p-4">
                    <label htmlFor="thesis-framework" className="text-xs font-bold text-primary block mb-1.5">
                      Theoretical & Conceptual Framework
                    </label>
                    <input
                      id="thesis-framework"
                      type="text"
                      placeholder="e.g., Socio-Technical Systems Theory, Bayesian Epistemology..."
                      value={thesisData.theoreticalFramework}
                      onChange={(e) => updateThesisField("theoreticalFramework", e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-border rounded-xl bg-background text-primary"
                    />
                  </div>

                  <div className="apple-card p-4">
                    <label htmlFor="thesis-degree" className="text-xs font-bold text-primary block mb-1.5">
                      Degree Level
                    </label>
                    <select
                      id="thesis-degree"
                      value={thesisData.degreeLevel}
                      onChange={(e) =>
                        updateThesisField(
                          "degreeLevel",
                          e.target.value as ThesisProjectData["degreeLevel"]
                        )
                      }
                      className="w-full px-3 py-2 text-xs border border-border rounded-xl bg-background text-primary"
                    >
                      <option value="Undergraduate Capstone">Undergraduate Capstone</option>
                      <option value="Master's Thesis">Master's Thesis</option>
                      <option value="PhD Dissertation">PhD Dissertation</option>
                    </select>
                  </div>

                  <div className="apple-card p-4">
                    <label htmlFor="thesis-word-budget" className="text-xs font-bold text-primary block mb-1.5">
                      Target Word Budget
                    </label>
                    <input
                      id="thesis-word-budget"
                      type="number"
                      value={thesisData.targetWordCount}
                      onChange={(e) =>
                        updateThesisField("targetWordCount", parseInt(e.target.value, 10) || 0)
                      }
                      className="w-full px-3 py-2 text-xs border border-border rounded-xl bg-background text-primary"
                    />
                  </div>

                  <div className="apple-card p-4 md:col-span-2">
                    <label htmlFor="thesis-field" className="text-xs font-bold text-primary block mb-1.5">
                      Field of Study
                    </label>
                    <input
                      id="thesis-field"
                      type="text"
                      placeholder="e.g., Public Health, Computational Linguistics..."
                      value={thesisData.fieldOfStudy}
                      onChange={(e) => updateThesisField("fieldOfStudy", e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-border rounded-xl bg-background text-primary"
                    />
                  </div>
                </div>

                <ResearchQuestionsEditor
                  questions={thesisData.researchQuestions}
                  onChange={(next) => updateThesisField("researchQuestions", next)}
                />

                {/* Multi-Chapter Progress Matrix */}
                <div className="apple-card p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-accent">
                      Multi-Chapter Progress Matrix
                    </h3>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-tertiary">
                        {thesisData.chapters.length} Chapters Planned
                      </span>
                      <button
                        type="button"
                        onClick={() => updateChapters(addChapter(thesisData.chapters))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-surface-hover hover:bg-border/40 text-primary transition-colors cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Chapter</span>
                      </button>
                    </div>
                  </div>

                  {thesisData.chapters.length === 0 ? (
                    <p className="text-xs text-tertiary italic py-2">
                      No chapters yet. Use "Set up a 5-chapter structure" above, or "Add Chapter" to build your own.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {thesisData.chapters.map((ch, idx) => {
                        const gateSummary = chapterAuditResults?.chapterSummaries?.find(
                          (s, sIdx) =>
                            s.chapterId === `ch-${ch.chapterNumber}` ||
                            s.chapterId === `chapter_${ch.chapterNumber}` ||
                            s.chapterTitle.toLowerCase().includes(ch.title.toLowerCase()) ||
                            sIdx === idx
                        );
                        return (
                          <div
                            key={ch.chapterNumber}
                            className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-xl bg-surface-hover/60 border border-border/60 gap-2"
                          >
                            <div className="flex items-center gap-3">
                              <span className="w-6 h-6 rounded-full bg-primary text-surface font-bold text-xs flex items-center justify-center shrink-0">
                                {ch.chapterNumber}
                              </span>
                              <div>
                                <p className="text-xs font-bold text-primary">{ch.title}</p>
                                <p className="text-xs text-tertiary">
                                  {(ch.content !== undefined ? totalWords([ch]) : ch.wordCount).toLocaleString()} / {ch.targetWordCount.toLocaleString()} words
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {gateSummary && (
                                <div className="flex items-center gap-1.5 text-xs font-mono" aria-label="Gate status">
                                  {([["G3", gateSummary.g3Status], ["G4", gateSummary.g4Status], ["G5", gateSummary.g5Status]] as const).map(([g, st]) => (
                                    <span
                                      key={g}
                                      title={`${g}: ${String(st).replace(/_/g, " ")}`}
                                      className={`px-1.5 py-0.5 rounded font-semibold ${
                                        st === "ready" || st === "signed_off"
                                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                          : st === "invalidated"
                                          ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                                          : "bg-surface-hover text-secondary"
                                      }`}
                                    >
                                      {g}: {String(st).replace(/_/g, " ")}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => setCurrentStage("empirical_results")}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-primary bg-surface hover:bg-border/40 border border-border/60 cursor-pointer"
                              >
                                <PenLine className="w-3 h-3" aria-hidden="true" />
                                Write
                              </button>
                              <select
                                aria-label={`Status of chapter ${idx + 1}`}
                                value={ch.status}
                                onChange={(e) => {
                                  const next = [...thesisData.chapters];
                                  next[idx] = {
                                    ...ch,
                                    status: e.target.value as ThesisChapter["status"],
                                  };
                                  updateThesisField("chapters", next);
                                }}
                                className="text-xs px-2.5 py-1 rounded-full font-bold uppercase border border-border bg-surface text-primary cursor-pointer"
                              >
                                <option value="not_started">Not Started</option>
                                <option value="drafting">Drafting</option>
                                <option value="reviewed">Reviewed</option>
                                <option value="completed">Completed</option>
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {currentStage === "literature_matrix" && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-primary">
                    Chapter 2: Thematic Literature Matrix
                  </h2>
                  <p className="text-xs text-secondary mt-1">
                    Plan Chapter 2: the foundations your field builds on, where current studies disagree, and the gap your thesis fills. Your notes save with the thesis.
                  </p>
                </div>

                <LiteratureMatrixEditor
                  matrix={thesisData.literatureMatrix}
                  fieldOfStudy={thesisData.fieldOfStudy}
                  onChange={(next) => updateThesisField("literatureMatrix", next)}
                />

                <ThesisReferences
                  projectId={projectId}
                  records={thesisData.references ?? {}}
                  style={thesisData.citationStyle ?? "apa"}
                  chapters={thesisData.chapters}
                  onRecords={(next) => updateThesisField("references", next)}
                  onStyle={(next) => updateThesisField("citationStyle", next)}
                />
              </div>
            )}

            {currentStage === "methodology_design" && (
              <div className="flex flex-col gap-6">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-primary">
                    Chapter 3: Methodology & Epistemological Design
                  </h2>
                  <p className="text-xs text-secondary mt-1">
                    Specify research instruments, sampling protocols, and IRB ethical clearance boundaries.
                  </p>
                </div>

                <div className="apple-card p-5">
                  <label className="text-xs font-bold text-primary block mb-1.5">
                    Methodological Architecture
                  </label>
                  <textarea
                    rows={4}
                    placeholder="Detail your research design, data collection procedures, and analytical strategy..."
                    value={thesisData.methodologicalDesign}
                    onChange={(e) => updateThesisField("methodologicalDesign", e.target.value)}
                    className="w-full p-3 text-xs border border-border rounded-xl bg-background text-primary apple-prose-measure"
                  />
                </div>

                <div className="apple-card p-5">
                  <label className="text-xs font-bold text-primary block mb-1.5">
                    Supervisory Directives & Milestone Notes
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Record supervisory committee feedback, ethics approvals, and milestone sign-offs..."
                    value={thesisData.supervisorNotes}
                    onChange={(e) => updateThesisField("supervisorNotes", e.target.value)}
                    className="w-full p-3 text-xs border border-border rounded-xl bg-background text-primary apple-prose-measure"
                  />
                </div>
              </div>
            )}

            {currentStage === "discussion_contributions" && (
              <div className="flex flex-col gap-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-primary">
                      Chapter 5: Critical Discussion & Cross-Chapter Audit
                    </h2>
                    <p className="text-xs text-secondary mt-1">
                      Audit thematic consistency and research question resolution across your complete dissertation.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRunChapterAudit}
                    disabled={auditLoading}
                    className="px-4 py-2 bg-primary text-surface rounded-xl text-xs font-bold hover:opacity-90 transition-all cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {auditLoading ? "Auditing Chapters…" : "Run Cross-Chapter Audit →"}
                  </button>
                </div>

                <VerificationChecks markdown={thesisCheckText(thesisData.chapters)} title="Checks across all chapters" />

                {auditError && (
                  <p role="alert" className="text-xs text-[color:var(--state-danger)]">
                    {auditError}
                  </p>
                )}

                {chapterAuditResults && (
                  <div className="apple-card p-5 space-y-4">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-accent">
                        Structural Alignment Score
                      </span>
                      <h4 className="text-xl font-black text-primary mt-0.5">
                        {chapterAuditResults.alignmentScore}% · {chapterAuditResults.coherenceStatus}
                      </h4>
                    </div>

                    <div className="space-y-2">
                      {chapterAuditResults.crossChapterChecks.map((chk, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-hover text-xs"
                        >
                          <span
                            className={`font-bold mt-0.5 ${
                              chk.status === "passed"
                                ? "text-emerald-700 dark:text-emerald-300"
                                : chk.status === "warn"
                                ? "text-amber-700 dark:text-amber-300"
                                : "text-red-700 dark:text-red-300"
                            }`}
                          >
                            {chk.status === "passed" ? "✓" : chk.status === "warn" ? "!" : "✕"}
                          </span>
                          <div>
                            <strong className="text-primary">{chk.check}: </strong>
                            <span className="text-secondary">{chk.details}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {currentStage === "viva_defense" && (
              <div className="flex flex-col gap-6">
                <div className="flex items-start justify-between pt-4 border-t border-border/70">
                  <div>
                    <h3 className="text-sm font-bold text-primary">
                      External Examiner Panel Synthesis
                    </h3>
                    <p className="text-xs text-secondary mt-0.5">
                      Generate dynamic multi-examiner adversarial questioning.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSimulateViva}
                    disabled={vivaLoading}
                    className="px-4 py-2 bg-primary text-surface rounded-xl text-xs font-bold hover:opacity-90 transition-all cursor-pointer shadow-xs disabled:opacity-50"
                  >
                    {vivaLoading ? "Generating Examiner Panel…" : "Launch Examiner Simulation →"}
                  </button>
                </div>

                {vivaMissing.length > 0 && (
                  <p className="text-xs text-secondary" role="status">
                    The examiner works from your thesis. Add {vivaMissing.join(" and ")} in Proposal &amp; Framing first.
                  </p>
                )}
                {vivaError && (
                  <p role="alert" className="text-xs text-[color:var(--state-danger)]">
                    {vivaError}
                  </p>
                )}

                {vivaResults && (
                  <div className="flex flex-col gap-4">
                    <div className="apple-card p-4">
                      <span className="text-xs font-bold uppercase tracking-wider text-accent">
                        Simulated Examiner Persona
                      </span>
                      <h4 className="text-sm font-bold text-primary mt-1">
                        {vivaResults.examinerPersona}
                      </h4>
                      {vivaResults.examinerRigorScore && (
                        <p className="text-xs text-secondary mt-0.5">
                          Rigor Level: {vivaResults.examinerRigorScore}
                        </p>
                      )}
                    </div>

                    <div className="space-y-4">
                      {vivaResults.questions.map((q) => (
                        <div key={q.id} className="apple-card p-5">
                          <div className="flex items-center gap-2 mb-2">
                            <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-surface-hover text-accent">
                              {q.category}
                            </span>
                          </div>
                          <h4 className="text-sm font-bold text-primary mb-2">
                            "{q.examinerQuestion}"
                          </h4>
                          <p className="text-xs text-secondary mb-3 italic">
                            Examiner Intent: {q.assessmentFocus}
                          </p>
                          <div className="bg-surface-hover p-3 rounded-xl border border-border/60">
                            <span className="text-xs font-bold text-primary block mb-1.5">
                              Recommended Defense Strategy:
                            </span>
                            <ul className="list-disc list-inside text-xs text-secondary space-y-1">
                              {q.suggestedRebuttalStructure.map((pt, idx) => (
                                <li key={idx}>{pt}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <VivaVoceSimulator thesisData={thesisData} questions={vivaResults?.questions ?? []} />
              </div>
            )}

            {currentStage === "empirical_results" && (
              <div className="flex flex-col gap-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight text-primary">Write Chapters</h2>
                    <p className="text-xs text-secondary mt-1">
                      {writtenWords.toLocaleString()} of {thesisData.targetWordCount.toLocaleString()} words written across {thesisData.chapters.length} chapters. Changes save automatically.
                    </p>
                  </div>
                  <ExportButtons onDocx={handleExportDocx} onMarkdown={handleExportMarkdown} onLatex={handleExportLatex} disabled={thesisData.chapters.length === 0} />
                </div>
                <ChapterEditor
                  chapters={thesisData.chapters}
                  onUpdate={(idx, patch) => updateChapters(updateChapter(thesisData.chapters, idx, patch))}
                  onMove={(idx, delta) => updateChapters(moveChapter(thesisData.chapters, idx, delta))}
                  onRemove={(idx) => updateChapters(removeChapter(thesisData.chapters, idx))}
                  onDraft={handleDraftChapter}
                  canDraft={!draftBlocker}
                  draftBlocker={draftBlocker}
                />
              </div>
            )}
          </div>
        </main>

        {/* Collapsible Right Inspector Drawer */}
        {inspectorOpen && !zenMode && (
          <aside
            data-testid="thesis-inspector-drawer"
            aria-label="Dissertation Inspector"
            className="w-full md:w-72 border-l border-border/70 bg-surface p-4 space-y-4 overflow-y-auto shrink-0 transition-all duration-200 ease-out"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-primary">
                Dissertation Inspector
              </span>
              <WorkspaceAutosaveBadge
                status={saveStatus}
                lastSavedTime={lastSavedTime || undefined}
                version={projectVersion}
              />
            </div>

            <div className="apple-card p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-secondary">Degree</span>
                <span className="font-semibold text-primary">{thesisData.degreeLevel}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-secondary">Chapters</span>
                <span className="font-semibold text-primary">{thesisData.chapters.length}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-secondary">Word Budget</span>
                <span className="font-mono font-semibold text-primary">
                  {thesisData.targetWordCount.toLocaleString()}
                </span>
              </div>
            </div>

            <ExportButtons onDocx={handleExportDocx} onMarkdown={handleExportMarkdown} onLatex={handleExportLatex} disabled={thesisData.chapters.length === 0} stacked />

            <div className="space-y-2">
              {onOpenVault && (
                <button
                  type="button"
                  onClick={onOpenVault}
                  className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-secondary hover:text-primary bg-surface-hover border border-border/60 transition-colors cursor-pointer text-left flex items-center justify-between"
                >
                  <span>Open Knowledge Vault</span>
                  <CheckCircle2 className="w-3.5 h-3.5 text-accent" />
                </button>
              )}
              {onOpenAiAccess && (
                <button
                  type="button"
                  onClick={() => onOpenAiAccess?.()}
                  className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-secondary hover:text-primary bg-surface-hover border border-border/60 transition-colors cursor-pointer text-left"
                >
                  Configure AI Model Routing
                </button>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

function ExportButtons({ onDocx, onMarkdown, onLatex, disabled, stacked = false }: { onDocx: () => void | Promise<void>; onMarkdown: () => void; onLatex: () => Promise<void>; disabled: boolean; stacked?: boolean }) {
  const cls = "inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-border/60 bg-surface hover:bg-surface-hover text-primary disabled:opacity-50 cursor-pointer";
  return (
    <div className={stacked ? "grid grid-cols-2 gap-2" : "flex gap-2 shrink-0"}>
      <button type="button" onClick={() => void onDocx()} disabled={disabled} className={cls} title={disabled ? "Add a chapter first" : undefined}>
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        Word (.docx)
      </button>
      <button type="button" onClick={onMarkdown} disabled={disabled} className={cls} title={disabled ? "Add a chapter first" : undefined}>
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        Markdown
      </button>
      <button type="button" onClick={() => void onLatex()} disabled={disabled} className={cls} title={disabled ? "Add a chapter first" : "main.tex and references.bib for pdflatex or Overleaf"}>
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        LaTeX (.zip)
      </button>
    </div>
  );
}

/** Applies loaded data except for fields the student already edited in this session. */
function keepTouched(prev: ThesisProjectData, touched: Set<keyof ThesisProjectData>, loaded: ThesisProjectData): ThesisProjectData {
  if (touched.size === 0) return loaded;
  const out = { ...loaded } as Record<keyof ThesisProjectData, unknown>;
  for (const k of touched) out[k] = prev[k];
  return out as ThesisProjectData;
}
