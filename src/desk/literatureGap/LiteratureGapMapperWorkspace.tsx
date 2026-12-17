import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Loader2,
  Pin,
  PinOff,
  Search,
  Square,
  Trash2,
} from "lucide-react";
import { SharedFileDropzone, reportParsedFiles } from "../../components/shared/SharedFileDropzone.tsx";
import { showAppToast } from "../../components/ui/FeedbackSystem.tsx";
import {
  findSources,
  mapGaps,
  streamLiteratureReview,
  synthesizeLiterature,
  type ResearchGap,
  type SynthesisResponse,
} from "../api/researchToolsApi.ts";
import { peekResearchHandoff, saveResearchHandoff, takeResearchHandoff } from "../researchTools/handoff.ts";
import {
  createResearchProject,
  loadResearchProjectState,
  saveResearchProjectState,
} from "../researchTools/researchProjectStore.ts";
import { sendToWritingWorkspace } from "../researchTools/sendToWorkspace.ts";
import { copyText, VerifiedSourceCard } from "../researchTools/VerifiedSourceCard.tsx";
import { aiAccessLink } from "../ai/aiAccessLink.ts";
import { formatSourceList, sourcesToBibtex } from "../researchTools/sourceFormat.ts";
import type { AskCitationStyleId } from "../scholarCitationEngine.ts";
import type { CanonicalReference } from "../../citation_compliance/model/reference.ts";
import type { ParsedDropFile } from "../../hooks/useFileDrop.ts";
import type { RecencyFilter, VerifiedSource } from "../../domain/research/verifiedSource.ts";

/**
 * Literature & Gap Mapper — a 3-step workspace. Step 1 sets the topic and
 * scope (fresh, from a Sources Finder hand-off, or from dropped seed papers
 * and .bib/.ris reference files). Step 2 is the human-in-the-loop screening
 * gate over the corpus. Step 3 is the interactive thematic synthesis and the
 * categorized, evidence-locked gap map — every theme and gap cites only
 * screened corpus records.
 */

type CorpusSource = VerifiedSource & { summary?: string; pinned?: boolean; imported?: boolean };

const STYLE_OPTIONS: Array<{ id: AskCitationStyleId; label: string }> = [
  { id: "apa", label: "APA" },
  { id: "mla", label: "MLA" },
  { id: "chicago", label: "Chicago" },
  { id: "chicago-notes", label: "Chicago Notes" },
  { id: "harvard", label: "Harvard" },
  { id: "ieee", label: "IEEE" },
  { id: "vancouver", label: "Vancouver" },
];

const GAP_CATEGORY_LABELS: Record<ResearchGap["category"], string> = {
  methodological: "Methodological Gap",
  empirical: "Empirical / Evidence Gap",
  theoretical: "Theoretical Gap",
  population: "Population / Contextual Gap",
  temporal: "Temporal / Emerging Gap",
};

function referenceToCorpusSource(ref: CanonicalReference, i: number): CorpusSource {
  const authors = (ref.authors ?? []).map((a) => [a.firstName, a.lastName].filter(Boolean).join(" ")).filter(Boolean);
  const title = ref.title ?? "Untitled reference";
  const year = ref.year;
  const doi = ref.doi;
  const id = `imported-${(doi || title).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}-${i}`;
  return {
    id,
    title,
    authors,
    year,
    venue: ref.journal || ref.source || undefined,
    doi,
    url: doi ? `https://doi.org/${doi}` : undefined,
    abstract: "",
    isPeerReviewed: true,
    isOpenAccess: false,
    isRetracted: false,
    isPreprint: false,
    citationCount: 0,
    providerSource: "imported",
    relevance: 0,
    authorityScore: 0,
    imported: true,
    summary: "",
  };
}

export default function LiteratureGapMapperWorkspace() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const [recency, setRecency] = useState<RecencyFilter>("any");
  const [corpus, setCorpus] = useState<CorpusSource[]>([]);
  const [handoffTitle, setHandoffTitle] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [gatherProgress, setGatherProgress] = useState<string | null>(null);
  const [synthesizing, setSynthesizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [synthesis, setSynthesis] = useState<SynthesisResponse | null>(null);
  const [gaps, setGaps] = useState<ResearchGap[]>([]);
  const [tab, setTab] = useState<"synthesis" | "gaps">("synthesis");
  const [style, setStyle] = useState<AskCitationStyleId>("apa");
  const [literatureReview, setLiteratureReview] = useState("");
  const [reviewStreaming, setReviewStreaming] = useState(false);
  const [reviewStatus, setReviewStatus] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reviewAbortRef = useRef<AbortController | null>(null);
  /** The research-tool project this mapper saves into (created when gathering starts). */
  const projectIdRef = useRef<string | null>(null);

  useEffect(() => {
    document.title = "Literature & Gap Mapper | Ask Scholar";
  }, []);

  /** Saves the whole workspace state (corpus, screening, synthesis, gaps, review) onto the project. */
  const persistState = useCallback(
    (overrides: {
      corpus?: CorpusSource[];
      synthesis?: SynthesisResponse | null;
      gaps?: ResearchGap[];
      literatureReview?: string;
      stage?: 1 | 2 | 3 | 4;
    } = {}) => {
      const projectId = projectIdRef.current;
      if (!projectId) return;
      saveResearchProjectState(projectId, title.trim(), {
        title: title.trim(),
        questions: questions.filter(Boolean),
        recency,
        citationStyle: style,
        corpus: overrides.corpus ?? corpus,
        synthesis: overrides.synthesis ?? synthesis,
        gaps: overrides.gaps ?? gaps,
        literatureReview: overrides.literatureReview ?? literatureReview,
        stage: overrides.stage ?? step,
      });
    },
    [title, questions, recency, style, corpus, synthesis, gaps, literatureReview, step],
  );

  /** Restores a saved mapper project (sidebar re-entry), then any pending hand-off. */
  useEffect(() => {
    const projectId = searchParams.get("project");
    if (projectId) {
      const saved = loadResearchProjectState(projectId);
      if (saved) {
        projectIdRef.current = projectId;
        const state = (saved.state ?? {}) as Record<string, unknown>;
        setTitle(typeof state.title === "string" && state.title ? state.title : saved.title);
        setQuestions(Array.isArray(state.questions) ? (state.questions as string[]) : []);
        if (typeof state.recency === "string") setRecency(state.recency as RecencyFilter);
        if (typeof state.citationStyle === "string") setStyle(state.citationStyle as AskCitationStyleId);
        const savedCorpus = Array.isArray(state.corpus) ? (state.corpus as CorpusSource[]) : [];
        if (savedCorpus.length > 0) setCorpus(savedCorpus);
        const savedSynthesis = (state.synthesis ?? null) as SynthesisResponse | null;
        if (savedSynthesis && Array.isArray(savedSynthesis.themes)) setSynthesis(savedSynthesis);
        const savedGaps = Array.isArray(state.gaps) ? (state.gaps as ResearchGap[]) : [];
        if (savedGaps.length > 0) setGaps(savedGaps);
        if (typeof state.literatureReview === "string" && state.literatureReview) setLiteratureReview(state.literatureReview);
        // Land where the person left off, never back at step 1.
        const savedStage = typeof state.stage === "number" ? state.stage : 0;
        if (savedStage >= 4 && savedSynthesis && savedGaps.length > 0) setStep(4);
        else if (savedStage >= 3 && savedSynthesis) setStep(3);
        else if (savedStage >= 2 && savedCorpus.length > 0) setStep(2);
        return;
      }
    }
    // A hand-off from Sources Finder: its setup and search are already done,
    // so the corpus is seeded and the screening stage is where the person lands.
    // The mapper keeps its own project: gathering creates it, so the mapper's
    // corpus, screening and synthesis never overwrite the Sources Finder project.
    const handoff = takeResearchHandoff();
    if (handoff?.kind === "sources-to-gap-mapper") {
      if (handoff.title) setTitle(handoff.title);
      setQuestions((handoff.questions ?? []).filter(Boolean));
      setCorpus(handoff.sources.map((s) => ({ ...s, pinned: true })));
      setHandoffTitle(handoff.title ?? null);
      setStep((handoff.targetStage as 1 | 2 | 3 | 4) ?? 2);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleCorpus = corpus;

  /**
   * Step 1 → 2: creates the project, then actively gathers literature. A fresh
   * topic (no dropped seeds) is searched right away so the screening gate
   * lists real papers on the first click — never "Screening gate (0 papers)".
   */
  const handleGatherAndScreen = useCallback(async () => {
    const trimmed = title.trim();
    if (!trimmed && corpus.length === 0) return;
    if (!projectIdRef.current) {
      projectIdRef.current = createResearchProject("literature-gap-mapper", trimmed || "Screened corpus");
    }
    setStep(2);
    persistState({ corpus, stage: 2 });
    if (corpus.length > 0 || !trimmed) return;
    setSearching(true);
    setGatherProgress("Searching scholarly indexes for your topic…");
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await findSources(
        { title: trimmed, questions: questions.filter(Boolean), recency, limit: 15 },
        controller.signal,
      );
      const known = new Set(corpus.map((c) => c.id));
      const fresh = response.sources.filter((s) => !known.has(s.id)).map((s) => ({ ...s }));
      const next = [...corpus, ...fresh];
      setCorpus(next);
      persistState({ corpus: next, stage: 2 });
      setGatherProgress(
        fresh.length > 0
          ? `Found ${fresh.length} verified papers — screen them below.`
          : "No papers matched. Drop seed files above, or reword the title.",
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setGatherProgress(null);
      setError(err instanceof Error ? err.message : "Could not gather literature. Try again, or drop seed papers.");
    } finally {
      setSearching(false);
    }
  }, [title, questions, recency, corpus, persistState]);

  const handleDropped = useCallback(
    async (files: ParsedDropFile[]) => {
      reportParsedFiles(files);
      const added: CorpusSource[] = [];
      for (const file of files) {
        if (file.isReferenceFile && file.referenceEntries) {
          file.referenceEntries.forEach((ref, i) => {
            const mapped = referenceToCorpusSource(ref, i);
            if (!corpus.some((c) => (c.doi && mapped.doi && c.doi === mapped.doi) || c.title.toLowerCase() === mapped.title.toLowerCase())) {
              added.push(mapped);
            }
          });
        } else if (!file.isReferenceFile) {
          added.push({
            id: `seed-${file.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60)}`,
            title: file.title,
            authors: [],
            abstract: file.text.slice(0, 1500),
            isPeerReviewed: false,
            isOpenAccess: false,
            isRetracted: false,
            isPreprint: false,
            citationCount: 0,
            providerSource: "dropped-file",
            relevance: 0,
            authorityScore: 0,
            imported: true,
            summary: "",
          });
        }
      }
      if (added.length === 0) {
        showAppToast("No new references found in those files.", "info", 2500);
        return;
      }
      const next = [...corpus, ...added];
      setCorpus(next);
      persistState({ corpus: next });
      showAppToast(`Added ${added.length} source${added.length > 1 ? "s" : ""} to the corpus.`, "success", 2500);
    },
    [corpus, persistState],
  );

  const handleFindMoreSources = useCallback(async () => {
    const trimmed = title.trim();
    if (!trimmed || searching) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    setError(null);
    try {
      const response = await findSources(
        { title: trimmed, questions: questions.filter(Boolean), recency, limit: 15 },
        controller.signal,
      );
      const known = new Set(corpus.map((c) => c.id));
      const fresh = response.sources.filter((s) => !known.has(s.id));
      const next = [...corpus, ...fresh.map((s) => ({ ...s }))];
      setCorpus(next);
      persistState({ corpus: next });
      showAppToast(fresh.length > 0 ? `Added ${fresh.length} new verified sources.` : "No new sources beyond the current corpus.", "info", 2500);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not find more sources.");
    } finally {
      setSearching(false);
    }
  }, [title, questions, recency, searching, corpus, persistState]);

  const handleSynthesize = useCallback(async () => {
    if (corpus.length < 3 || synthesizing) return;
    // A hand-off that skipped step 1 (or a direct re-entry) still gets its project.
    if (!projectIdRef.current) {
      projectIdRef.current = createResearchProject("literature-gap-mapper", title.trim() || "Screened corpus");
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setSynthesizing(true);
    setError(null);
    try {
      const [synthesisResult, gapsResult] = await Promise.all([
        synthesizeLiterature(title.trim() || questions[0] || "The screened corpus", corpus, controller.signal),
        mapGaps(title.trim() || questions[0] || "The screened corpus", corpus, controller.signal),
      ]);
      setSynthesis(synthesisResult);
      setGaps(gapsResult.gaps);
      setStep(3);
      persistState({ synthesis: synthesisResult, gaps: gapsResult.gaps, stage: 3 });
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not synthesize this corpus. Try again.");
    } finally {
      setSynthesizing(false);
    }
  }, [corpus, synthesizing, title, questions, persistState]);

  /**
   * Step 4: the long-form literature review, streamed token by token so the
   * sections appear live while the model writes. Stop aborts the request and
   * the server stops the model; what arrived is kept.
   */
  const handleGenerateReview = useCallback(async () => {
    if (corpus.length < 3 || reviewStreaming) return;
    const controller = new AbortController();
    reviewAbortRef.current = controller;
    setReviewStreaming(true);
    setError(null);
    setReviewStatus("Starting the review…");
    let streamed = "";
    setLiteratureReview("");
    try {
      const finalText = await streamLiteratureReview(
        {
          title: title.trim() || questions[0] || "The screened corpus",
          sources: corpus,
          synthesis,
          gaps,
        },
        {
          onToken: (token) => {
            streamed += token;
            setLiteratureReview(streamed);
          },
          onStatus: (message) => setReviewStatus(message),
          onDone: (text) => {
            streamed = text;
            setLiteratureReview(text);
          },
        },
        controller.signal,
      );
      setLiteratureReview(finalText || streamed);
      persistState({ literatureReview: finalText || streamed, stage: 4 });
      setReviewStatus(null);
    } catch (err) {
      if (controller.signal.aborted) {
        setLiteratureReview(streamed);
        persistState({ literatureReview: streamed, stage: 4 });
      } else {
        setError(err instanceof Error ? err.message : "The review could not be generated. Try again.");
      }
      setReviewStatus(null);
    } finally {
      setReviewStreaming(false);
    }
  }, [corpus, reviewStreaming, title, questions, synthesis, gaps, persistState]);

  const handleStopReview = useCallback(() => {
    reviewAbortRef.current?.abort();
  }, []);

  const handleSendReviewToJournal = useCallback(async () => {
    const evidence = corpus.filter((c) => !c.imported || c.doi);
    showAppToast("Creating a Journal Writing project with your literature review…", "info", 2500);
    try {
      await sendToWritingWorkspace({
        target: "draft",
        title: title.trim() || "Literature review",
        question: questions[0]?.trim() || title.trim(),
        sources: evidence,
        citationStyle: style.toUpperCase(),
        initialStage: "literature",
        notes: literatureReview ? `Literature review (from the Literature & Gap Mapper):\n\n${literatureReview}` : undefined,
        navigate,
      });
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : "Could not open a draft workspace.", "error");
    }
  }, [corpus, title, questions, style, literatureReview, navigate]);

  const sourceById = useCallback((id: string) => corpus.find((c) => c.id === id), [corpus]);

  const handleStartDraftFromGap = useCallback(
    async (gap: ResearchGap) => {
      const evidence = gap.evidenceSourceIds.map(sourceById).filter((s): s is CorpusSource => Boolean(s));
      showAppToast("Creating a draft from this gap…", "info", 2500);
      try {
        await sendToWritingWorkspace({
          target: "draft",
          title: gap.suggestedQuestion.slice(0, 200),
          question: gap.suggestedQuestion,
          sources: evidence,
          citationStyle: style.toUpperCase(),
          navigate,
        });
      } catch (err) {
        showAppToast(err instanceof Error ? err.message : "Could not open a draft workspace.", "error");
      }
    },
    [sourceById, style, navigate],
  );

  const handleStartProposalFromGap = useCallback(
    async (gap: ResearchGap) => {
      const evidence = gap.evidenceSourceIds.map(sourceById).filter((s): s is CorpusSource => Boolean(s));
      showAppToast("Creating a proposal from this gap…", "info", 2500);
      try {
        await sendToWritingWorkspace({
          target: "proposal",
          title: gap.suggestedQuestion.slice(0, 200),
          question: gap.suggestedQuestion,
          sources: evidence,
          citationStyle: style.toUpperCase(),
          navigate,
        });
      } catch (err) {
        showAppToast(err instanceof Error ? err.message : "Could not open a proposal workspace.", "error");
      }
    },
    [sourceById, style, navigate],
  );

  const exportReport = useCallback(() => {
    if (!synthesis) return "";
    const lines: string[] = [`Literature synthesis & gap report — ${title.trim()}`, ""];
    lines.push("## Major themes");
    for (const theme of synthesis.themes) {
      lines.push(`### ${theme.name}`, theme.synthesis);
    }
    if (synthesis.methodsMatrix.length > 0) {
      lines.push("", "## Methods & approaches");
      for (const m of synthesis.methodsMatrix) {
        lines.push(`- ${m.approach} (data: ${m.dataTypes || "n/a"}; settings: ${m.settings || "n/a"})`);
      }
    }
    if (synthesis.findings.length > 0) {
      lines.push("", "## Key findings & contradictions");
      for (const f of synthesis.findings) {
        lines.push(`- [${f.kind}] ${f.statement}`);
      }
    }
    lines.push("", "## Research gaps");
    for (const gap of gaps) {
      const evidence = gap.evidenceSourceIds.map(sourceById).filter(Boolean).map((s) => (s as CorpusSource).title);
      lines.push(`### ${GAP_CATEGORY_LABELS[gap.category]}`, gap.statement, `Evidence: ${evidence.join("; ")}`, `Suggested question: ${gap.suggestedQuestion}`, "");
    }
    lines.push("## References");
    lines.push(...formatSourceList(corpus, style));
    return lines.join("\n");
  }, [synthesis, gaps, title, corpus, sourceById, style]);

  const pendingHandoff = step === 1 ? peekResearchHandoff() : null;

  return (
    <div className="min-h-screen bg-[color:var(--surface-canvas)]">
      <header className="sticky top-0 z-10 border-0 bg-[color:var(--surface-canvas)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => (step === 4 ? setStep(3) : step === 3 ? setStep(2) : step === 2 ? setStep(1) : navigate("/projects"))}
            aria-label="Back"
            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white sm:min-h-9 sm:min-w-9"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">
              {step === 4 ? "Back to gaps" : step === 3 ? "Back to screening" : step === 2 ? "Back to setup" : "Back to projects"}
            </span>
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Literature & Gap Mapper</h1>
            <p className="hidden text-[11px] text-neutral-500 dark:text-neutral-400 sm:block">
              Step {step} of 4 ·{" "}
              {step === 1 ? "Topic & scope" : step === 2 ? "Gather & screen the corpus" : step === 3 ? "Synthesis & gap map" : "Literature review"}
            </p>
          </div>
          <button
            type="button"
            data-compact="true"
            onClick={() => navigate(aiAccessLink({ from: "/literature-gap-mapper" }))}
            className="inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-[11px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            AI Access
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pb-16 pt-6">
        {step === 1 && (
          <section aria-label="Topic and scope setup" className="flex flex-col gap-4">
            {pendingHandoff?.kind === "sources-to-gap-mapper" && (
              <div className="rounded-2xl border-0 bg-[color:var(--research-subtle)] px-4 py-3 text-xs text-[color:var(--text-primary)]">
                A hand-off from Sources Finder is waiting — continue below to screen its sources.
              </div>
            )}
            <div className="rounded-2xl border-0 bg-[color:var(--surface-raised)] p-5 shadow-[var(--shadow-sm)]">
              <label htmlFor="gap-mapper-title" className="text-xs font-semibold text-[color:var(--text-primary)]">
                Research title or core question <span className="text-red-500">*</span>
              </label>
              <input
                id="gap-mapper-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Spaced repetition & exam retention"
                className="mt-2 w-full rounded-xl border-0 bg-[color:var(--surface-inset)] px-3.5 py-2.5 text-sm text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--focus-ring)]"
              />
              <label className="mt-4 flex items-center gap-2 text-xs font-semibold text-[color:var(--text-primary)]" htmlFor="gap-mapper-recency">
                Scope: publication window
              </label>
              <div className="relative mt-1">
                <select
                  id="gap-mapper-recency"
                  value={recency}
                  onChange={(e) => setRecency(e.target.value as RecencyFilter)}
                  className="w-full appearance-none cursor-pointer rounded-xl border-0 bg-[color:var(--surface-inset)] pl-3 pr-9 py-2 text-sm text-[color:var(--text-primary)]"
                >
                  <option value="any">Any time</option>
                  <option value="last-5-years">Last 5 years</option>
                  <option value="last-10-years">Last 10 years</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[color:var(--text-muted)]" aria-hidden="true" />
              </div>
            </div>

            <SharedFileDropzone
              label="Drop seed papers (.pdf) or a reference list (.bib / .ris) to start the corpus"
              hint="You can also start fresh and gather sources in step 2"
              accept={["pdf", "bib", "ris"]}
              multiple
              onFiles={(files) => handleDropped(files)}
            />

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}

            {gatherProgress && (
              <p role="status" className="rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-700 dark:border-white/10 dark:bg-ink-750 dark:text-neutral-200">
                {gatherProgress}
              </p>
            )}

            <button
              type="button"
              onClick={() => void handleGatherAndScreen()}
              disabled={searching || (!title.trim() && corpus.length === 0)}
              className="self-start inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[color:var(--accent-solid)] px-6 py-2.5 text-xs font-semibold text-[color:var(--text-inverse)] transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {searching ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Gathering literature…</span>
                </>
              ) : (
                <>
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Gather &amp; screen literature</span>
                </>
              )}
            </button>
          </section>
        )}

        {step === 2 && (
          <section aria-label="Corpus screening gate" className="flex flex-col gap-4">
            <div className="rounded-2xl border border-neutral-200/90 bg-white p-4 dark:border-white/10 dark:bg-ink-750">
              <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                Screening gate ({corpus.length} papers)
                {handoffTitle ? ` · from Sources Finder` : ""}
              </h2>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                Pin must-include papers, remove irrelevant ones, drop more files, or find more sources. Only the approved corpus is synthesized.
              </p>
              {(gatherProgress || searching) && (
                <p role="status" className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-3 py-1 text-[11px] font-medium text-neutral-700 dark:bg-white/10 dark:text-neutral-200">
                  {searching && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                  {gatherProgress ?? "Searching scholarly indexes…"}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleFindMoreSources()}
                  disabled={searching || !title.trim()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                >
                  {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Search className="h-3.5 w-3.5" aria-hidden="true" />}
                  Find more sources
                </button>
                <span className="relative inline-flex items-center">
                  <select
                    value={style}
                    onChange={(e) => setStyle(e.target.value as AskCitationStyleId)}
                    aria-label="Citation style"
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
              </div>
            </div>

            <SharedFileDropzone
              compact
              label="Drop more seed papers (.pdf) or references (.bib / .ris)"
              accept={["pdf", "bib", "ris"]}
              multiple
              onFiles={(files) => handleDropped(files)}
            />

            <ol className="flex flex-col gap-3">
              {visibleCorpus.map((source) => (
                <VerifiedSourceCard
                  key={source.id}
                  source={source}
                  style={style}
                  actions={
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const next = corpus.map((c) => (c.id === source.id ? { ...c, pinned: !c.pinned } : c));
                          setCorpus(next);
                          persistState({ corpus: next });
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-neutral-200 px-2.5 py-1 text-[11px] font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                      >
                        {source.pinned ? <PinOff className="h-3 w-3" aria-hidden="true" /> : <Pin className="h-3 w-3" aria-hidden="true" />}
                        {source.pinned ? "Unpin" : "Pin must-include"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = corpus.filter((c) => c.id !== source.id);
                          setCorpus(next);
                          persistState({ corpus: next });
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-red-200 px-2.5 py-1 text-[11px] font-medium text-red-600 transition-colors hover:bg-red-50 dark:border-red-500/20 dark:text-red-400 dark:hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Remove
                      </button>
                    </>
                  }
                />
              ))}
            </ol>

            {corpus.length === 0 && (
              <div className="rounded-2xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500 dark:border-white/10 dark:bg-ink-750 dark:text-neutral-400">
                The corpus is empty. Find more sources, or drop seed papers or a reference list above.
              </div>
            )}

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}

            {corpus.length < 3 && (
              <p className="text-center text-[11px] text-neutral-500 dark:text-neutral-400">
                Approve at least 3 papers to synthesize ({corpus.length}/3)
              </p>
            )}

            <button
              type="button"
              onClick={() => void handleSynthesize()}
              disabled={corpus.length < 3 || synthesizing}
              className="mx-auto inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[color:var(--research)] px-6 py-2.5 text-xs font-semibold text-white transition-transform hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {synthesizing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Synthesizing literature…</span>
                </>
              ) : (
                <span>Synthesize literature & map gaps</span>
              )}
            </button>
          </section>
        )}

        {step === 3 && synthesis && (
          <section aria-label="Thematic synthesis and gap map" className="flex flex-col gap-4">
            <div className="flex items-center gap-2 rounded-2xl border border-neutral-200/90 bg-white p-2 dark:border-white/10 dark:bg-ink-750">
              <button
                type="button"
                onClick={() => setTab("synthesis")}
                className={`flex-1 cursor-pointer rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${tab === "synthesis" ? "bg-[color:var(--research)]/10 text-[color:var(--research)]" : "text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-white/10"}`}
              >
                Thematic synthesis
              </button>
              <button
                type="button"
                onClick={() => setTab("gaps")}
                className={`flex-1 cursor-pointer rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${tab === "gaps" ? "bg-[color:var(--research)]/10 text-[color:var(--research)]" : "text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-white/10"}`}
              >
                Research gaps ({gaps.length})
              </button>
            </div>

            {tab === "synthesis" && (
              <div className="flex flex-col gap-4">
                {synthesis.themes.map((theme) => (
                  <article key={theme.name} className="rounded-2xl border border-neutral-200/90 bg-white p-5 dark:border-white/10 dark:bg-ink-750">
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{theme.name}</h3>
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{theme.synthesis}</p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {theme.sourceIds.map(sourceById).filter(Boolean).map((s) => (
                        <span key={(s as CorpusSource).id} className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] text-neutral-600 dark:bg-white/10 dark:text-neutral-300">
                          {(s as CorpusSource).authors[0]?.split(/\s+/).at(-1) ?? "—"}, {(s as CorpusSource).year ?? "n.d."}
                        </span>
                      ))}
                    </div>
                  </article>
                ))}
                {synthesis.methodsMatrix.length > 0 && (
                  <div className="overflow-x-auto rounded-2xl border border-neutral-200/90 bg-white p-5 dark:border-white/10 dark:bg-ink-750">
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Methods & approaches matrix</h3>
                    <table className="mt-3 w-full text-left text-[11px]">
                      <thead>
                        <tr className="text-neutral-500 dark:text-neutral-400">
                          <th className="py-1 pr-3 font-semibold">Approach</th>
                          <th className="py-1 pr-3 font-semibold">Data / sample</th>
                          <th className="py-1 pr-3 font-semibold">Setting</th>
                          <th className="py-1 font-semibold">Studies</th>
                        </tr>
                      </thead>
                      <tbody className="text-neutral-600 dark:text-neutral-300">
                        {synthesis.methodsMatrix.map((m, i) => (
                          <tr key={i} className="border-t border-neutral-100 dark:border-white/5">
                            <td className="py-1.5 pr-3">{m.approach}</td>
                            <td className="py-1.5 pr-3">{m.dataTypes || "—"}</td>
                            <td className="py-1.5 pr-3">{m.settings || "—"}</td>
                            <td className="py-1.5">{m.sourceIds.length}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {synthesis.findings.length > 0 && (
                  <div className="rounded-2xl border border-neutral-200/90 bg-white p-5 dark:border-white/10 dark:bg-ink-750">
                    <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Key findings & contradictions</h3>
                    <ul className="mt-2 flex flex-col gap-2">
                      {synthesis.findings.map((f, i) => (
                        <li key={i} className="rounded-xl bg-neutral-50 px-3 py-2 text-xs text-neutral-700 dark:bg-white/5 dark:text-neutral-300">
                          <span className={`mr-2 rounded-full px-2 py-0.5 text-[10px] font-semibold ${f.kind === "consensus" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300" : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"}`}>
                            {f.kind === "consensus" ? "Consensus" : "Contradiction"}
                          </span>
                          {f.statement}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {tab === "gaps" && (
              <div className="flex flex-col gap-3">
                {gaps.map((gap, i) => {
                  const evidence = gap.evidenceSourceIds.map(sourceById).filter((s): s is CorpusSource => Boolean(s));
                  return (
                    <article key={i} className="rounded-2xl border border-neutral-200/90 bg-white p-5 dark:border-white/10 dark:bg-ink-750">
                      <span className="rounded-full bg-[color:var(--research)]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[color:var(--research)]">
                        {GAP_CATEGORY_LABELS[gap.category]}
                      </span>
                      <p className="mt-2 text-sm leading-relaxed text-neutral-800 dark:text-neutral-200">{gap.statement}</p>
                      <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                        <span className="font-semibold">Suggested angle:</span> {gap.suggestedQuestion}
                      </p>
                      <div className="mt-3">
                        <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">Evidence basis ({evidence.length} cited sources)</p>
                        <ul className="mt-1 flex flex-col gap-1">
                          {evidence.map((s) => (
                            <li key={s.id} className="text-[11px] text-neutral-600 dark:text-neutral-300">
                              {s.doi ? (
                                <a href={`https://doi.org/${s.doi}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                  {s.title} ({s.year ?? "n.d."})
                                </a>
                              ) : (
                                `${s.title} (${s.year ?? "n.d."})`
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleStartDraftFromGap(gap)}
                          className="cursor-pointer rounded-full bg-neutral-900 px-3.5 py-1.5 text-[11px] font-semibold text-white transition-transform hover:bg-neutral-800 active:scale-95 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
                        >
                          Start Draft from This Gap →
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleStartProposalFromGap(gap)}
                          className="cursor-pointer rounded-full border border-neutral-300 px-3.5 py-1.5 text-[11px] font-semibold text-neutral-700 transition-colors hover:bg-neutral-100 dark:border-white/15 dark:text-neutral-200 dark:hover:bg-white/10"
                        >
                          Start Proposal →
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyText(exportReport(), "Synthesis & gap report")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Export synthesis & gap report
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([sourcesToBibtex(corpus)], { type: "application/x-bibtex" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "corpus.bib";
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export corpus (BibTeX)
              </button>
              <button
                type="button"
                onClick={() => {
                  saveResearchHandoff({
                    kind: "corpus-to-sources-finder",
                    title: title.trim(),
                    questions,
                    sources: corpus,
                  });
                  navigate("/sources-finder");
                }}
                className="cursor-pointer rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                Back to Sources Finder with corpus →
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep(4);
                  persistState({ stage: 4 });
                }}
                disabled={synthesis.themes.length === 0}
                className="ml-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[color:var(--research)] px-4 py-1.5 text-xs font-semibold text-white transition-transform hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Proceed to Literature Review →
              </button>
            </div>
          </section>
        )}

        {step === 4 && synthesis && (
          <section aria-label="Literature review" className="flex flex-col gap-4">
            <div className="rounded-2xl border border-neutral-200/90 bg-white p-5 dark:border-white/10 dark:bg-ink-750">
              <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                Submission-ready literature review
              </h2>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                A long-form review of your screened corpus — structured thematic sections, critical synthesis and
                research-gap framing, with inline citations. It streams live while it is written.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleGenerateReview()}
                  disabled={corpus.length < 3 || reviewStreaming}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[color:var(--research)] px-6 py-2.5 text-xs font-semibold text-white transition-transform hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {reviewStreaming ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>Writing your literature review…</span>
                    </>
                  ) : (
                    <>
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{literatureReview ? "Regenerate literature review" : "Generate literature review"}</span>
                    </>
                  )}
                </button>
                {reviewStreaming && (
                  <button
                    type="button"
                    onClick={handleStopReview}
                    className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-neutral-300 px-5 py-2.5 text-xs font-semibold text-neutral-700 transition-colors hover:bg-neutral-100 dark:border-white/15 dark:text-neutral-200 dark:hover:bg-white/10"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    Stop
                  </button>
                )}
              </div>
              {reviewStatus && (
                <p role="status" className="mt-3 text-[11px] text-neutral-500 dark:text-neutral-400">
                  {reviewStatus}
                </p>
              )}
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}

            {literatureReview && (
              <article
                aria-live={reviewStreaming ? "polite" : undefined}
                aria-busy={reviewStreaming || undefined}
                className="rounded-2xl border border-neutral-200/90 bg-white p-6 dark:border-white/10 dark:bg-ink-750"
              >
                <p className="whitespace-pre-wrap text-sm leading-7 text-neutral-800 dark:text-neutral-200">{literatureReview}</p>
                {reviewStreaming && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-[color:var(--research)] align-middle" aria-hidden="true" />}
              </article>
            )}

            {!literatureReview && !reviewStreaming && (
              <div className="rounded-2xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500 dark:border-white/10 dark:bg-ink-750 dark:text-neutral-400">
                Generate the review to turn your synthesis and gap map into a long-form, submission-ready literature review.
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyText(literatureReview, "Literature review")}
                disabled={!literatureReview}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 disabled:opacity-40 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy review
              </button>
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([literatureReview], { type: "text/markdown" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "literature-review.md";
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                disabled={!literatureReview}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 disabled:opacity-40 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download (.md)
              </button>
              <button
                type="button"
                onClick={() => void handleSendReviewToJournal()}
                disabled={!literatureReview}
                className="ml-auto cursor-pointer rounded-full bg-neutral-900 px-4 py-1.5 text-xs font-semibold text-white transition-transform hover:bg-neutral-800 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
              >
                Send to Journal Writing →
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
