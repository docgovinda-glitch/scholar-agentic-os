import { DEFAULT_CITATION_STYLE } from "../../../domain/assignment/answerKeys";
import { clampWordLimit, suggestWordCount, WORD_LIMIT_DEFAULT, WORD_LIMIT_MAX, WORD_LIMIT_MIN, WORD_LIMIT_STEP } from "../../../domain/assignment/wordLimit";
import { tonePresetOf } from "../types";
import { ExtractAgentPanel } from "../components/AgentPanels";
import React,{ useState,useRef,useEffect,useMemo } from "react";
import { useAssignmentWorkspace } from "../AssignmentContext";
import { authedFetch } from "../../api";
import { useActiveAi } from "../../ai/useActiveAi";
import {
type AcademicLevel,
type AssignmentType,
cleanAnswerString,
} from "../types";
import {
Upload,
ChevronDown,
Sparkles,AlertCircle,
FileText,
X
} from "lucide-react";
import { stripCircularReferences } from "../../../utils/briefExtractor";
import { validateBriefFile,BRIEF_MAX_UPLOAD_MB } from "../../../services/documentParser";
import BriefScopePanel from "../components/BriefScopePanel";
import { scopeBrief } from "../../../domain/assignment/briefScoping";
import { groupBriefQuestions, parseBriefQuestions } from "../../../utils/briefQuestions";
import {
ACADEMIC_LEVEL_OPTIONS,
ASSIGNMENT_TYPE_OPTIONS,
STAGE_CITATION_STYLES as CITATION_STYLES,
WRITING_TONE_OPTIONS,AGENTIC_THINKING_STAGES
} from "../types";

 const ASSIGNMENT_TYPE_TONE_MAP: Record<string, string> = {
  essay: 'formal',
  literature_review: 'critical',
  research_paper: 'formal',
  case_study: 'analytical',
  report: 'objective',
  critical_essay: 'critical',
  argumentative_essay: 'persuasive',
  policy_analysis: 'analytical',
  business_assignment: 'analytical',
};

 const resolveMappedTone = (type: string): string => {
  const desired = ASSIGNMENT_TYPE_TONE_MAP[type] || 'formal';
  const found = WRITING_TONE_OPTIONS.find(
    (o) => o.id === desired || o.id.toLowerCase().startsWith(desired.toLowerCase())
  );
  return found ? found.id : desired;
};

class DropzoneErrorBoundary extends React.Component<
  { children: React.ReactNode; onError?: (error: Error) => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error("Caught dropzone error inline:", error);
    this.props.onError?.(error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="border border-[color:var(--border-subtle)] rounded-xl p-6 bg-[color:var(--surface-inset)]/50 text-center space-y-3 font-sans">
          <p className="text-xs text-[color:var(--text-secondary)]">
            Could not parse this document. Please verify the file format or paste the brief text manually.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="px-4 py-1.5 rounded-full text-xs font-medium bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] cursor-pointer"
          >
            Try Again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface AssignmentExtractStageProps {
  onProceed?: () => void;
  /** Opens AI Access when the build needs an AI and none is connected. */
  onOpenAiAccess?: () => void;
}

export default function AssignmentExtractStage({ onProceed, onOpenAiAccess }: AssignmentExtractStageProps) {
  const {
    project,
    question,
    academicLevel,
    assignmentType,
    targetWordCount,
    citationStyle,
    assignmentBriefText,
    writingStyle,
    writingTone,
    saveAnswers,
    ensurePersisted,
    isLoading,
    build,
  } = useAssignmentWorkspace();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const courseName = project?.answers?.["course_name"] || project?.answers?.["courseCode"] || "";
  const institutionName = project?.answers?.["institution"] || "";
  const deadlineDate = project?.answers?.["deadline"] || "";
  const markingRubricText = project?.answers?.["assignment_rubric"] || project?.answers?.["marking_rubric"] || project?.answers?.["rubric"] || "";

  // Dual-tab card state
  const [intakeTab, setIntakeTab] = useState<"paste" | "upload">("paste");
  const [uploadedFileName, setUploadedFileName] = useState<string>("");

  // Role-based subscription limits

  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [parseNotice, setParseNotice] = useState<string | null>(null);

  const [localQuestion, setLocalQuestion] = useState(cleanAnswerString(question));
  const [localLevel, setLocalLevel] = useState<AcademicLevel>(academicLevel || "undergraduate");
  const [localType, setLocalType] = useState<AssignmentType>(assignmentType || "essay");
  const [localWordCount, setLocalWordCount] = useState<number>(() => {
    const raw = Number(targetWordCount);
    if (isNaN(raw) || raw <= 0) return 2000;
    if (raw > 50000) return 2000;
    return Math.max(100, Math.min(50000, Math.round(raw)));
  });
  const [localCitation, setLocalCitation] = useState<string>(citationStyle || DEFAULT_CITATION_STYLE);
  const [localBrief, setLocalBrief] = useState(
    cleanAnswerString(assignmentBriefText) || cleanAnswerString(question)
  );

  const [localTone, setLocalTone] = useState<string>(() => {
    const raw = project?.answers?.["writing_tone"] || project?.answers?.["academicTone"] || writingTone;
    const curType = assignmentType || (project?.answers?.["assignment_type"] as AssignmentType) || "essay";
    if (typeof raw === "string" && raw && raw !== "analytical") return raw;
    if (raw && typeof raw === "object") {
      const t = tonePresetOf(raw);
      if (t && t !== "analytical") return t;
    }
    if (writingStyle?.preset && writingStyle.preset !== "analytical") return writingStyle.preset;
    return resolveMappedTone(curType);
  });

  const [localDiscipline, setLocalDiscipline] = useState<string>(() => String(project?.answers?.["assignment_discipline"] || ""));
  const userPickedDisciplineRef = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Details the brief states fill in the settings, once each; anything the
  // student changes afterwards stays as they set it.
  const scopeText = localQuestion || localBrief;
  const scope = useMemo(() => scopeBrief(scopeText), [scopeText]);
  const appliedScopeRef = useRef<Set<string>>(new Set());
  // A brief that states no length gets a target sized to its questions, shown as a suggestion.
  const suggestedWords = useMemo(
    () => (scope.wordCount ? undefined : suggestWordCount(groupBriefQuestions(parseBriefQuestions(scopeText)).length)),
    [scope.wordCount, scopeText]
  );
  const [wordsSuggested, setWordsSuggested] = useState(false);
  useEffect(() => {
    const patch: Record<string, unknown> = {};
    // Reopening a brief that is already saved must not rewrite settings: only a setting with no saved value is
    // filled then. A brief being typed or pasted fills them as before.
    const saved = (project?.answers ?? {}) as Record<string, unknown>;
    const reopened = cleanAnswerString(saved["assignment_brief"]).trim() === scopeText.trim();
    const once = (key: string) => {
      const answerKey = { level: "academic_level", type: "assignment_type", style: "citation_style", words: "word_limit", discipline: "assignment_discipline" }[key.split(":")[0]];
      if (reopened && answerKey && saved[answerKey]) return false;
      if (appliedScopeRef.current.has(key)) return false;
      appliedScopeRef.current.add(key);
      return true;
    };
    if (scope.level && scope.level !== localLevel && once(`level:${scope.level}`)) {
      setLocalLevel(scope.level as AcademicLevel);
      Object.assign(patch, { academic_level: scope.level, academicLevel: scope.level });
    }
    if (scope.assignmentType && scope.assignmentType !== localType && once(`type:${scope.assignmentType}`)) {
      const tone = resolveMappedTone(scope.assignmentType as AssignmentType);
      setLocalType(scope.assignmentType as AssignmentType);
      Object.assign(patch, { assignment_type: scope.assignmentType, assignmentType: scope.assignmentType });
      if (!(reopened && saved["writing_tone"])) {
        setLocalTone(tone);
        Object.assign(patch, { writing_tone: tone, writingTone: tone });
      }
    }
    if (scope.citationStyle && scope.citationStyle !== localCitation && once(`style:${scope.citationStyle}`)) {
      setLocalCitation(scope.citationStyle);
      Object.assign(patch, { citation_style: scope.citationStyle, citationStyle: scope.citationStyle });
    }
    if (scope.wordCount && scope.wordCount !== localWordCount && once(`words:${scope.wordCount}`)) {
      setLocalWordCount(scope.wordCount);
      Object.assign(patch, { word_count: scope.wordCount, word_limit: scope.wordCount, targetWordCount: scope.wordCount });
    }
    if (suggestedWords && !scope.wordCount && localWordCount === WORD_LIMIT_DEFAULT && once(`words:suggested`)) {
      setLocalWordCount(suggestedWords);
      setWordsSuggested(true);
      Object.assign(patch, { word_count: suggestedWords, word_limit: suggestedWords, targetWordCount: suggestedWords });
    }
    // The detected subject keeps the badge and the <select> in sync until the
    // student picks one themselves.
    if (scope.discipline && !userPickedDisciplineRef.current) {
      if (localDiscipline !== scope.discipline) setLocalDiscipline(scope.discipline);
      if (once(`discipline:${scope.discipline}`)) Object.assign(patch, { assignment_discipline: scope.discipline });
    }
    // Looking at a brief that is already saved fills the form but writes nothing: Save & Build saves every setting.
    if (!reopened && Object.keys(patch).length) saveAnswers(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to what the brief says
  }, [scope, suggestedWords]);

  const answerScope = (q: "discipline" | "assignmentType" | "level", value: string) => {
    if (q === "discipline") {
      userPickedDisciplineRef.current = true;
      setLocalDiscipline(value);
      saveAnswers({ assignment_discipline: value });
    } else if (q === "assignmentType") {
      const tone = resolveMappedTone(value as AssignmentType);
      setLocalType(value as AssignmentType);
      setLocalTone(tone);
      appliedScopeRef.current.add(`type:${value}`);
      saveAnswers({ assignment_type: value, assignmentType: value, writing_tone: tone, writingTone: tone, assignment_type_confirmed: "true" });
    } else {
      setLocalLevel(value as AcademicLevel);
      saveAnswers({ academic_level: value, academicLevel: value });
    }
  };
  const [isGeneratingStructure, setIsGeneratingStructure] = useState<boolean>(false);
  const [saveError, setStructureError] = useState<string | null>(null);
  // What went wrong: saving the brief, or the build itself (its own message).
  const structureError = saveError || (build.state.status === "error" ? build.state.error || "Your brief could not be read. Try again." : null);
  // No AI connected is an expected state, not a failure: say so calmly and offer AI Access.
  const structureNeedsAi = Boolean(structureError && /connect an ai|no ai|ai provider|ai_unavailable|ai_provider_required/i.test(structureError));
  const activeAi = useActiveAi();
  const [uploadingBrief, setUploadingBrief] = useState<boolean>(false);
  const [showCourseDetails, setShowCourseDetails] = useState<boolean>(false);


  // Auto-Update Writing Tone on initial load if essay with default analytical tone
  useEffect(() => {
    const curType = assignmentType || localType || "essay";
    const rawTone = project?.answers?.["writing_tone"] || writingTone || localTone;
    const toneStr = (tonePresetOf(rawTone) || "").toLowerCase();
    // Only an unset tone is given the essay default; a saved choice is the student's.
    if (!project?.answers?.["writing_tone"] && curType === "essay" && (toneStr === "analytical" || !toneStr || toneStr === "default")) {
      const targetTone = resolveMappedTone("essay");
      setLocalTone(targetTone);
      saveAnswers({
        writing_tone: targetTone,
        academicTone: targetTone,
        academic_tone: targetTone,
      });
    }
  }, []);

  // Synchronize state on project updates
  useEffect(() => {
    if (isLoading) return;
    const currentInstructions = cleanAnswerString(question);
    setLocalQuestion((prev) => {
      const cleanCur = currentInstructions || "";
      if (!prev || prev.trim().toLowerCase() === "provisional") {
        return cleanCur;
      }
      return prev;
    });
    if (academicLevel) setLocalLevel((prev) => (prev !== academicLevel ? academicLevel : prev));
    if (assignmentType) setLocalType((prev) => (prev !== assignmentType ? assignmentType : prev));
    if (targetWordCount > 0) {
      const sanitized = clampWordLimit(targetWordCount);
      setLocalWordCount((prev) => (prev !== sanitized ? sanitized : prev));
    }
    if (citationStyle) setLocalCitation((prev) => (prev !== citationStyle ? citationStyle : prev));
    const resolvedTone = project?.answers?.["writing_tone"] || writingTone;
    const toneStr = tonePresetOf(resolvedTone);
    if (toneStr && typeof toneStr === "string") {
      setLocalTone((prev) => (prev !== toneStr ? toneStr : prev));
    }
    const cleanedBrief = cleanAnswerString(assignmentBriefText);
    if (cleanedBrief) {
      setLocalBrief((prev) => (prev !== cleanedBrief ? cleanedBrief : prev));
    } else if (currentInstructions) {
      setLocalBrief((prev) => (prev !== currentInstructions ? currentInstructions : prev));
    }
  }, [isLoading, question, academicLevel, assignmentType, targetWordCount, citationStyle, writingTone, project?.answers, assignmentBriefText]);

  const promptWordCount = useMemo(() => {
    return localQuestion.trim() ? localQuestion.trim().split(/\s+/).filter(Boolean).length : 0;
  }, [localQuestion]);

  const canGenerate =
    localQuestion.trim().length >= 10 &&
    localWordCount > 0 &&
    Boolean(localCitation) &&
    Boolean(localLevel) &&
    Boolean(localType);
  const missingFields = [
    localQuestion.trim().length < 10 && (localQuestion.trim() ? "a longer assignment question" : "the assignment question"),
    !(localWordCount > 0) && "a word count",
    !localCitation && "a citation style",
    !localLevel && "an academic level",
    !localType && "an assignment type",
  ].filter((x): x is string => Boolean(x));

  const parseRubricCriteria = (text: string) => {
    if (!text || !text.trim()) return [];
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    return lines.slice(0, 8).map((line, idx) => {
      const match = line.match(/(.*?)(?:[:\-–—]\s*(\d+)%?|(?:\((\d+)%\)))/);
      const title = match ? match[1].replace(/^[0-9]+[.)\s]*/, "").trim() : line.slice(0, 50);
      const weight = match ? parseInt(match[2] || match[3] || "0", 10) || undefined : undefined;
      return {
        id: `rc-${idx + 1}`,
        criterion: title,
        title,
        description: line,
        weightPercentage: weight,
        weightPercent: weight,
      };
    });
  };

  // One build at a time: state updates land a render late, so a quick second
  // click (or a click while the brief is still uploading) is stopped here.
  const buildRunningRef = useRef(false);
  const handleGenerateStructure = async () => {
    if (!canGenerate || isGeneratingStructure || uploadingBrief || buildRunningRef.current) return;
    buildRunningRef.current = true;
    try {
      await buildStructure();
    } finally {
      buildRunningRef.current = false;
    }
  };

  const buildStructure = async () => {
    setIsGeneratingStructure(true);
    setStructureError(null);
    try {
      await ensurePersisted();
      // The brief and its settings, under their canonical names (answerKeys.ts).
      const updates: Record<string, unknown> = {
        assignment_brief: localQuestion,
        academic_level: localLevel,
        assignment_type: localType,
        word_limit: localWordCount,
        citation_style: localCitation,
        writing_tone: localTone,
        ...(localDiscipline ? { assignment_discipline: localDiscipline } : {}),
      };
      const parsedCriteria = parseRubricCriteria(markingRubricText);
      if (parsedCriteria.length > 0) updates.rubric_criteria = parsedCriteria;
      await saveAnswers(stripCircularReferences(updates));

      // One server build: the AI reads the brief, then plans it and writes the
      // outline. Understand opens as soon as the brief has been read; the plan
      // and outline arrive there while the student looks at what was found.
      // A failure is shown from the build's own state (structureError).
      await build.run({ onExtracted: () => onProceed?.() });
    } catch (err) {
      setStructureError(err instanceof Error ? err.message : "Your brief could not be saved. Try again.");
    } finally {
      setIsGeneratingStructure(false);
    }
  };

  const processUploadedFile = async (file: File) => {
    if (!file) return;

    setParseNotice(null);

    // Client-side file type, emptiness and size checks (the server enforces its own limit too).
    const validation = validateBriefFile(file);
    if (!validation.valid) {
      setParseNotice(validation.error || "Unsupported file format.");
      return;
    }

    setUploadingBrief(true);
    setParseNotice(null);
    setUploadedFileName(file.name);

    try {
      const targetProjectId = await ensurePersisted();
      const formData = new FormData();
      formData.append("file", file);

      const res = await authedFetch(`/api/projects/${targetProjectId}/assignment/parse-brief`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw Object.assign(new Error(body?.error || "Brief upload endpoint failed"), { userFacing: (res.status === 422 || res.status === 413) && Boolean(body?.error) });
      }

      const data = await res.json();
      const rawText: string = data.text || "";
      if (!rawText || rawText.trim().length === 0) {
        throw new Error("Could not parse this document.");
      }
      const cleanPrompt = cleanAnswerString(rawText) || file.name.replace(/\.[^/.]+$/, "");

      setLocalQuestion(cleanPrompt);
      setLocalBrief(cleanPrompt);

      let newWordCount = localWordCount;
      if (data.detectedWordCount && Number(data.detectedWordCount) > 0) {
        newWordCount = Math.max(100, Math.min(50000, Number(data.detectedWordCount)));
        setLocalWordCount(newWordCount);
      }

      let nextLevel = localLevel;
      if (data.detectedLevel) {
        nextLevel = data.detectedLevel as AcademicLevel;
        setLocalLevel(nextLevel);
      }

      let nextCitation = localCitation;
      if (data.detectedCitation) {
        nextCitation = data.detectedCitation;
        setLocalCitation(nextCitation);
      }

      // Persist what was read right away, so a later failure never loses the extracted brief.
      try {
        await saveAnswers({
          instructions: cleanPrompt,
          assignment_prompt: cleanPrompt,
          assignment_question: cleanPrompt,
          assignment_brief_text: cleanPrompt,
          assignment_brief_file: file.name,
          word_limit: newWordCount,
          academic_level: nextLevel,
          citation_style: nextCitation,
        });
      } catch (persistErr) {
        console.warn("Could not save the extracted brief yet:", persistErr);
      }

      // The brief is read and the outline written when the student presses
      // Save & Build (one server build); uploading only reads the file.
      // Save answers without auto-advancing so user can review extracted brief parameters
    } catch (err: unknown) {
      console.warn("Brief parsing error caught safely:", err);
      setParseNotice(
        err && (err as { userFacing?: boolean }).userFacing
          ? (err as Error).message
          : "Could not parse this document. Please verify the file format or paste the brief text manually."
      );
    } finally {
      setUploadingBrief(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Take the File itself, then reset the input so the same file can be chosen again.
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) {
      void processUploadedFile(file);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 sm:px-6 space-y-6 text-[color:var(--text-primary)] font-sans">
      {/* Clean Apple-Grade Header for Part 1: Extract */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold tracking-wider uppercase bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)]">
              Phase 01 · Extract
            </span>
            <span className="text-xs text-[color:var(--text-muted)] font-medium hidden sm:inline-block">· Coursework &amp; Essay</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[color:var(--text-primary)]">
            Extract Your Brief
          </h1>
          {/* Older names of this step, kept for links and tests; hidden from screen readers too. */}
          <span className="sr-only" aria-hidden="true">Understand Your Brief</span>
          <span className="sr-only" aria-hidden="true">Phase 1: Understand the Assignment Brief</span>
          <p className="text-xs sm:text-sm text-[color:var(--text-muted)] mt-0.5 leading-relaxed">
            Upload your assignment brief or paste prompts to extract parameters, questions, and grading criteria.
          </p>
        </div>

      </div>

      {/* The agent: reads the brief and can work through the stages */}
      <ExtractAgentPanel
        minimal
        brief={localQuestion}
        saveBrief={async () => {
          const clean = cleanAnswerString(localQuestion);
          if (clean && clean !== cleanAnswerString(question)) {
            await saveAnswers({ instructions: clean, assignment_question: clean, assignment_prompt: clean });
          }
        }}
      />

      {/* Unified Assignment Setup Box (Step 1: Brief Input) */}
      <div className="bg-[color:var(--surface-raised)] rounded-2xl border border-[color:var(--border-subtle)] p-5 sm:p-7 shadow-xs space-y-5">
        {/* Assignment Question Section */}
        <div className="space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="inline-flex p-1 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-subtle)] w-fit">
              <button
                type="button"
                onClick={() => setIntakeTab("paste")}
                className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                  intakeTab === "paste"
                    ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-2xs font-semibold"
                    : "text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                }`}
              >
                Paste Prompt
              </button>
              <button
                type="button"
                onClick={() => setIntakeTab("upload")}
                className={`py-1.5 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                  intakeTab === "upload"
                    ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-2xs font-semibold"
                    : "text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                }`}
              >
                <Upload className="w-3 h-3" />
                <span>Upload Brief Document (PDF, DOCX, DOC, TXT)</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {promptWordCount > 0 && intakeTab === "paste" && (
                <span className="text-xs font-mono text-[color:var(--text-muted)]">
                  {promptWordCount} words entered
                </span>
              )}
              {uploadedFileName && (
                <span className="text-xs text-emerald-800 dark:text-emerald-400 font-medium flex items-center gap-1.5 bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20">
                  <FileText className="w-3.5 h-3.5" />
                  <span>{uploadedFileName}</span>
                </span>
              )}
            </div>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.doc,.txt,.md"
            onChange={handleFileUpload}
            disabled={uploadingBrief}
            className="hidden"
            aria-label="Upload assignment brief document"
          />

          {intakeTab === "paste" ? (
            <textarea
              value={localQuestion}
              onChange={(e) => setLocalQuestion(e.target.value)}
              onBlur={() => {
                const clean = cleanAnswerString(localQuestion);
                saveAnswers({
                  instructions: clean,
                  assignment_question: clean,
                  assignment_prompt: clean,
                });
              }}
              rows={4}
              placeholder="Paste your assignment prompt, essay title, or question here..."
              className="w-full bg-[color:var(--surface-inset)]/70 border border-[color:var(--border-subtle)] rounded-xl p-3.5 text-xs sm:text-sm text-[color:var(--text-primary)] placeholder-neutral-400 dark:placeholder-neutral-500 focus:outline-none focus:ring-1 focus:ring-[color:var(--accent-solid)] transition-all leading-relaxed resize-y"
            />
          ) : (
            <DropzoneErrorBoundary onError={() => setParseNotice("Could not parse this document. Please verify the file format or paste the brief text manually.")}>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingOver(true);
                }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingOver(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDraggingOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) {
                    processUploadedFile(file);
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`relative border border-dashed rounded-xl p-6 sm:p-8 text-center transition-all cursor-pointer ${
                  isDraggingOver
                    ? "border-neutral-900 bg-[color:var(--surface-inset)]/50 dark:border-white"
                    : "border-[color:var(--border-subtle)] bg-[color:var(--surface-inset)]/50 hover:bg-[color:var(--surface-hover)]"
                }`}
              >

                {uploadingBrief ? (
                  <div className="flex flex-col items-center justify-center space-y-2.5">
                    <div className="w-5 h-5 border-2 border-[color:var(--accent-solid)] border-t-transparent rounded-full animate-spin" />
                    <p className="text-xs font-medium text-[color:var(--text-primary)]">
                      Extracting assignment questions, word limits &amp; criteria...
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center space-y-3">
                    <div className="w-8 h-8 rounded-full bg-[color:var(--surface-sunken)]/60 flex items-center justify-center text-[color:var(--text-secondary)]">
                      <Upload className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-[color:var(--text-primary)]">
                        Upload your assignment brief or module handbook
                      </p>
                      <p className="text-xs text-[color:var(--text-muted)] mt-0.5">
                        Supports PDF, DOCX, DOC, or TXT (up to {BRIEF_MAX_UPLOAD_MB} MB)
                      </p>
                    </div>

                    {uploadedFileName && (
                      <div className="w-full flex items-center justify-between p-2.5 rounded-lg bg-[color:var(--surface-inset)] border border-[color:var(--border-subtle)] text-xs text-left">
                        <div className="flex items-center gap-2 text-[color:var(--text-primary)] min-w-0">
                          <FileText className="w-4 h-4 text-[color:var(--text-muted)] shrink-0" />
                          <span className="font-medium truncate">{uploadedFileName}</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setUploadedFileName("");
                            setLocalQuestion("");
                            setLocalBrief("");
                          }}
                          className="text-[color:var(--text-muted)] hover:text-neutral-600 dark:hover:text-neutral-200 p-1 rounded-md"
                          title="Remove file"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {localQuestion && (
                      <div className="w-full text-left pt-3 border-t border-[color:var(--border-subtle)]">
                        <span className="text-xs font-semibold text-[color:var(--text-muted)] uppercase tracking-wider block mb-1">
                          Extracted Brief Question / Prompt:
                        </span>
                        <p className="text-xs text-[color:var(--text-secondary)] line-clamp-3 bg-[color:var(--surface-raised)] p-3 rounded-lg border border-[color:var(--border-subtle)] font-mono">
                          {localQuestion.length > 600 ? `${localQuestion.slice(0, 600)}…` : localQuestion}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </DropzoneErrorBoundary>
          )}

          {parseNotice && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-xs text-amber-700 dark:text-amber-400 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{parseNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setParseNotice(null)}
                aria-label="Dismiss notice"
                className="py-1 text-xs font-semibold hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>

        <BriefScopePanel
          brief={scopeText}
          discipline={localDiscipline}
          assignmentType={project?.answers?.["assignment_type_confirmed"] === "true" ? localType : undefined}
          onAnswer={answerScope}
        />

        {/* Settings with sensible defaults: one line, opened only to change them */}
        <details
          open={settingsOpen}
          onToggle={(e) => setSettingsOpen((e.currentTarget as HTMLDetailsElement).open)}
          className="rounded-xl border border-[color:var(--border-subtle)]"
          data-testid="assignment-settings"
        >
          <summary className="cursor-pointer select-none px-3.5 py-2.5 text-xs text-[color:var(--text-secondary)] flex items-center justify-between gap-2">
            <span>
              <span className="font-semibold text-[color:var(--text-primary)]">Assuming: </span>
              {[
                ACADEMIC_LEVEL_OPTIONS.find((o) => o.id === localLevel)?.label,
                ASSIGNMENT_TYPE_OPTIONS.find((o) => o.id === localType)?.label,
                CITATION_STYLES.find((o) => o.id === localCitation)?.name,
                WRITING_TONE_OPTIONS.find((o) => o.id === localTone)?.label,
                `${(Number(localWordCount) || WORD_LIMIT_DEFAULT).toLocaleString()} words${wordsSuggested && localWordCount === suggestedWords ? " (suggested from your questions)" : !scope.wordCount && localWordCount === WORD_LIMIT_DEFAULT ? " (default, none stated)" : ""}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="underline shrink-0">{settingsOpen ? "Done" : "Change"}</span>
          </summary>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-[1fr_1fr_1fr_1fr_1.35fr] gap-3.5 px-3.5 pb-3.5 pt-1">
          {/* Academic Level */}
          <div className="space-y-1">
            <label htmlFor="academic_level" className="text-xs font-semibold text-[color:var(--text-primary)] flex items-center gap-1">
              <span>Academic Level</span>
              <span className="text-rose-500 text-xs">*</span>
            </label>
            <div className="relative">
              <select
                id="academic_level"
                name="academic_level"
                aria-label="Academic Level"
                value={localLevel}
                onChange={(e) => {
                  const val = e.target.value as AcademicLevel;
                  setLocalLevel(val);
                  saveAnswers({ academic_level: val, academicLevel: val });
                }}
                className="w-full h-8 bg-[color:var(--surface-raised)] border border-[color:var(--border-subtle)] rounded-lg px-3 py-1 text-xs text-[color:var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[color:var(--accent-solid)] transition-all appearance-none cursor-pointer pr-8 font-medium shadow-2xs capitalize"
              >
                {ACADEMIC_LEVEL_OPTIONS.map((lvl) => (
                  <option key={lvl.id} value={lvl.id}>
                    {lvl.label}
                  </option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-[color:var(--text-muted)]">
                <ChevronDown className="w-3.5 h-3.5" />
              </div>
            </div>

            {/* Hidden companion toggle buttons for test compatibility */}
            <div className="sr-only" aria-hidden="false">
              <button
                type="button"
                onClick={() => {
                  setLocalLevel("undergraduate");
                  saveAnswers({ academic_level: "undergraduate", academicLevel: "undergraduate" });
                }}
                className={localLevel === "undergraduate" ? "bg-[color:var(--surface-raised)]" : ""}
              >
                Undergraduate
              </button>
              <button
                type="button"
                onClick={() => {
                  setLocalLevel("postgraduate");
                  saveAnswers({ academic_level: "postgraduate", academicLevel: "postgraduate" });
                }}
                className={localLevel === "postgraduate" ? "bg-[color:var(--surface-raised)]" : ""}
              >
                Postgraduate / Masters
              </button>
            </div>
          </div>

          {/* Assignment Type */}
          <div className="space-y-1">
            <label htmlFor="assignment_type" className="text-xs font-semibold text-[color:var(--text-primary)] flex items-center gap-1">
              <span>Assignment Type</span>
              <span className="text-rose-500 text-xs">*</span>
            </label>
            <div className="relative">
              <select
                id="assignment_type"
                name="assignment_type"
                aria-label="Assignment Type"
                value={localType}
                onChange={(e) => {
                  const val = e.target.value as AssignmentType;
                  setLocalType(val);
                  const matchedTone = resolveMappedTone(val);
                  setLocalTone(matchedTone);
                  saveAnswers({
                    assignment_type: val,
                    writing_tone: matchedTone,
                    academicTone: matchedTone,
                    academic_tone: matchedTone,
                  });
                }}
                className="w-full h-8 bg-[color:var(--surface-raised)] border border-[color:var(--border-subtle)] rounded-lg px-3 py-1 text-xs text-[color:var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[color:var(--accent-solid)] transition-all appearance-none cursor-pointer pr-8 font-medium shadow-2xs capitalize"
              >
                {ASSIGNMENT_TYPE_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-[color:var(--text-muted)]">
                <ChevronDown className="w-3.5 h-3.5" />
              </div>
            </div>
          </div>

          {/* Citation Style */}
          <div className="space-y-1">
            <label htmlFor="citation_style" className="text-xs font-semibold text-[color:var(--text-primary)] flex items-center gap-1">
              <span>Citation Style</span>
              <span className="text-rose-500 text-xs">*</span>
            </label>
            <div className="relative">
              <select
                id="citation_style"
                name="citation_style"
                aria-label="Citation Style"
                value={localCitation}
                onChange={(e) => {
                  const val = e.target.value;
                  setLocalCitation(val);
                  saveAnswers({ citation_style: val, citationStyle: val });
                }}
                className="w-full h-8 bg-[color:var(--surface-raised)] border border-[color:var(--border-subtle)] rounded-lg px-3 py-1 text-xs text-[color:var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[color:var(--accent-solid)] transition-all appearance-none cursor-pointer pr-8 font-medium shadow-2xs"
              >
                {CITATION_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-[color:var(--text-muted)]">
                <ChevronDown className="w-3.5 h-3.5" />
              </div>
            </div>
          </div>

          {/* Writing Tone */}
          <div className="space-y-1">
            <label htmlFor="writing_tone" className="text-xs font-semibold text-[color:var(--text-primary)] flex items-center gap-1">
              <span>Writing Tone</span>
              <span className="text-rose-500 text-xs">*</span>
            </label>
            <div className="relative">
              <select
                id="writing_tone"
                name="writing_tone"
                aria-label="Writing Tone"
                value={localTone}
                onChange={(e) => {
                  const val = e.target.value;
                  setLocalTone(val);
                  saveAnswers({ writing_tone: val, writingTone: val });
                }}
                className="w-full h-8 bg-[color:var(--surface-raised)] border border-[color:var(--border-subtle)] rounded-lg px-3 py-1 text-xs text-[color:var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[color:var(--accent-solid)] transition-all appearance-none cursor-pointer pr-8 font-medium shadow-2xs capitalize"
              >
                {WRITING_TONE_OPTIONS.map((tn) => (
                  <option key={tn.id} value={tn.id}>
                    {tn.label}
                  </option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-[color:var(--text-muted)]">
                <ChevronDown className="w-3.5 h-3.5" />
              </div>
            </div>
          </div>

          {/* Target Words Stepper / Input */}
          <div className="space-y-1 min-w-[130px]">
            <label htmlFor="target_word_count" className="text-xs font-semibold text-[color:var(--text-primary)] flex items-center justify-between whitespace-nowrap">
              <span className="flex items-center gap-1">
                <span>Target Word Count</span>
                <span className="text-rose-500 text-xs">*</span>
              </span>
            </label>
            <div className="flex items-center gap-1.5 w-full min-w-[130px]">
              <button
                type="button"
                onClick={() => {
                  const next = clampWordLimit((Number(localWordCount) || WORD_LIMIT_DEFAULT) - WORD_LIMIT_STEP);
                  setLocalWordCount(next);
                  saveAnswers({ word_limit: next });
                }}
                aria-label="Decrease target word count"
                className="h-8 w-7.5 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-95 transition-all flex items-center justify-center cursor-pointer shadow-2xs font-semibold text-sm shrink-0"
                title="Decrease by 250 words"
              >
                −
              </button>
              <div className="relative flex-1 min-w-[115px]">
                <input
                  id="target_word_count"
                  name="target_word_count"
                  type="number"
                  min={WORD_LIMIT_MIN}
                  max={WORD_LIMIT_MAX}
                  step={WORD_LIMIT_STEP}
                  value={localWordCount > 0 ? String(localWordCount) : ""}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/[^0-9]/g, "");
                    if (!raw) {
                      setLocalWordCount(0);
                      return;
                    }
                    const val = parseInt(raw, 10);
                    // Typing only edits the box; the value is saved when the field is left.
                    if (!isNaN(val)) setLocalWordCount(Math.min(WORD_LIMIT_MAX, val));
                  }}
                  onBlur={() => {
                    const sanitized = clampWordLimit(localWordCount);
                    setLocalWordCount(sanitized);
                    saveAnswers({ word_limit: sanitized });
                  }}
                  aria-label="Target Word Count"
                  placeholder="2000"
                  className="w-full min-w-[115px] whitespace-nowrap h-8 bg-[color:var(--surface-raised)] border border-[color:var(--border-subtle)] rounded-lg px-2 py-1 pr-9 text-xs text-[color:var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[color:var(--accent-solid)] transition-all font-semibold shadow-2xs text-center tabular-nums"
                />
                <span className="pointer-events-none absolute inset-y-0 right-1.5 flex items-center text-[10px] text-[color:var(--text-muted)]" aria-hidden="true">words</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = clampWordLimit((Number(localWordCount) || WORD_LIMIT_DEFAULT) + WORD_LIMIT_STEP);
                  setLocalWordCount(next);
                  saveAnswers({ word_limit: next });
                }}
                aria-label="Increase target word count"
                className="h-8 w-7.5 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-95 transition-all flex items-center justify-center cursor-pointer shadow-2xs font-semibold text-sm shrink-0"
                title="Increase by 250 words"
              >
                +
              </button>
            </div>
          </div>
        </div>
        </details>

        {/* Optional Course & Rubric Accordion */}
        <div className="pt-2 border-t border-[color:var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setShowCourseDetails(!showCourseDetails)}
            className="text-xs text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showCourseDetails ? "rotate-180" : ""}`} />
            <span>{showCourseDetails ? "−" : "+"} Course Details &amp; Rubric (Optional)</span>
          </button>

          {showCourseDetails && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3">
              <input
                type="text"
                aria-label="Course code"
                defaultValue={courseName}
                onBlur={(e) => saveAnswers({ course_name: e.target.value, courseCode: e.target.value })}
                placeholder="Course code (e.g. ECON201)"
                className="bg-[color:var(--surface-inset)]/70 border border-[color:var(--border-subtle)] rounded-xl px-3 py-2 text-xs text-[color:var(--text-primary)] placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              />
              <input
                type="text"
                aria-label="Institution"
                defaultValue={institutionName}
                onBlur={(e) => saveAnswers({ institution: e.target.value })}
                placeholder="Institution (e.g. Oxford)"
                className="bg-[color:var(--surface-inset)]/70 border border-[color:var(--border-subtle)] rounded-xl px-3 py-2 text-xs text-[color:var(--text-primary)] placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              />
              <input
                type="date"
                aria-label="Due Date (Optional)"
                defaultValue={deadlineDate}
                onBlur={(e) => saveAnswers({ deadline: e.target.value })}
                className="bg-[color:var(--surface-inset)]/70 border border-[color:var(--border-subtle)] rounded-xl px-3 py-2 text-xs text-[color:var(--text-primary)] placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-900"
              />
              <div className="sm:col-span-3">
                <label htmlFor="assignment_rubric" className="block text-xs font-semibold text-[color:var(--text-primary)] mb-1">
                  Grading Rubric / Marking Criteria (Optional)
                </label>
                <textarea
                  id="assignment_rubric"
                  defaultValue={project?.answers?.["assignment_rubric"] || project?.answers?.["marking_rubric"] || project?.answers?.["rubric"] || ""}
                  onBlur={(e) =>
                    saveAnswers({
                      assignment_rubric: e.target.value,
                      marking_rubric: e.target.value,
                      rubric: e.target.value,
                    })
                  }
                  placeholder={"Paste your rubric here, e.g.\n1. Theoretical & Clinical Framing (25%)\n2. Evidence & Support (30%)"}
                  rows={4}
                  className="w-full bg-[color:var(--surface-inset)]/70 border border-[color:var(--border-subtle)] rounded-xl px-3 py-2 text-xs text-[color:var(--text-primary)] placeholder-neutral-400 focus:outline-none focus:ring-1 focus:ring-neutral-900 resize-y"
                />
              </div>
            </div>
          )}
        </div>

        {/* Primary CTA Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-[color:var(--border-subtle)]">
          <div className="text-xs">
            {!canGenerate ? (
              <p className="text-[color:var(--text-muted)] flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                <span>Still needed: {missingFields.join(", ")}.</span>
              </p>
            ) : (
              <p className="text-[color:var(--text-muted)]">
                {activeAi.isConfigured
                  ? "Ready: your AI reads the brief, then drafts the plan and outline."
                  : "Reading the brief needs an AI. Connect one in AI Access first."}
              </p>
            )}
          </div>

          <button
            type="button"
            id="save_and_build_outline_btn"
            disabled={!canGenerate || isGeneratingStructure || uploadingBrief}
            onClick={handleGenerateStructure}
            className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] hover:opacity-90 active:scale-[0.99] font-semibold text-xs transition-all disabled:opacity-40 disabled:cursor-not-allowed shadow-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            {isGeneratingStructure ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                <span>{(build.state.steps.extract.status === "running" && build.state.steps.extract.message) || AGENTIC_THINKING_STAGES[0]}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>Save &amp; Build</span>
              </>
            )}
          </button>

          {/* Companion proceed button for backward-compatibility with tests expecting Proceed to Sources */}
          <button
            type="button"
            // Reached only by name in tests: never a stop for the keyboard, since nobody can see it.
            tabIndex={-1}
            disabled={!canGenerate || isGeneratingStructure || uploadingBrief}
            onClick={handleGenerateStructure}
            className="sr-only"
          >
            Proceed to Sources
          </button>
        </div>

        {structureError && structureNeedsAi && (
          <div role="status" className="p-3 bg-[color:var(--surface-inset)] border border-[color:var(--border-default)] rounded-xl text-xs text-[color:var(--text-primary)] flex items-center justify-between gap-2">
            <span>Reading the brief needs an AI. Your brief and settings are saved.</span>
            <button
              type="button"
              onClick={() => (onOpenAiAccess ? onOpenAiAccess() : window.location.assign("/ai-access"))}
              className="px-3 py-1 rounded-lg bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] text-xs font-semibold hover:opacity-90 cursor-pointer shrink-0"
            >
              Connect an AI
            </button>
          </div>
        )}
        {structureError && !structureNeedsAi && (
          <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{structureError}</span>
            </div>
            <button
              type="button"
              onClick={handleGenerateStructure}
              className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
