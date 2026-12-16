import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Copy,
  Download,
  Loader2,
  Pin,
  PinOff,
  Search,
  Trash2,
} from "lucide-react";
import { SharedFileDropzone, reportParsedFiles } from "../../components/shared/SharedFileDropzone.tsx";
import { showAppToast } from "../../components/ui/FeedbackSystem.tsx";
import { findSources, mapGaps, synthesizeLiterature, type ResearchGap, type SynthesisResponse } from "../api/researchToolsApi.ts";
import { peekResearchHandoff, saveResearchHandoff, takeResearchHandoff } from "../researchTools/handoff.ts";
import { sendToWritingWorkspace } from "../researchTools/sendToWorkspace.ts";
import { copyText, VerifiedSourceCard } from "../researchTools/VerifiedSourceCard.tsx";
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
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [title, setTitle] = useState("");
  const [questions, setQuestions] = useState<string[]>([]);
  const [recency, setRecency] = useState<RecencyFilter>("any");
  const [corpus, setCorpus] = useState<CorpusSource[]>([]);
  const [handoffTitle, setHandoffTitle] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [synthesis, setSynthesis] = useState<SynthesisResponse | null>(null);
  const [gaps, setGaps] = useState<ResearchGap[]>([]);
  const [tab, setTab] = useState<"synthesis" | "gaps">("synthesis");
  const [style, setStyle] = useState<AskCitationStyleId>("apa");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    document.title = "Literature & Gap Mapper — Ask Scholar";
  }, []);

  useEffect(() => {
    const handoff = takeResearchHandoff();
    if (handoff?.kind === "sources-to-gap-mapper") {
      if (handoff.title) setTitle(handoff.title);
      setQuestions((handoff.questions ?? []).filter(Boolean));
      setCorpus(handoff.sources.map((s) => ({ ...s, pinned: true })));
      setHandoffTitle(handoff.title ?? null);
      setStep(2);
    }
  }, []);

  const visibleCorpus = corpus;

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
      setCorpus((prev) => [...prev, ...added]);
      showAppToast(`Added ${added.length} source${added.length > 1 ? "s" : ""} to the corpus.`, "success", 2500);
    },
    [corpus],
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
      setCorpus((prev) => [...prev, ...fresh.map((s) => ({ ...s }))]);
      showAppToast(fresh.length > 0 ? `Added ${fresh.length} new verified sources.` : "No new sources beyond the current corpus.", "info", 2500);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not find more sources.");
    } finally {
      setSearching(false);
    }
  }, [title, questions, recency, searching, corpus]);

  const handleSynthesize = useCallback(async () => {
    if (corpus.length < 3 || synthesizing) return;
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
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not synthesize this corpus. Try again.");
    } finally {
      setSynthesizing(false);
    }
  }, [corpus, synthesizing, title, questions]);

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
    lines.push(...formatSourceList(corpus.filter((c) => !c.imported || c.doi), style));
    return lines.join("\n");
  }, [synthesis, gaps, title, corpus, sourceById, style]);

  const pendingHandoff = step === 1 ? peekResearchHandoff() : null;

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-ink-850">
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white/95 backdrop-blur dark:border-white/10 dark:bg-ink-750/95">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => (step === 3 ? setStep(2) : step === 2 ? setStep(1) : navigate("/projects"))}
            aria-label="Back"
            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white sm:min-h-9 sm:min-w-9"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{step === 3 ? "Back to screening" : step === 2 ? "Back to setup" : "Back to projects"}</span>
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Literature & Gap Mapper</h1>
            <p className="hidden text-[11px] text-neutral-500 dark:text-neutral-400 sm:block">
              Step {step} of 3 · {step === 1 ? "Topic & scope" : step === 2 ? "Screen the corpus" : "Synthesis & gap map"}
            </p>
          </div>
          <span className="w-11" aria-hidden="true" />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-16 pt-6">
        {step === 1 && (
          <section aria-label="Topic and scope setup" className="flex flex-col gap-4">
            {pendingHandoff?.kind === "sources-to-gap-mapper" && (
              <div className="rounded-2xl border border-[color:var(--research)]/30 bg-[color:var(--research)]/5 px-4 py-3 text-xs text-neutral-700 dark:text-neutral-200">
                A hand-off from Sources Finder is waiting — continue below to screen its sources.
              </div>
            )}
            <div className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750">
              <label htmlFor="gap-mapper-title" className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                Research title or core question <span className="text-red-500">*</span>
              </label>
              <input
                id="gap-mapper-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. How does spaced-repetition practice affect long-term retention?"
                className="mt-2 w-full rounded-xl border border-neutral-200 bg-white px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-2 focus:outline-offset-1 focus:outline-[color:var(--research)] dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100 dark:placeholder:text-neutral-500"
              />
              <label className="mt-4 flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100" htmlFor="gap-mapper-recency">
                Scope: publication window
              </label>
              <select
                id="gap-mapper-recency"
                value={recency}
                onChange={(e) => setRecency(e.target.value as RecencyFilter)}
                className="mt-1 w-full cursor-pointer rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100"
              >
                <option value="any">Any time</option>
                <option value="last-5-years">Last 5 years</option>
                <option value="last-10-years">Last 10 years</option>
              </select>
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

            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={!title.trim() && corpus.length === 0}
              className="mx-auto inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-neutral-900 px-6 py-2.5 text-xs font-semibold text-white transition-transform hover:bg-neutral-800 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              Gather & screen literature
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
                <select
                  value={style}
                  onChange={(e) => setStyle(e.target.value as AskCitationStyleId)}
                  aria-label="Citation style"
                  className="cursor-pointer rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100"
                >
                  <option value="apa">APA</option>
                  <option value="mla">MLA</option>
                  <option value="chicago">Chicago</option>
                </select>
              </div>
            </div>

            <SharedFileDropzone
              compact
              label="Drop more seed papers (.pdf) or references (.bib / .ris)"
              accept={["pdf", "bib", "ris"]}
              multiple
              onFiles={(files) => handleDropped(files)}
            />

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}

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
                        onClick={() =>
                          setCorpus((prev) => prev.map((c) => (c.id === source.id ? { ...c, pinned: !c.pinned } : c)))
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-neutral-200 px-2.5 py-1 text-[11px] font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                      >
                        {source.pinned ? <PinOff className="h-3 w-3" aria-hidden="true" /> : <Pin className="h-3 w-3" aria-hidden="true" />}
                        {source.pinned ? "Unpin" : "Pin must-include"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setCorpus((prev) => prev.filter((c) => c.id !== source.id))}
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
                  const blob = new Blob([sourcesToBibtex(corpus.filter((c) => !c.imported || c.doi))], { type: "application/x-bibtex" });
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
                    kind: "sources-to-draft",
                    title: title.trim(),
                    questions,
                    sources: corpus,
                  });
                  navigate("/sources-finder");
                }}
                className="ml-auto cursor-pointer rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                Back to Sources Finder with corpus →
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
