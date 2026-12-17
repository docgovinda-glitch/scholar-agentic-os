import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChevronDown, Copy, Download, Loader2, Search, Sparkles, Trash2 } from "lucide-react";
import { SharedFileDropzone, reportParsedFiles } from "../../components/shared/SharedFileDropzone.tsx";
import { showAppToast } from "../../components/ui/FeedbackSystem.tsx";
import {
  extractSetup,
  findSources,
  findSourcesPreview,
  generateObjectives,
  generateQuestions,
  type FindSourcesResponse,
} from "../api/researchToolsApi.ts";
import { useDeskSession } from "../useDeskSession.ts";
import { takeResearchHandoff, saveResearchHandoff } from "../researchTools/handoff.ts";
import {
  createResearchProject,
  loadResearchProjectState,
  saveResearchProjectState,
} from "../researchTools/researchProjectStore.ts";
import { sendToWritingWorkspace } from "../researchTools/sendToWorkspace.ts";
import { copyText, VerifiedSourceCard } from "../researchTools/VerifiedSourceCard.tsx";
import { formatSourceList, sourcesToBibtex, sourcesToRis } from "../researchTools/sourceFormat.ts";
import { aiAccessLink } from "../ai/aiAccessLink.ts";
import type { AskCitationStyleId } from "../scholarCitationEngine.ts";
import type { RecencyFilter, VerifiedSource } from "../../domain/research/verifiedSource.ts";

/**
 * Sources Finder — a 2-step workspace. Step 1 sets the research framing
 * (title required; objectives/RQs optional, AI-assisted or auto-filled from a
 * dropped proposal). Step 2 is the verified reading list: every record comes
 * from the strengthened authentic source engine (multi-provider retrieval,
 * deduped, retraction-filtered, authority-ranked), with live citation-style
 * switching and cross-workspace handoffs.
 */

type SourceWithSummary = VerifiedSource & { summary: string };

const STYLE_OPTIONS: Array<{ id: AskCitationStyleId; label: string }> = [
  { id: "apa", label: "APA" },
  { id: "mla", label: "MLA" },
  { id: "chicago", label: "Chicago" },
  { id: "chicago-notes", label: "Chicago Notes" },
  { id: "harvard", label: "Harvard" },
  { id: "ieee", label: "IEEE" },
  { id: "vancouver", label: "Vancouver" },
];

/** Session persistence: navigating away and back keeps the reading list (until "New search"). */
const SESSION_KEY = "sources-finder-session";
const MAX_SOURCES = 60;

interface SourcesFinderSession {
  step: 1 | 2;
  title: string;
  objectives: string[];
  questions: string[];
  style: AskCitationStyleId;
  recency: RecencyFilter;
  sources: SourceWithSummary[];
  selected: string[];
}

function readSession(): SourcesFinderSession | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SourcesFinderSession;
    if (!parsed || typeof parsed.title !== "string" || !Array.isArray(parsed.sources)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSession(session: SourcesFinderSession): void {
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // sessionStorage can be unavailable (private mode); persistence is best-effort.
  }
}

function downloadFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function EditableList({
  items,
  onChange,
  placeholder,
  addLabel,
  aiLabel,
  onGenerateAi,
  aiBusy,
  aiDisabled,
  aiDisabledTitle,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
  addLabel: string;
  aiLabel: string;
  onGenerateAi?: () => void;
  aiBusy?: boolean;
  aiDisabled?: boolean;
  aiDisabledTitle?: string;
}) {
  return (
    <div className="mt-2 flex flex-col gap-2">
      {items.map((item, i) => (
        <div key={i} className="flex items-start gap-2">
          <textarea
            value={item}
            onChange={(e) => {
              const next = [...items];
              next[i] = e.target.value;
              onChange(next);
            }}
            rows={2}
            placeholder={placeholder}
            className="w-full resize-y rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-2 focus:outline-offset-1 focus:outline-[color:var(--research)] dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100 dark:placeholder:text-neutral-500"
          />
          <button
            type="button"
            onClick={() => onChange(items.filter((_, idx) => idx !== i))}
            aria-label="Remove item"
            className="mt-1 inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-red-500 dark:hover:bg-white/10"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onChange([...items, ""])}
          className="cursor-pointer rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
        >
          + {addLabel}
        </button>
        {onGenerateAi && (
          <button
            type="button"
            onClick={onGenerateAi}
            disabled={aiBusy || aiDisabled}
            title={aiDisabled ? aiDisabledTitle : undefined}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[color:var(--research)]/40 px-3 py-1.5 text-xs font-medium text-[color:var(--research)] transition-colors hover:bg-[color:var(--research)]/10 disabled:opacity-50"
          >
            {aiBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
            {aiLabel}
          </button>
        )}
      </div>
    </div>
  );
}

export default function SourcesFinderWorkspace() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const session = useDeskSession();
  const isGuestPreview = session.status === "signed-out";
  const [step, setStep] = useState<1 | 2>(1);
  const [title, setTitle] = useState("");
  const [objectives, setObjectives] = useState<string[]>([]);
  const [questions, setQuestions] = useState<string[]>([]);
  const [style, setStyle] = useState<AskCitationStyleId>("apa");
  const [recency, setRecency] = useState<RecencyFilter>("any");
  const [objectivesBusy, setObjectivesBusy] = useState(false);
  const [questionsBusy, setQuestionsBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FindSourcesResponse | null>(null);
  const [sources, setSources] = useState<SourceWithSummary[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filterTag, setFilterTag] = useState<string>("all");
  const [peerReviewedOnly, setPeerReviewedOnly] = useState(false);
  const [openAccessOnly, setOpenAccessOnly] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  /** True when the last "Load more" fetch returned nothing new (or the 60-source cap was reached). */
  const [exhausted, setExhausted] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  /** The research-tool project this session saves into (created on the first search). */
  const projectIdRef = useRef<string | null>(null);

  useEffect(() => {
    document.title = "Sources Finder | Ask Scholar";
  }, []);

  /** Saves the whole workspace state onto the project, so the sidebar entry restores it. */
  const persistState = useCallback(
    (nextSources: SourceWithSummary[], nextSelected: Set<string>) => {
      const projectId = projectIdRef.current;
      if (!projectId) return;
      saveResearchProjectState(projectId, title.trim(), {
        title: title.trim(),
        objectives: objectives.map((o) => o.trim()).filter(Boolean),
        questions: questions.map((q) => q.trim()).filter(Boolean),
        recency,
        citationStyle: style,
        sources: nextSources,
        selectedIds: [...nextSelected],
        filterTag,
        peerReviewedOnly,
        openAccessOnly,
      });
    },
    [title, objectives, questions, recency, style, filterTag, peerReviewedOnly, openAccessOnly],
  );

  /** Restores a saved Sources Finder project (sidebar re-entry), then any pending hand-off. */
  useEffect(() => {
    const projectId = searchParams.get("project");
    if (projectId) {
      const saved = loadResearchProjectState(projectId);
      if (saved) {
        projectIdRef.current = projectId;
        const state = (saved.state ?? {}) as Record<string, unknown>;
        setTitle(typeof state.title === "string" && state.title ? state.title : saved.title);
        setObjectives(Array.isArray(state.objectives) ? (state.objectives as string[]) : []);
        setQuestions(Array.isArray(state.questions) ? (state.questions as string[]) : []);
        if (typeof state.recency === "string") setRecency(state.recency as RecencyFilter);
        if (typeof state.citationStyle === "string") setStyle(state.citationStyle as AskCitationStyleId);
        const savedSources = Array.isArray(state.sources) ? (state.sources as SourceWithSummary[]) : [];
        if (savedSources.length > 0) {
          setSources(savedSources);
          setSelected(new Set(Array.isArray(state.selectedIds) ? (state.selectedIds as string[]) : []));
          if (typeof state.filterTag === "string") setFilterTag(state.filterTag);
          setPeerReviewedOnly(state.peerReviewedOnly === true);
          setOpenAccessOnly(state.openAccessOnly === true);
          setStep(2);
        }
        return;
      }
    }
    // A corpus sent back from the Literature & Gap Mapper lands straight on the reading list.
    const handoff = takeResearchHandoff();
    if (handoff?.kind === "corpus-to-sources-finder") {
      if (handoff.title) setTitle(handoff.title);
      setObjectives((handoff.objectives ?? []).filter(Boolean));
      setQuestions((handoff.questions ?? []).filter(Boolean));
      setSources(handoff.sources as SourceWithSummary[]);
      setSelected(new Set());
      setStep(2);
      return;
    }
    // No project, no hand-off: restore this tab's previous session (reading list included).
    const session = readSession();
    if (session && (session.sources.length > 0 || session.step === 2)) {
      setTitle(session.title);
      setObjectives(Array.isArray(session.objectives) ? session.objectives : []);
      setQuestions(Array.isArray(session.questions) ? session.questions : []);
      setStyle(session.style);
      setRecency(session.recency);
      setSources(session.sources);
      setSelected(new Set(session.selected));
      setStep(session.step);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Persists the session so returning to /sources-finder keeps the reading list. */
  useEffect(() => {
    writeSession({
      step,
      title,
      objectives: objectives.map((o) => o.trim()).filter(Boolean),
      questions: questions.map((q) => q.trim()).filter(Boolean),
      style,
      recency,
      sources,
      selected: [...selected],
    });
  }, [step, title, objectives, questions, style, recency, sources, selected]);

  const handleNewSearch = useCallback(() => {
    try {
      window.sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Best-effort.
    }
    projectIdRef.current = null;
    setStep(1);
    setTitle("");
    setObjectives([]);
    setQuestions([]);
    setSources([]);
    setSelected(new Set());
    setResult(null);
    setError(null);
    setExhausted(false);
  }, []);

  const visibleSources = sources.filter(
    (s) =>
      (filterTag === "all" || s.objectiveTag === filterTag) &&
      (!peerReviewedOnly || s.isPeerReviewed) &&
      (!openAccessOnly || s.isOpenAccess),
  );

  const tags = ["all", ...new Set(sources.map((s) => s.objectiveTag).filter((t): t is string => Boolean(t)))];

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      persistState(sources, next);
      return next;
    });
  }, [sources, persistState]);

  const selectedSources = sources.filter((s) => selected.has(s.id));

  const handleFindSources = useCallback(async () => {
    const trimmed = title.trim();
    if (!trimmed || searching) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    setError(null);
    try {
      // A fresh search owns a project only when signed in: create it once so the reading list is
      // listed in the sidebar and restored on re-entry.
      if (!isGuestPreview && !projectIdRef.current) {
        projectIdRef.current = createResearchProject("sources-finder", trimmed);
      }
      const searchFn = isGuestPreview ? findSourcesPreview : findSources;
      const response = await searchFn(
        {
          title: trimmed,
          objectives: objectives.map((o) => o.trim()).filter(Boolean),
          questions: questions.map((q) => q.trim()).filter(Boolean),
          recency,
          limit: isGuestPreview ? 5 : 24,
        },
        controller.signal,
      );
      setSources(response.sources);
      setSelected(new Set());
      setResult(response);
      setFilterTag("all");
      setStep(2);
      setExhausted(isGuestPreview || response.sources.length === 0);
      if (!isGuestPreview) persistState(response.sources, new Set());
      if (response.sources.length === 0 && response.message) setError(response.message);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not find sources. Please try again.");
    } finally {
      if (abortRef.current === controller) {
        setSearching(false);
        abortRef.current = null;
      }
    }
  }, [title, objectives, questions, recency, searching, persistState, isGuestPreview]);

  const handleLoadMore = useCallback(async () => {
    if (searching) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    try {
      const response = await findSources(
        {
          title: title.trim(),
          objectives: objectives.map((o) => o.trim()).filter(Boolean),
          questions: questions.map((q) => q.trim()).filter(Boolean),
          recency,
          limit: Math.min(60, sources.length + 12),
        },
        controller.signal,
      );
      const known = new Set(sources.map((s) => s.id));
      const merged = [...sources, ...response.sources.filter((s) => !known.has(s.id))];
      setSources(merged);
      setResult(response);
      setExhausted(merged.length === sources.length || merged.length >= MAX_SOURCES);
      persistState(merged, selected);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not load more sources.");
    } finally {
      setSearching(false);
    }
  }, [searching, title, objectives, questions, recency, sources.length, selected, persistState]);

  const handleAiObjectives = useCallback(async () => {
    if (!title.trim() || objectivesBusy) return;
    setObjectivesBusy(true);
    try {
      const response = await generateObjectives(title.trim());
      setObjectives(response.objectives);
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : "Could not generate objectives.", "warning");
    } finally {
      setObjectivesBusy(false);
    }
  }, [title, objectivesBusy]);

  const handleAiQuestions = useCallback(async () => {
    if (!title.trim() || questionsBusy) return;
    setQuestionsBusy(true);
    try {
      const response = await generateQuestions(
        title.trim(),
        objectives.map((o) => o.trim()).filter(Boolean),
      );
      setQuestions(response.questions);
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : "Could not generate research questions.", "warning");
    } finally {
      setQuestionsBusy(false);
    }
  }, [title, objectives, questionsBusy]);

  const exportTargets = selectedSources.length > 0 ? selectedSources : visibleSources;

  const handleMapGaps = useCallback(() => {
    if (exportTargets.length === 0) return;
    saveResearchHandoff({
      kind: "sources-to-gap-mapper",
      title: title.trim(),
      objectives: objectives.map((o) => o.trim()).filter(Boolean),
      questions: questions.map((q) => q.trim()).filter(Boolean),
      sources: exportTargets,
      // The setup and the search are done: the mapper opens at its screening
      // stage with these sources already in the corpus, never at step 1.
      targetStage: 2,
      sourceProjectId: projectIdRef.current ?? undefined,
    });
    navigate("/literature-gap-mapper");
  }, [exportTargets, title, objectives, questions, navigate]);

  const handleUseInDraft = useCallback(async () => {
    if (exportTargets.length === 0) return;
    showAppToast("Creating a draft workspace with your selected sources…", "info", 2500);
    try {
      await sendToWritingWorkspace({
        target: "draft",
        title: title.trim(),
        question: questions[0]?.trim() || title.trim(),
        sources: exportTargets,
        citationStyle: style.toUpperCase(),
        navigate,
      });
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : "Could not open a draft workspace.", "error");
    }
  }, [exportTargets, title, questions, style, navigate]);

  const header = (
    <header className="sticky top-0 z-10 border-0 bg-[color:var(--surface-canvas)]/90 backdrop-blur">
      <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-3">
        <button
          type="button"
          onClick={() => (step === 2 ? setStep(1) : navigate(isGuestPreview ? "/" : "/projects"))}
          aria-label={step === 2 ? "Edit setup" : isGuestPreview ? "Back to home" : "Back to projects"}
          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white sm:min-h-9 sm:min-w-9"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">{step === 2 ? "Edit setup" : isGuestPreview ? "Home" : "Back to projects"}</span>
        </button>
        <div className="min-w-0 flex-1 text-center">
          <h1 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Sources Finder</h1>
          <p className="hidden text-[11px] text-neutral-500 dark:text-neutral-400 sm:block">
            {isGuestPreview
              ? "Free preview · Top 5 verified scholarly sources"
              : step === 1
                ? "Objective-aligned verified reading list"
                : title.trim()}
          </p>
        </div>
        {isGuestPreview ? (
          <button
            type="button"
            onClick={() => navigate("/signup?redirect=%2Fsources-finder")}
            className="inline-flex cursor-pointer items-center rounded-full bg-[color:var(--accent-solid)] px-3 py-1.5 text-[11px] font-semibold text-[color:var(--text-inverse)] transition-opacity hover:opacity-90"
          >
            Sign up free
          </button>
        ) : (
          <button
            type="button"
            data-compact="true"
            onClick={() => navigate(aiAccessLink({ from: "/sources-finder" }))}
            className="inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-[11px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            AI Access
          </button>
        )}
      </div>
    </header>
  );

  return (
    <div className="min-h-screen bg-[color:var(--surface-canvas)]">
      {header}
      <main className="mx-auto max-w-4xl px-4 pb-16 pt-6">
        {step === 1 ? (
          <section aria-label="Research setup" className="flex flex-col gap-4">
            {isGuestPreview ? (
              <div
                data-testid="sources-finder-preview-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-0 bg-[color:var(--surface-raised)] px-4 py-3.5 shadow-[var(--shadow-sm)]"
              >
                <p className="text-xs text-[color:var(--text-secondary)]">
                  <span className="font-semibold text-[color:var(--text-primary)]">Free preview:</span> Search live academic indexes for your top 5 verified sources without an account. Sign up free to upload proposals, generate objectives with AI, and export BibTeX/RIS.
                </p>
                <button
                  type="button"
                  onClick={() => navigate("/signin?redirect=%2Fsources-finder")}
                  className="shrink-0 cursor-pointer rounded-full bg-[color:var(--surface-inset)] px-3 py-1.5 text-[11px] font-semibold text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]"
                >
                  Sign in
                </button>
              </div>
            ) : (
              <SharedFileDropzone
                label="Drop a proposal, outline, or draft to auto-fill"
                hint="PDF, DOCX, TXT or MD — or skip this and type below"
                accept={["pdf", "docx", "txt", "md"]}
                onFiles={async (files) => {
                  reportParsedFiles(files);
                  try {
                    const setup = await extractSetup(files[0].text);
                    if (setup.title) setTitle(setup.title);
                    if (setup.objectives.length > 0) setObjectives(setup.objectives);
                    if (setup.questions.length > 0) setQuestions(setup.questions);
                    showAppToast("Setup filled from your file. Review and edit before finding sources.", "success", 3500);
                  } catch (err) {
                    showAppToast(err instanceof Error ? err.message : "Could not read the file.", "warning");
                  }
                }}
              />
            )}

            <div className="rounded-2xl border-0 bg-[color:var(--surface-raised)] p-5 shadow-[var(--shadow-sm)]">
              <label htmlFor="sources-finder-title" className="text-xs font-semibold text-[color:var(--text-primary)]">
                Research title or topic <span className="text-red-500">*</span>
              </label>
              <input
                id="sources-finder-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleFindSources();
                  }
                }}
                placeholder="e.g. Transformer architectures for low-resource machine translation"
                className="mt-2 w-full rounded-xl border-0 bg-[color:var(--surface-inset)] px-3.5 py-2.5 text-sm text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--focus-ring)]"
              />

              <div className="mt-4">
                <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Research objectives (optional)</p>
                <EditableList
                  items={objectives}
                  onChange={setObjectives}
                  placeholder="e.g. Measure translation quality for languages with under 1M speakers"
                  addLabel="Add objective"
                  aiLabel="Auto-generate with AI"
                  onGenerateAi={isGuestPreview ? undefined : () => void handleAiObjectives()}
                  aiBusy={objectivesBusy}
                  aiDisabled={!title.trim()}
                  aiDisabledTitle="Enter a research title or topic first"
                />
              </div>

              <div className="mt-4">
                <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">Research questions (optional)</p>
                <EditableList
                  items={questions}
                  onChange={setQuestions}
                  placeholder="e.g. How do subword tokenization choices affect low-resource translation?"
                  addLabel="Add question"
                  aiLabel="Auto-generate with AI"
                  onGenerateAi={isGuestPreview ? undefined : () => void handleAiQuestions()}
                  aiBusy={questionsBusy}
                  aiDisabled={!title.trim()}
                  aiDisabledTitle="Enter a research title or topic first"
                />
              </div>

              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-3 text-xs text-[color:var(--text-secondary)]">
                  <label className="inline-flex items-center gap-2">
                    <span>Citation style</span>
                    <span className="relative inline-flex items-center">
                      <select
                        value={style}
                        onChange={(e) => setStyle(e.target.value as AskCitationStyleId)}
                        className="appearance-none cursor-pointer rounded-lg border-0 bg-[color:var(--surface-inset)] pl-2.5 pr-7 py-1.5 text-xs text-[color:var(--text-primary)]"
                      >
                        {STYLE_OPTIONS.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[color:var(--text-muted)]" aria-hidden="true" />
                    </span>
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <span>Published</span>
                    <span className="relative inline-flex items-center">
                      <select
                        value={recency}
                        onChange={(e) => setRecency(e.target.value as RecencyFilter)}
                        className="appearance-none cursor-pointer rounded-lg border-0 bg-[color:var(--surface-inset)] pl-2.5 pr-7 py-1.5 text-xs text-[color:var(--text-primary)]"
                      >
                        <option value="any">Any time</option>
                        <option value="last-5-years">Last 5 years</option>
                        <option value="last-10-years">Last 10 years</option>
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[color:var(--text-muted)]" aria-hidden="true" />
                    </span>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void handleFindSources()}
                  disabled={searching || !title.trim()}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[color:var(--accent-solid)] px-6 py-2.5 text-xs font-semibold text-[color:var(--text-inverse)] transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {searching ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>Finding sources…</span>
                    </>
                  ) : (
                    <>
                      <Search className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Find sources</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}
          </section>
        ) : (
          <section aria-label="Verified reading list" className="flex flex-col gap-4">
            <div className="rounded-2xl border border-neutral-200/90 bg-white p-4 dark:border-white/10 dark:bg-ink-750">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                  Verified reading list ({visibleSources.length})
                </h2>
                <div className="flex items-center gap-2">
                  <select
                    value={style}
                    onChange={(e) => setStyle(e.target.value as AskCitationStyleId)}
                    aria-label="Citation style"
                    className="cursor-pointer rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100"
                  >
                    {STYLE_OPTIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowSetup((v) => !v)}
                    className="cursor-pointer rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                  >
                    {showSetup ? "Hide setup" : "View setup"}
                  </button>
                  <button
                    type="button"
                    onClick={handleNewSearch}
                    className="cursor-pointer rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                  >
                    New search
                  </button>
                </div>
              </div>
              {showSetup && (
                <div className="mt-3 flex flex-col gap-1 border-t border-neutral-100 pt-3 text-xs text-neutral-600 dark:border-white/5 dark:text-neutral-300">
                  <p>
                    <span className="font-semibold">Title:</span> {title.trim()}
                  </p>
                  {objectives.filter(Boolean).length > 0 && (
                    <div>
                      <span className="font-semibold">Objectives:</span>
                      <ul className="ml-4 list-disc">
                        {objectives.filter(Boolean).map((o, i) => (
                          <li key={i}>{o}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {questions.filter(Boolean).length > 0 && (
                    <div>
                      <span className="font-semibold">Research questions:</span>
                      <ul className="ml-4 list-disc">
                        {questions.filter(Boolean).map((q, i) => (
                          <li key={i}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={filterTag}
                  onChange={(e) => setFilterTag(e.target.value)}
                  aria-label="Filter by objective or question"
                  className="cursor-pointer rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100"
                >
                  {tags.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag === "all" ? "All objectives & questions" : tag}
                    </option>
                  ))}
                </select>
                <label className="flex cursor-pointer items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                  <input type="checkbox" checked={peerReviewedOnly} onChange={(e) => setPeerReviewedOnly(e.target.checked)} className="h-3.5 w-3.5 cursor-pointer accent-[color:var(--research)]" />
                  Peer-reviewed
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                  <input type="checkbox" checked={openAccessOnly} onChange={(e) => setOpenAccessOnly(e.target.checked)} className="h-3.5 w-3.5 cursor-pointer accent-[color:var(--research)]" />
                  Open access
                </label>
                {(exhausted || sources.length >= MAX_SOURCES) && !searching ? (
                  <span className="ml-auto text-[11px] text-neutral-400 dark:text-neutral-500">All available results loaded</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleLoadMore()}
                    disabled={searching}
                    className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 font-medium text-neutral-600 transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                  >
                    {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                    Load more sources
                  </button>
                )}
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}

            {result && result.providers && (
              <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
                Searched {result.providers.filter((p) => p.count > 0).map((p) => p.provider).join(", ")} · every record verified against scholarly indexes
              </p>
            )}

            <ol className="flex flex-col gap-3">
              {visibleSources.map((source) => (
                <VerifiedSourceCard key={source.id} source={source} style={style} selected={selected.has(source.id)} onToggleSelect={toggleSelect} />
              ))}
            </ol>

            {visibleSources.length === 0 && !searching && (
              <div className="rounded-2xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500 dark:border-white/10 dark:bg-ink-750 dark:text-neutral-400">
                No sources match these filters. Loosen them, or edit the setup and search again.
              </div>
            )}

            {isGuestPreview && sources.length > 0 && (
              <div
                data-testid="sources-finder-preview-upsell"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-0 bg-[color:var(--surface-raised)] p-4 shadow-[var(--shadow-sm)]"
              >
                <p className="text-xs text-[color:var(--text-secondary)]">
                  Showing <span className="font-semibold text-[color:var(--text-primary)]">top {sources.length}</span>
                  {result?.totalMatched && result.totalMatched > sources.length
                    ? ` of ${result.totalMatched} matched scholarly sources`
                    : " verified sources"}
                  . Sign up free to unlock up to 60 sources, BibTeX/RIS exports, Knowledge Vault saving, and Literature &amp; Gap Mapping.
                </p>
                <button
                  type="button"
                  onClick={() => navigate("/signup?redirect=%2Fsources-finder")}
                  className="shrink-0 cursor-pointer rounded-full bg-[color:var(--accent-solid)] px-4 py-1.5 text-xs font-semibold text-[color:var(--text-inverse)] transition-opacity hover:opacity-90"
                >
                  Sign up free to unlock all →
                </button>
              </div>
            )}

            <div className="sticky bottom-4 flex flex-wrap items-center gap-2 rounded-2xl border-0 bg-[color:var(--surface-raised)]/95 p-3 shadow-[var(--shadow-md)] backdrop-blur">
              <span className="text-xs text-[color:var(--text-secondary)]">
                {selected.size > 0 ? `${selected.size} selected` : `Acting on all ${visibleSources.length}`}
              </span>
              <div className="ml-auto flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={exportTargets.length === 0}
                  onClick={() => void copyText(formatSourceList(exportTargets, style).map((c, i) => `${i + 1}. ${c}`).join("\n\n"), "Reading list")}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-0 bg-[color:var(--surface-inset)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy list
                </button>
                {isGuestPreview ? (
                  <button
                    type="button"
                    onClick={() => navigate("/signup?redirect=%2Fsources-finder")}
                    className="cursor-pointer rounded-full bg-[color:var(--accent-solid)] px-4 py-1.5 text-xs font-semibold text-[color:var(--text-inverse)] transition-opacity hover:opacity-90"
                  >
                    Sign up free for BibTeX, RIS &amp; full list →
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={exportTargets.length === 0}
                      onClick={() => downloadFile("sources.bib", sourcesToBibtex(exportTargets), "application/x-bibtex")}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      BibTeX
                    </button>
                    <button
                      type="button"
                      disabled={exportTargets.length === 0}
                      onClick={() => downloadFile("sources.ris", sourcesToRis(exportTargets), "application/x-research-info-systems")}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      RIS
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUseInDraft()}
                      disabled={exportTargets.length === 0}
                      className="cursor-pointer rounded-full border border-neutral-300 px-3 py-1.5 text-xs font-semibold text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/15 dark:text-neutral-200 dark:hover:bg-white/10"
                    >
                      Use in Draft →
                    </button>
                    <button
                      type="button"
                      onClick={handleMapGaps}
                      disabled={exportTargets.length === 0}
                      className="cursor-pointer rounded-full bg-[color:var(--research)] px-4 py-1.5 text-xs font-semibold text-white transition-transform hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Map Literature &amp; Gaps →
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
